package parse_test

import (
	"encoding/json"
	"io"
	"path"
	"runtime"
	"runtime/trace"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/parse"
)

// waitParked returns once the goroutine running fn is blocked for reason, as
// printed in a goroutine dump ("chan receive", "select").
func waitParked(t *testing.T, fn, reason string) {
	t.Helper()
	buf := make([]byte, 1<<20)
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		for g := range strings.SplitSeq(string(buf[:runtime.Stack(buf, true)]), "\n\n") {
			head, stack, _ := strings.Cut(g, "\n")
			if strings.Contains(head, "["+reason) && strings.Contains(stack, "parse_test."+fn+"(") {
				return
			}
		}
	}
	t.Fatalf("%s never blocked on %q", fn, reason)
}

func receiver(ch <-chan int) { <-ch }

func relay(in <-chan int, done chan<- int) {
	<-in
	close(done)
}

func selector(a, b <-chan int) {
	select {
	case <-a:
	case <-b:
	}
}

func mustParse(t *testing.T, r io.Reader) *model.TraceSummary {
	t.Helper()
	sum, err := parse.Parse(r)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	return sum
}

// eventsOf returns the events of the goroutine whose start function is fn.
func eventsOf(t *testing.T, sum *model.TraceSummary, fn string) (model.Goroutine, []model.Event) {
	t.Helper()
	for _, g := range sum.Goroutines {
		if !strings.HasSuffix(g.Name, "."+fn) {
			continue
		}
		var evs []model.Event
		for _, e := range sum.Events {
			if e.GoID == g.ID {
				evs = append(evs, e)
			}
		}
		return g, evs
	}
	t.Fatalf("no goroutine %s", fn)
	return model.Goroutine{}, nil
}

// find returns the only event of the given kind.
func find(t *testing.T, evs []model.Event, kind model.EventKind) model.Event {
	t.Helper()
	var found []model.Event
	for _, e := range evs {
		if e.Kind == kind {
			found = append(found, e)
		}
	}
	if len(found) != 1 {
		t.Fatalf("want one %s event, got %d in %+v", kind, len(found), evs)
	}
	return found[0]
}

// wantSite checks that site is a line of fn in this package's test files.
func wantSite(t *testing.T, sum *model.TraceSummary, site int, fn string) {
	t.Helper()
	f := sum.Sites[site]
	if !strings.Contains(f.Func, "."+fn) || !strings.HasSuffix(path.Base(f.File), "_test.go") || f.Line == 0 {
		t.Fatalf("site %d is %+v, want a line in %s", site, f, fn)
	}
}

func TestParseEventsNameBothSidesOfAWake(t *testing.T) {
	sum := mustParse(t, genTrace(t, func() {
		ch := make(chan int)
		var wg sync.WaitGroup
		wg.Add(1)
		go func() { defer wg.Done(); wake(t, ch) }()
		receiver(ch)
		wg.Wait()
	}))
	for _, e := range sum.Events {
		if e.Kind != model.EventWake || !strings.HasSuffix(sum.Sites[e.Site].Func, ".receiver") {
			continue
		}
		if e.Reason != "chan receive" || e.By == 0 || e.By == e.GoID {
			t.Fatalf("bad wake: %+v", e)
		}
		wantSite(t, sum, e.BySite, "wake")
		if e.Proc < 0 || e.Proc >= int64(sum.Procs) {
			t.Fatalf("processor %d outside 0..%d", e.Proc, sum.Procs-1)
		}
		return
	}
	t.Fatal("no wake event for receiver")
}

// wake sends only after receiver waits, so receiver is always the one woken.
func wake(t *testing.T, ch chan<- int) {
	waitParked(t, "receiver", "chan receive")
	ch <- 1
}

func TestParseEventsCreate(t *testing.T) {
	sum := mustParse(t, genTrace(t, func() {
		ch := make(chan int)
		go receiver(ch)
		ch <- 1
	}))
	g, evs := eventsOf(t, sum, "receiver")
	create := find(t, evs, model.EventCreate)
	if g.Parent == 0 || create.By != g.Parent {
		t.Fatalf("parent %d, created by %d", g.Parent, create.By)
	}
	wantSite(t, sum, create.Site, "receiver")
	wantSite(t, sum, create.BySite, "TestParseEventsCreate")
	if evs[0].Kind != model.EventCreate {
		t.Fatalf("first event is %s, want create", evs[0].Kind)
	}
}

func TestParseEventsKeepGoroutinesFromBeforeTheTrace(t *testing.T) {
	stays, woken, done := make(chan int), make(chan int), make(chan int)
	defer close(stays)
	go receiver(stays)
	waitParked(t, "receiver", "chan receive")
	go relay(woken, done)
	waitParked(t, "relay", "chan receive")

	sum := mustParse(t, genTrace(t, func() { woken <- 1; <-done }))
	existing := map[int64]model.Event{}
	for _, e := range sum.Events {
		if e.Kind == model.EventExisting {
			existing[e.GoID] = e
			if e.Time != sum.StartTime {
				t.Fatalf("existing event is not at the start: %+v", e)
			}
		}
	}

	// One that waits through the whole trace is listed with the line it waits at.
	g, evs := eventsOf(t, sum, "receiver")
	e := find(t, evs, model.EventExisting)
	if e.State != model.StateBlocked || e.Proc != model.NoProc || g.Parent != 0 {
		t.Fatalf("bad existing event: %+v, parent %d", e, g.Parent)
	}
	wantSite(t, sum, e.Site, "receiver")

	// One that is woken during the trace has no such line in it, only the waker's.
	for _, w := range sum.Events {
		if w.Kind == model.EventWake && strings.Contains(sum.Sites[w.BySite].Func, ".TestParseEventsKeepGoroutines") {
			if e, ok := existing[w.GoID]; !ok || e.State != model.StateBlocked || w.By == 0 {
				t.Fatalf("woken goroutine: existing %+v, wake %+v", e, w)
			}
			return
		}
	}
	t.Fatal("no wake by the test")
}

// The tracer writes every goroutine's state again when a new generation starts,
// about once a second. That must not look like a new wait without a reason.
func TestParseKeepsReasonAcrossGenerations(t *testing.T) {
	fr := trace.NewFlightRecorder(trace.FlightRecorderConfig{})
	if err := fr.Start(); err != nil {
		t.Fatalf("FlightRecorder.Start: %v", err)
	}
	defer fr.Stop()
	sum := mustParse(t, genTrace(t, func() {
		ch := make(chan int)
		go receiver(ch)
		waitParked(t, "receiver", "chan receive")
		if _, err := fr.WriteTo(io.Discard); err != nil { // starts a new generation
			t.Errorf("FlightRecorder.WriteTo: %v", err)
		}
		ch <- 1
	}))

	g, evs := eventsOf(t, sum, "receiver")
	find(t, evs, model.EventBlock)
	if w := find(t, evs, model.EventWake); w.Reason != "chan receive" {
		t.Fatalf("wake reason %q, want chan receive", w.Reason)
	}
	for _, iv := range g.Intervals {
		if iv.State == model.StateBlocked && iv.BlockReason != "chan receive" {
			t.Fatalf("blocked interval lost its reason: %+v", iv)
		}
	}
	for _, e := range sum.Edges {
		if e.To == g.ID && e.Category != model.CategoryChannel {
			t.Fatalf("edge is %s, want channel", e.Category)
		}
	}
}

func TestParseSelectEdgeIsChannel(t *testing.T) {
	sum := mustParse(t, genTrace(t, func() {
		a, b := make(chan int), make(chan int)
		go selector(a, b)
		waitParked(t, "selector", "select")
		b <- 1
	}))
	g, evs := eventsOf(t, sum, "selector")
	if w := find(t, evs, model.EventWake); w.Reason != "select" {
		t.Fatalf("wake reason %q, want select", w.Reason)
	}
	for _, e := range sum.Edges {
		if e.To == g.ID {
			if e.Category != model.CategoryChannel {
				t.Fatalf("edge is %s, want channel", e.Category)
			}
			return
		}
	}
	t.Fatal("no edge to selector")
}

func TestParseEventsSleepIsWokenByNobody(t *testing.T) {
	sum := mustParse(t, genTrace(t, func() { time.Sleep(time.Millisecond) }))
	for _, e := range sum.Events {
		if e.Kind == model.EventWake && e.Reason == "sleep" && strings.Contains(sum.Sites[e.Site].Func, ".TestParseEventsSleep") {
			if e.By != 0 || e.BySite != 0 || e.ByStack != 0 {
				t.Fatalf("a timer woke it, got %+v", e)
			}
			return
		}
	}
	t.Fatal("no wake from sleep")
}

// Every view may build on either Intervals or Events, so they must tell one story.
func TestParseEventsMatchIntervals(t *testing.T) {
	for name, scenario := range map[string]func(){
		"send/recv": scenarioSendRecv, "mutex": scenarioMutexContention, "tasks": scenarioTasks,
	} {
		t.Run(name, func(t *testing.T) {
			sum := mustParse(t, genTrace(t, scenario))
			at := map[int64]int{} // next interval per goroutine
			ivs := map[int64][]model.Interval{}
			for _, g := range sum.Goroutines {
				ivs[g.ID] = g.Intervals
			}
			last := sum.StartTime
			for _, e := range sum.Events {
				if e.Time < last {
					t.Fatalf("events out of order at %+v", e)
				}
				last = e.Time
				if e.Kind == model.EventEnd {
					continue
				}
				i := at[e.GoID]
				if i >= len(ivs[e.GoID]) {
					t.Fatalf("no interval for %+v", e)
				}
				iv := ivs[e.GoID][i]
				if iv.State != e.State || iv.Start != e.Time && e.Kind != model.EventExisting {
					t.Fatalf("event %+v does not match interval %+v", e, iv)
				}
				at[e.GoID]++
			}
			for id, n := range at {
				if n != len(ivs[id]) {
					t.Fatalf("g%d has %d intervals but %d events", id, len(ivs[id]), n)
				}
			}
		})
	}
}

func TestParseEventsJSON(t *testing.T) {
	b, err := json.Marshal(mustParse(t, genTrace(t, scenarioSendRecv)))
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Procs  int              `json:"procs"`
		Events []map[string]any `json:"events"`
		Sites  []model.Frame    `json:"sites"`
		Stacks any
	}
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	if out.Procs == 0 || len(out.Events) == 0 || len(out.Sites) < 2 || out.Sites[0] != (model.Frame{}) {
		t.Fatalf("procs %d, %d events, sites %+v", out.Procs, len(out.Events), out.Sites)
	}
	if out.Stacks != nil {
		t.Fatal("full stacks must stay on the Go side")
	}
	for _, e := range out.Events {
		if _, ok := e["proc"]; !ok { // 0 is a real processor, so it may not be omitted
			t.Fatalf("event without proc: %v", e)
		}
	}
}

// A program can end without one goroutine ever waking another. The views go through every
// list that is always in the JSON, so none of them may be null.
func TestParseNothingIsNull(t *testing.T) {
	for name, scenario := range map[string]func(){"nothing": func() {}, "regions": scenarioRegionsLogs} {
		b, err := json.Marshal(mustParse(t, genTrace(t, scenario)))
		if err != nil {
			t.Fatal(err)
		}
		for _, list := range []string{"goroutines", "intervals", "edges", "events", "sites"} {
			if strings.Contains(string(b), `"`+list+`":null`) {
				t.Errorf("%s: %s is null", name, list)
			}
		}
	}
}
