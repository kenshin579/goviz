package naming_test

import (
	"context"
	"runtime"
	"slices"
	"sync"
	"time"
)

// Scenarios for TestNamesMatchAddresses. Before everything that may wait, they note
// the name they expect and the thing itself.

func nap() { time.Sleep(100 * time.Microsecond) }

// Parameters and captured variables lead to the variables of the caller.
func scenarioPool() {
	jobs, results := make(chan int), make(chan int)
	worker := func(in <-chan int, out chan<- int) {
		for {
			note("jobs", in)
			j, ok := <-in
			if !ok {
				return
			}
			nap()
			note("results", out)
			out <- j
		}
	}
	for range 3 {
		go worker(jobs, results)
	}
	go feed(jobs, 6)
	for range 6 {
		note("results", results)
		<-results
	}
	close(jobs)
}

func feed(out chan<- int, n int) {
	for i := range n {
		note("jobs", out)
		out <- i
	}
}

// Every call and every round of a loop makes new channels with the same name.
func scenarioReplies() {
	type request struct{ reply chan int }
	requests := make(chan request)
	go func() {
		note("requests", requests)
		for r := range requests {
			nap()
			note("reply", r.reply)
			r.reply <- 1
			note("requests", requests)
		}
	}()
	ask := func() {
		reply := make(chan int)
		note("requests", requests)
		requests <- request{reply}
		note("reply", reply)
		<-reply
	}
	for range 3 {
		ask()
	}
	later := func() { // waits only once, always at the same line
		reply := make(chan int)
		time.AfterFunc(100*time.Microsecond, func() { note("reply", reply); reply <- 1 })
		note("reply", reply)
		<-reply
	}
	for range 3 {
		later()
	}
	for range 3 {
		reply := make(chan int)
		note("requests", requests)
		requests <- request{reply}
		note("reply", reply)
		<-reply
	}
	close(requests)
}

// Both ends have a name of their own. The one from the outer function counts, no matter
// who has to wait.
func scenarioInnerNames() {
	type job struct{ done chan int }
	jobs := make(chan job)
	for range 3 {
		go func() {
			note("jobs", jobs)
			j := <-jobs
			inner := j.done
			note("done", inner)
			<-inner
		}()
	}
	done := make(chan int)
	for range 3 {
		note("jobs", jobs)
		jobs <- job{done}
	}
	time.Sleep(time.Millisecond)
	close(done) // ends all three waits
}

// A range over the result of a call makes the call only once.
func scenarioRangeOnce() {
	numbers := func() <-chan int {
		ch := make(chan int)
		for i := range 3 {
			time.AfterFunc(time.Duration(i+1)*200*time.Microsecond, func() { ch <- i })
		}
		note("numbers()", ch)
		return ch
	}
	read := func() {
		left := 3
		for range numbers() {
			if left--; left == 0 {
				break
			}
		}
	}
	read()
	read()
}

// Not compared with addresses: it takes running the program to know what i is.
func scenarioIndex() {
	chans := []chan int{make(chan int), make(chan int)}
	go func() {
		for i := range 6 {
			nap()
			chans[i%2] <- i
		}
	}()
	for i := range 6 {
		<-chans[i%2]
	}
}

// One variable, two channels.
func scenarioAssignedAgain() {
	ch := make(chan int)
	go func(c chan int) { nap(); c <- 1 }(ch)
	note("ch", ch)
	<-ch
	ch = make(chan int)
	go func(c chan int) { nap(); c <- 1 }(ch)
	note("ch", ch)
	<-ch
}

type box struct {
	name string // of the variable that has it
	mu   sync.Mutex
	in   chan int
	rest []int
}

func (b *box) work() {
	for {
		note(b.name+".in", b.in)
		v, ok := <-b.in
		if !ok {
			return
		}
		note(b.name+".mu", &b.mu)
		b.mu.Lock()
		nap()
		b.rest = append(b.rest, v)
		b.mu.Unlock()
	}
}

func (b *box) Input() chan<- int { return b.in }

// Fields of two structs of one type, methods passed as values and getters.
func scenarioFields() {
	a, b := &box{name: "a", in: make(chan int)}, &box{name: "b"}
	b.in = make(chan int) // sets it for the first time
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(a.work)
		wg.Go(b.work)
	}
	for i := range 6 {
		note("a.in", a.Input())
		a.Input() <- i
		note("b.in", b.Input())
		b.Input() <- i
	}
	close(a.in)
	close(b.in)
	note("wg", &wg)
	wg.Wait()
}

// Deferred calls all run at the line where the function returns.
func scenarioDeferred() {
	var a, b sync.Mutex
	var wg sync.WaitGroup
	both := func() {
		note("a", &a)
		a.Lock()
		defer a.Unlock()
		note("b", &b)
		b.Lock()
		defer b.Unlock()
		nap()
	}
	one := func(name string, mu *sync.Mutex) {
		note(name, mu)
		mu.Lock()
		nap()
		mu.Unlock()
	}
	for range 3 {
		wg.Go(both)
		wg.Go(func() { one("a", &a) })
		wg.Go(func() { one("b", &b) })
	}
	note("wg", &wg)
	wg.Wait()
}

type queue[T any] struct {
	rw    sync.RWMutex
	ready *sync.Cond
	items []T
}

func newQueue[T any]() *queue[T] {
	q := &queue[T]{}
	q.ready = sync.NewCond(&q.rw)
	return q
}

func (q *queue[T]) put(v T) {
	note("rw", &q.rw)
	q.rw.Lock()
	defer q.rw.Unlock()
	nap()
	q.items = append(q.items, v)
	q.ready.Signal()
}

func (q *queue[T]) size() int {
	note("rw", &q.rw)
	q.rw.RLock()
	defer q.rw.RUnlock()
	nap()
	return len(q.items)
}

// Generic types, a sync.RWMutex and a sync.Cond. Cond.Wait is left out of the notes: it
// waits for the lock again after the signal.
func scenarioGeneric() {
	a, b := newQueue[int](), newQueue[string]()
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Go(func() { a.put(i) })
		wg.Go(func() { b.put("x") })
		wg.Go(func() { a.size() })
	}
	note("wg", &wg)
	wg.Wait()
}

func scoped(ctx context.Context) {
	ctx, cancel := context.WithCancel(ctx) // := sets the parameter here
	go func() { nap(); cancel() }()
	note("ctx.Done()", ctx.Done())
	<-ctx.Done()
}

// A context is its own channel, even if it ends because its parent does.
func scenarioContexts() {
	ctx, cancel := context.WithCancel(context.Background())
	child, stop := context.WithCancel(ctx)
	defer stop()
	var wg sync.WaitGroup
	wg.Go(func() { note("ctx.Done()", ctx.Done()); <-ctx.Done() })
	wg.Go(func() { note("child.Done()", child.Done()); <-child.Done() })
	wg.Go(func() { note("child.Done()", child.Done()); <-child.Done() })
	scoped(ctx)
	nap()
	cancel()
	note("wg", &wg)
	wg.Wait()
}

func thrice(yield func() bool) {
	for range 3 {
		if !yield() {
			return
		}
	}
}

// The body of a range over a function runs as a function of its own.
func scenarioRangeFunc() {
	drain := func(in <-chan int) {
		for range thrice {
			note("ch", in)
			<-in
		}
		note("ch", in)
		<-in
	}
	fill := func(out chan<- int) {
		for range thrice {
			nap()
			note("queue", out)
			out <- 1
		}
	}
	empty := func(in <-chan int) {
		for range thrice {
			note("queue", in)
			<-in
		}
	}
	queue := make(chan int)
	go fill(queue)
	empty(queue)
	for range 2 {
		ch := make(chan int)
		go func() {
			for i := range 4 {
				nap()
				ch <- i
			}
		}()
		drain(ch)
	}
}

// Not compared with addresses: a select does not say which case it will be.
func scenarioNilCase() {
	a, b := make(chan int), make(chan int)
	send := func(out chan<- int) { nap(); out <- 1; nap(); close(out) }
	go send(a)
	go send(b)
	for a != nil || b != nil {
		select {
		case _, ok := <-a:
			if !ok {
				a = nil // only takes it out of the select
			}
		case _, ok := <-b:
			if !ok {
				b = nil
			}
		}
	}
}

func selectsHere(a, b <-chan int) {
	select {
	case <-a:
	case <-b:
	}
}

type hub struct {
	mu     sync.Mutex
	notify chan int
}

func (h *hub) wait() {
	h.mu.Lock()
	ch := h.notify
	h.mu.Unlock()
	note("notify", ch)
	<-h.notify
}

// A field can be set to another channel too, here after every close.
func scenarioFieldAssignedAgain() {
	h := &hub{notify: make(chan int)}
	for range 3 {
		var wg sync.WaitGroup
		wg.Go(h.wait)
		wg.Go(h.wait)
		time.Sleep(time.Millisecond)
		h.mu.Lock()
		close(h.notify)
		h.mu.Unlock()
		note("wg", &wg)
		wg.Wait()
		h.mu.Lock()
		h.notify = make(chan int)
		h.mu.Unlock()
	}
}

type emitter struct{ out chan int }

func (s *emitter) run() {
	for i := range 3 {
		nap()
		s.out <- i
	}
	close(s.out)
}

func drain(s *emitter) {
	out := s.out
	note("out", out)
	for range out {
		note("out", out)
	}
}

// Nothing in the trace shows that a function returned and was called again.
func scenarioCalledAgain() {
	a, b := &emitter{make(chan int)}, &emitter{make(chan int)}
	go a.run()
	go b.run()
	for _, s := range []*emitter{a, b} {
		drain(s)
	}
}

func sendLater(ch chan<- int) { time.AfterFunc(100*time.Microsecond, func() { ch <- 1 }) }

// Different variables with one name in one function.
func scenarioShadowed() {
	ch := make(chan int)
	sendLater(ch)
	note("ch", ch)
	<-ch
	{
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
	if ch := make(chan int); true {
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
}

type outlet struct{ out chan int }

func (o *outlet) replace() { *o = outlet{make(chan int)} }

func renew(ch *chan int) { *ch = make(chan int) }

type line chan int

func (l *line) renew() { *l = make(line) }

// A new value can come from another function too.
func scenarioReplaced() {
	o := &outlet{make(chan int)}
	for range 2 {
		sendLater(o.out)
		note("out", o.out)
		<-o.out
		o.replace()
	}
	ch := make(chan int)
	sendLater(ch)
	note("ch", ch)
	<-ch
	renew(&ch)
	sendLater(ch)
	note("ch", ch)
	<-ch
	var field struct{ ch chan int }
	field.ch = make(chan int)
	for range 2 {
		sendLater(field.ch)
		note("ch", field.ch)
		<-field.ch
		renew(&field.ch)
	}
	l := make(line)
	sendLater(l)
	note("l", l)
	<-l
	l.renew()
	sendLater(l)
	note("l", l)
	<-l
}

// The variable a goroutine shares with the one that started it can change under it.
func scenarioChangedOutside() {
	ch, step := make(chan int), make(chan int)
	var wg sync.WaitGroup
	wg.Go(func() {
		for range 2 {
			note("ch", ch)
			<-ch
			note("step", step)
			<-step
		}
	})
	for range 2 {
		time.Sleep(time.Millisecond)
		ch <- 1
		time.Sleep(time.Millisecond)
		ch = make(chan int)
		step <- 1
	}
	note("wg", &wg)
	wg.Wait()
}

var signal = make(chan int)

func signalled() { note("signal", signal); <-signal }

var flag = make(chan int)

// A package variable can be set anywhere.
func scenarioPackageVariable() {
	for range 2 {
		sendLater(flag)
		note("flag", flag)
		<-flag
		renew(&flag)
	}
	for range 3 {
		sendLater(signal)
		signalled()
		signal = make(chan int)
	}
}

// Going on past a nap shows that it is still the same call, though the loop around the
// calls does not.
func scenarioStays() {
	twice := func() {
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
		nap()
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
	sends := func() { // the send always has to wait or to wake someone
		ch, taken := make(chan int), make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
		time.AfterFunc(100*time.Microsecond, func() { <-taken })
		note("taken", taken)
		taken <- 1
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
	for range 3 {
		twice()
	}
	for range 3 {
		sends()
	}
}

func waitsForNew() {
	ch := make(chan int)
	sendLater(ch)
	note("ch", ch)
	<-ch
}

type inPlace struct{}

func (inPlace) Go(f func()) { f() }

// These loops look as if every round of them leaves an event, but none does. So nothing
// says that the function was called again.
func scenarioQuietLoops() {
	buffered, closed := make(chan int, 9), make(chan string)
	close(closed)
	for range 3 {
		waitsForNew()
		buffered <- 1
	}
	for range 3 {
		waitsForNew()
		<-closed
	}
	for range 3 {
		waitsForNew()
		time.Sleep(0)
	}
	for i := range 3 {
		waitsForNew()
		if i < 3 {
			continue
		}
		nap()
	}
	for range 3 {
		waitsForNew()
		inPlace{}.Go(func() {})
	}
}

// A loop without a for.
func scenarioGoto() {
	i := 0
again:
	waitsForNew()
	if i++; i < 3 {
		goto again
	}
}

// The first call returns before the nap, so the nap is one of the second call.
func scenarioReturnsEarly() {
	step := func(first bool) {
		ch := make(chan int)
		sendLater(ch)
		if first {
			note("ch", ch)
			<-ch
			return
		}
		nap()
		sendLater(ch)
		note("ch", ch)
		<-ch
		<-ch
	}
	for i := range 2 {
		step(i == 0)
	}
}

// A library can call a function as often as it likes.
func scenarioCallback() {
	done := make(chan int)
	go slices.ContainsFunc([]int{1, 2, 3}, func(i int) bool {
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
		if i == 3 {
			close(done)
		}
		return false
	})
	note("done", done)
	<-done
}

func naps(int) { nap() }

type gate struct {
	sync.Mutex
	sync.WaitGroup
}

type base struct{ mu sync.Mutex }

func (b *base) work() {
	note("base.mu", &b.mu)
	b.mu.Lock()
	nap()
	b.mu.Unlock()
}

type derived struct {
	base
	mu sync.Mutex
}

type first struct{ sync.Mutex }

func (f *first) one() { note("p.first", f); f.Lock(); nap(); f.Unlock() }

type second struct{ sync.Mutex }

func (s *second) two() { note("p.second", s); s.Lock(); nap(); s.Unlock() }

type pair struct {
	first
	second
	size int
}

// One name for two things.
func scenarioEmbedded() {
	d, p := &derived{}, &pair{}
	for range 3 {
		go d.work()
		go p.one()
		go p.two()
		go func() {
			note("d.mu", &d.mu)
			d.mu.Lock()
			nap()
			d.mu.Unlock()
		}()
	}
	g := &gate{}
	for range 3 {
		g.Go(func() {
			note("g", &g.Mutex)
			g.Lock()
			nap()
			g.Unlock()
		})
	}
	note("g", &g.WaitGroup)
	g.Wait()
}

// Several events at one line do not mean several calls.
func scenarioSameLine() {
	yields := func() {
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
		sendLater(ch)
		note("ch", ch)
		if runtime.Gosched(); <-ch == 0 {
			return
		}
	}
	adds := func() int {
		ch := make(chan int)
		sendLater(ch)
		time.AfterFunc(time.Millisecond, func() { ch <- 1 })
		note("ch", ch)
		return <-ch + <-ch
	}
	closes := func(slowly bool) { // wakes two that only know the channel by another name
		done := make(chan int)
		for range 2 {
			handed := make(chan chan int, 1)
			handed <- done
			go func() {
				inner := <-handed
				note("done", inner)
				<-inner
			}()
		}
		if slowly {
			time.Sleep(time.Millisecond)
		}
		close(done)
	}
	spread := func() { // goes on from a later line to an earlier one
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		naps(
			<-ch,
		)
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
	for range 3 {
		spread()
	}
	for range 3 {
		yields()
	}
	for range 3 {
		closes(true)
	}
	for range 3 {
		adds()
	}
}

type options struct {
	stop chan int
	next chan int
	size int
}

func waitsTwice(name string, o options) {
	for range 2 {
		sendLater(o.stop)
		note(name, o.stop)
		<-o.stop
	}
}

func waitsWithDefaults(o options) {
	o = options{stop: o.stop, size: 10} // leads back to itself
	for range 2 {
		sendLater(o.stop)
		note("stop", o.stop)
		<-o.stop
	}
}

func waitsForBoth(o *options) {
	for range 2 {
		sendLater(o.stop)
		note("stop", o.stop)
		<-o.stop
		sendLater(o.next)
		note("next", o.next)
		<-o.next
	}
}

// What a call passes on can be made right there.
func scenarioMadeForTheCall() {
	quit := make(chan int)
	waitsTwice("quit", options{stop: quit})
	waitsWithDefaults(options{stop: make(chan int)})
	create := func() chan int { return make(chan int) }
	waitsForBoth(&options{stop: create(), next: create()})
	waitsForBoth(&options{stop: make(chan int), next: make(chan int)})
	both := []options{{stop: create(), next: create()}}
	waitsForBoth(&both[0])
}

// Only a branch that never runs sets ch again.
func scenarioMaybeAssigned() {
	round := func(again bool) {
		ch := make(chan int)
		sendLater(ch)
		note("ch", ch)
		<-ch
		if again {
			ch = make(chan int)
		}
		sendLater(ch)
		note("ch", ch)
		<-ch
	}
	for range 2 {
		round(false)
	}
}

// Nothing in the trace tells functions on one line apart, so there is no name.
func scenarioTwoOnALine() {
	a, b := make(chan int), make(chan int)
	start := func(f, g func()) { go f(); go g() }
	start(func() { <-a }, func() { <-b })
	time.Sleep(time.Millisecond)
	close(a)
	close(b)
}
