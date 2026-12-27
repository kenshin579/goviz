package naming

import (
	"fmt"
	"go/ast"
	"go/token"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/kenshin579/goviz/internal/model"
)

// maxLabel is how long a label may be to be taken from the source.
const maxLabel = 24

// start is what the trace says about how a goroutine began.
type start struct {
	fn    string          // Goroutine.Name
	outer *model.Frame    // the outermost of the program's own frames seen on its stack
	at    *model.Frame    // the line of the program that started it
	depth int             // how many calls into a library that was, 0 for a go statement
	own   bool            // whether it is in a run
	alias bool            // whether its label is the one of the function it was started in
	label string          // see model.Goroutine.Label
	more  map[string]bool // for main: all the outermost functions it had
}

// label gives every goroutine a name to show, going by where it was started or what it
// was seen doing. Unlike an object's name it is no claim: the ID tells goroutines apart.
func (n *namer) label() {
	starts := n.starts()
	runs := make([][]int64, 0, len(n.sum.Runs)+1)
	for _, r := range n.sum.Runs {
		runs = append(runs, r.Goroutines)
		for _, id := range r.Goroutines {
			if s := starts[id]; s != nil {
				s.own = true
			}
		}
	}
	var rest []int64
	for _, g := range n.sum.Goroutines {
		s := starts[g.ID]
		if !s.own {
			rest = append(rest, g.ID)
		}
		n.name(g.ID, s)
	}
	index := map[int64]int{}
	for i, g := range n.sum.Goroutines {
		index[g.ID] = i
	}
	for _, ids := range append(runs, rest) {
		// Two functions must not share a label. The one that only borrowed it gives way.
		fns := map[string]string{}
		shared := map[string]bool{}
		for _, id := range ids {
			s := starts[id]
			if fn, ok := fns[s.label]; ok && fn != s.fn {
				shared[s.label] = true
			}
			fns[s.label] = s.fn
		}
		count := map[string]int{}
		for _, id := range ids {
			s := starts[id]
			if s.alias && shared[s.label] {
				s.label = lineLabel(s.at.Func, s.at.Line)
			}
			count[s.label]++
		}
		nth := map[string]int{}
		for _, id := range ids {
			g := &n.sum.Goroutines[index[id]]
			g.Label = starts[id].label
			if g.Label != "" && count[g.Label] > 1 {
				nth[g.Label]++
				g.Nth = nth[g.Label]
			}
		}
	}
}

// starts goes through the events once and collects how every goroutine began.
func (n *namer) starts() map[int64]*start {
	all := map[int64]*start{}
	for _, g := range n.sum.Goroutines {
		all[g.ID] = &start{fn: g.Name, more: map[string]bool{}}
	}
	see := func(id int64, stack int) {
		s := all[id]
		if s == nil {
			return
		}
		for i, f := range slices.Backward(n.sum.Stacks[stack]) {
			if f.Own {
				if s.outer == nil {
					s.outer = &n.sum.Stacks[stack][i]
				}
				s.more[f.Func] = true
				return
			}
		}
	}
	for _, e := range n.sum.Events {
		see(e.GoID, e.Stack)
		see(e.By, e.ByStack)
		if s := all[e.GoID]; s != nil && e.Kind == model.EventCreate {
			frames := n.sum.Stacks[e.ByStack]
			if i := slices.IndexFunc(frames, func(f model.Frame) bool { return f.Own }); i >= 0 {
				s.at, s.depth = &frames[i], i
			}
		}
	}
	return all
}

// name sets the label of s, the start of goroutine id.
func (n *namer) name(id int64, s *start) {
	switch {
	case id == 1: // the one main runs in, or all the examples of a test binary
		s.label = "main"
		if len(s.more) == 1 {
			s.label = short(s.outer.Func)
		}
	case !s.own:
		s.label = library(s.fn)
	case s.at != nil && (s.depth <= 1 || s.outer == nil):
		n.nameStarted(s)
	case s.outer != nil: // also when a library started it for reasons of its own
		n.nameSeen(s)
	}
}

// nameStarted names a goroutine after the go statement, or the call of a method like
// WaitGroup.Go, that started it.
func (n *namer) nameStarted(s *start) {
	s.label = short(s.fn)
	if s.depth > 0 || isLiteral(s.fn) {
		s.label = lineLabel(s.at.Func, s.at.Line)
	}
	in := n.code.find(*s.at)
	if in == nil {
		return
	}
	started, total := n.code.started(in, s.at.Line)
	if started == nil {
		return
	}
	if lit, ok := started.(*ast.BasicLit); ok { // t.Run("empty", …)
		if name, err := strconv.Unquote(lit.Value); err == nil && name != "" && utf8.RuneCountInString(name) <= maxLabel {
			s.label = name
		}
		return
	}
	lit, ok := started.(*ast.FuncLit)
	if !ok {
		// go f() says little when f is a variable, and the trace knows what was in it.
		known := s.depth > 0 || isLiteral(s.fn) || n.code.declOf(&ast.CallExpr{Fun: started}) != nil
		if name := n.code.text(started); known && utf8.RuneCountInString(name) <= maxLabel && !strings.Contains(name, "\n") {
			s.label = name
		}
		return
	}
	if name := n.code.forwards(lit); name != "" {
		s.label = name
	} else if decl, ok := in.node.(*ast.FuncDecl); ok && total == 1 { // may be main itself, and then gives way
		s.label, s.alias = n.code.declName(decl), true
	}
}

// nameSeen names a goroutine after the outermost function on its stack, when the program
// was not seen starting it.
func (n *namer) nameSeen(s *start) {
	s.label = short(s.outer.Func)
	if fn := n.code.find(*s.outer); fn != nil && fn.depth > 0 {
		s.label = lineLabel(s.outer.Func, fn.first)
		if name := n.code.forwards(fn.node.(*ast.FuncLit)); name != "" {
			s.label = name
		}
	}
}

// started returns what the statement on line of fn starts a goroutine for: the function,
// or the name of a subtest. It is nil if there is no such statement or more than one.
// total is how many the whole declared function has.
func (c *code) started(fn *function, line int) (expr ast.Expr, total int) {
	var found []ast.Expr
	look := func(n ast.Node, here bool) {
		var e ast.Expr
		switch v := n.(type) {
		case *ast.GoStmt:
			e = v.Call.Fun
		case *ast.CallExpr:
			_, name := method(v)
			switch {
			case (name == "Go" || name == "TryGo") && len(v.Args) == 1:
				e = v.Args[0]
			case name == "Run" && len(v.Args) == 2:
				if lit, ok := v.Args[0].(*ast.BasicLit); ok && lit.Kind == token.STRING {
					e = lit
				} else {
					return
				}
			}
		}
		if e == nil {
			return
		}
		total++
		// The line is the one of the statement, or for a call over several lines any of them.
		if here && c.line(n.Pos()) <= line && line <= c.line(n.End()) {
			found = append(found, e)
		}
	}
	fn.inspect(func(n ast.Node) { look(n, true) })
	total = 0
	ast.Inspect(fn.body, func(n ast.Node) bool { look(n, false); return true })
	if len(found) != 1 {
		return nil, total
	}
	return found[0], total
}

// forwards returns the function of the program that is all a literal calls, except for
// what it defers. It is "" if there is more to it.
func (c *code) forwards(lit *ast.FuncLit) string {
	var call *ast.CallExpr
	for _, s := range lit.Body.List {
		if _, ok := s.(*ast.DeferStmt); ok {
			continue
		}
		x, ok := s.(*ast.ExprStmt)
		if !ok || call != nil {
			return ""
		}
		if call, ok = x.X.(*ast.CallExpr); !ok {
			return ""
		}
	}
	if call == nil || c.declOf(call) == nil {
		return ""
	}
	if name := c.text(call.Fun); utf8.RuneCountInString(name) <= maxLabel {
		return name
	}
	return ""
}

// declName returns Server.Start for a method of *Server.
func (c *code) declName(d *ast.FuncDecl) string {
	if d.Recv == nil || len(d.Recv.List) != 1 {
		return d.Name.Name
	}
	recv := c.text(strip(d.Recv.List[0].Type))
	recv, _, _ = strings.Cut(recv, "[")
	return recv + "." + d.Name.Name
}

func isTest(name string) bool {
	return slices.ContainsFunc([]string{"Test", "Benchmark", "Fuzz", "Example"}, func(p string) bool { return strings.HasPrefix(name, p) })
}

// lineLabel is for a function literal in fn, which has no name: "run:17", or "func:17" in
// a test, whose name is long and in sight anyway.
func lineLabel(fn string, line int) string {
	name := short(declared(fn))
	if isTest(name) {
		name = "func"
	}
	return fmt.Sprintf("%s:%d", name, line)
}

// isLiteral reports whether a trace's name of a function is the one of a literal, or of
// what the compiler wraps around the call in a go statement.
func isLiteral(fn string) bool {
	return literal.MatchString(fn) || strings.Contains(fn, ".gowrap")
}

// declared cuts from a trace's name of a function what is about literals in it.
func declared(fn string) string {
	if i := literal.FindStringIndex(fn); i != nil {
		fn = fn[:i[0]]
	}
	fn, _, _ = strings.Cut(fn, ".gowrap")
	fn, _, _ = strings.Cut(fn, ".deferwrap")
	return fn
}

// short is a function as the program itself would write it: Pool.Run for
// "example.com/app/pool.(*Pool).Run".
func short(fn string) string {
	fn = library(fn)
	if _, name, ok := strings.Cut(fn, "."); ok {
		return name
	}
	return fn
}

// library is short with the package: http.persistConn.readLoop.
func library(fn string) string {
	fn, _, _ = strings.Cut(fn, "[")
	fn = strings.TrimSuffix(fn[strings.LastIndexByte(fn, '/')+1:], "-fm")
	return strings.NewReplacer("(*", "", ")", "").Replace(fn)
}
