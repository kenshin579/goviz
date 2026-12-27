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
)

type namer struct {
	sum  *model.TraceSummary
	code *code
	// running is whether some goroutine of the program was already waiting or about
	// to run when the trace started.
	running bool

	last  map[int64][]frame // the program's frames of each goroutine's last event
	calls map[callKey]int
	born  map[int64]birth
	level map[int64]int // of the outermost frame, for goroutines started in the trace
	nth   int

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

// Name fills in sum.Objects and the Object, Op and ByOp of its events, reading the
// traced program's source from src.
func Name(sum *model.TraceSummary, src Source) {
	n := newNamer(sum, src)
	waits := n.waits()
	n.match(waits)
	n.write(waits)
}

func newNamer(sum *model.TraceSummary, src Source) *namer {
	n := &namer{
		sum:   sum,
		code:  load(sum.Stacks, src),
		last:  map[int64][]frame{},
		calls: map[callKey]int{},
		born:  map[int64]birth{},
		level: map[int64]int{},
		ids:   map[refID]int{},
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
			if _, frames := n.split(e.ByStack, false); len(frames) > 0 {
				m := n.enter(e.By, frames, false)
				n.born[e.GoID] = birth{m, e.BySite}
				n.level[e.GoID] = n.outermost(m) + len(frames)
			}
		case model.EventBlock, model.EventExisting:
			if e.State == model.StateBlocked {
				w := &wait{begin: e, ref: -1}
				if e.Site != 0 { // else it is no wait of the program itself
					w.waiter = n.side(e.GoID, e.Stack, e.Kind == model.EventExisting)
				}
				waits := ends[w.waiter.op] != nil || w.waiter.op == model.OpSelect || w.waiter.op == model.OpSleep
				if !waits || w.waiter.library != "" {
					w.waiter.action = action{library: w.waiter.library}
				}
				open[e.GoID] = w
				all = append(all, w)
			}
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
	if s.kind == "" || s.library != "" {
		return s
	}
	var m moment
	if act.wgGo {
		b, ok := n.born[g]
		if !ok {
			return s
		}
		m = b.moment
	} else {
		if len(frames) == 0 {
			return s
		}
		repeats := s.op != model.OpSend && s.op != model.OpReceive && s.op != model.OpSelect
		m = n.enter(g, frames, repeats)
	}
	if m.frames[0].fn == nil || s.inherited {
		return s
	}
	for _, o := range n.code.operands(m.frames[0].fn, m.frames[0].line, act) {
		u := use{o.op, n.id(n.resolve(m, 0, o.expr, o.tail))}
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
	// By now more is known to be the same object, which can leave only one way.
	for _, o := range later {
		var same []pair
		for _, p := range o.pairs {
			if p.waiter.ref < 0 || p.waker.ref < 0 || n.root(p.waiter.ref) != n.root(p.waker.ref) {
				continue
			}
			if len(same) == 0 || p.waiter.op != same[0].waiter.op || n.root(p.waiter.ref) != n.root(same[0].waiter.ref) {
				same = append(same, p)
			}
		}
		if len(same) == 1 {
			o.w.decide(same[0])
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
	settled := map[int]bool{} // else it may be the same as another object
	for i, r := range n.refs {
		if r.id.nth == 0 {
			settled[n.root(i)] = true
		}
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
	names := map[string][]int{}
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
			if settled[k.root] {
				names[o.Name] = append(names[o.Name], index[k])
			}
		}
		if e := w.begin; e != nil {
			e.Object, e.Op = index[k], w.op
		}
		if e := w.end; e != nil {
			e.Object, e.Op, e.ByOp = index[k], w.op, w.byOp
		}
	}
	for name, objects := range names {
		if len(objects) > 1 {
			for i, o := range objects {
				n.sum.Objects[o].Name = fmt.Sprintf("%s #%d", name, i+1)
			}
		}
	}
}

// label shortens the name of a channel that comes straight out of a call.
func label(name string) string {
	if i := strings.IndexByte(name, '('); i > 0 && strings.HasSuffix(name, ")") && !strings.HasSuffix(name, "()") {
		return name[:i] + "(…)"
	}
	return name
}
