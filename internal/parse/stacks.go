package parse

import (
	"path"
	"strings"

	exptrace "golang.org/x/exp/trace"

	"github.com/kenshin579/goviz/internal/model"
)

// stackTable keeps each distinct stack of the trace once. Index 0 is "no stack".
type stackTable struct {
	ids    map[exptrace.Stack]int
	stacks [][]model.Frame
}

func newStackTable() *stackTable {
	return &stackTable{ids: map[exptrace.Stack]int{}, stacks: [][]model.Frame{nil}}
}

// id returns the index of s, adding it on first sight.
func (t *stackTable) id(s exptrace.Stack) int {
	if id, ok := t.ids[s]; ok {
		return id
	}
	var frames []model.Frame
	for f := range s.Frames() {
		frames = append(frames, model.Frame{Func: f.Func, File: f.File, Line: int(f.Line)})
	}
	id := 0
	if len(frames) > 0 {
		id = len(t.stacks)
		t.stacks = append(t.stacks, frames)
	}
	t.ids[s] = id
	return id
}

// idBy is id for the stack of goroutine by, or 0 when there is no such goroutine.
func (t *stackTable) idBy(by int64, s exptrace.Stack) int {
	if by == 0 {
		return 0
	}
	return t.id(s)
}

// sites marks the frames of the traced program's own code and finds the innermost
// one in every stack.
// siteOf maps a stack index to an index in sites, 0 when the stack has no such line.
func (t *stackTable) sites() (sites []model.Frame, siteOf []int) {
	std, known := stdRoot(t.stacks)
	sites = []model.Frame{{}}
	siteOf = make([]int, len(t.stacks))
	ids := map[model.Frame]int{}
	for i, frames := range t.stacks {
		for j, f := range frames {
			frames[j].Own = isOwn(f, std, known)
		}
		for _, f := range frames {
			if !f.Own {
				continue
			}
			id, ok := ids[f]
			if !ok {
				id = len(sites)
				ids[f] = id
				sites = append(sites, f)
			}
			siteOf[i] = id
			break
		}
	}
	return sites, siteOf
}

// stdRoot returns the directory of the standard library the program was built
// with, taken from a frame of package runtime. It is "" with known set when the
// program was built with -trimpath, which leaves paths like "runtime/proc.go".
func stdRoot(stacks [][]model.Frame) (root string, known bool) {
	for _, frames := range stacks {
		for _, f := range frames {
			dir := path.Dir(f.File)
			if strings.HasPrefix(f.Func, "runtime.") && path.Base(dir) == "runtime" {
				return strings.TrimSuffix(dir, "runtime"), true
			}
		}
	}
	return "", false
}

// isOwn reports whether f is in the traced program's own code, not in the standard
// library, a dependency or generated glue.
func isOwn(f model.Frame, std string, known bool) bool {
	base := path.Base(f.File)
	switch {
	case f.File == "", f.File[0] == '<', base == "_testmain.go", strings.HasPrefix(base, "_cgo_"):
		return false
	case strings.Contains(f.File, "@v"), strings.Contains(f.File, "/vendor/"): // module cache, vendored
		return false
	case !known:
		return true
	case std != "":
		return !strings.HasPrefix(f.File, std)
	}
	// Built with -trimpath: files start with their import path. Like the go command,
	// take a first element without a dot for the standard library.
	first, _, _ := strings.Cut(f.File, "/")
	return strings.Contains(first, ".") || strings.HasPrefix(f.Func, "main.")
}
