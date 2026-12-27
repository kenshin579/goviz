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
	for fn != nil && !fn.contains(v) {
		fn = fn.outer
	}
	if fn == nil || fn.hasParam(v) && c.copied(v, path) {
		return origin{}
	}
	name := root.Name + path
	if t, made := c.single(v); made != nil {
		if e, ok := made.(ast.Expr); ok {
			if value, rest := c.fieldIn(e, path); value != nil {
				in, _ := c.home(made)
				if o := c.static(in, value, rest, depth+1); o.key != "" {
					return o
				}
			}
		}
		return origin{key: "field " + t + path, name: name}
	}
	if value, rest := c.field(v, path); value != nil {
		if o := c.static(fn, value, rest, depth+1); o.key != "" {
			return o
		}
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
	if !known || len(calls)+len(bound) == 0 || len(bound) > 0 && !fn.hasRecv(v) {
		return origin{}
	}
	var found origin
	for _, call := range calls {
		in, _ := c.home(call)
		if in == nil {
			return origin{}
		}
		arg, path := c.argument(in, c.line(call.Pos()), fn, v), path
		if arg != nil && fn.hasRecv(v) {
			path = c.embedded(arg, fn, path)
		}
		if !c.agree(&found, in, arg, path, depth) {
			return origin{}
		}
	}
	for _, s := range bound {
		in, _ := c.home(s)
		if in == nil || !c.agree(&found, in, s.X, c.embedded(s.X, fn, path), depth) {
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
// without being called. known is whether nothing else can call it. That is never sure of
// exported methods, which other packages can call through an interface like io.Writer.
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
	if f == nil { // declared again for another system
		return nil, nil, false
	}
	// Calls from other packages and through an interface are not among its uses.
	known = !name.IsExported() || fn.recv == nil && f.Pkg().Name() == "main"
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
		if isMethod && fn.recv != nil {
			bound = append(bound, s)
		} else {
			known = false
		}
	}
	return calls, bound, known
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
	if calls, bound, known := c.callers(fn); known && len(calls) == 1 && len(bound) == 0 {
		in, loop := c.home(calls[0])
		c.once[fn] = in != nil && !loop && c.runsOnce(in)
	}
	return c.once[fn]
}

// single returns the name of v's struct type and where the program makes it, if it makes
// only one. Whoever has it then has the same one.
func (c *code) single(v types.Object) (name string, made ast.Node) {
	t := v.Type()
	if p, ok := t.(*types.Pointer); ok {
		t = p.Elem()
	}
	n, ok := t.(*types.Named)
	if !ok || n.Obj().Pkg() != v.Pkg() {
		return "", nil
	}
	made, seen := c.alone[n]
	if !seen {
		made = c.madeOnce(n)
		c.alone[n] = made
	}
	return packageOf(n.Obj()) + "." + n.Obj().Name(), made
}

// madeOnce returns the only place that makes a t, and does so only once. It is nil when
// there are more or that is not sure.
func (c *code) madeOnce(t *types.Named) ast.Node {
	if _, ok := t.Underlying().(*types.Struct); !ok || t.TypeParams().Len() > 0 {
		return nil
	}
	if t.Obj().Exported() && t.Obj().Pkg().Name() != "main" {
		return nil // other packages can make one too
	}
	var made []ast.Node
	for _, id := range c.uses[t.Obj()] {
		switch p := c.parent[id].(type) {
		case *ast.StarExpr, *ast.CompositeLit: // *T makes none, T{} is counted below
		case *ast.ValueSpec: // var x, y T
			for range p.Names {
				made = append(made, p)
			}
		case *ast.CallExpr: // new(T)
			made = append(made, p)
		default: // copied, or part of something bigger
			return nil
		}
	}
	for _, l := range c.literals { // also {} in []*T{{}, {}}
		of := c.info.Types[l].Type
		if p, ok := of.(*types.Pointer); ok {
			of = p.Elem()
		}
		if of == types.Type(t) {
			made = append(made, l)
		}
	}
	if len(made) != 1 {
		return nil
	}
	if in, loop := c.home(made[0]); in != nil && (loop || !c.runsOnce(in)) {
		return nil
	}
	return made[0]
}
