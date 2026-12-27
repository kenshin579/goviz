package naming

import (
	"cmp"
	"go/ast"
	"go/token"
	"go/types"
	"slices"
	"strings"
)

// moment is a goroutine at some point, with the innermost of its frames first.
type moment struct {
	g      int64
	frames []frame
}

// birth is where a goroutine was started.
type birth struct {
	moment
	site int // Event.BySite
}

// ref is a name for an object, as seen from one place. Two refs with the same id are
// the same object for sure. Different ids may still be the same object: seeing one
// goroutine wake another through them tells.
type ref struct {
	id refID
	// level is how many calls the function that owns the name is away from main, over
	// all goroutines in between, plus far if that is not known. The outermost name is
	// the one to show.
	level int
	// source is where a channel comes from, as far as it says who can send on it.
	source source
}

// far is the level of a goroutine from before the trace that is not main. One that a
// library started, such as for time.AfterFunc or an HTTP request, is twice as far.
const far = 1000

// outermost returns the level of the outermost frame of m.
func (n *namer) outermost(m moment) int {
	if level, ok := n.level[m.g]; ok {
		return level
	}
	if m.frames[len(m.frames)-1].name == "main.main" {
		return 0
	}
	return far
}

type source int

const (
	unknownSource source = iota
	timerSource          // time.After, a ticker: the runtime sends, not a goroutine
	otherSource          // make, a context: only goroutines send or close
)

type refID struct {
	name  string
	scope string // package path of a package variable, or what static found
	// For a variable of a function: the goroutine and call it belongs to, and how many
	// times it had been assigned.
	g       int64
	fn      *function
	call    int
	version int
	// nth is set for a name that may stand for something else at every use.
	nth int
}

func strip(e ast.Expr) ast.Expr {
	for {
		switch v := e.(type) {
		case *ast.ParenExpr:
			e = v.X
		case *ast.StarExpr:
			e = v.X
		case *ast.UnaryExpr:
			if v.Op != token.AND {
				return e
			}
			e = v.X
		default:
			return e
		}
	}
}

// path splits an expression into the variable it starts from and the rest: s.jobs is
// s and ".jobs", ctx.Done() is ctx and ".Done()". ok is false for anything that can be
// a different object every time, like chans[i] or a call. rest is then all of it.
func (c *code) path(e ast.Expr) (root *ast.Ident, rest string, ok bool) {
	switch v := strip(e).(type) {
	case *ast.Ident:
		return v, "", true
	case *ast.SelectorExpr:
		root, rest, ok := c.path(v.X)
		return root, rest + "." + v.Sel.Name, ok
	case *ast.CallExpr:
		s, isMethod := v.Fun.(*ast.SelectorExpr)
		if !isMethod || len(v.Args) > 0 {
			break
		}
		field := c.getter(s.Sel)
		if field == "" && s.Sel.Name == "Done" { // by convention always the same channel
			field = ".Done()"
		}
		if field != "" {
			root, rest, ok := c.path(s.X)
			return root, rest + field, ok
		}
	}
	return nil, c.text(e), false
}

// getter returns ".jobs" when the method called name does nothing but return s.jobs.
func (c *code) getter(name *ast.Ident) string {
	f, ok := c.info.Uses[name].(*types.Func)
	if !ok {
		return ""
	}
	field, seen := c.getters[f.Origin()]
	if seen {
		return field
	}
	c.getters[f.Origin()] = "" // in case it calls itself
	d := c.decls[f.Origin()]
	if d == nil || d.Recv == nil || len(d.Body.List) != 1 {
		return ""
	}
	if r, ok := d.Body.List[0].(*ast.ReturnStmt); ok && len(r.Results) == 1 {
		if root, rest, ok := c.path(r.Results[0]); ok && rest != "" && within(d.Recv, c.pos(root)) {
			field = rest
		}
	}
	c.getters[f.Origin()] = field
	return field
}

// pos returns where the variable id stands for is declared.
func (c *code) pos(id *ast.Ident) token.Pos {
	if v := c.object(id); v != nil {
		return v.Pos()
	}
	return token.NoPos
}

// source tells what can send on the channel e, given its root and path.
func (c *code) source(e ast.Expr, root *ast.Ident, path string) source {
	switch {
	case strings.HasSuffix(path, ".C"): // of a time.Timer or time.Ticker
		return timerSource
	case strings.HasSuffix(path, ".Done()"):
		return otherSource
	case root == nil:
		return c.madeBy(e)
	case path != "":
		return unknownSource
	}
	values := c.values(c.object(root))
	if len(values) == 0 {
		return unknownSource
	}
	first := c.madeBy(values[0])
	if slices.ContainsFunc(values, func(e ast.Expr) bool { return c.madeBy(e) != first }) {
		return unknownSource
	}
	return first
}

func (c *code) madeBy(e ast.Expr) source {
	call, ok := e.(*ast.CallExpr)
	if !ok {
		return unknownSource
	}
	switch c.text(call.Fun) {
	case "make":
		return otherSource
	case "time.After", "time.Tick":
		return timerSource
	}
	return unknownSource
}

type argument struct {
	caller *function
	line   int
	callee *function
	v      types.Object
}

// argument returns what the call of callee at line of caller passes for v, a parameter
// or the receiver of callee. It is nil when there is no such call or more than one.
func (c *code) argument(caller *function, line int, callee *function, v types.Object) ast.Expr {
	key := argument{caller, line, callee, v}
	arg, ok := c.args[key]
	if ok {
		return arg
	}
	recv, at, n := callee.hasRecv(v), -1, 0
	for _, f := range callee.typ.Params.List {
		for _, id := range f.Names {
			if c.info.Defs[id] == v {
				at = n
			}
			n++
		}
	}
	var calls []*ast.CallExpr
	var bound []ast.Expr // s in f(s.run), which passes the method on without calling it
	lines := func(n ast.Node) int { return c.line(n.End()) - c.line(n.Pos()) }
	caller.inspect(func(n ast.Node) {
		if c.line(n.Pos()) > line || c.line(n.End()) < line {
			return
		}
		switch e := n.(type) {
		case *ast.CallExpr:
			if c.calls(e, callee) {
				calls = append(calls, e)
			}
		case *ast.SelectorExpr:
			if p, isCall := c.parent[e].(*ast.CallExpr); recv && e.Sel.Name == callee.name && !(isCall && p.Fun == e) {
				bound = append(bound, e.X)
			}
		}
	})
	if len(calls) > 1 { // the frame's line is in the innermost of nested calls
		slices.SortStableFunc(calls, func(a, b *ast.CallExpr) int { return cmp.Compare(lines(a), lines(b)) })
		if lines(calls[0]) < lines(calls[1]) {
			calls = calls[:1]
		}
	}
	switch {
	case len(calls) == 1 && recv:
		arg, _ = method(calls[0])
	case len(calls) == 1 && 0 <= at && at < len(calls[0].Args):
		arg = calls[0].Args[at]
	case len(calls) == 0 && len(bound) == 1:
		arg = bound[0]
	}
	c.args[key] = arg
	return arg
}

// resolve follows expression e plus tail, used in frame d of m, to the variable that
// owns the object: from parameters to the caller's arguments, and from a goroutine to
// where it was started.
func (n *namer) resolve(m moment, d int, e ast.Expr, tail string) ref {
	r := n.follow(m, d, e, tail)
	if n.running && r.id.nth == 0 {
		if o := n.code.static(m.frames[d].fn, e, tail, 0); o.key != "" {
			return ref{id: refID{name: o.name, scope: o.key}, level: -1, source: r.source}
		}
	}
	return r
}

func (n *namer) follow(m moment, d int, e ast.Expr, tail string) ref {
	// The body of a range over a function is a function of its own to the runtime, but
	// not in the source. Its variables belong to the frame of the function around it.
	if strings.Contains(m.frames[d].name, "-range") {
		for i := d + 1; i < len(m.frames); i++ {
			if f := m.frames[i]; f.fn == m.frames[d].fn && !strings.Contains(f.name, "-range") {
				d = i
				break
			}
		}
	}
	f := m.frames[d]
	level := n.outermost(m) + len(m.frames) - 1 - d
	root, path, ok := n.code.path(e)
	path += tail
	src := n.code.source(e, root, path)
	here := func(name string, version int) ref {
		return ref{id: refID{name: name, g: m.g, fn: f.fn, call: f.call, version: version}, level: level, source: src}
	}
	once := func(name string) ref {
		n.nth++
		return ref{id: refID{name: name, nth: n.nth}, level: level, source: src}
	}

	if !ok {
		// A range statement evaluates what it ranges over only once.
		if r, ok := n.code.parent[e].(*ast.RangeStmt); ok && r.X == e {
			if _, loop := n.code.home(r); !loop {
				return here(path, int(r.Pos()))
			}
		}
		return once(path)
	}
	name := root.Name + path
	v := n.code.object(root)
	if v == nil {
		return here(name, 0)
	}
	if p, ok := v.(*types.PkgName); ok {
		return ref{id: refID{name: strings.TrimPrefix(path, "."), scope: p.Imported().Path()}, source: src}
	}
	if v.Pkg() == nil || v.Parent() == v.Pkg().Scope() {
		return ref{id: refID{name: name, scope: packageOf(v)}, source: src}
	}

	if f.fn.contains(v) {
		version, ok := n.code.version(f.fn, v, root)
		if !ok {
			return once(name)
		}
		if version > 0 || !f.fn.hasParam(v) {
			return here(name, version)
		}
		if d+1 < len(m.frames) {
			if caller := m.frames[d+1]; caller.fn != nil {
				if arg := n.code.argument(caller.fn, caller.line, f.fn, v); arg != nil {
					return n.resolve(m, d+1, arg, path)
				}
			}
		} else if b, ok := n.born[m.g]; ok && b.frames[0].fn != nil {
			if arg := n.code.argument(b.frames[0].fn, b.frames[0].line, f.fn, v); arg != nil {
				if r := n.resolve(b.moment, 0, arg, path); r.id.nth == 0 {
					return r
				}
			}
		}
		return here(name, 0)
	}

	// A variable of the function around this one: called right away, or by the
	// goroutine that started this one.
	for i := d + 1; i < len(m.frames); i++ {
		if fn := m.frames[i].fn; fn != nil && fn.contains(v) {
			return n.resolve(m, i, e, tail)
		}
	}
	if b, ok := n.born[m.g]; ok {
		for i, at := range b.frames {
			if at.fn == nil || !at.fn.contains(v) {
				continue
			}
			if r := n.resolve(b.moment, i, e, tail); r.id.nth == 0 {
				return r
			}
			break
		}
	}
	return here(name, 0)
}

type callKey struct {
	g  int64
	fn string
}

// enter compares the frames of g with its last ones and gives each a call number: the
// same one as before if the goroutine cannot have returned from that call since.
// repeats is set for what can leave several events at the same line of one call: a close
// wakes everyone who waits, and Lock can wait more than once.
func (n *namer) enter(g int64, frames []frame, repeats bool) moment {
	last, same := n.last[g], true
	for i := range frames { // outermost first
		at, prev := len(frames)-1-i, len(last)-1-i
		f := &frames[at]
		if same && prev >= 0 && last[prev].name == f.name {
			was := last[prev].line
			deeper := at > 0 && prev > 0 // was and is in a call from here
			if f.line > was || n.code.sameLoop(f.fn, was, f.line) || f.line == was && (deeper || repeats) {
				f.call = last[prev].call
				same = f.line == was // a call from another line is a new one
				continue
			}
		}
		same = false
		k := callKey{g, f.name}
		n.calls[k]++
		f.call = n.calls[k]
	}
	n.last[g] = frames
	return moment{g, frames}
}
