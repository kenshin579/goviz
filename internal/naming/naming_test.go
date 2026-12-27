package naming_test

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"runtime/debug"
	"runtime/trace"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/naming"
	"github.com/kenshin579/goviz/internal/parse"
)

// here reads the source of these tests, also when they are built with -trimpath.
func here(string) map[string][]byte {
	dir, _ := os.Getwd()
	return naming.Disk(dir)
}

// record traces f and names what it waits for.
func record(t *testing.T, f func()) *model.TraceSummary {
	t.Helper()
	sum := recordOnly(t, f)
	naming.Name(sum, here)
	return sum
}

func recordOnly(t *testing.T, f func()) *model.TraceSummary {
	t.Helper()
	// Without the collector no address is used twice, and nobody has to wait for it.
	defer debug.SetGCPercent(debug.SetGCPercent(-1))
	var buf bytes.Buffer
	if err := trace.Start(&buf); err != nil {
		t.Fatalf("trace.Start: %v", err)
	}
	// In a goroutine of its own f is surely called only once. Otherwise much would stay
	// open that has to be right here.
	var wg sync.WaitGroup
	wg.Go(f)
	wg.Wait()
	trace.Stop()
	sum, err := parse.Parse(&buf)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	return sum
}

// recordWaits is record for an f that waits n times in function fn. It tries again when
// that did not happen: on a busy machine the other side may be done before the wait.
func recordWaits(t *testing.T, fn string, n int, f func()) (*model.TraceSummary, []model.Event) {
	t.Helper()
	for range 20 {
		sum := record(t, f)
		if evs := woken(sum, fn); len(evs) == n {
			return sum, evs
		}
	}
	t.Fatalf("%s did not wait %d times", fn, n)
	return nil, nil
}

// note leaves in the trace what the goroutine is about to use, as the real thing and
// by the end of the name it should get.
func note(name string, x any) {
	trace.Log(context.Background(), name, fmt.Sprintf("%p", x))
}

// bare returns the name of an object without its number.
func bare(o model.SyncObject) string {
	name, _, _ := strings.Cut(o.Name, " #")
	return name
}

// Whatever a goroutine waits for after a note must be that very thing: another object for
// another address, the same one for the same address, and called what it should be. Where
// the source does not tell, the same address may have two objects, but not with numbers:
// those would say that they are different.
func TestNamesMatchAddresses(t *testing.T) {
	for _, tt := range []struct {
		name string
		f    func()
		open bool // the source does not tell
	}{
		{name: "pool", f: scenarioPool},
		{name: "replies", f: scenarioReplies},
		{name: "inner names", f: scenarioInnerNames},
		{name: "range once", f: scenarioRangeOnce},
		{name: "assigned again", f: scenarioAssignedAgain},
		{name: "fields", f: scenarioFields},
		{name: "deferred", f: scenarioDeferred},
		{name: "generic", f: scenarioGeneric},
		{name: "contexts", f: scenarioContexts},
		{name: "range over func", f: scenarioRangeFunc},
		{name: "field assigned again", f: scenarioFieldAssignedAgain, open: true},
		{name: "called again", f: scenarioCalledAgain},
		{name: "shadowed", f: scenarioShadowed},
		{name: "replaced", f: scenarioReplaced},
		{name: "changed outside", f: scenarioChangedOutside},
		{name: "package variable", f: scenarioPackageVariable},
		{name: "stays", f: scenarioStays},
		{name: "quiet loops", f: scenarioQuietLoops},
		{name: "goto", f: scenarioGoto},
		{name: "returns early", f: scenarioReturnsEarly},
		{name: "callback", f: scenarioCallback},
		{name: "embedded", f: scenarioEmbedded},
		{name: "same line", f: scenarioSameLine, open: true},
		{name: "made for the call", f: scenarioMadeForTheCall},
		{name: "maybe assigned", f: scenarioMaybeAssigned, open: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			checked := 0
			for range 5 { // goroutines meet differently every time
				checked += checkNotes(t, record(t, tt.f), tt.open)
			}
			if checked == 0 {
				t.Fatal("nothing had to wait")
			}
		})
	}
}

func checkNotes(t *testing.T, sum *model.TraceSummary, open bool) (checked int) {
	t.Helper()
	notes := map[int64][]model.Log{}
	for _, l := range sum.Logs {
		notes[l.GoID] = append(notes[l.GoID], l)
	}
	objects, addresses := map[string]int{}, map[int]string{}
	for _, e := range sum.Events {
		if e.Kind != model.EventBlock || e.Site == 0 || e.Op == model.OpSleep || sum.Objects[e.Object].Kind == model.ObjectLibrary {
			continue
		}
		var last model.Log
		for _, l := range notes[e.GoID] {
			if l.Time <= e.Time {
				last = l
			}
		}
		if last.Category == "" {
			continue
		}
		at, o := sum.Sites[e.Site], sum.Objects[e.Object]
		if name := bare(o); name != last.Category && !strings.HasSuffix(name, "."+last.Category) || strings.Contains(name, "{") {
			t.Errorf("line %d waits for %q, got %+v", at.Line, last.Category, o)
		}
		if other, ok := objects[last.Message]; ok && other != e.Object && (!open || sum.Objects[other] != o || strings.Contains(o.Name, "#")) {
			t.Errorf("line %d: %s is both %+v and %+v", at.Line, last.Message, sum.Objects[other], o)
		}
		if other, ok := addresses[e.Object]; ok && other != last.Message {
			t.Errorf("line %d: %+v is both %s and %s", at.Line, o, other, last.Message)
		}
		objects[last.Message], addresses[e.Object] = e.Object, last.Message
		checked++
	}
	return checked
}

func waitsOnce(d time.Duration) {
	alarm := make(chan int)
	time.AfterFunc(d, func() { alarm <- 1 })
	<-alarm
}

func TestObjectsWithOneNameAreNumbered(t *testing.T) {
	sum, evs := recordWaits(t, "waitsOnce", 3, func() {
		for range 3 {
			waitsOnce(200 * time.Microsecond)
		}
	})
	var names []string
	for _, e := range evs {
		names = append(names, sum.Objects[e.Object].Name)
	}
	if !slices.Equal(names, []string{"alarm #1", "alarm #2", "alarm #3"}) {
		t.Errorf("got %q", names)
	}
}

type sink struct{}

func (sink) Write(p []byte) (int, error) {
	alarm := make(chan int)
	sendLater(alarm)
	if p[0] == 1 {
		<-alarm
	} else {
		<-alarm
	}
	return len(p), nil
}

// Both waits could be of one call. But the goroutine was in the library in between, so
// that called Write again.
func TestCallsFromALibraryAreNumbered(t *testing.T) {
	sum, evs := recordWaits(t, "sink", 2, func() {
		r, w := io.Pipe()
		go io.Copy(sink{}, r)
		for i := range 2 {
			_, _ = w.Write([]byte{byte(i + 1)})
			time.Sleep(time.Millisecond)
		}
		_ = w.Close()
	})
	for i, e := range evs {
		if o := sum.Objects[e.Object]; o.Name != fmt.Sprintf("alarm #%d", i+1) {
			t.Errorf("got %+v", o)
		}
	}
}

type worker struct{ jobs chan int }

func (w *worker) run() { <-w.jobs }

// Nobody wakes these workers. That they share jobs is only in the source.
func TestFieldFromAVariable(t *testing.T) {
	jobs := make(chan int)
	defer close(jobs)
	sum := record(t, func() {
		for range 3 {
			w := &worker{jobs: jobs}
			go w.run()
		}
		time.Sleep(20 * time.Millisecond)
	})
	found := map[int]bool{}
	for _, e := range sum.Events {
		if e.Kind == model.EventBlock && strings.Contains(sum.Sites[e.Site].Func, "worker") {
			found[e.Object] = true
			if o := sum.Objects[e.Object]; o.Name != "jobs" {
				t.Errorf("got %+v", o)
			}
		}
	}
	if len(found) != 1 {
		t.Errorf("got %d objects, want one", len(found))
	}
}

// A number says that it is another object. Without knowing that there is none.
func TestNoNumberWhenItMayBeTheSame(t *testing.T) {
	sum := record(t, scenarioIndex)
	evs := woken(sum, "scenarioIndex")
	if len(evs) == 0 {
		t.Fatal("nothing had to wait")
	}
	for _, e := range evs {
		if o := sum.Objects[e.Object]; o.Name != "chans[i%2]" {
			t.Errorf("got %+v", o)
		}
	}
}

// woken returns the wake-ups from waits in function fn.
func woken(sum *model.TraceSummary, fn string) []model.Event {
	var found []model.Event
	for _, e := range sum.Events {
		if e.Kind == model.EventWake && strings.Contains(sum.Sites[e.Site].Func, "."+fn) {
			found = append(found, e)
		}
	}
	return found
}

// want checks the operations and the object of e.
func want(t *testing.T, sum *model.TraceSummary, e model.Event, kind model.ObjectKind, name string, op, byOp model.Op) {
	t.Helper()
	if o := sum.Objects[e.Object]; o.Kind != kind || o.Name != name || e.Op != op || e.ByOp != byOp {
		t.Errorf("got %s ended by %q on %+v, want %s ended by %q on %s %s", e.Op, e.ByOp, o, op, byOp, kind, name)
	}
}

func selects(a, b <-chan int) {
	select {
	case <-a:
	case <-b:
	}
}

func TestSelectIsAboutTheCaseThatEndedIt(t *testing.T) {
	sum, evs := recordWaits(t, "selects", 1, func() {
		left, right := make(chan int), make(chan int)
		go func() { nap(); close(right) }()
		selects(left, right)
	})
	want(t, sum, evs[0], model.ObjectChannel, "right", model.OpReceive, model.OpClose)
	for _, e := range sum.Events { // its start is about the same case
		if e.Kind == model.EventBlock && e.GoID == evs[0].GoID && e.Site == evs[0].Site {
			want(t, sum, e, model.ObjectChannel, "right", model.OpReceive, "")
		}
	}
}

func selectsEither(a, b chan int) {
	select {
	case a <- 1:
	case b <- 1:
	}
}

// When both sides may have used either channel, there is no telling which it was.
func TestSelectStaysOpenWhenItCouldBeEither(t *testing.T) {
	sum, evs := recordWaits(t, "selects", 1, func() {
		a, b := make(chan int), make(chan int)
		go func() { nap(); selectsEither(a, b) }()
		selects(a, b)
	})
	for _, e := range evs {
		if e.Object != 0 || e.Op != model.OpSelect || e.ByOp != model.OpSelect {
			t.Errorf("got %+v with object %+v", e, sum.Objects[e.Object])
		}
	}
}

func selectsOne(spawn bool) {
	a, b, c := make(chan int), make(chan int), make(chan int)
	if spawn {
		go func() {
			nap()
			select {
			case a <- 1:
			case c <- 1:
			}
		}()
	}
	select {
	case <-a:
	case <-b:
	}
}

// Whether the goroutine was started by this very call is not sure, but both sides have a
// case for the same variable, and only one.
func TestSelectWithOneVariableInCommon(t *testing.T) {
	sum, evs := recordWaits(t, "selectsOne", 3, func() {
		for range 3 {
			selectsOne(true)
		}
	})
	for _, e := range evs {
		if o := sum.Objects[e.Object]; bare(o) != "a" || e.Op != model.OpReceive || e.ByOp != model.OpSend {
			t.Errorf("got %+v with object %+v", e, o)
		}
	}
}

// Taking a channel out of a select does not make its variable another channel.
func TestSelectWithNilCases(t *testing.T) {
	sum := record(t, scenarioNilCase)
	names := map[string]bool{}
	for _, e := range woken(sum, "scenarioNilCase") {
		if e.Op == model.OpReceive && e.Object != 0 {
			names[sum.Objects[e.Object].Name] = true
		}
	}
	if len(names) == 0 {
		t.Fatal("no wait was named")
	}
	for name := range names {
		if name != "a" && name != "b" {
			t.Errorf("got %q, want only a and b", name)
		}
	}
}

func ticks(done chan int) {
	ticker := time.NewTicker(200 * time.Microsecond)
	defer ticker.Stop()
	select {
	case <-ticker.C:
	case <-done:
	}
}

func timesOut(done chan int) {
	timeout := time.After(200 * time.Microsecond)
	select {
	case <-done:
	case <-timeout:
	}
}

func sleeps() { time.Sleep(200 * time.Microsecond) }

func TestTimersWakeWithoutAGoroutine(t *testing.T) {
	done := make(chan int)
	for _, tt := range []struct {
		fn   string
		f    func()
		kind model.ObjectKind
		name string
		op   model.Op
	}{
		{"ticks", func() { ticks(done) }, model.ObjectChannel, "ticker.C", model.OpReceive},
		{"timesOut", func() { timesOut(done) }, model.ObjectChannel, "timeout", model.OpReceive},
		{"sleeps", sleeps, "", "", model.OpSleep},
	} {
		sum, evs := recordWaits(t, tt.fn, 1, tt.f)
		want(t, sum, evs[0], tt.kind, tt.name, tt.op, model.OpTimer)
	}
}

func waitsForGroup(wg *sync.WaitGroup) { wg.Wait() }

// The last goroutine of WaitGroup.Go ends the wait by returning. None of its lines are
// on the stack then, so the line that started it stands in.
func TestWaitGroupGoIsTracedToWhereItStarted(t *testing.T) {
	sum, evs := recordWaits(t, "waitsForGroup", 1, func() {
		var group sync.WaitGroup
		group.Go(nap)
		waitsForGroup(&group)
	})
	want(t, sum, evs[0], model.ObjectWaitGroup, "group", model.OpWait, model.OpDone)
	if by := sum.Sites[evs[0].BySite]; !strings.Contains(by.Func, "TestWaitGroupGo") {
		t.Errorf("ended by %+v, want the line with group.Go", by)
	}
}

func takes(ready *sync.Cond, done *bool) {
	ready.L.Lock()
	defer ready.L.Unlock()
	for !*done {
		ready.Wait()
	}
}

// Cond.Wait waits twice: for the signal and then for its lock.
func TestCondWaitsForSignalAndLock(t *testing.T) {
	sum, evs := recordWaits(t, "takes", 2, func() {
		var mu sync.Mutex
		ready, done := sync.NewCond(&mu), false
		go func() {
			nap()
			mu.Lock()
			done = true
			ready.Signal()
			nap()
			mu.Unlock()
		}()
		takes(ready, &done)
	})
	var ops []string
	for _, e := range evs {
		ops = append(ops, fmt.Sprintf("%s %s %s", e.Op, e.ByOp, sum.Objects[e.Object].Name))
	}
	if !slices.Equal(ops, []string{"wait signal ready", "lock unlock mu"}) {
		t.Errorf("got %q", ops)
	}
}

func reads(r io.Reader) { _, _ = r.Read(make([]byte, 1)) }

func TestWaitInsideALibraryNamesTheFunction(t *testing.T) {
	sum, evs := recordWaits(t, "reads", 1, func() {
		r, w := io.Pipe()
		go func() { nap(); _, _ = w.Write([]byte{1}) }()
		reads(r)
	})
	want(t, sum, evs[0], model.ObjectLibrary, "io.(*PipeReader).Read", "", "")
	for _, e := range sum.Events { // a goroutine of the runtime called nothing for the program
		if e.Site == 0 && sum.Objects[e.Object].Kind == model.ObjectLibrary {
			t.Errorf("goroutine %d is not the program's, but got %+v", e.GoID, sum.Objects[e.Object])
		}
	}
}

// One end of a wake-up is enough for the name.
func TestOneSideWithoutSource(t *testing.T) {
	sum, _ := recordWaits(t, "selectsHere", 1, func() {
		left, right := make(chan int), make(chan int)
		go func() { nap(); close(right) }()
		selectsHere(left, right)
	})
	naming.Name(sum, func(string) map[string][]byte {
		files := here("")
		delete(files, "scenarios_test.go")
		return files
	})
	want(t, sum, woken(sum, "selectsHere")[0], model.ObjectChannel, "right", model.OpReceive, model.OpClose)
}

// The tracer does not know where a goroutine waited since before the trace. What wakes
// it tells what it was waiting for.
func TestWaitFromBeforeTheTraceIsNamedByItsEnd(t *testing.T) {
	early, done := make(chan int), make(chan int)
	go func() { <-early; close(done) }()
	time.Sleep(20 * time.Millisecond)
	sum := record(t, func() { early <- 1; <-done })
	for _, e := range sum.Events {
		if e.Kind == model.EventWake && sum.Objects[e.Object].Name == "early" {
			want(t, sum, e, model.ObjectChannel, "early", model.OpReceive, model.OpSend)
			return
		}
	}
	t.Fatal("no wake-up through early")
}

// Goroutines from before the trace have no birth in it, only the source to go by. These
// traces are written by hand, as a test has no main function to start goroutines from.
func TestGoroutinesFromBeforeTheTrace(t *testing.T) {
	for _, tt := range []struct {
		name, source string
		senders      [2]int64 // who wakes goroutines 2 and 3
		send         []string // innermost first
		want         string
		objects      int
	}{
		// The two pairs of goroutines never meet, but there is only one server.
		{"made once", `package main

func main() {
	s := &server{in: make(chan int)}
	for range 2 {
		go s.put()
		go s.take()
	}
	select {}
}

type server struct{ in chan int }

func (s *server) put()  { for { s.in <- 1 } } // send
func (s *server) take() { for { <-s.in } }    // receive
`, [2]int64{4, 5}, []string{"(*server).put"}, "s.in", 1},

		// It is not known who made the servers, but main is further out than they are. Nor is
		// it known whether it was the same run twice.
		{"main's name wins", `package main

func main() {
	for range 2 {
		run()
	}
}

func run() {
	queue := make(chan int)
	for range 2 {
		s := &server{in: queue}
		go s.take()
	}
	for range 9 {
		queue <- 1 // send
	}
}

type server struct{ in chan int }

func (s *server) take() { for { <-s.in } } // receive
`, [2]int64{1, 1}, []string{"run", "main"}, "queue", 2},
	} {
		t.Run(tt.name, func(t *testing.T) {
			line := func(mark string) int {
				before, _, _ := strings.Cut(tt.source, "// "+mark)
				return strings.Count(before, "\n") + 1
			}
			frame := func(fn string, line int) model.Frame {
				return model.Frame{Func: "main." + fn, File: "/app/main.go", Line: line, Own: true}
			}
			const put, take = 1, 2
			sum := &model.TraceSummary{Stacks: [][]model.Frame{put: {{Func: "runtime.chansend1"}}, take: {{Func: "runtime.chanrecv1"}, frame("(*server).take", line("receive"))}}}
			at := line("send")
			for _, fn := range tt.send {
				sum.Stacks[put] = append(sum.Stacks[put], frame(fn, at))
				at = 5 // where main calls run
			}
			sum.Sites = []model.Frame{{}, sum.Stacks[put][1], sum.Stacks[take][1]}
			for g := range int64(5) {
				sum.Events = append(sum.Events, model.Event{Kind: model.EventExisting, GoID: g + 1, State: model.StateRunnable})
			}
			for i, by := range tt.senders {
				g := int64(i + 2)
				sum.Events = append(sum.Events,
					model.Event{Kind: model.EventBlock, GoID: g, State: model.StateBlocked, Site: take, Stack: take},
					model.Event{Kind: model.EventWake, GoID: g, State: model.StateRunnable, Site: take, By: by, BySite: put, ByStack: put})
			}
			naming.Name(sum, func(string) map[string][]byte { return map[string][]byte{"main.go": []byte(tt.source)} })
			if o := sum.Objects[1:]; len(o) != tt.objects || slices.ContainsFunc(o, func(o model.SyncObject) bool { return o.Name != tt.want }) {
				t.Errorf("got %+v, want %d of %s", o, tt.objects, tt.want)
			}
		})
	}
}

// Programs that a trace has only waits of, so all depends on the source. A comment
// "waits: F 2 3" says that goroutines 2 and 3 wait there, in function F.
func TestWhatTheSourceTellsAlone(t *testing.T) {
	for _, tt := range []struct {
		name, main, conf string
		want             []string
	}{
		{"called through an interface too", `package main

type runner interface{ run() }

type job struct{}

func (job) run() {
	ch := make(chan int)
	<-ch // waits: main.job.run 2 3
}

func main() {
	j := job{}
	go j.run()
	var r runner = j
	go r.run()
	select {} // waits: main.main 1
}
`, "", []string{"ch #1", "ch #2"}},
		{"called by a library too", `package main

import (
	"log"
	"sync"
)

type file struct{ mu sync.Mutex }

func (f *file) Write(p []byte) (int, error) {
	f.mu.Lock() // waits: main.(*file).Write 2 3
	defer f.mu.Unlock()
	return len(p), nil
}

func main() {
	access, app := &file{}, &file{}
	log.SetOutput(app)
	go log.Print("x")
	access.Write(nil)
}
`, "", []string{"f.mu", "f.mu"}},
		{"called from another package too", `package main

import "app/conf"

func main() {
	go conf.Run()
	select {} // waits: main.main 1
}
`, `package conf

func init() { go Run() }

func Run() {
	ch := make(chan int)
	<-ch // waits: app/conf.Run 2 3
}
`, []string{"ch #1", "ch #2"}},
		{"variable set by another package", `package main

import "app/conf"

func main() {
	go conf.Run()
	conf.Stop = make(chan int)
	go conf.Run()
	select {} // waits: main.main 1
}
`, `package conf

var Stop = make(chan int)

func Run() {
	<-Stop // waits: app/conf.Run 2 3
}
`, []string{"Stop", "Stop"}},
		{"field set by another package", `package main

import "app/conf"

func main() {
	s := conf.New()
	go s.Run()
	s.In = make(chan int)
	select {} // waits: main.main 1
}
`, `package conf

type Server struct{ In chan int }

func New() *Server {
	s := &Server{}
	s.In = make(chan int)
	return s
}

func (s *Server) Run() {
	<-s.In // waits: app/conf.(*Server).Run 2
	<-s.In // waits: app/conf.(*Server).Run 2
}
`, []string{"s.In", "s.In"}},
		{"field of an unknown type set twice", `package main

import "app/conf"

func main() {
	s := conf.Server{In: make(chan int)}
	<-s.In // waits: main.main 1
	s.In = make(chan int)
	<-s.In // waits: main.main 1
}
`, "", []string{"s.In", "s.In"}},
		{"field set by range", `package main

type server struct{ in chan int }

func main() {
	s := new(server)
	for _, s.in = range []chan int{make(chan int), make(chan int)} {
		<-s.in // waits: main.main 1
		<-s.in // waits: main.main 1
	}
}
`, "", []string{"s.in", "s.in"}},
		{"two in one declaration", `package main

import "sync"

type counter struct{ mu sync.Mutex }

func (c *counter) add() {
	c.mu.Lock() // waits: main.(*counter).add 2 3
}

func main() {
	var hits, misses counter
	go hits.add()
	go misses.add()
}
`, "", []string{"c.mu", "c.mu"}},
		{"a copy for each", `package main

import "sync"

type counter struct{ mu sync.Mutex }

func (c counter) add() {
	c.mu.Lock() // waits: main.counter.add 2 3
}

func main() {
	var c counter
	go c.add()
	go c.add()
}
`, "", []string{"c.mu #1", "c.mu #2"}},
		{"one of two without its type", `package main

type server struct{ in chan int }

func (s *server) run() {
	<-s.in // waits: main.(*server).run 2 3
}

func main() {
	go (&server{in: make(chan int)}).run()
	for _, s := range []*server{{in: make(chan int)}} {
		go s.run()
	}
}
`, "", []string{"s.in", "s.in"}},
		{"made by another package too", `package main

import "app/conf"

func main() {
	go (&conf.Server{}).Run()
	select {} // waits: main.main 1
}
`, `package conf

import "sync"

type Server struct{ mu sync.Mutex }

func init() { go new(Server).Run() }

func (s *Server) Run() {
	s.mu.Lock() // waits: app/conf.(*Server).Run 2 3
}
`, []string{"s.mu", "s.mu"}},
		{"two with one channel", `package main

type server struct{ in chan int }

func (s *server) run() {
	<-s.in // waits: main.(*server).run 2 3
}

func main() {
	jobs := make(chan int)
	a, b := &server{in: jobs}, &server{in: jobs}
	go a.run()
	go b.run()
}
`, "", []string{"jobs"}},
		{"field and variable", `package main

type server struct{ in chan int }

func (s *server) run() {
	<-s.in // waits: main.(*server).run 2
}

func main() {
	jobs := make(chan int)
	s := &server{in: jobs}
	go s.run()
	<-jobs // waits: main.main 1
}
`, "", []string{"jobs"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			sum := &model.TraceSummary{Sites: []model.Frame{{}}, Stacks: [][]model.Frame{nil}}
			for file, source := range map[string]string{"/app/main.go": tt.main, "/app/conf/conf.go": tt.conf} {
				for i, line := range strings.Split(source, "\n") {
					code, who, ok := strings.Cut(line, " // waits: ")
					if !ok {
						continue
					}
					words := strings.Fields(who)
					lib := map[bool]string{true: "sync.(*Mutex).Lock", false: "runtime.chanrecv1"}[strings.HasSuffix(code, ".Lock()")]
					if strings.HasSuffix(code, "select {}") {
						lib = "runtime.block"
					}
					at := model.Frame{Func: words[0], File: file, Line: i + 1, Own: true}
					sum.Sites = append(sum.Sites, at)
					sum.Stacks = append(sum.Stacks, []model.Frame{{Func: lib}, at})
					for _, w := range words[1:] {
						n := len(sum.Stacks) - 1
						e := model.Event{Kind: model.EventBlock, GoID: int64(w[0] - '0'), State: model.StateBlocked, Site: n, Stack: n}
						if !slices.ContainsFunc(sum.Events, func(o model.Event) bool { return o.GoID == e.GoID }) {
							e.Kind = model.EventExisting
						}
						sum.Events = append(sum.Events, e)
					}
				}
			}
			naming.Name(sum, func(dir string) map[string][]byte {
				if dir == "/app" {
					return map[string][]byte{"main.go": []byte(tt.main)}
				}
				return map[string][]byte{"conf.go": []byte(tt.conf)}
			})
			var got []string
			for _, o := range sum.Objects[1:] {
				if o.Kind != model.ObjectLibrary {
					got = append(got, o.Name)
				}
			}
			if !slices.Equal(got, tt.want) {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

// Each goroutine gets its own copy of the lock. Written by hand, as go vet objects to
// such a program.
func TestCopiedLockIsAnother(t *testing.T) {
	const source = `package main

import "sync"

type counter struct{ mu sync.Mutex }

func (c counter) add() { c.mu.Lock() }

func main() {
	var c counter
	go c.add()
	go c.add()
	select {}
}
`
	at := func(fn string, line int) model.Frame {
		return model.Frame{Func: "main." + fn, File: "/app/main.go", Line: line, Own: true}
	}
	sum := &model.TraceSummary{
		Sites:  []model.Frame{{}, at("counter.add", 7)},
		Stacks: [][]model.Frame{nil, {{Func: "sync.(*Mutex).Lock"}, at("counter.add", 7)}, {at("main", 11)}, {at("main", 12)}},
		Events: []model.Event{
			{Kind: model.EventExisting, GoID: 1, State: model.StateRunning},
			{Kind: model.EventCreate, GoID: 2, By: 1, ByStack: 2},
			{Kind: model.EventCreate, GoID: 3, By: 1, ByStack: 3},
			{Kind: model.EventBlock, GoID: 2, State: model.StateBlocked, Site: 1, Stack: 1},
			{Kind: model.EventBlock, GoID: 3, State: model.StateBlocked, Site: 1, Stack: 1},
		},
	}
	naming.Name(sum, func(string) map[string][]byte { return map[string][]byte{"main.go": []byte(source)} })
	if o := sum.Objects; len(o) != 3 || o[1].Name != "c.mu #1" || o[2].Name != "c.mu #2" {
		t.Errorf("got %+v", o)
	}
}

func TestNoNameForOneOfTwoFunctionsOnALine(t *testing.T) {
	sum, evs := recordWaits(t, "scenarioTwoOnALine.func", 2, scenarioTwoOnALine)
	for _, e := range evs {
		if o := sum.Objects[e.Object]; o.Name != "a" && o.Name != "b" { // from close
			t.Errorf("got %+v", o)
		}
	}
	if evs[0].Object == evs[1].Object {
		t.Error("got one object for two channels")
	}
}

// The file has fewer lines than when the trace was recorded.
func TestSourceGotShorter(t *testing.T) {
	at := func(line int) model.Frame {
		return model.Frame{Func: "main.work", File: "/app/main.go", Line: line, Own: true}
	}
	sum := &model.TraceSummary{
		Sites:  []model.Frame{{}, at(9), at(4)},
		Stacks: [][]model.Frame{nil, {{Func: "runtime.chanrecv1"}, at(9)}, {{Func: "runtime.chanrecv1"}, at(4)}},
		Events: []model.Event{
			{Kind: model.EventExisting, GoID: 1, State: model.StateRunning},
			{Kind: model.EventBlock, GoID: 1, State: model.StateBlocked, Site: 1, Stack: 1},
			{Kind: model.EventWake, GoID: 1, State: model.StateRunnable, Site: 1},
			{Kind: model.EventBlock, GoID: 1, State: model.StateBlocked, Site: 2, Stack: 2},
		},
	}
	naming.Name(sum, func(string) map[string][]byte {
		return map[string][]byte{"main.go": []byte("package main\n\nfunc work(in chan int) {\n\t<-in\n}\n")}
	})
	if o := sum.Objects; sum.Events[1].Object != 0 || len(o) != 2 || o[1].Name != "in" {
		t.Errorf("got %+v", o)
	}
}

// Files for other systems declare the same functions again. Which one was built is known
// of the file the trace has lines of.
func TestOneFunctionInTwoFiles(t *testing.T) {
	at := model.Frame{Func: "main.Open", File: "/app/open_linux.go", Line: 7, Own: true}
	sum := &model.TraceSummary{
		Sites:  []model.Frame{{}, at},
		Stacks: [][]model.Frame{nil, {{Func: "runtime.chanrecv1"}, at}},
		Events: []model.Event{{Kind: model.EventExisting, GoID: 1, State: model.StateBlocked, Site: 1, Stack: 1}},
	}
	naming.Name(sum, func(string) map[string][]byte {
		return map[string][]byte{
			"open_darwin.go": []byte("package main\n\nfunc Open() { t := newTerm(); t.handle = 1 }\n"),
			"open_linux.go":  []byte("package main\n\ntype term struct{ ready chan int; handle int }\n\nfunc Open() {\n\tt := newTerm()\n\t<-t.ready\n}\n"),
			"term.go":        []byte("package main\n\nfunc newTerm() *term { return &term{ready: make(chan int)} }\n\nfunc main() { Open() }\n"),
		}
	})
	if o := sum.Objects; len(o) != 2 || o[1].Name != "t.ready" {
		t.Errorf("got %+v", o)
	}
}

func TestNoNamesWithoutTheRightSource(t *testing.T) {
	for name, src := range map[string]naming.Source{
		"no source": func(string) map[string][]byte { return nil },
		"broken": func(string) map[string][]byte { // in another file, but that may set the same fields
			files := here("")
			files["code_test.go"] = []byte("package")
			return files
		},
		"changed": func(string) map[string][]byte { // other functions at the same lines
			files := here("")
			for f, b := range files {
				b = bytes.ReplaceAll(b, []byte("func "), []byte("func Other"))
				files[f] = bytes.ReplaceAll(b, []byte("func Other("), []byte("func ("))
			}
			return files
		},
	} {
		t.Run(name, func(t *testing.T) {
			sum := recordOnly(t, scenarioPool)
			naming.Name(sum, src)
			waits := 0
			for _, e := range sum.Events {
				if o := sum.Objects[e.Object]; o.Name != "" && o.Kind != model.ObjectLibrary {
					t.Fatalf("made up %+v", o)
				}
				if e.Kind == model.EventBlock && e.Op == model.OpReceive {
					waits++
				}
			}
			if waits == 0 { // the stack alone says as much
				t.Error("no wait to receive")
			}
		})
	}
}

func TestDiskReadsOnlyLocalGoFiles(t *testing.T) {
	dir := t.TempDir()
	for _, f := range []string{"a.go", "a.txt"} {
		if err := os.WriteFile(dir+"/"+f, []byte("package a"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(dir+"/dir.go", 0o700); err != nil {
		t.Fatal(err)
	}
	if files := naming.Disk(dir); len(files) != 1 || string(files["a.go"]) != "package a" {
		t.Errorf("got %q", files)
	}
	t.Chdir(dir)
	for _, bad := range []string{".", "", "/no/such/dir", "/" + dir, `\\host\share`} {
		if files := naming.Disk(bad); files != nil {
			t.Errorf("Disk(%q) read %q", bad, files)
		}
	}
}
