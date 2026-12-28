package runs

import (
	"slices"
	"testing"

	"github.com/kenshin579/goviz/internal/model"
)

// Most of what there is to say about runs is tested on real traces in package load. These
// are the traces that are hard to come by.

func own(fn string) model.Frame { return model.Frame{Func: fn, File: "/src/a.go", Line: 1, Own: true} }
func lib(fn string) model.Frame { return model.Frame{Func: fn, File: "/go/a.go", Line: 1} }

// trace returns a trace from 100 to 200 with these events. Stack and ByStack are set by
// frames, two for every event.
func trace(goroutines []model.Goroutine, events []model.Event, frames ...[]model.Frame) *model.TraceSummary {
	sum := &model.TraceSummary{StartTime: 100, EndTime: 200, Goroutines: goroutines, Events: events, Stacks: [][]model.Frame{nil}}
	for i, f := range frames {
		e := &sum.Events[i/2]
		sum.Stacks = append(sum.Stacks, f)
		stack, site := &e.Stack, &e.Site
		if i%2 == 1 {
			stack, site = &e.ByStack, &e.BySite
		}
		*stack = len(sum.Stacks) - 1
		if slices.ContainsFunc(f, func(f model.Frame) bool { return f.Own }) {
			*site = 1
		}
	}
	return sum
}

func want(t *testing.T, sum *model.TraceSummary, runs ...model.Run) {
	t.Helper()
	Find(sum)
	if !slices.EqualFunc(sum.Runs, runs, func(a, b model.Run) bool {
		return a.Name == b.Name && a.Start == b.Start && a.End == b.End && slices.Equal(a.Goroutines, b.Goroutines)
	}) {
		t.Errorf("got %+v, want %+v", sum.Runs, runs)
	}
}

func TestEmptyTrace(t *testing.T) {
	sum := &model.TraceSummary{StartTime: 100, EndTime: 200, Stacks: [][]model.Frame{nil}}
	want(t, sum, model.Run{Start: 100, End: 200})
	if sum.Runs[0].Goroutines == nil { // null would break the views
		t.Error("goroutines are nil")
	}
}

// Without a single line of the program everything is shown, but not what the runtime does.
func TestNoCodeOfTheProgram(t *testing.T) {
	want(t, trace(
		[]model.Goroutine{{ID: 2, Name: "runtime.bgsweep"}, {ID: 7, Name: "net/http.(*conn).serve"}, {ID: 8}},
		[]model.Event{{Time: 100, Kind: model.EventExisting, GoID: 2}, {Time: 110, Kind: model.EventRun, GoID: 7}, {Time: 120, Kind: model.EventRun, GoID: 8}},
	), model.Run{Goroutines: []int64{7, 8}, Start: 100, End: 200})
}

func TestTestThatNeverReturns(t *testing.T) {
	started := []model.Frame{lib("testing.(*T).Run"), lib("testing.runTests.func1")}
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 5, Name: "testing.tRunner"}, {ID: 6, Name: "example.com/a.wait"}},
		[]model.Event{
			{Time: 110, Kind: model.EventCreate, GoID: 5, By: 1},
			{Time: 120, Kind: model.EventBlock, GoID: 5},
			{Time: 130, Kind: model.EventCreate, GoID: 6, By: 5},
			{Time: 140, Kind: model.EventBlock, GoID: 6},
		},
		[]model.Frame{lib("testing.tRunner")}, started,
		[]model.Frame{own("example.com/a.TestStuck"), lib("testing.tRunner")}, nil,
		[]model.Frame{own("example.com/a.wait")}, []model.Frame{own("example.com/a.TestStuck"), lib("testing.tRunner")},
		[]model.Frame{own("example.com/a.wait")}, nil,
	), model.Run{Name: "TestStuck", Goroutines: []int64{5, 6}, Start: 110, End: 200})
}

// A test is over with the last thing its goroutines do, not when it returns.
func TestGoroutineOutlivesItsTest(t *testing.T) {
	test := []model.Frame{own("example.com/a.TestLeak"), lib("testing.tRunner")}
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 5, Name: "testing.tRunner"}, {ID: 6, Name: "example.com/a.wait"}},
		[]model.Event{
			{Time: 110, Kind: model.EventCreate, GoID: 5, By: 1},
			{Time: 130, Kind: model.EventCreate, GoID: 6, By: 5},
			{Time: 140, Kind: model.EventEnd, GoID: 5},
			{Time: 150, Kind: model.EventBlock, GoID: 6},
		},
		[]model.Frame{lib("testing.tRunner")}, []model.Frame{lib("testing.(*T).Run")},
		[]model.Frame{own("example.com/a.wait")}, test,
	), model.Run{Name: "TestLeak", Goroutines: []int64{5, 6}, Start: 110, End: 150})
}

// The goroutine main is in may be seen after others. It comes first anyway.
func TestMainComesFirst(t *testing.T) {
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 9, Name: "main.work"}},
		[]model.Event{
			{Time: 100, Kind: model.EventExisting, GoID: 9},
			{Time: 110, Kind: model.EventBlock, GoID: 1},
			{Time: 120, Kind: model.EventBlock, GoID: 9},
			{Time: 150, Kind: model.EventBlock, GoID: 1},
			{Time: 151, Kind: model.EventBlock, GoID: 1}, // Stop waits several times
			{Time: 152, Kind: model.EventEnd, GoID: 9},
		},
		[]model.Frame{own("main.work")}, nil,
		[]model.Frame{own("main.run"), own("main.main")}, nil,
		[]model.Frame{own("main.work")}, nil,
		[]model.Frame{lib("runtime/trace.Stop"), own("main.main")}, nil,
		[]model.Frame{lib("runtime/trace.Stop"), own("main.main")}, nil,
	), model.Run{Name: "main", Goroutines: []int64{1, 9}, Start: 100, End: 149}) // without the wait in Stop
}

// What a timer calls belongs to no test. Before the first call there is nothing to see.
func TestCallbackOfATimer(t *testing.T) {
	call := []model.Frame{own("example.com/a.tick"), lib("time.goFunc")}
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 5, Name: "testing.tRunner"}, {ID: 6, Name: "time.goFunc"}, {ID: 7, Name: "time.goFunc"}},
		[]model.Event{
			{Time: 100, Kind: model.EventExisting, GoID: 1},
			{Time: 110, Kind: model.EventCreate, GoID: 5, By: 1},
			{Time: 160, Kind: model.EventCreate, GoID: 6},
			{Time: 161, Kind: model.EventBlock, GoID: 6},
			{Time: 170, Kind: model.EventCreate, GoID: 7},
			{Time: 171, Kind: model.EventBlock, GoID: 7},
			{Time: 180, Kind: model.EventEnd, GoID: 5},
		},
		nil, nil,
		[]model.Frame{lib("testing.tRunner")}, []model.Frame{lib("testing.(*T).Run")},
		nil, nil, call, nil,
		nil, nil, call, nil,
		[]model.Frame{own("example.com/a.TestLate"), lib("testing.tRunner")}, nil,
	), model.Run{Name: "TestLate", Goroutines: []int64{5}, Start: 110, End: 180},
		model.Run{Goroutines: []int64{6, 7}, Start: 160, End: 200})
}

func TestNothingBeforeStop(t *testing.T) {
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 6, Name: "time.goFunc"}},
		[]model.Event{
			{Time: 150, Kind: model.EventBlock, GoID: 1},
			{Time: 160, Kind: model.EventCreate, GoID: 6},
			{Time: 161, Kind: model.EventBlock, GoID: 6},
		},
		[]model.Frame{lib("runtime/trace.Stop"), lib("testing.(*M).after")}, nil,
		nil, nil,
		[]model.Frame{own("example.com/a.tick"), lib("time.goFunc")}, nil,
	), model.Run{Goroutines: []int64{6}, Start: 160, End: 160})
}

// trace.Start and http.Get start goroutines on a line of the program, but those are not
// the program's. What WaitGroup.Go starts is, also when it leaves no stack.
func TestGoroutinesOfALibrary(t *testing.T) {
	main := own("main.main")
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 2, Name: "runtime.traceStartReadCPU.func1"},
			{ID: 3, Name: "net/http.(*persistConn).readLoop"}, {ID: 4, Name: "sync.(*WaitGroup).Go.func1"}},
		[]model.Event{
			{Time: 100, Kind: model.EventCreate, GoID: 2, By: 1},
			{Time: 110, Kind: model.EventCreate, GoID: 3, By: 1},
			{Time: 120, Kind: model.EventCreate, GoID: 4, By: 1},
		},
		nil, []model.Frame{lib("runtime/trace.Start"), main},
		[]model.Frame{lib("net/http.(*persistConn).readLoop")}, []model.Frame{lib("net/http.(*Transport).dialConn"), main},
		[]model.Frame{lib("sync.(*WaitGroup).Go.func1")}, []model.Frame{lib("sync.(*WaitGroup).Go"), main},
	), model.Run{Name: "main", Goroutines: []int64{1, 4}, Start: 100, End: 200})
}

// Examples run one after the other in the goroutine of main.
func TestExamples(t *testing.T) {
	example := own("example.com/a.ExampleA")
	want(t, trace(
		[]model.Goroutine{{ID: 1, Name: "main.main"}, {ID: 5, Name: "example.com/a.ExampleA.func1"}},
		[]model.Event{{Time: 110, Kind: model.EventCreate, GoID: 5, By: 1}, {Time: 120, Kind: model.EventEnd, GoID: 5}},
		[]model.Frame{own("example.com/a.ExampleA.func1")}, []model.Frame{example, lib("testing.runExample")},
	), model.Run{Goroutines: []int64{5, 1}, Start: 100, End: 200})
}

func TestTestName(t *testing.T) {
	for fn, want := range map[string]string{
		"example.com/a.TestX":           "TestX",
		"example.com/a.TestX.func1.2":   "TestX",
		"example.com/a.Test_x":          "Test_x",
		"example.com/a.Test":            "Test",
		"example.com/a_test.BenchmarkX": "BenchmarkX",
		"example.com/a.FuzzX":           "FuzzX",
		"example.com/a.ExampleX":        "ExampleX",
		"example.com/a.TestMain":        "",
		"example.com/a.Testify":         "",
		"example.com/a.(*T).TestX":      "",
		"example.com/TestX.run":         "",
		"example.com/a.runTestX":        "",
		"":                              "",
	} {
		if got := testName(fn); got != want {
			t.Errorf("testName(%q) = %q, want %q", fn, got, want)
		}
	}
}
