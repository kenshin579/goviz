// Package naming finds out which channel, lock or other object each wait in a trace
// was about, and what the program calls it.
//
// The tracer writes down neither. It does write the line where a goroutine waits and
// the line that wakes it. So this package reads the source at those lines, follows
// every variable to the function that owns it, and joins the two ends of a wake-up:
// a send can only wake a goroutine that receives from the same channel. Where that
// leaves a doubt, the wait gets no object rather than a wrong one.
package naming

import (
	"cmp"
	"fmt"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/source"
)

type namer struct {
	sum  *model.TraceSummary
	code *code
	// running is whether some goroutine of the program was already waiting or about
	// to run when the trace started.
	running bool

	last map[int64][]frame // the program's frames of each goroutine's last event
	// halted has the goroutines that last lost their processor in the middle of a line.
	halted map[int64]bool
	calls  map[callKey]int
	born   map[int64]birth
	level  map[int64]int // of the outermost frame, for goroutines started in the trace
	nth    int

	// Refs that are the same object form a tree, linked by up.
	refs []ref
	ids  map[refID]int
	up   []int
}

// use is one thing a stack may mean: an operation on one object.
type use struct {
	op  model.Op
	ref int
}

// side is one of the two goroutines in a wait: the one waiting or the one ending it.
type side struct {
	action
	uses []use // more than one for a select
}

// wait is a stretch of time a goroutine was blocked, with the events around it.
type wait struct {
	begin, end    *model.Event // nil if before or after the trace
	waiter, waker side
	op, byOp      model.Op
	ref           int // -1 is unknown
}

// Name fills in sum.Objects, the Object, Op and ByOp of its events and the Label of its
// goroutines, reading the traced program's source from read. Goroutines are numbered
// within sum.Runs.
func Name(sum *model.TraceSummary, read source.Reader) {
	n := newNamer(sum, read)
	waits := n.waits()
	n.match(waits)
	n.write(waits)
	n.label()
}

func newNamer(sum *model.TraceSummary, read source.Reader) *namer {
	n := &namer{
		sum:    sum,
		code:   load(sum.Stacks, read),
		last:   map[int64][]frame{},
		halted: map[int64]bool{},
		calls:  map[callKey]int{},
		born:   map[int64]birth{},
		level:  map[int64]int{},
		ids:    map[refID]int{},
	}
	own, early := map[int64]bool{}, map[int64]bool{}
	for _, e := range sum.Events {
		own[e.GoID] = own[e.GoID] || e.Site != 0
		own[e.By] = own[e.By] || e.BySite != 0
		if e.Kind == model.EventExisting && e.State != model.StateRunning {
			early[e.GoID] = true
		}
	}
	for g := range early {
		n.running = n.running || own[g]
	}
	return n
}

// waits goes through the events once and lists the waits in the order they begin.
func (n *namer) waits() []*wait {
	var all []*wait
	open := map[int64]*wait{}
	for i := range n.sum.Events {
		e := &n.sum.Events[i]
		switch e.Kind {
		case model.EventCreate:
			n.level[e.GoID] = 2 * far
			_, frames := n.split(e.ByStack, false)
			if m := n.enter(e.By, e.ByStack, frames, false); len(frames) > 0 {
				n.born[e.GoID] = birth{m, e.BySite}
				n.level[e.GoID] = n.outermost(m) + len(frames)
			}
		case model.EventBlock, model.EventExisting:
			if e.State == model.StateBlocked {
				w := &wait{begin: e, ref: -1}
				s := n.side(e.GoID, e.Stack, e.Kind == model.EventExisting)
				if e.Site != 0 { // else it is no wait of the program itself
					w.waiter = s
				}
				waits := ends[w.waiter.op] != nil || w.waiter.op == model.OpSelect || w.waiter.op == model.OpSleep
				if !waits || w.waiter.library != "" {
					w.waiter.action = action{library: w.waiter.library}
				}
				open[e.GoID] = w
				all = append(all, w)
			}
		case model.EventYield:
			_, frames := n.split(e.Stack, false)
			n.enter(e.GoID, e.Stack, frames, true)
			n.halted[e.GoID] = true
		case model.EventWake:
			w := open[e.GoID]
			if w == nil {
				continue
			}
			delete(open, e.GoID)
			w.end = e
			if e.By != 0 {
				w.waker = n.side(e.By, e.ByStack, false)
				if b, ok := n.born[e.By]; ok && w.waker.wgGo {
					e.BySite = b.site
				}
			}
		}
	}
	return all
}

// side reads from a stack what goroutine g was doing and to which object.
func (n *namer) side(g int64, stack int, existing bool) side {
	act, frames := n.split(stack, existing)
	s := side{action: act}
	repeats := s.library != ""
	switch s.op {
	case model.OpSelect, model.OpSleep:
	case model.OpSend, model.OpReceive:
		if len(frames) > 0 && frames[0].fn != nil { // out <- <-in
			f := frames[0]
			repeats = repeats || len(n.code.operands(f.fn, f.line, send))+len(n.code.operands(f.fn, f.line, receive)) > 1
		}
	default:
		repeats = true
	}
	m := n.enter(g, stack, frames, repeats)
	if act.wgGo {
		m = n.born[g].moment
	}
	if s.kind == "" || s.library != "" || s.inherited || len(m.frames) == 0 || m.frames[0].fn == nil {
		return s
	}
	for _, o := range n.code.operands(m.frames[0].fn, m.frames[0].line, act) {
		r := n.resolve(m, 0, o.expr, o.tail)
		r.id.kind, r.like.kind = act.kind, act.kind
		u := use{o.op, n.id(r)}
		if !slices.Contains(s.uses, u) {
			s.uses = append(s.uses, u)
		}
	}
	return s
}

// ends lists what can end a wait to do something.
var ends = map[model.Op][]model.Op{
	model.OpReceive: {model.OpSend, model.OpClose, model.OpCancel},
	model.OpSend:    {model.OpReceive}, // closing the channel ends it too, with a panic
	model.OpLock:    {model.OpUnlock},
	model.OpWait:    {model.OpDone, model.OpSignal},
}

// waitFor is what a goroutine was waiting to do, going by what ended it.
var waitFor = map[model.Op]model.Op{
	model.OpSend: model.OpReceive, model.OpReceive: model.OpSend, model.OpClose: model.OpReceive, model.OpCancel: model.OpReceive,
	model.OpUnlock: model.OpLock, model.OpDone: model.OpWait, model.OpSignal: model.OpWait,
}

// pair is a way to read a wait: what the waiter did and what the other side did to end
// it. A ref of -1 is unknown.
type pair struct{ waiter, waker use }

// match decides which object every wait was about.
func (n *namer) match(waits []*wait) {
	type open struct {
		w     *wait
		pairs []pair
	}
	var later []open
	for _, w := range waits {
		pairs := n.pairs(w)
		if len(pairs) != 1 {
			later = append(later, open{w, pairs})
			continue
		}
		if a, b := pairs[0].waiter.ref, pairs[0].waker.ref; a >= 0 && b >= 0 {
			n.join(a, b)
		}
		w.decide(pairs[0])
	}
	// By now more is known to be the same object, which can leave only one way. The next
	// best thing is the same variable, though maybe of another call.
	for _, same := range []func(a, b int) bool{
		func(a, b int) bool { return n.root(a) == n.root(b) },
		func(a, b int) bool { return n.refs[a].own && n.refs[a].like == n.refs[b].like },
	} {
		for i, o := range later {
			var found []pair
			for _, p := range o.pairs {
				if p.waiter.ref < 0 || p.waker.ref < 0 || !same(p.waiter.ref, p.waker.ref) {
					continue
				}
				if len(found) == 0 || p.waiter.op != found[0].waiter.op || n.root(p.waiter.ref) != n.root(found[0].waiter.ref) {
					found = append(found, p)
				}
			}
			if len(found) == 1 {
				n.join(found[0].waiter.ref, found[0].waker.ref)
				o.w.decide(found[0])
				later[i].pairs = nil
			}
		}
	}
}

func (w *wait) decide(p pair) {
	w.op, w.byOp = p.waiter.op, cmp.Or(p.waker.op, w.byOp)
	if w.ref = p.waiter.ref; w.ref < 0 {
		w.ref = p.waker.ref
	}
}

// pairs lists the ways to read w that make sense, and sets what is known of its ops
// whichever of them it turns out to be.
func (n *namer) pairs(w *wait) []pair {
	w.op, w.byOp = w.waiter.op, w.waker.op
	kind, waiter, waker := w.waiter.kind, w.waiter.uses, w.waker.uses
	switch {
	case w.waiter.library != "":
		w.byOp = ""
		return nil
	case w.end != nil && w.end.By == 0 && (w.op == model.OpSleep || kind == model.ObjectChannel):
		w.byOp = model.OpTimer
		waiter = slices.DeleteFunc(slices.Clone(waiter), func(u use) bool {
			return u.op != model.OpReceive || n.refs[u.ref].source == otherSource
		})
	case len(waiter) == 0: // it began before the trace or has no source: go by what ended it
		for _, u := range waker {
			if op := waitFor[u.op]; w.op == "" || w.op == model.OpSelect || w.op == op {
				waiter = append(waiter, use{op, -1})
			}
		}
		w.op, kind = cmp.Or(w.op, waitFor[w.byOp]), cmp.Or(kind, w.waker.kind)
	}
	if len(waker) == 0 {
		waker = []use{{w.waker.op, -1}}
	}

	var found []pair
	for _, a := range waiter {
		for _, b := range waker {
			known := b.op != "" && b.op != model.OpSelect
			if known && (!slices.Contains(ends[a.op], b.op) || kind != w.waker.kind) {
				continue
			}
			if p := (pair{a, b}); !slices.Contains(found, p) {
				found = append(found, p)
			}
		}
	}
	if len(found) == 0 && len(waiter) == 1 && waiter[0].ref >= 0 {
		// Only the other side is a riddle.
		w.byOp = ""
		return []pair{{waiter[0], use{"", -1}}}
	}
	if w.byOp == model.OpCancel && len(found) > 1 {
		done := slices.DeleteFunc(slices.Clone(found), func(p pair) bool {
			return p.waiter.ref < 0 || !strings.HasSuffix(n.refs[p.waiter.ref].id.name, ".Done()")
		})
		if len(done) > 0 {
			return done
		}
	}
	return found
}

// id returns the index of r in refs.
func (n *namer) id(r ref) int {
	if i, ok := n.ids[r.id]; ok {
		return i
	}
	i := len(n.refs)
	n.ids[r.id] = i
	n.refs = append(n.refs, r)
	n.up = append(n.up, i)
	return i
}

func (n *namer) root(i int) int {
	for n.up[i] != i {
		n.up[i] = n.up[n.up[i]]
		i = n.up[i]
	}
	return i
}

func (n *namer) join(i, j int) { n.up[n.root(i)] = n.root(j) }

// write puts the result into the events.
func (n *namer) write(waits []*wait) {
	// The best name of an object is the one from the outermost function. Between those,
	// "mu" is better than "c.L", and the one seen first better than a later one.
	best := map[int]int{}
	for i, r := range n.refs {
		o, ok := best[n.root(i)]
		if !ok || cmp.Or(cmp.Compare(r.level, n.refs[o].level), strings.Count(r.id.name, ".")-strings.Count(n.refs[o].id.name, ".")) < 0 {
			best[n.root(i)] = i
		}
	}

	type key struct {
		root    int
		library string
	}
	index := map[key]int{}
	names := map[model.SyncObject][]int{}
	distinct := n.distinct()
	n.sum.Objects = []model.SyncObject{{}}
	for _, w := range waits {
		k, o := key{-1, w.waiter.library}, model.SyncObject{Kind: model.ObjectLibrary, Name: w.waiter.library}
		if w.ref >= 0 {
			k = key{root: n.root(w.ref)}
			o = model.SyncObject{Kind: cmp.Or(w.waiter.kind, w.waker.kind), Name: label(n.refs[best[k.root]].id.name)}
		}
		if (k != key{-1, ""}) && index[k] == 0 {
			index[k] = len(n.sum.Objects)
			n.sum.Objects = append(n.sum.Objects, o)
			if distinct[k.root] {
				names[o] = append(names[o], index[k])
			}
		}
		if e := w.begin; e != nil {
			e.Object, e.Op = index[k], w.op
		}
		if e := w.end; e != nil {
			e.Object, e.Op, e.ByOp = index[k], w.op, w.byOp
		}
	}
	for object, objects := range names {
		if len(objects) > 1 {
			for i, o := range objects {
				n.sum.Objects[o].Name = fmt.Sprintf("%s #%d", object.Name, i+1)
			}
		}
	}
}

// distinct returns the objects that are surely not the same as any other: they have a
// name whose variable got a new object, and no other object may be that one.
func (n *namer) distinct() map[int]bool {
	type like struct{ version, root int }
	likes := map[refID][]like{}
	add := func(i int, r ref) (refID, like) {
		k, l := r.like, like{r.like.version, n.root(i)}
		k.version = 0
		return k, l
	}
	for i, r := range n.refs {
		if k, l := add(i, r); !slices.Contains(likes[k][max(0, len(likes[k])-8):], l) {
			likes[k] = append(likes[k], l)
		}
	}
	found := map[int]bool{}
	for i, r := range n.refs {
		if !r.own {
			continue
		}
		k, l := add(i, r)
		if !slices.ContainsFunc(likes[k], func(o like) bool {
			return o.root != l.root && (o.version == l.version || o.version == anyVersion || l.version == anyVersion)
		}) {
			found[l.root] = true
		}
	}
	return found
}

// label shortens the name of a channel that comes straight out of a call.
func label(name string) string {
	if i := strings.IndexByte(name, '('); i > 0 && strings.HasSuffix(name, ")") && !strings.HasSuffix(name, "()") {
		return name[:i] + "(…)"
	}
	return name
}
