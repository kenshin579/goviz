package naming

import (
	"fmt"
	"go/ast"
	"go/types"
)

// A goroutine that was already running when the trace started has no birth in it, so
// what it was given can only be looked up in the source. That works when the source
// leaves one possibility: the variable is one of a function that runs once, or a field
// of a struct that is made once.

type static struct {
	fn   *function
	expr ast.Expr
	tail string
}

// origin is the variable static found, with the name it has there. key is "" when the
// source alone does not settle it.
type origin struct {
	key, name string
	own       bool // like ref.own
}

// static finds the variable behind e plus tail in fn without looking at the trace.
func (c *code) static(fn *function, e ast.Expr, tail string, depth int) origin {
	key := static{fn, e, tail}
	o, ok := c.statics[key]
	if !ok && depth <= 8 {
		o = c.origin(fn, e, tail, depth)
		c.statics[key] = o
	}
	return o
}

func (c *code) origin(fn *function, e ast.Expr, tail string, depth int) origin {
	root, path, ok := c.path(e)
	path += tail
	if !ok {
		return origin{}
	}
	v := c.object(root)
	if v == nil || v.Pkg() == nil || v.Parent() == v.Pkg().Scope() {
		return origin{} // a package variable needs no help
	}
	if _, ok := v.(*types.PkgName); ok {
		return origin{}
	}
	name := root.Name + path
	if t := c.single(v); t != "" {
		return origin{key: "field " + t + path, name: name}
	}
	for fn != nil && !fn.contains(v) {
		fn = fn.outer
	}
	if fn == nil {
		return origin{}
	}
	version, ok := c.version(fn, v, root)
	if !ok {
		return origin{}
	}
	if version > 0 || !fn.hasParam(v) {
		if !c.runsOnce(fn) {
			return origin{}
		}
		return origin{fmt.Sprintf("variable %d %d %s", v.Pos(), version, path), name, c.own(v, path)}
	}

	calls, bound, known := c.callers(fn)
	if !known && (!fn.hasRecv(v) || len(calls)+len(bound) == 0) {
		return origin{}
	}
	var found origin
	for _, call := range calls {
		in, _ := c.home(call)
		if in == nil {
			return origin{}
		}
		if !c.agree(&found, in, c.argument(in, c.line(call.Pos()), fn, v), path, depth) {
			return origin{}
		}
	}
	for _, s := range bound {
		in, _ := c.home(s)
		if in == nil || !c.agree(&found, in, s.X, path, depth) {
			return origin{}
		}
	}
	return found
}

// agree reports whether arg, passed from function in, is the same variable as found.
func (c *code) agree(found *origin, in *function, arg ast.Expr, path string, depth int) bool {
	if arg == nil {
		return false
	}
	o := c.static(in, arg, path, depth+1)
	if o.key == "" || found.key != "" && found.key != o.key {
		return false
	}
	*found = o
	return true
}

// callers returns the calls of fn, and where it is passed on as a method like s.run
// without being called. known is whether nothing else can call it.
func (c *code) callers(fn *function) (calls []*ast.CallExpr, bound []*ast.SelectorExpr, known bool) {
	if l, ok := fn.node.(*ast.FuncLit); ok {
		call, ok := c.parent[l].(*ast.CallExpr)
		if !ok {
			return nil, nil, false
		}
		_, name := method(call)
		return []*ast.CallExpr{call}, nil, call.Fun == ast.Expr(l) || name == "Go"
	}
	name := fn.node.(*ast.FuncDecl).Name
	f := c.info.Defs[name]
	// Calls from other packages and through an interface are not among its uses.
	known = !name.IsExported() || f.Pkg().Name() == "main"
	if fn.recv != nil {
		for o := range c.uses {
			if m, ok := o.(*types.Func); ok && m.Name() == name.Name && m.Signature().Recv() != nil && types.IsInterface(m.Signature().Recv().Type()) {
				known = false
			}
		}
	}
	for _, id := range c.uses[f] {
		var e ast.Expr = id
		s, isMethod := c.parent[id].(*ast.SelectorExpr)
		if isMethod {
			e = s
		}
		if call, ok := c.parent[e].(*ast.CallExpr); ok && call.Fun == e {
			calls = append(calls, call)
			continue
		}
		known = false
		if isMethod {
			bound = append(bound, s)
		}
	}
	return calls, bound, known && len(calls) > 0
}

// runsOnce reports whether fn runs at most once in the life of the program.
func (c *code) runsOnce(fn *function) bool {
	if once, ok := c.once[fn]; ok {
		return once
	}
	if fn.depth == 0 && fn.recv == nil && (fn.name == "main" || fn.name == "init") {
		c.once[fn] = true
		return true
	}
	c.once[fn] = false // if it leads back to itself
	if calls, _, known := c.callers(fn); known && len(calls) == 1 {
		in, loop := c.home(calls[0])
		c.once[fn] = in != nil && !loop && c.runsOnce(in)
	}
	return c.once[fn]
}

// single returns the name of v's struct type if the program makes only one of it.
// Whoever has it then has the same one.
func (c *code) single(v types.Object) string {
	t := v.Type()
	if p, ok := t.(*types.Pointer); ok {
		t = p.Elem()
	}
	n, ok := t.(*types.Named)
	if !ok || n.Obj().Pkg() != v.Pkg() {
		return ""
	}
	alone, seen := c.alone[n]
	if !seen {
		alone = c.madeOnce(n)
		c.alone[n] = alone
	}
	if !alone {
		return ""
	}
	return packageOf(n.Obj()) + "." + n.Obj().Name()
}

func (c *code) madeOnce(t *types.Named) bool {
	if _, ok := t.Underlying().(*types.Struct); !ok || t.TypeParams().Len() > 0 {
		return false
	}
	made := 0
	for _, id := range c.uses[t.Obj()] {
		switch p := c.parent[id].(type) {
		case *ast.StarExpr: // *T makes none
		case *ast.CompositeLit, *ast.ValueSpec, *ast.CallExpr: // T{}, var x T, new(T)
			if in, loop := c.home(p); in != nil && (loop || !c.runsOnce(in)) {
				return false
			}
			made++
		default: // copied, or part of something bigger
			return false
		}
	}
	return made == 1
}
