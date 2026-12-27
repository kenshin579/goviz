package naming

import (
	"cmp"
	"go/ast"
	"go/token"
	"go/types"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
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
	// like is id without what is not certain about it. Two refs with the same like may
	// be the same object even if their ids differ.
	like refID
	// own is whether the variable got a new object of its own, so that no other variable
	// had it first.
	own bool
	// level is how many calls the function that owns the name is away from main, over
	// all goroutines in between, plus far if that is not known. The outermost name is
	// the one to show.
	level int
	// source is where a channel comes from, as far as it says who can send on it.
	source channelSource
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

type channelSource int

const (
	unknownSource channelSource = iota
	timerSource                 // time.After, a ticker: the runtime sends, not a goroutine
	otherSource                 // make, a context: only goroutines send or close
)

type refID struct {
	name  string
	kind  model.ObjectKind // as s.Lock() and s.Wait() can be about different parts of s
	scope string           // package path of a package variable, or what static found
	// For a variable of a function: where it is declared, the goroutine and call it
	// belongs to, and how many times it had been assigned.
	at      token.Pos
	g       int64
	fn      *function
	call    int
	version int
	// nth is set for a name that may stand for something else at every use.
	nth int
}

// anyVersion is the version in ref.like when it is not known.
const anyVersion = -1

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
		if c.reset(v) {
			return nil, c.text(v), false
		}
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
	return nil, c.text(strip(e)), false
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
func (c *code) source(e ast.Expr, root *ast.Ident, path string) channelSource {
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

func (c *code) madeBy(e ast.Expr) channelSource {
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
	calls := c.callsAt(caller, line, callee)
	for _, f := range callee.typ.Params.List {
		for _, id := range f.Names {
			if c.info.Defs[id] == v {
				at = n
			}
			n++
		}
	}
	var bound []ast.Expr // s in f(s.run), which passes the method on without calling it
	caller.inspect(func(n ast.Node) {
		if e, ok := n.(*ast.SelectorExpr); ok && recv && e.Sel.Name == callee.name && c.line(e.Pos()) <= line && line <= c.line(e.End()) {
			if p, isCall := c.parent[e].(*ast.CallExpr); !(isCall && p.Fun == e) {
				bound = append(bound, e.X)
			}
		}
	})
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

// callsAt returns the calls of callee at line of caller. More than one is possible, as in
// f(a) + f(b).
func (c *code) callsAt(caller *function, line int, callee *function) []*ast.CallExpr {
	var calls []*ast.CallExpr
	caller.inspect(func(n ast.Node) {
		if e, ok := n.(*ast.CallExpr); ok && c.line(e.Pos()) <= line && line <= c.line(e.End()) && c.calls(e, callee) {
			calls = append(calls, e)
		}
	})
	if len(calls) > 1 { // the frame's line is in the innermost of nested calls
		lines := func(n ast.Node) int { return c.line(n.End()) - c.line(n.Pos()) }
		slices.SortStableFunc(calls, func(a, b *ast.CallExpr) int { return cmp.Compare(lines(a), lines(b)) })
		if lines(calls[0]) < lines(calls[1]) {
			calls = calls[:1]
		}
	}
	return calls
}

// resolve follows expression e plus tail, used in frame d of m, to the variable that
// owns the object: from parameters to the caller's arguments, and from a goroutine to
// where it was started.
func (n *namer) resolve(m moment, d int, e ast.Expr, tail string) ref {
	r := n.follow(m, d, e, tail)
	if n.running && r.id.nth == 0 {
		if o := n.code.static(m.frames[d].fn, e, tail, 0); o.key != "" {
			id := refID{name: o.name, scope: o.key}
			return ref{id: id, like: id, own: o.own, level: -1, source: r.source}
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
	at := token.NoPos
	here := func(name string, version int, own bool) ref {
		id := refID{name: name, at: at, g: m.g, fn: f.fn, call: f.call, version: version}
		like := id
		like.call = f.era
		return ref{id: id, like: like, own: own, level: level, source: src}
	}
	once := func(name string, own bool) ref {
		n.nth++
		r := here(name, anyVersion, own)
		r.id.nth = n.nth
		return r
	}
	global := func(v types.Object, name, scope string) ref {
		id := refID{name: name, scope: scope}
		return ref{id: id, like: id, own: v != nil && n.code.own(v, path), source: src}
	}

	if !ok {
		// A range statement evaluates what it ranges over only once.
		if r, ok := n.code.parent[e].(*ast.RangeStmt); ok && r.X == e {
			if _, loop := n.code.home(r); !loop {
				return here(path, int(r.Pos()), false)
			}
		}
		return once(path, false)
	}
	name := root.Name + path
	v := n.code.object(root)
	if v == nil {
		return here(name, 0, false)
	}
	if p, ok := v.(*types.PkgName); ok {
		name = strings.TrimPrefix(path, ".")
		first, rest, _ := strings.Cut(name, ".")
		if v = n.code.global(p.Imported().Path(), first); v != nil {
			path = strings.TrimSuffix("."+rest, ".")
		}
		if v != nil && n.code.changes(v) {
			return once(name, false)
		}
		return global(v, name, p.Imported().Path())
	}
	if v.Pkg() == nil || v.Parent() == v.Pkg().Scope() {
		if n.code.changes(v) {
			return once(name, false)
		}
		return global(v, name, packageOf(v))
	}

	at = v.Pos()
	if f.fn.contains(v) {
		if arg, rest := n.code.field(v, path); arg != nil { // w.jobs of w := &worker{jobs: jobs}
			if r := n.resolve(m, d, arg, rest); r.id.nth == 0 {
				return r
			}
		}
		version, ok := n.code.version(f.fn, v, root)
		if !ok {
			return once(name, n.code.own(v, path))
		}
		if version > 0 || !f.fn.hasParam(v) {
			r := here(name, version, n.code.own(v, path))
			if n.code.optional(v, root) {
				r.like.version = anyVersion
			}
			return r
		}
		if n.code.copied(v, path) {
			return here(name, 0, true)
		}
		from, i := m, d+1
		if b, ok := n.born[m.g]; ok && i == len(m.frames) {
			from, i = b.moment, 0
		}
		if i == len(from.frames) || from.frames[i].fn == nil {
			return here(name, 0, false)
		}
		arg := n.code.argument(from.frames[i].fn, from.frames[i].line, f.fn, v)
		if arg == nil {
			return here(name, 0, false)
		}
		given := path
		if f.fn.hasRecv(v) {
			given = n.code.embedded(arg, f.fn, path)
		}
		if value, rest := n.code.fieldIn(arg, given); value != nil { // run(options{stop: stop})
			arg, given = value, rest
		} else if _, ok := strip(arg).(*ast.CompositeLit); ok {
			return here(name, 0, n.code.makes(arg, given))
		}
		r := n.resolve(from, i, arg, given)
		if r.id.nth > 0 { // chans[i] can be another one next time, but not in this call
			r.id = here(r.id.name, 0, false).id
		}
		return r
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
			// The goroutine has one of the variables of a loop for good, but shares one
			// that is assigned again.
			if r := n.resolve(b.moment, i, e, tail); r.id.nth == 0 || len(n.code.assigns[v]) > 0 {
				return r
			}
			break
		}
	}
	return here(name, 0, false)
}

type callKey struct {
	g  int64
	fn string
}

// enter compares the frames of g with its last ones to find out which of its calls are
// still the same, and numbers them. repeats is set for what can leave several events at
// the same line of one call: a close wakes everyone who waits, and Lock can wait more
// than once.
func (n *namer) enter(g int64, stack int, frames []frame, repeats bool) moment {
	if len(frames) == 0 {
		if stack != 0 { // back in a library that called all of them
			delete(n.last, g)
			delete(n.halted, g)
		}
		return moment{g: g}
	}
	defer delete(n.halted, g)
	last := n.last[g]
	shift := len(last) - len(frames) // both end with the outermost frame

	// The innermost frame that is in the same call for sure. Those around it are too.
	proven := len(frames)
	for at := len(frames) - 1; at >= 0 && at+shift >= 0 && last[at+shift].name == frames[at].name; at-- {
		was := last[at+shift].line
		if fn, line := frames[at].fn, frames[at].line; n.code.prove(proof{fn: fn, was: was, line: line}, func() bool { return n.code.stays(fn, was, line) }) {
			proven = at
		}
		if was != frames[at].line {
			break
		}
	}

	same, sure := true, true // the calls around the frame: may be the same, are the same
	for at := len(frames) - 1; at >= 0; at-- {
		f, prev := &frames[at], at+shift
		if same && prev >= 0 && last[prev].name == f.name {
			was := last[prev]
			if at >= proven || sure && n.calledOnce(frames, at) {
				f.call, f.era = was.call, was.era
				same = f.line == was.line // a call from another line is a new one
				continue
			}
			inside := at > 0 || prev > 0 // is or was in a call from this line
			if f.line > was.line || n.code.sameLoop(f.fn, was.line, f.line) || f.line < was.line && n.code.sameExpr(f.fn, was.line, f.line) || f.line == was.line && (inside || repeats || n.halted[g]) {
				f.call, f.era = n.newCall(g, f.name), was.era
				same, sure = f.line == was.line, false
				continue
			}
		}
		same = false
		f.call = n.newCall(g, f.name)
		f.era = f.call
	}
	n.last[g] = frames
	return moment{g, frames}
}

func (n *namer) newCall(g int64, fn string) int {
	k := callKey{g, fn}
	n.calls[k]++
	return n.calls[k]
}

// calledOnce reports whether the function of frames[at] cannot be called a second time
// while the frames around it stay where they are.
func (n *namer) calledOnce(frames []frame, at int) bool {
	switch {
	case frames[at].via:
		return false
	case at == len(frames)-1:
		return true // the goroutine's own function
	}
	caller, callee := frames[at+1], frames[at].fn
	if caller.fn == nil || callee == nil {
		return false
	}
	return n.code.prove(proof{fn: caller.fn, line: caller.line, callee: callee}, func() bool {
		return n.code.shows(caller.fn, caller.line) && n.code.onlyCall(caller.fn, caller.line, callee)
	})
}

// onlyCall reports whether line of caller, run once, calls callee once.
func (c *code) onlyCall(caller *function, line int, callee *function) bool {
	if n := len(c.callsAt(caller, line, callee)); n > 0 {
		return n == 1
	}
	values, deferred, loop := 0, 0, false
	caller.inspect(func(n ast.Node) {
		switch e := n.(type) {
		case *ast.CallExpr: // f() with f a parameter: it can be anything
			if id, ok := called(e).(*ast.Ident); ok && c.line(e.Pos()) <= line && line <= c.line(e.End()) {
				if v, ok := c.object(id).(*types.Var); ok && v != nil {
					values++
				}
			}
		case *ast.DeferStmt: // runs at the line where caller returns
			if c.calls(e.Call, callee) {
				_, in := c.home(e)
				deferred, loop = deferred+1, loop || in
			}
		}
	})
	if deferred > 0 {
		return deferred == 1 && !loop
	}
	return values == 1
}
