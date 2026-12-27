package naming

import (
	"testing"

	"github.com/kenshin579/goviz/internal/model"
)

func TestLiteralDepth(t *testing.T) {
	for _, tt := range []struct {
		name, decl string
		depth      int
		ok         bool
	}{
		{"main.Run", "Run", 0, true},
		{"main.Run.func1", "Run", 1, true},
		{"main.Run.func1.2", "Run", 2, true},
		{"main.Run.func2.1.3", "Run", 3, true},
		{"main.(*Pool).Run.func1", "Run", 1, true},
		{"main.(*Pool[...]).Run.gowrap1", "Run", 0, true},
		{"main.Map[...].func1", "Map", 1, true},
		{"main.Run-range1", "Run", 0, true},
		{"main.Runner", "Run", 0, false},
		{"main.Other", "Run", 0, false},
	} {
		if depth, ok := literalDepth(tt.name, tt.decl); depth != tt.depth || ok != tt.ok {
			t.Errorf("literalDepth(%q, %q) = %d, %v, want %d, %v", tt.name, tt.decl, depth, ok, tt.depth, tt.ok)
		}
	}
}

func TestImportPath(t *testing.T) {
	for fn, want := range map[string]string{
		"main.main":                                "main",
		"example.com/app/pool.(*Pool).Run.func1":   "example.com/app/pool",
		"example.com/app/pool.Map[go.shape.int]":   "example.com/app/pool",
		"example.com/app/v2%2e1.Run":               "example.com/app/v2.1",
		"example.com/app/pool.Get[a.com/b/c.Item]": "example.com/app/pool",
	} {
		if got := importPath(fn); got != want {
			t.Errorf("importPath(%q) = %q, want %q", fn, got, want)
		}
	}
}

// Only stacks known to be the operation itself count as one.
func TestClassify(t *testing.T) {
	for _, tt := range []struct {
		name   string
		lib    []string // innermost first
		direct bool
		want   action
	}{
		{"receive", []string{"runtime.chanrecv1"}, true, receive},
		{"cond's own lock", []string{"sync.(*Mutex).Lock", "sync.(*Cond).Wait"}, true, action{op: model.OpLock, kind: model.ObjectMutex, condLock: true}},
		{"collector", []string{"runtime.gcStart", "runtime.mallocgc", "runtime.makechan"}, true, action{library: "garbage collector"}},
		{"inside a library", []string{"runtime.chanrecv1", "net/http.(*Transport).roundTrip", "net/http.(*Client).Do"}, true,
			action{op: model.OpReceive, kind: model.ObjectChannel, library: "http.(*Client).Do"}},
		{"cancel", []string{"context.(*cancelCtx).cancel", "context.WithCancel.func1"}, true, action{op: model.OpCancel, kind: model.ObjectChannel}},
		{"cancel of a parent", []string{"context.(*cancelCtx).cancel", "context.(*cancelCtx).cancel", "context.WithCancel.func1"}, true,
			action{op: model.OpCancel, kind: model.ObjectChannel, inherited: true}},
		{"end of wg.Go", []string{"sync.(*WaitGroup).Add", "sync.(*WaitGroup).Done", "sync.(*WaitGroup).Go.func1"}, false,
			action{op: model.OpDone, kind: model.ObjectWaitGroup, wgGo: true}},
		{"no stack", nil, false, action{}},
	} {
		if got := classify(tt.lib, tt.direct); got != tt.want {
			t.Errorf("%s: got %+v, want %+v", tt.name, got, tt.want)
		}
	}
}
