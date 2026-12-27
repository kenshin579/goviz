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
	f()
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

// Whatever a goroutine waits for after a note must be that very thing: the same object
// for the same address, another one for another address, and called what it should be.
func TestNamesMatchAddresses(t *testing.T) {
	for name, scenario := range map[string]func(){
		"pool": scenarioPool, "replies": scenarioReplies, "assigned again": scenarioAssignedAgain,
		"fields": scenarioFields, "deferred": scenarioDeferred, "generic": scenarioGeneric,
		"contexts": scenarioContexts, "range over func": scenarioRangeFunc,
		"inner names": scenarioInnerNames, "range once": scenarioRangeOnce,
	} {
		t.Run(name, func(t *testing.T) {
			checked := 0
			for range 5 { // goroutines meet differently every time
				checked += checkNotes(t, record(t, scenario))
			}
			if checked == 0 {
				t.Fatal("nothing had to wait")
			}
		})
	}
}

func checkNotes(t *testing.T, sum *model.TraceSummary) (checked int) {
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
		if name := bare(o); name != last.Category && !strings.HasSuffix(name, "."+last.Category) {
			t.Errorf("line %d waits for %q, got %+v", at.Line, last.Category, o)
		}
		if other, ok := objects[last.Message]; ok && other != e.Object {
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
`, [2]int64{4, 5}, []string{"(*server).put"}, "s.in"},

		// It is not known who made the servers, but main is further out than they are.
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
`, [2]int64{1, 1}, []string{"run", "main"}, "queue"},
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
			if o := sum.Objects[1:]; len(o) != 1 || o[0].Name != tt.want {
				t.Errorf("got %+v, want only %s", o, tt.want)
			}
		})
	}
}

func TestNoNamesWithoutTheRightSource(t *testing.T) {
	for name, src := range map[string]naming.Source{
		"no source": func(string) map[string][]byte { return nil },
		"broken":    func(string) map[string][]byte { return map[string][]byte{"scenarios_test.go": []byte("package")} },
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
