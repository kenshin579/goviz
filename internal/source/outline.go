package source

import (
	"go/ast"
	"go/parser"
	"go/token"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
)

// outline is where the functions of a Go file are.
type outline struct{ funcs []span }

type span struct {
	name        string
	first, last int // lines
}

// newOutline returns an empty one for a file that does not parse, as nothing in it can be
// told to be where the trace says.
func newOutline(text []byte) outline {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "", text, parser.SkipObjectResolution)
	if err != nil {
		return outline{}
	}
	// Positions as the compiler counts them, also after a //line comment.
	line := func(p token.Pos) int { return fset.Position(p).Line }
	var o outline
	for _, d := range f.Decls {
		if fn, ok := d.(*ast.FuncDecl); ok {
			o.funcs = append(o.funcs, span{fn.Name.Name, line(fn.Pos()), line(fn.End())})
		}
	}
	return o
}

// match counts the lines that are in the function the trace says, and how many can be
// checked. Code outside of functions cannot.
func (o outline) match(lines []model.Frame) (good, all int) {
	for _, l := range lines {
		in := slices.ContainsFunc(o.funcs, func(f span) bool {
			_, ok := In(l.Func, f.name)
			return ok && f.first <= l.Line && l.Line <= f.last
		})
		if in {
			good++
		} else if outside(l.Func) {
			continue
		}
		all++
	}
	return good, all
}

// In reports whether fn, a function as a trace calls it, is the declared function decl
// or a literal in it. rest is what fn has after that name: ".func1.2" for
// "example.com/app/pool.(*Pool).Run.func1.2" and "Run".
func In(fn, decl string) (rest string, ok bool) {
	for i := strings.LastIndex(fn, "."+decl); i >= 0; i = strings.LastIndex(fn[:i], "."+decl) {
		rest := fn[i+1+len(decl):]
		if rest == "" || strings.ContainsAny(rest[:1], ".[-") {
			return rest, true
		}
	}
	return "", false
}

// outside reports whether fn is a literal that a package variable is set to.
func outside(fn string) bool {
	return strings.Contains(fn, ".init.") || strings.Contains(fn, ".glob.")
}
