package naming

import (
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
)

// frame is a call of one of the traced program's own functions.
type frame struct {
	name string    // the function as the trace calls it
	fn   *function // nil when its source is unknown
	line int
	// via is whether a library called it that may do so more than once.
	via bool
	// call tells calls of the same function by the same goroutine apart. Often the trace
	// does not show whether a function returned and was called again. It then gets
	// another call, but keeps its era: frames with different eras are different calls
	// for sure, frames of one era may be the same.
	call, era int
}

// callsOnce are the library functions that start a goroutine of the program's own and
// call its function only once.
var callsOnce = map[string]bool{
	"testing.tRunner":                              true,
	"sync.(*WaitGroup).Go.func1":                   true,
	"golang.org/x/sync/errgroup.(*Group).Go.func1": true,
}

// action is what a stack says its goroutine was doing.
type action struct {
	op   model.Op
	kind model.ObjectKind
	// condLock is set for the lock that sync.Cond.Wait releases and takes again.
	condLock bool
	// wgGo is set when a goroutine started by WaitGroup.Go returns.
	wgGo bool
	// inherited is set when a context ends because its parent did.
	inherited bool
	// library is the function of a library the program called when the rest of the
	// stack is that library's own business. A wait then has no op.
	library string
}

var (
	send    = action{op: model.OpSend, kind: model.ObjectChannel}
	receive = action{op: model.OpReceive, kind: model.ObjectChannel}
	lock    = action{op: model.OpLock, kind: model.ObjectMutex}
	unlock  = action{op: model.OpUnlock, kind: model.ObjectMutex}
	done    = action{op: model.OpDone, kind: model.ObjectWaitGroup}
)

// actions maps the library frames of a stack, innermost first, to what the
// program's own line below them does. Only an exact match counts: a stack with
// anything else in it is a wait inside a library or the garbage collector. The
// frames are the same from Go 1.22 to 1.27.
var actions = map[string]action{
	"runtime.chansend1":                       send,
	"runtime.selectnbsend":                    send,
	"runtime.chansend < runtime.selectnbsend": send,
	"runtime.chanrecv1":                       receive,
	"runtime.chanrecv2":                       receive,
	"runtime.selectnbrecv":                    receive,
	"runtime.chanrecv < runtime.selectnbrecv": receive,
	"runtime.selectgo":                        {op: model.OpSelect, kind: model.ObjectChannel},
	"runtime.closechan":                       {op: model.OpClose, kind: model.ObjectChannel},
	"":                                        {op: model.OpClose, kind: model.ObjectChannel}, // the tracer leaves closechan out

	"time.Sleep": {op: model.OpSleep},

	"sync.(*Mutex).Lock":                            lock,
	"sync.(*RWMutex).Lock":                          lock,
	"sync.(*RWMutex).RLock":                         lock,
	"sync.(*Mutex).Lock < sync.(*RWMutex).Lock":     lock,
	"sync.(*Mutex).Unlock":                          unlock,
	"sync.(*RWMutex).Unlock":                        unlock,
	"sync.(*RWMutex).RUnlock":                       unlock,
	"sync.(*Mutex).Unlock < sync.(*RWMutex).Unlock": unlock,

	"sync.(*WaitGroup).Wait":                         {op: model.OpWait, kind: model.ObjectWaitGroup},
	"sync.(*WaitGroup).Add":                          done,
	"sync.(*WaitGroup).Add < sync.(*WaitGroup).Done": done,

	"sync.(*Cond).Wait":      {op: model.OpWait, kind: model.ObjectCond},
	"sync.(*Cond).Signal":    {op: model.OpSignal, kind: model.ObjectCond},
	"sync.(*Cond).Broadcast": {op: model.OpSignal, kind: model.ObjectCond},
}

const condWait = " < sync.(*Cond).Wait"

// split separates a stack into what it says its goroutine was doing and the
// program's own frames. existing is set for the stack of a goroutine that was
// already there when the trace started.
func (n *namer) split(stack int, existing bool) (action, []frame) {
	var lib []string
	var own []frame
	for _, f := range n.sum.Stacks[stack] {
		switch {
		case f.Own:
			own = append(own, frame{name: f.Func, fn: n.code.find(f), line: f.Line})
		case len(own) == 0:
			lib = append(lib, f.Func)
		case !callsOnce[f.Func]:
			own[len(own)-1].via = true
		}
	}
	if existing { // written down with the runtime's inner frames still on it
		for i := range lib {
			if _, ok := actions[strings.Join(lib[i:], " < ")]; ok && !inGC(lib[:i]) {
				lib = lib[i:]
				break
			}
		}
	}
	return classify(lib, len(own) > 0), own
}

// classify tells what the library frames of a stack say. direct is whether one of
// the program's own lines called them.
func classify(lib []string, direct bool) action {
	if len(lib) == 0 && !direct {
		return action{}
	}
	all := strings.Join(lib, " < ")
	if direct {
		if a, ok := actions[all]; ok {
			return a
		}
		if inner, ok := strings.CutSuffix(all, condWait); ok {
			if a := actions[inner]; a.kind == model.ObjectMutex {
				a.condLock = true
				return a
			}
		}
	}
	if inGC(lib) {
		return action{library: "garbage collector"}
	}
	if lib[0] == "sync.(*WaitGroup).Add" && strings.HasPrefix(lib[len(lib)-1], "sync.(*WaitGroup).Go.") {
		return action{op: model.OpDone, kind: model.ObjectWaitGroup, wgGo: true}
	}
	outer := lib[len(lib)-1]
	a := action{library: outer[strings.LastIndexByte(outer, '/')+1:]}
	if lib[0] == "context.(*cancelCtx).cancel" {
		a.op, a.kind = model.OpCancel, model.ObjectChannel
		a.inherited = slices.Contains(lib[1:], lib[0])
		if !slices.ContainsFunc(lib, func(f string) bool { return !strings.HasPrefix(f, "context.") }) {
			a.library = ""
		}
	} else if in, ok := actions[lib[0]]; ok && lib[0] != "" {
		a.op, a.kind = in.op, in.kind
	}
	return a
}

func inGC(lib []string) bool {
	return slices.ContainsFunc(lib, func(f string) bool { return strings.HasPrefix(f, "runtime.gc") })
}
