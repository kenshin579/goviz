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
		if o == nil {
			continue
		}
		c.declared[o] = id
		if v, ok := o.(*types.Var); ok && v.IsField() && c.setThrough(v) {
			c.resets[v] = true
			c.resets["any "+v.Name()] = true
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
	sets := map[any]int{} // how often the source sets a field, also by name alone
	for _, s := range c.fields {
		sets[c.fieldOf(s.sel)]++
		sets["any "+s.sel.Sel.Name]++
	}
	for _, l := range c.literals { // T{f: y} sets f as well
		if t := c.structOf(l); t != nil {
			for f := range t.Fields() {
				if c.inLiteral(l, f.Name()) != nil {
					sets[f.Origin()]++
					sets["any "+f.Name()]++
				}
			}
			continue
		}
		for _, e := range l.Elts {
			if kv, ok := e.(*ast.KeyValueExpr); ok {
				if k, ok := kv.Key.(*ast.Ident); ok {
					sets["unknown "+k.Name]++
					sets["any "+k.Name]++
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
	if _, isRange := s.stmt.(*ast.RangeStmt); fn == nil || isRange { // for _, s.jobs = range …
		return false
	}
	n := sets[f]
	if _, unknown := f.(string); unknown {
		n = sets["any "+s.sel.Sel.Name]
	}
	if !loop && n == 1 && c.runsOnce(fn) {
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
	n = 0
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

// structOf returns the type of l, nil if it is not known to be a struct.
func (c *code) structOf(l *ast.CompositeLit) *types.Struct {
	t := c.info.Types[l].Type
	if t == nil {
		return nil
	}
	if p, ok := t.Underlying().(*types.Pointer); ok { // {…} in []*T{{…}}
		t = p.Elem()
	}
	s, _ := t.Underlying().(*types.Struct)
	return s
}

// inLiteral returns what l sets field name to, nil if it does not.
func (c *code) inLiteral(l *ast.CompositeLit, name string) ast.Expr {
	t := c.structOf(l)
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
	if c.initial[v] == nil || len(c.assigns[v]) > 0 {
		return nil, ""
	}
	return c.fieldIn(c.initial[v], path)
}

// fieldIn is field for a variable that is set to e.
func (c *code) fieldIn(e ast.Expr, path string) (value ast.Expr, rest string) {
	l, ok := strip(e).(*ast.CompositeLit)
	if !ok || path == "" {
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
	return c.setThrough(v) || len(sets) > 1 || len(sets) == 1 && (c.initial[v] != nil || sets[0].loop || !c.runsOnce(sets[0].fn))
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
		if t := c.structOf(e); t != nil {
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

// setThrough reports whether v may be set by *p = y: someone can have its address, and
// there is such a statement for its type. Methods take the address without an &.
func (c *code) setThrough(v types.Object) bool {
	if _, named := v.Type().(*types.Named); !named && !c.pointed[v] {
		return false
	}
	return slices.ContainsFunc(c.through, func(e ast.Expr) bool {
		t := c.info.Types[e].Type
		return t != nil && t != types.Typ[types.Invalid] && types.Identical(t, v.Type())
	})
}

// embedded returns path, which starts from the receiver of callee, as seen from x in the
// call x.callee(). That is another path when the method belongs to a struct embedded in
// x and x has something else of the same name.
func (c *code) embedded(x ast.Expr, callee *function, path string) string {
	d, ok := callee.node.(*ast.FuncDecl)
	t := c.info.Types[x].Type
	if !ok || t == nil || c.info.Defs[d.Name] == nil {
		return path
	}
	pkg := c.info.Defs[d.Name].Pkg()
	_, index, _ := types.LookupFieldOrMethod(t, true, pkg, d.Name.Name)
	if len(index) < 2 {
		return path
	}
	in, prefix, others := t, "", 0
	for _, i := range index[:len(index)-1] {
		if p, ok := in.Underlying().(*types.Pointer); ok {
			in = p.Elem()
		}
		s, ok := in.Underlying().(*types.Struct)
		if !ok || i >= s.NumFields() {
			return path
		}
		for f := range s.Fields() {
			if f.Embedded() {
				others++
			}
		}
		prefix, in, others = prefix+"."+s.Field(i).Name(), s.Field(i).Type(), others-1
	}
	if path == "" { // the embedded struct itself, which is only clear when it is the only one
		if others > 0 {
			return prefix
		}
		return path
	}
	first, _, _ := strings.Cut(path[1:], ".")
	seen, _, _ := types.LookupFieldOrMethod(t, true, pkg, first)
	meant, _, _ := types.LookupFieldOrMethod(in, true, pkg, first)
	if seen != nil && meant != nil && seen.Pos() == meant.Pos() {
		return path
	}
	return prefix + path
}

// shares reports whether copies of a value of type t stand for the same thing.
func shares(t types.Type) bool {
	switch t.Underlying().(type) {
	case *types.Chan, *types.Pointer, *types.Interface, *types.Map, *types.Slice, *types.Signature:
		return true
	}
	return false
}
