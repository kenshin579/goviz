// Package runs splits a trace into the parts that can be looked at on their own: every
// test of a test binary, or the program as a whole. It also tells the goroutines of the
// program from those that only the runtime or a library knows about.
package runs

import (
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/kenshin579/goviz/internal/model"
)

// goroutine is what the stacks of a trace say about one goroutine.
type goroutine struct {
	id int64
	// start is the function it began with, "" if unknown.
	start string
	// outer is the outermost of the program's own functions seen on its stack.
	outer string
	own   bool
	// test is the goroutine of the test this one belongs to, 0 if none.
	test int64
	// acts is whether anything happened to it during the trace.
	acts bool
}

// Find fills in sum.Runs.
func Find(sum *model.TraceSummary) {
	all := look(sum)
	var tests, program []*goroutine // the first goroutine of every run comes first
	of := map[int64][]int64{}       // by test, 0 is the program
	busy := false
	for _, g := range all {
		if !g.own {
			continue
		}
		of[g.test] = append(of[g.test], g.id)
		switch {
		case g.test == g.id:
			tests = append(tests, g)
		case g.test == 0:
			program = append(program, g)
			busy = busy || g.acts
		}
	}

	sum.Runs = nil
	names := map[string][]int{}
	for _, t := range tests {
		name := testName(t.outer)
		names[name] = append(names[name], len(sum.Runs))
		sum.Runs = append(sum.Runs, model.Run{Name: name, Goroutines: of[t.id]})
	}
	for name, same := range names { // go test -count, or the rounds of a benchmark
		if len(same) > 1 {
			for n, i := range same {
				sum.Runs[i].Name = fmt.Sprintf("%s #%d", name, n+1)
			}
		}
	}
	// What the package of the tests started before them is only in the way, unless it does
	// something.
	if len(tests) == 0 || busy {
		run := model.Run{Goroutines: append([]int64{}, of[0]...)}
		for i, g := range program {
			if g.outer == "main.main" || strings.HasSuffix(g.outer, ".TestMain") {
				run.Name = g.outer[strings.LastIndexByte(g.outer, '.')+1:]
				run.Goroutines = slices.Insert(slices.Delete(run.Goroutines, i, i+1), 0, g.id)
				break
			}
		}
		if len(program) == 0 { // no code of the program at all: better everything than nothing
			for _, g := range all {
				if !isRuntime(g.start) {
					run.Goroutines = append(run.Goroutines, g.id)
				}
			}
		}
		sum.Runs = append(sum.Runs, run)
	}
	setTimes(sum, len(tests))
}

// look goes through the events once and lists the goroutines in the order they appear.
func look(sum *model.TraceSummary) []*goroutine {
	start := map[int64]string{}
	for _, g := range sum.Goroutines {
		start[g.ID] = g.Name
	}
	var all []*goroutine
	byID := map[int64]*goroutine{}
	get := func(id int64) *goroutine {
		g := byID[id]
		if g == nil {
			g = &goroutine{id: id, start: start[id]}
			byID[id] = g
			all = append(all, g)
		}
		return g
	}
	see := func(id int64, stack int) {
		if g := get(id); g.outer == "" {
			g.outer = outermost(sum.Stacks[stack])
			g.own = g.own || g.outer != ""
		}
	}
	// Who runs code of the program is only known once all stacks are seen, but a test
	// has to be known before what it starts.
	for _, e := range sum.Events {
		see(e.GoID, e.Stack)
		if e.By != 0 {
			see(e.By, e.ByStack)
		}
	}
	for _, e := range sum.Events {
		g := byID[e.GoID]
		g.acts = g.acts || e.Kind != model.EventExisting
		if e.Kind != model.EventCreate {
			continue
		}
		if e.By != 0 {
			g.test = byID[e.By].test
		}
		// Examples have no goroutine of their own, but may start some.
		if g.test == 0 && strings.HasPrefix(g.start, "testing.") && testName(g.outer) != "" {
			g.test = g.id
		}
		g.own = g.own || startsFunc(sum.Stacks[e.ByStack])
	}
	return all
}

// outermost returns the outermost of the program's own functions on a stack.
func outermost(frames []model.Frame) string {
	for _, f := range slices.Backward(frames) {
		if f.Own {
			return f.Func
		}
	}
	return ""
}

// startsFunc reports whether the program started a goroutine for a function of its own
// with a method like WaitGroup.Go. That function may leave no stack in the trace.
func startsFunc(frames []model.Frame) bool {
	if len(frames) < 2 || !frames[1].Own {
		return false
	}
	name := frames[0].Func[strings.LastIndexByte(frames[0].Func, '.')+1:]
	return name == "Go" || name == "TryGo"
}

func isRuntime(fn string) bool {
	return strings.HasPrefix(fn, "runtime.") || strings.HasPrefix(fn, "runtime/")
}

// testName returns the name of the test that fn, as a trace calls it, is or is in. It is
// "" for any other function.
func testName(fn string) string {
	_, name, _ := strings.Cut(fn[strings.LastIndexByte(fn, '/')+1:], ".")
	name, _, _ = strings.Cut(name, ".")
	for _, prefix := range []string{"Test", "Benchmark", "Fuzz", "Example"} {
		// Like the go command: TestX and Test, but not Testify.
		if rest, ok := strings.CutPrefix(name, prefix); ok && name != "TestMain" {
			if r, _ := utf8.DecodeRuneInString(rest); rest == "" || !unicode.IsLower(r) {
				return name
			}
		}
	}
	return ""
}

// setTimes sets when the runs start and end. All of them begin with their first goroutine,
// or with the trace when that was there before. The first tests of them are tests, which
// also end with their goroutines. A program does so with the trace.
func setTimes(sum *model.TraceSummary, tests int) {
	in := map[int64]*model.Run{}
	first := map[int64]*model.Run{} // by the goroutine it began with
	for i := range sum.Runs {
		run := &sum.Runs[i]
		run.Start, run.End = sum.StartTime, sum.EndTime
		if len(run.Goroutines) > 0 {
			first[run.Goroutines[0]] = run
		}
		if i < tests {
			for _, id := range run.Goroutines {
				in[id] = run
			}
		}
	}
	stopped := false
	ended := map[*model.Run]model.Time{} // when the last thing happened, if the test returned
	returned := map[*model.Run]bool{}
	for _, e := range sum.Events {
		if run := first[e.GoID]; run != nil && e.Kind == model.EventCreate && !slices.Contains(run.Goroutines, e.By) {
			run.Start = e.Time
		}
		if run := in[e.GoID]; run != nil {
			ended[run] = e.Time
			if e.GoID == run.Goroutines[0] {
				returned[run] = e.Kind == model.EventEnd
			}
		}
		// The program stops the trace itself, and nothing from there on is about it. With
		// this wait in it, the run would seem to end with a goroutine that is stuck.
		if !stopped && tests < len(sum.Runs) && e.Kind == model.EventBlock && stopsTrace(sum.Stacks[e.Stack]) {
			stopped = true
			sum.Runs[tests].End = e.Time - 1
		}
	}
	for run, end := range ended {
		if returned[run] {
			run.End = end
		}
	}
	for i := range sum.Runs { // it may have begun when the trace was already being stopped
		run := &sum.Runs[i]
		run.End = max(run.End, run.Start)
	}
}

func stopsTrace(frames []model.Frame) bool {
	return slices.ContainsFunc(frames, func(f model.Frame) bool { return f.Func == "runtime/trace.Stop" })
}
