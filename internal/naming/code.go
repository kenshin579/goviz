package naming

import (
	"cmp"
	"errors"
	"go/ast"
	"go/parser"
	"go/printer"
	"go/token"
	"go/types"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
)

// Source returns the Go files of directory dir by file name, nil if there are none.
type Source func(dir string) map[string][]byte

// Disk is the Source that reads the files where the trace says they are. A trace
// can come from anyone, so it only looks at Go files and never at a network path.
func Disk(dir string) map[string][]byte {
	if !filepath.IsAbs(dir) || strings.HasPrefix(dir, "//") || strings.HasPrefix(dir, `\\`) {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil // built elsewhere, moved or deleted
	}
	files := map[string][]byte{}
	for _, e := range entries {
		if !e.Type().IsRegular() || path.Ext(e.Name()) != ".go" {
			continue
		}
		if b, err := os.ReadFile(filepath.Join(dir, e.Name())); err == nil {
			files[e.Name()] = b
		}
	}
	return files
}

// function is a function in the source: a declared one or a literal inside one.
type function struct {
	name        string // of the declared function, also for the literals in it
	depth       int    // 0 is the declared function, 1 a literal in it, 2 a literal in that
	outer       *function
	node        ast.Node // *ast.FuncDecl or *ast.FuncLit
	typ         *ast.FuncType
	recv        *ast.FieldList
	body        *ast.BlockStmt
	first, last int        // lines
	loops       []ast.Stmt // for statements in it, without those in its literals; the body if it has a goto
}

// contains reports whether v is declared in fn, as a parameter or in its body.
func (fn *function) contains(v types.Object) bool { return within(fn.node, v.Pos()) }

func (fn *function) hasParam(v types.Object) bool {
	return within(fn.typ.Params, v.Pos()) || fn.hasRecv(v)
}

func (fn *function) hasRecv(v types.Object) bool { return fn.recv != nil && within(fn.recv, v.Pos()) }

func within(n ast.Node, p token.Pos) bool { return n.Pos() <= p && p <= n.End() }

// assign is a statement that points an existing variable at something else.
type assign struct {
	at   token.Pos // of the variable in it
	stmt ast.Stmt
	to   ast.Expr // nil if it takes more than one value
	fn   *function
	loop bool
}

// code is the source of the packages a trace has lines of.
type code struct {
	fset     *token.FileSet
	info     *types.Info
	files    []*ast.File
	funcs    map[string][]*function // by file
	of       map[ast.Node]*function // by FuncDecl or FuncLit
	parent   map[ast.Node]ast.Node
	uses     map[types.Object][]*ast.Ident
	decls    map[types.Object]*ast.FuncDecl
	assigns  map[types.Object][]assign
	initial  map[types.Object]ast.Expr // what a variable is declared with
	zero     map[types.Object]bool     // variables declared without a value
	fields   []fieldSet                // every x.f = y
	resets   map[any]bool              // fields that change, see reset
	pkgs     map[string]*types.Package // by import path
	declared map[types.Object]*ast.Ident
	pointed  map[types.Object]bool // variables and fields whose address is taken
	through  []ast.Expr            // *p in every *p = y
	literals []*ast.CompositeLit
	closed   []ast.Expr                  // what the program closes
	ctxOf    map[types.Object]*ast.Ident // cancel function → its context

	found   map[lookup][]operand
	args    map[argument]ast.Expr
	once    map[*function]bool
	alone   map[*types.Named]ast.Node // see single
	statics map[static]origin
	proofs  map[proof]bool
	getters map[types.Object]string
}

// load parses and type-checks every package that has a line in stacks. Imports are
// not followed, so it needs neither the Go command nor the dependencies: types from
// other packages stay unknown, but names still lead to their declarations.
func load(stacks [][]model.Frame, src Source) *code {
	c := &code{
		fset: token.NewFileSet(),
		info: &types.Info{
			Uses:  map[*ast.Ident]types.Object{},
			Defs:  map[*ast.Ident]types.Object{},
			Types: map[ast.Expr]types.TypeAndValue{},
		},
		funcs:    map[string][]*function{},
		of:       map[ast.Node]*function{},
		parent:   map[ast.Node]ast.Node{},
		uses:     map[types.Object][]*ast.Ident{},
		decls:    map[types.Object]*ast.FuncDecl{},
		assigns:  map[types.Object][]assign{},
		initial:  map[types.Object]ast.Expr{},
		zero:     map[types.Object]bool{},
		resets:   map[any]bool{},
		pkgs:     map[string]*types.Package{},
		declared: map[types.Object]*ast.Ident{},
		pointed:  map[types.Object]bool{},
		ctxOf:    map[types.Object]*ast.Ident{},
		found:    map[lookup][]operand{},
		args:     map[argument]ast.Expr{},
		once:     map[*function]bool{},
		alone:    map[*types.Named]ast.Node{},
		statics:  map[static]origin{},
		proofs:   map[proof]bool{},
		getters:  map[types.Object]string{},
	}

	pkgOf := map[string]string{} // file → import path
	dirs := map[string]bool{}
	for _, frames := range stacks {
		for _, f := range frames {
			if f.Own && pkgOf[f.File] == "" {
				pkgOf[f.File] = importPath(f.Func)
				dirs[path.Dir(f.File)] = true
			}
		}
	}

	type pkg struct {
		path  string
		files []*ast.File
	}
	pkgs := map[string]*pkg{} // by directory and package name, as p and p_test share one
	names := imports{}
	for _, dir := range slices.Sorted(maps.Keys(dirs)) {
		text := src(dir)
		// Files for other platforms declare the same things. The first declaration
		// wins, so start with the files that were built for sure.
		order := slices.SortedFunc(maps.Keys(text), func(a, b string) int {
			built := func(name string) int { return min(1, len(pkgOf[path.Join(dir, name)])) }
			return cmp.Or(built(b)-built(a), cmp.Compare(a, b))
		})
		var files []*ast.File
		for _, name := range order {
			f, err := parser.ParseFile(c.fset, path.Join(dir, name), text[name], parser.SkipObjectResolution)
			if err != nil { // broken since the trace was recorded, and the rest may lack what is in it
				files = nil
				break
			}
			files = append(files, f)
		}
		for i, f := range files {
			file := path.Join(dir, order[i])
			key := dir + "\n" + f.Name.Name
			p := pkgs[key]
			if p == nil {
				p = &pkg{path: cmp.Or(pkgOf[file], key)}
				pkgs[key] = p
				names[p.path] = f.Name.Name
			}
			p.files = append(p.files, f)
			c.files = append(c.files, f)
		}
	}
	conf := types.Config{Importer: names, Error: func(error) {}, FakeImportC: true}
	for _, key := range slices.Sorted(maps.Keys(pkgs)) {
		// It always fails because of the imports. What it found out is in c.info.
		p, _ := conf.Check(pkgs[key].path, c.fset, pkgs[key].files, c.info)
		c.pkgs[pkgs[key].path] = p
	}
	for id, o := range c.info.Uses {
		if f, ok := o.(*types.Func); ok {
			o = f.Origin()
		}
		c.uses[o] = append(c.uses[o], id)
	}
	for _, ids := range c.uses {
		slices.SortFunc(ids, func(a, b *ast.Ident) int { return cmp.Compare(a.Pos(), b.Pos()) })
	}
	for _, f := range c.files {
		c.index(f)
	}
	c.findResets()
	return c
}

// imports stands in for every imported package. It only knows the names of the
// traced program's own ones, by import path.
type imports map[string]string

func (m imports) Import(path string) (*types.Package, error) {
	name, ok := m[path]
	if !ok {
		return nil, errors.New("not followed")
	}
	p := types.NewPackage(path, name)
	p.MarkComplete()
	return p, nil
}

// importPath returns the import path in the name a trace gives a function, such as
// "example.com/app/pool.(*Pool).Run".
func importPath(fn string) string {
	fn, _, _ = strings.Cut(fn, "[")
	slash := strings.LastIndexByte(fn, '/') + 1
	name, _, _ := strings.Cut(fn[slash:], ".")
	return strings.ReplaceAll(fn[:slash]+name, "%2e", ".") // dots in the last element are escaped
}

// index records the functions, parents and assignments of f.
func (c *code) index(f *ast.File) {
	file := c.fset.File(f.Pos()).Name()
	var path []ast.Node
	ast.Inspect(f, func(n ast.Node) bool {
		if n == nil {
			path = path[:len(path)-1]
			return true
		}
		if len(path) > 0 {
			c.parent[n] = path[len(path)-1]
		}
		path = append(path, n)
		switch v := n.(type) {
		case *ast.FuncDecl:
			if v.Body == nil {
				break
			}
			c.of[v] = &function{name: v.Name.Name, node: v, typ: v.Type, recv: v.Recv, body: v.Body}
			c.funcs[file] = append(c.funcs[file], c.of[v])
			if o := c.info.Defs[v.Name]; o != nil {
				c.decls[o] = v
			}
		case *ast.FuncLit:
			fn := &function{name: "init", depth: 1, node: v, typ: v.Type, body: v.Body}
			if fn.outer, _ = c.home(v); fn.outer != nil {
				fn.name, fn.depth = fn.outer.name, fn.outer.depth+1
			}
			c.of[v] = fn
			c.funcs[file] = append(c.funcs[file], fn)
		case *ast.ForStmt, *ast.RangeStmt:
			if fn, _ := c.home(v); fn != nil {
				fn.loops = append(fn.loops, v.(ast.Stmt))
			}
			if r, ok := v.(*ast.RangeStmt); ok && r.Tok == token.ASSIGN {
				c.assign(r, r.Key, nil, true)
				c.assign(r, r.Value, nil, true)
			}
		case *ast.AssignStmt:
			_, loop := c.home(v)
			for i, l := range v.Lhs {
				var r ast.Expr
				if len(v.Lhs) == len(v.Rhs) || i == 0 && isContext(v) {
					r = v.Rhs[i]
				}
				c.assign(v, l, r, loop)
				if id, ok := l.(*ast.Ident); ok && r != nil && c.info.Defs[id] != nil {
					c.initial[c.info.Defs[id]] = r
				}
			}
			c.context(v)
		case *ast.UnaryExpr:
			if v.Op != token.AND {
				break
			}
			switch x := ast.Unparen(v.X).(type) {
			case *ast.Ident:
				c.pointed[c.object(x)] = true
			case *ast.SelectorExpr:
				if f, ok := c.fieldOf(x).(types.Object); ok {
					c.pointed[f] = true
				}
			}
		case *ast.CompositeLit:
			c.literals = append(c.literals, v)
		case *ast.BranchStmt:
			if fn, _ := c.home(v); fn != nil && v.Tok == token.GOTO { // may well be a loop
				fn.loops = append(fn.loops, fn.body)
			}
		case *ast.CallExpr:
			if id, ok := v.Fun.(*ast.Ident); ok && id.Name == "close" && len(v.Args) == 1 {
				c.closed = append(c.closed, v.Args[0])
			}
		case *ast.ValueSpec:
			for i, id := range v.Names {
				if o := c.info.Defs[id]; o != nil && len(v.Values) == 0 {
					c.zero[o] = true
				} else if o != nil && len(v.Names) == len(v.Values) {
					c.initial[o] = v.Values[i]
				}
			}
		}
		return true
	})
	for _, fn := range c.funcs[file] {
		fn.first, fn.last = c.line(fn.node.Pos()), c.line(fn.node.End())
	}
}

// assign records that s sets l to r. Setting a channel to nil only takes it out of
// a select, so that is left out.
func (c *code) assign(s ast.Stmt, l, r ast.Expr, loop bool) {
	if r, ok := r.(*ast.Ident); ok && r.Name == "nil" {
		return
	}
	var v types.Object
	switch l := l.(type) {
	case *ast.Ident:
		v = c.info.Uses[l]
	case *ast.SelectorExpr:
		if v = c.imported(l); v == nil {
			c.fields = append(c.fields, fieldSet{l, s})
		}
	case *ast.StarExpr:
		c.through = append(c.through, l)
	}
	if v == nil {
		return // not a variable, or declared here
	}
	fn, _ := c.home(s)
	c.assigns[v] = append(c.assigns[v], assign{at: l.Pos(), stmt: s, to: r, fn: fn, loop: loop})
}

// context records ctx, cancel := context.WithCancel(…) and the like.
func (c *code) context(s *ast.AssignStmt) {
	if !isContext(s) {
		return
	}
	ctx, ok1 := s.Lhs[0].(*ast.Ident)
	cancel, ok2 := s.Lhs[1].(*ast.Ident)
	if v := c.object(cancel); ok1 && ok2 && v != nil {
		if _, seen := c.ctxOf[v]; seen { // one variable for several contexts
			ctx = nil
		}
		c.ctxOf[v] = ctx
	}
}

// isContext reports whether s is ctx, cancel := context.WithCancel(…) or the like.
func isContext(s *ast.AssignStmt) bool {
	if len(s.Lhs) != 2 || len(s.Rhs) != 1 {
		return false
	}
	call, ok := s.Rhs[0].(*ast.CallExpr)
	if !ok {
		return false
	}
	x, name := method(call)
	pkg, ok := x.(*ast.Ident)
	return ok && pkg.Name == "context" && strings.HasPrefix(name, "With")
}

// values returns everything v is set to, except nil. An element is nil when it is set
// together with other variables.
func (c *code) values(v types.Object) []ast.Expr {
	var all []ast.Expr
	if e := c.initial[v]; e != nil {
		all = append(all, e)
	}
	for _, a := range c.assigns[v] {
		all = append(all, a.to)
	}
	return all
}

func (c *code) line(p token.Pos) int { return c.fset.Position(p).Line }

func (c *code) object(id *ast.Ident) types.Object {
	if v := c.info.Uses[id]; v != nil {
		return v
	}
	return c.info.Defs[id]
}

func (c *code) text(e ast.Expr) string {
	var b strings.Builder
	_ = printer.Fprint(&b, c.fset, e)
	return b.String()
}

// home returns the function n is in and whether it is in a loop there.
func (c *code) home(n ast.Node) (fn *function, loop bool) {
	for p := c.parent[n]; p != nil; p = c.parent[p] {
		switch p.(type) {
		case *ast.ForStmt, *ast.RangeStmt:
			loop = true
		}
		if fn := c.of[p]; fn != nil {
			return fn, loop
		}
	}
	return nil, loop
}

var literal = regexp.MustCompile(`\.func\d+((?:\.\d+)*)`)

// literalDepth reads from a trace's function name how deep a literal is nested in the
// declared function decl: 0 for main.F, 1 for main.F.func1, 2 for main.F.func1.2. ok
// is false when the name is not about decl.
func literalDepth(name, decl string) (depth int, ok bool) {
	for i := strings.LastIndex(name, "."+decl); i >= 0; i = strings.LastIndex(name[:i], "."+decl) {
		rest := name[i+1+len(decl):]
		if rest != "" && !strings.ContainsAny(rest[:1], ".[-") {
			continue
		}
		if m := literal.FindAllStringSubmatch(rest, -1); m != nil {
			depth = len(m) + strings.Count(m[len(m)-1][1], ".")
		}
		return depth, true
	}
	return 0, false
}

// find returns the function f is in, nil when its source is missing or no longer
// has that function there.
func (c *code) find(f model.Frame) *function {
	var best *function
	var least []int // how bad best is: not as deep as the name says, and how many lines
	for _, fn := range c.funcs[f.File] {
		depth, ok := literalDepth(f.Func, fn.name)
		if !ok || f.Line < fn.first || fn.last < f.Line {
			continue
		}
		bad := []int{min(1, max(depth-fn.depth, fn.depth-depth)), fn.last - fn.first}
		switch d := slices.Compare(bad, least); {
		case least == nil || d < 0:
			best, least = fn, bad
		case d == 0: // two literals on one line look the same
			best = nil
		}
	}
	return best
}

// inspect walks the body of fn but not the function literals in it.
func (fn *function) inspect(f func(ast.Node)) {
	ast.Inspect(fn.body, func(n ast.Node) bool {
		if n != nil {
			f(n)
		}
		_, lit := n.(*ast.FuncLit)
		return !lit
	})
}

// sameLoop reports whether some loop of fn has both lines in it.
func (c *code) sameLoop(fn *function, a, b int) bool {
	return fn != nil && slices.ContainsFunc(fn.loops, func(l ast.Stmt) bool {
		return c.line(l.Pos()) <= min(a, b) && max(a, b) <= c.line(l.End())
	})
}

// sameExpr reports whether some expression of fn has both lines in it, so that either can
// come first.
func (c *code) sameExpr(fn *function, a, b int) bool {
	if fn == nil {
		return false
	}
	found := false
	fn.inspect(func(n ast.Node) {
		if e, ok := n.(ast.Expr); ok && c.line(e.Pos()) <= min(a, b) && max(a, b) <= c.line(e.End()) {
			found = true
		}
	})
	return found
}

// version tells apart the things variable v of fn points to over time: it counts the
// assignments before the use id. ok is false when that does not settle it, because v
// is new or assigned in every round of a loop, or by code that runs at another time.
func (c *code) version(fn *function, v types.Object, id *ast.Ident) (n int, ok bool) {
	if c.setThrough(v) {
		return 0, false
	}
	for _, l := range fn.loops {
		if !within(l, id.Pos()) || !within(l, v.Pos()) {
			continue
		}
		if f, isFor := l.(*ast.ForStmt); !isFor || within(f.Body, v.Pos()) {
			return 0, false
		}
	}
	for _, a := range c.assigns[v] {
		switch in, _ := c.home(id); {
		case a.loop, a.fn != fn:
			return 0, false
		case a.stmt.End() <= id.Pos(), a.at == id.Pos():
			n++
		case in != fn:
			return 0, false
		}
	}
	return n, true
}

// optional reports whether v may have been set or not when the program gets to id, as
// after if x { v = y }.
func (c *code) optional(v types.Object, id *ast.Ident) bool {
	return slices.ContainsFunc(c.assigns[v], func(a assign) bool {
		for p := c.parent[a.stmt]; p != nil && c.of[p] == nil; p = c.parent[p] {
			_, branch := c.parent[p].(*ast.IfStmt)
			switch p.(type) {
			case *ast.CaseClause, *ast.CommClause:
				branch = true
			}
			if branch && !within(p, id.Pos()) {
				return a.stmt.End() <= id.Pos()
			}
		}
		return false
	})
}

// proof is a question about calls: whether fn stays between two lines, or whether at
// line it calls callee only once.
type proof struct {
	fn        *function
	was, line int
	callee    *function
}

func (c *code) prove(p proof, how func() bool) bool {
	ok, seen := c.proofs[p]
	if !seen {
		ok = how()
		c.proofs[p] = ok
	}
	return ok
}

// stays reports whether fn cannot have returned and been called again between an event
// at line was and the next one at line. That is so when it would have passed a statement
// that always leaves an event: before it returned, or before it got to line again.
func (c *code) stays(fn *function, was, line int) bool {
	if fn == nil {
		return false
	}
	// Where it may have gone on from was. A loop goes back to its start.
	from := fn.body.End()
	fn.inspect(func(n ast.Node) {
		if c.line(n.Pos()) >= was {
			from = min(from, n.Pos())
		}
	})
	for _, l := range fn.loops {
		if c.line(l.Pos()) <= was && was <= c.line(l.End()) {
			from = min(from, l.Pos())
		}
	}
	return slices.ContainsFunc(fn.body.List, func(s ast.Stmt) bool {
		first, last := c.line(s.Pos()), c.line(s.End())
		if !c.leaves(s, nil, 0) {
			return false
		}
		return first <= was && last < line || was < first && line <= last && !c.returns(fn, from, s.Pos())
	})
}

// shows reports whether fn cannot get to line a second time without another event in
// between: line is in no loop, or in one that always leaves an event on its way round.
func (c *code) shows(fn *function, line int) bool {
	for _, l := range fn.loops {
		if line < c.line(l.Pos()) || c.line(l.End()) < line {
			continue
		}
		var body *ast.BlockStmt
		switch l := l.(type) {
		case *ast.ForStmt:
			body = l.Body
		case *ast.RangeStmt:
			body = l.Body
		default: // goto
			return false
		}
		skips := false
		ast.Inspect(body, func(n ast.Node) bool {
			b, ok := n.(*ast.BranchStmt)
			skips = skips || ok && b.Tok != token.BREAK
			return true
		})
		if skips || !slices.ContainsFunc(body.List, func(s ast.Stmt) bool {
			return (line < c.line(s.Pos()) || c.line(s.End()) < line) && c.leaves(s, nil, 0)
		}) {
			return false
		}
	}
	return true
}

// leaves reports whether s always leaves an event in the trace: it starts a goroutine,
// sleeps, uses a channel without a buffer (one side waits and the other one wakes it), or
// calls a function that does any of these. in is the call of the function s is in.
func (c *code) leaves(s ast.Stmt, in *ast.CallExpr, depth int) bool {
	found := false
	switch s.(type) {
	case *ast.GoStmt:
		return true
	case *ast.ExprStmt, *ast.AssignStmt, *ast.ReturnStmt, *ast.SendStmt:
		ast.Inspect(s, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.FuncLit:
				return false
			case *ast.BinaryExpr:
				return n.Op != token.LAND && n.Op != token.LOR
			case *ast.SendStmt:
				found = found || c.unbuffered(n.Chan)
			case *ast.UnaryExpr:
				found = found || n.Op == token.ARROW && c.unbuffered(n.X) && !c.closes(n.X)
			case *ast.CallExpr:
				found = found || c.callLeaves(n, in, depth)
			}
			return !found
		})
	}
	return found
}

func (c *code) callLeaves(call, in *ast.CallExpr, depth int) bool {
	x, name := method(call)
	switch {
	case name == "Go" && len(call.Args) == 1 && c.declOf(call) == nil: // of a sync.WaitGroup or an errgroup.Group
		return true
	case name == "Sleep" && len(call.Args) == 1 && c.text(x) == "time":
		return c.positive(call.Args[0], in)
	}
	d := c.declOf(call)
	if d == nil || depth > 3 {
		return false
	}
	for _, s := range d.Body.List {
		if c.leaves(s, call, depth+1) {
			return true
		}
		if c.returns(c.of[d], s.Pos(), s.End()) {
			return false
		}
	}
	return false
}

// declOf returns the declaration of the function call calls, nil if it is not known.
func (c *code) declOf(call *ast.CallExpr) *ast.FuncDecl {
	switch f := called(call).(type) {
	case *ast.Ident:
		return c.decls[c.object(f)]
	case *ast.SelectorExpr:
		if o, ok := c.info.Uses[f.Sel].(*types.Func); ok {
			return c.decls[o.Origin()]
		}
	}
	return nil
}

// unbuffered reports whether e is a variable that only ever holds make(chan T).
func (c *code) unbuffered(e ast.Expr) bool {
	id, ok := strip(e).(*ast.Ident)
	if !ok {
		return false
	}
	values := c.values(c.object(id))
	return len(values) > 0 && !slices.ContainsFunc(values, func(e ast.Expr) bool {
		call, ok := e.(*ast.CallExpr)
		return !ok || c.text(call.Fun) != "make" || len(call.Args) != 1
	}) && c.madeAt(c.object(id))
}

// madeAt reports whether v is a variable of a function, but not one of its parameters.
func (c *code) madeAt(v types.Object) bool {
	return v != nil && c.initial[v] != nil
}

// closes reports whether the program may close channel e: it closes one of that type.
func (c *code) closes(e ast.Expr) bool {
	elem := func(e ast.Expr) types.Type {
		if t := c.info.Types[e].Type; t != nil {
			if ch, ok := t.Underlying().(*types.Chan); ok {
				return ch.Elem()
			}
		}
		return nil
	}
	t := elem(e)
	return t == nil || slices.ContainsFunc(c.closed, func(e ast.Expr) bool {
		o := elem(e)
		return o == nil || types.Identical(o, t)
	})
}

// positive reports whether duration e is more than zero for sure. in is the call of the
// function it is in, for its parameters.
func (c *code) positive(e ast.Expr, in *ast.CallExpr) bool {
	switch e := ast.Unparen(e).(type) {
	case *ast.BasicLit:
		return strings.Trim(e.Value, "0.") != ""
	case *ast.SelectorExpr:
		return slices.Contains([]string{"time.Nanosecond", "time.Microsecond", "time.Millisecond", "time.Second", "time.Minute", "time.Hour"}, c.text(e))
	case *ast.BinaryExpr:
		return (e.Op == token.MUL || e.Op == token.ADD) && c.positive(e.X, in) && c.positive(e.Y, in)
	case *ast.CallExpr:
		return len(e.Args) == 1 && c.text(e.Fun) == "time.Duration" && c.positive(e.Args[0], in)
	case *ast.Ident:
		if in == nil {
			return false
		}
		n := 0
		for _, f := range c.declOf(in).Type.Params.List {
			for _, p := range f.Names {
				if v := c.info.Defs[p]; v != nil && v == c.object(e) && n < len(in.Args) {
					return len(c.assigns[v]) == 0 && c.positive(in.Args[n], nil)
				}
				n++
			}
		}
	}
	return false
}

// returns reports whether fn can return between first and last.
func (c *code) returns(fn *function, first, last token.Pos) bool {
	found := false
	fn.inspect(func(n ast.Node) {
		if r, ok := n.(*ast.ReturnStmt); ok && first <= r.Pos() && r.Pos() < last {
			found = true
		}
	})
	return found
}

// operand is a channel, lock or the like in the source and what is done to it.
type operand struct {
	expr ast.Expr
	op   model.Op
	tail string // to add to the expression: ".Done()", ".L"
}

type lookup struct {
	fn   *function
	line int
	act  action
}

var methods = map[model.Op][]string{
	model.OpLock:   {"Lock", "RLock"},
	model.OpUnlock: {"Unlock", "RUnlock"},
	model.OpWait:   {"Wait"},
	model.OpDone:   {"Done", "Add"},
	model.OpSignal: {"Signal", "Broadcast"},
}

// operands finds what line of fn does act to. A select has one for every case. More
// than one is also possible when the line has several, or for deferred calls: those
// run at the line where fn returns, which does not say which one it is.
func (c *code) operands(fn *function, line int, act action) []operand {
	key := lookup{fn, line, act}
	found, ok := c.found[key]
	if ok {
		return found
	}
	var deferred []operand
	calls := methods[act.op]
	tail := ""
	switch {
	case act.wgGo:
		calls = []string{"Go"}
	case act.condLock:
		calls, tail = methods[model.OpWait], ".L"
	}
	onLine := func(n ast.Node) bool { return c.line(n.Pos()) <= line && line <= c.line(n.End()) }
	add := func(e ast.Expr, op model.Op) {
		seen := slices.ContainsFunc(found, func(o operand) bool { return o.expr == e })
		if !seen && (act.op == op || act.op == model.OpSelect) {
			found = append(found, operand{expr: e, op: op})
		}
	}
	comm := func(s ast.Stmt) {
		switch s := s.(type) {
		case *ast.SendStmt:
			add(s.Chan, model.OpSend)
		case *ast.ExprStmt:
			if e := received(s.X); e != nil {
				add(e, model.OpReceive)
			}
		case *ast.AssignStmt:
			if e := received(s.Rhs[0]); e != nil {
				add(e, model.OpReceive)
			}
		}
	}
	call := func(v *ast.CallExpr) (o operand, ok bool) {
		id, _ := called(v).(*ast.Ident)
		switch {
		case act.op == model.OpClose && id != nil && id.Name == "close" && len(v.Args) == 1:
			return operand{expr: v.Args[0], op: act.op}, true
		case act.op == model.OpCancel && id != nil && c.ctxOf[c.object(id)] != nil:
			return operand{expr: c.ctxOf[c.object(id)], op: act.op, tail: ".Done()"}, true
		}
		x, name := method(v)
		return operand{expr: x, op: act.op, tail: tail}, x != nil && slices.Contains(calls, name)
	}
	fn.inspect(func(n ast.Node) {
		switch v := n.(type) {
		case *ast.SelectStmt:
			// With one case or a default, a select is compiled to a plain operation.
			if c.line(v.Pos()) == line {
				for _, cc := range v.Body.List {
					comm(cc.(*ast.CommClause).Comm)
				}
			}
		case *ast.SendStmt:
			if act.op == model.OpSend && onLine(v) {
				add(v.Chan, act.op)
			}
		case *ast.UnaryExpr:
			if e := received(v); e != nil && act.op == model.OpReceive && c.line(v.Pos()) == line {
				add(e, act.op)
			}
		case *ast.RangeStmt:
			if act.op == model.OpReceive && c.line(v.Pos()) == line && c.maybeChan(v.X) {
				add(v.X, act.op)
			}
		case *ast.DeferStmt:
			if o, ok := call(v.Call); ok {
				deferred = append(deferred, o)
			}
		case *ast.CallExpr:
			if _, isDefer := c.parent[v].(*ast.DeferStmt); isDefer || !onLine(v) {
				break
			}
			if o, ok := call(v); ok {
				found = append(found, o)
			}
		}
	})
	if len(found) == 0 {
		found = deferred
	}
	c.found[key] = found
	return found
}

// received returns ch when e is <-ch.
func received(e ast.Expr) ast.Expr {
	if u, ok := ast.Unparen(e).(*ast.UnaryExpr); ok && u.Op == token.ARROW {
		return u.X
	}
	return nil
}

// maybeChan reports whether e is a channel or of a type from another package.
func (c *code) maybeChan(e ast.Expr) bool {
	t := c.info.Types[e].Type
	if t == nil || t == types.Typ[types.Invalid] {
		return true
	}
	_, ok := t.Underlying().(*types.Chan)
	return ok
}

// called returns what a call calls, without type arguments.
func called(c *ast.CallExpr) ast.Expr {
	switch f := ast.Unparen(c.Fun).(type) {
	case *ast.IndexExpr:
		return f.X
	case *ast.IndexListExpr:
		return f.X
	default:
		return f
	}
}

// method splits the call x.name(…).
func method(c *ast.CallExpr) (x ast.Expr, name string) {
	if s, ok := called(c).(*ast.SelectorExpr); ok {
		return s.X, s.Sel.Name
	}
	return nil, ""
}

// calls reports whether call is one of fn. For a method of a value whose type is not
// known, or an interface, the name has to do.
func (c *code) calls(call *ast.CallExpr, fn *function) bool {
	var name *ast.Ident
	switch f := called(call).(type) {
	case *ast.FuncLit:
		return f == fn.node
	case *ast.Ident:
		name = f
	case *ast.SelectorExpr:
		name = f.Sel
		if x, ok := f.X.(*ast.Ident); ok {
			if p, ok := c.info.Uses[x].(*types.PkgName); ok {
				return fn.depth == 0 && fn.recv == nil && fn.name == name.Name && p.Imported().Path() == c.packageOf(fn)
			}
		}
	default:
		return false
	}
	switch o := c.info.Uses[name].(type) {
	case *types.Func:
		if d := c.decls[o.Origin()]; d != nil {
			return d == fn.node
		}
	case *types.Var: // worker := func(…) {…}
		if values := c.values(o); len(values) == 1 && values[0] == fn.node {
			return true
		}
	}
	return fn.depth == 0 && fn.recv != nil && fn.name == name.Name
}

func (c *code) packageOf(fn *function) string {
	if d, ok := fn.node.(*ast.FuncDecl); ok && c.info.Defs[d.Name] != nil {
		return packageOf(c.info.Defs[d.Name])
	}
	return ""
}

func packageOf(v types.Object) string {
	if v.Pkg() == nil {
		return "builtin"
	}
	return v.Pkg().Path()
}
