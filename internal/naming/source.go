package naming

import (
	"go/ast"
	"go/types"
	"slices"
	"strings"
)

// A name only stands for one object as long as nobody sets it to another one. For
// fields and package variables that can happen anywhere in the program.

// fieldSet is a statement that sets a field: sel is x.f in x.f = y.
type fieldSet struct {
	sel  *ast.SelectorExpr
	stmt ast.Stmt
}

// findResets fills in resets with the fields that do not keep what they are first set to.
func (c *code) findResets() {
	for id, o := range c.info.Defs {
		if o != nil {
			c.declared[o] = id
		}
	}
	for _, e := range c.through { // *s = server{…} sets all of them
		if t := c.info.Types[e].Type; t != nil {
			if t, ok := t.Underlying().(*types.Struct); ok {
				for f := range t.Fields() {
					c.resets[f.Origin()] = true
					c.resets["any "+f.Name()] = true
				}
			}
		}
	}
	sets := map[any]int{}
	for _, s := range c.fields {
		sets[c.fieldOf(s.sel)]++
	}
	for lit, tv := range c.info.Types { // T{f: y} sets f as well
		if l, ok := lit.(*ast.CompositeLit); ok && l != nil {
			if t, ok := tv.Type.Underlying().(*types.Struct); ok {
				for f := range t.Fields() {
					if c.inLiteral(l, f.Name()) != nil {
						sets[f.Origin()]++
					}
				}
			}
		}
	}
	for _, s := range c.fields {
		if c.firstSet(s, sets) {
			continue
		}
		f := c.fieldOf(s.sel)
		c.resets[f] = true
		c.resets["any "+s.sel.Sel.Name] = true
	}
}

// fieldOf returns the field sel is about: its declaration, or its name when the type
// comes from a package whose source was not read.
func (c *code) fieldOf(sel *ast.SelectorExpr) any {
	if v, ok := c.info.Uses[sel.Sel].(*types.Var); ok {
		return v.Origin()
	}
	return "unknown " + sel.Sel.Name
}

// reset reports whether sel is a field that may hold different objects over time.
func (c *code) reset(sel *ast.SelectorExpr) bool {
	f := c.fieldOf(sel)
	if _, unknown := f.(string); unknown {
		return c.resets["any "+sel.Sel.Name]
	}
	return c.resets[f] || c.resets["unknown "+sel.Sel.Name]
}

// firstSet reports whether s only completes a struct that was just made, as in
// s := &server{}; s.jobs = make(chan job), or can only happen once in the whole program.
func (c *code) firstSet(s fieldSet, sets map[any]int) bool {
	fn, loop := c.home(s.stmt)
	f := c.fieldOf(s.sel)
	if fn == nil {
		return false
	}
	if !loop && sets[f] == 1 && c.runsOnce(fn) {
		return true
	}
	x, ok := strip(s.sel.X).(*ast.Ident)
	if !ok {
		return false
	}
	v := c.object(x)
	if v == nil || !fn.contains(v) || fn.hasParam(v) || c.loopAround(s.stmt) != c.loopAround(c.declared[v]) {
		return false
	}
	if in, _ := c.home(c.declared[v]); in != fn {
		return false
	}
	values := c.values(v)
	switch {
	case c.zero[v] && len(values) == 0:
	case len(values) == 1 && c.makes(values[0], ""):
		if l, ok := strip(values[0]).(*ast.CompositeLit); ok && c.inLiteral(l, s.sel.Sel.Name) != nil {
			return false
		}
	default:
		return false
	}
	n := 0
	for _, o := range c.fields {
		if y, ok := strip(o.sel.X).(*ast.Ident); ok && c.object(y) == v && c.fieldOf(o.sel) == f {
			n++
		}
	}
	return n == 1
}

// loopAround returns the innermost loop around n in its function, nil if there is none.
func (c *code) loopAround(n ast.Node) ast.Node {
	for p := c.parent[n]; p != nil && c.of[p] == nil; p = c.parent[p] {
		switch p.(type) {
		case *ast.ForStmt, *ast.RangeStmt:
			return p
		}
	}
	return nil
}

// inLiteral returns what l sets field name to, nil if it does not.
func (c *code) inLiteral(l *ast.CompositeLit, name string) ast.Expr {
	t, _ := c.info.Types[l].Type.Underlying().(*types.Struct)
	for i, e := range l.Elts {
		if kv, ok := e.(*ast.KeyValueExpr); ok {
			if k, ok := kv.Key.(*ast.Ident); ok && k.Name == name {
				return kv.Value
			}
		} else if t != nil && i < t.NumFields() && t.Field(i).Name() == name {
			return e
		}
	}
	return nil
}

// field returns jobs for w and ".jobs" when w := &worker{jobs: jobs} is all that
// happened to both, and what is left of path. It is nil if there is no such variable.
func (c *code) field(v types.Object, path string) (value ast.Expr, rest string) {
	values := c.values(v)
	if len(values) != 1 || path == "" {
		return nil, ""
	}
	l, ok := strip(values[0]).(*ast.CompositeLit)
	if !ok {
		return nil, ""
	}
	name, rest, more := strings.Cut(path[1:], ".")
	if more {
		rest = "." + rest
	}
	value = c.inLiteral(l, name)
	if value == nil {
		return nil, ""
	}
	if _, _, ok := c.path(value); !ok {
		return nil, ""
	}
	return value, rest
}

// global returns variable name of the package at path, nil if its source was not read.
func (c *code) global(path, name string) types.Object {
	if p := c.pkgs[path]; p != nil {
		return p.Scope().Lookup(name)
	}
	return nil
}

// imported returns the variable sel stands for when it is pkg.V, nil if it is a field or
// the source of pkg was not read.
func (c *code) imported(sel *ast.SelectorExpr) types.Object {
	if x, ok := sel.X.(*ast.Ident); ok {
		if p, ok := c.info.Uses[x].(*types.PkgName); ok {
			return c.global(p.Imported().Path(), sel.Sel.Name)
		}
	}
	return nil
}

// changes reports whether package variable v may hold different objects over time.
func (c *code) changes(v types.Object) bool {
	sets := c.assigns[v]
	return len(sets) > 1 || len(sets) == 1 && (c.initial[v] != nil || sets[0].loop || !c.runsOnce(sets[0].fn))
}

// own reports whether variable v got a new object of its own at path, rather than one
// that has another name elsewhere.
func (c *code) own(v types.Object, path string) bool {
	values := c.values(v)
	if len(values) == 0 {
		return c.zero[v] && path == "" && !shares(v.Type())
	}
	return !slices.ContainsFunc(values, func(e ast.Expr) bool { return e == nil || !c.makes(e, path) })
}

// makes reports whether e makes a new object at path.
func (c *code) makes(e ast.Expr, path string) bool {
	switch e := strip(e).(type) {
	case *ast.CallExpr:
		switch c.text(e.Fun) {
		case "make", "new", "time.After", "time.Tick", "sync.NewCond":
			return path == ""
		case "time.NewTimer", "time.NewTicker":
			return path == ".C"
		case "context.WithCancel", "context.WithCancelCause", "context.WithTimeout", "context.WithTimeoutCause", "context.WithDeadline", "context.WithDeadlineCause":
			return path == ".Done()"
		}
	case *ast.CompositeLit:
		if path == "" {
			return true
		}
		name := path[1:]
		if value := c.inLiteral(e, name); value != nil {
			return c.makes(value, "")
		}
		if t, ok := c.info.Types[e].Type.Underlying().(*types.Struct); ok {
			for f := range t.Fields() {
				if f.Name() == name {
					return !shares(f.Type()) // a lock is part of its struct
				}
			}
		}
	}
	return false
}

// copied reports whether v.path is a lock or the like that parameter v has its own copy
// of, because it is not passed by pointer.
func (c *code) copied(v types.Object, path string) bool {
	if path != "" {
		t, ok := v.Type().Underlying().(*types.Struct)
		if !ok {
			return false
		}
		v = nil
		for f := range t.Fields() {
			if "."+f.Name() == path {
				v = f.Origin()
			}
		}
	}
	f, ok := c.parent[c.declared[v]].(*ast.Field)
	return ok && slices.Contains([]string{"sync.Mutex", "sync.RWMutex", "sync.WaitGroup"}, c.text(f.Type))
}

func (c *code) sameType(e ast.Expr, v types.Object) bool {
	t := c.info.Types[e].Type
	return t == nil || types.Identical(t, v.Type())
}

// shares reports whether copies of a value of type t stand for the same thing.
func shares(t types.Type) bool {
	switch t.Underlying().(type) {
	case *types.Chan, *types.Pointer, *types.Interface, *types.Map, *types.Slice, *types.Signature:
		return true
	}
	return false
}
