// Package model defines the normalized, frontend-ready representation of a
// parsed Go execution trace. It contains no parsing logic.
package model

// Time is a trace timestamp in the raw units reported by the trace reader
// (nanoseconds since an arbitrary trace-relative origin). The frontend
// normalizes against TraceSummary.StartTime for display.
type Time int64

// State is the scheduling state of a goroutine during an interval.
type State string

const (
	StateRunning  State = "running"  // executing on a processor
	StateRunnable State = "runnable" // ready to run, waiting for a processor
	StateBlocked  State = "blocked"  // waiting (channel, mutex, syscall, ...)
)

// Interval is a contiguous span during which a goroutine held a single State.
type Interval struct {
	Start Time  `json:"start"`
	End   Time  `json:"end"`
	State State `json:"state"`
	// BlockReason is set only when State == StateBlocked, e.g. "chan send",
	// "chan receive", "sync.Mutex.Lock", "syscall". Empty otherwise.
	BlockReason string `json:"blockReason,omitempty"`
}

// Duration returns the length of the interval in raw trace units.
func (iv Interval) Duration() Time { return iv.End - iv.Start }

// Region is a named, nestable time span within a single goroutine, from a
// runtime/trace.WithRegion/StartRegion call.
type Region struct {
	Start Time   `json:"start"`
	End   Time   `json:"end"`
	Name  string `json:"name"`  // the region type string passed to WithRegion
	Depth int    `json:"depth"` // nesting depth, 0 = outermost
	Task  uint64 `json:"task"`  // owning task id (0 = none/background)
}

// Log is a point-in-time event from a runtime/trace.Log/Logf call.
type Log struct {
	Time     Time   `json:"time"`
	GoID     int64  `json:"goId"`
	Category string `json:"category"`
	Message  string `json:"message"`
	Task     uint64 `json:"task"`
}

// Task is a runtime/trace.NewTask logical operation: a time span that may cross
// goroutines and nest under a parent task.
type Task struct {
	ID     uint64 `json:"id"`
	Parent uint64 `json:"parent"`
	Name   string `json:"name"`
	Start  Time   `json:"start"`
	End    Time   `json:"end"`
}

// EventKind names a change in a goroutine's scheduling state.
type EventKind string

const (
	EventExisting EventKind = "existing" // was already there when the trace started
	EventCreate   EventKind = "create"   // was started by By with a go statement
	EventBlock    EventKind = "block"    // started waiting for something
	EventWake     EventKind = "wake"     // stopped waiting and queued for a processor
	EventRun      EventKind = "run"      // got a processor
	EventYield    EventKind = "yield"    // lost its processor but could keep running
	EventEnd      EventKind = "end"      // returned
)

// Op is what a goroutine did to a SyncObject.
type Op string

const (
	// What a goroutine waits to do (Event.Op).
	OpSend    Op = "send"
	OpReceive Op = "receive"
	OpSelect  Op = "select" // one of several cases, and it is not known which
	OpLock    Op = "lock"
	OpWait    Op = "wait" // for a sync.WaitGroup or a sync.Cond
	OpSleep   Op = "sleep"

	// What ends a wait (Event.ByOp), next to OpSend, OpReceive and OpSelect.
	OpClose  Op = "close"
	OpCancel Op = "cancel" // of a context
	OpUnlock Op = "unlock"
	OpDone   Op = "done"
	OpSignal Op = "signal" // or broadcast
	OpTimer  Op = "timer"  // no goroutine did it: time.Sleep, time.After, a ticker
)

// ObjectKind is what sort of thing a SyncObject is.
type ObjectKind string

const (
	ObjectChannel   ObjectKind = "channel" // also the channel behind ctx.Done()
	ObjectMutex     ObjectKind = "mutex"   // sync.Mutex or sync.RWMutex
	ObjectWaitGroup ObjectKind = "waitgroup"
	ObjectCond      ObjectKind = "cond"
	// ObjectLibrary is not one object: Name is the function the program called, and
	// the wait was somewhere inside it, on something the program cannot see.
	ObjectLibrary ObjectKind = "library"
)

// SyncObject is a channel, a lock or something else that goroutines wait for. It is not
// called Object, as that would hide JavaScript's own in the generated bindings.
type SyncObject struct {
	Kind ObjectKind `json:"kind"`
	// Name is what the program calls it: "jobs", "s.mu", "ctx.Done()". It comes from
	// the outermost function that has a name for it. Different objects with the same
	// name are numbered: "reply #1", "reply #2". Objects with the same name and no
	// number may also be one: the source does not say whether chans[i] is still the
	// channel it was before.
	Name string `json:"name"`
}

// NoProc is Event.Proc when no processor was involved.
const NoProc int64 = -1

// Event is one state change of one goroutine. TraceSummary.Events lists them in
// time order, so a view can step through a trace one change at a time.
//
// Numbers that may be 0 use omitempty rather than omitzero: Wails makes only those
// optional in the generated TypeScript.
type Event struct {
	// Time is when the change happened. For EventExisting it is the start of the
	// trace: the tracer writes a goroutine's state before anything else about that
	// goroutine, so the state has held since then.
	Time  Time      `json:"time"`
	Kind  EventKind `json:"kind"`
	GoID  int64     `json:"goId"`
	State State     `json:"state,omitempty"` // state from here on, empty after EventEnd
	// Proc is the processor (P) that made the change, or NoProc. For EventRun it is
	// the one GoID runs on, for EventCreate and EventWake the one By runs on.
	Proc int64 `json:"proc"`
	// By is the goroutine that created or woke GoID. It is 0 for other kinds, and
	// when no goroutine did it: a timer, the network poller, a finished syscall.
	By int64 `json:"by,omitempty"`
	// Reason is what GoID waits for (EventBlock) or waited for (EventWake), in the
	// words of Interval.BlockReason. For EventYield it is why the processor was lost.
	Reason string `json:"reason,omitempty"`
	// Site is the line of the traced program GoID is at: where it waits or waited,
	// where it lost its processor, or where a new goroutine begins. BySite is the
	// line that created or woke it. Both index TraceSummary.Sites, 0 is unknown.
	// The tracer does not record where a goroutine waited if the wait began before
	// the trace and ended within its first second or so. When a goroutine started by
	// WaitGroup.Go wakes someone by returning, BySite is the line that started it.
	Site   int `json:"site,omitempty"`
	BySite int `json:"bySite,omitempty"`
	// Object is what GoID waits or waited for, as an index in TraceSummary.Objects. 0
	// is unknown. It is set for EventBlock, EventWake and a blocked EventExisting, and
	// so is Op, what GoID wants to do with it. When GoID waits in a select, both are
	// about the case that ended the wait. ByOp is what By did to end it (EventWake).
	Object int `json:"object,omitempty"`
	Op     Op  `json:"op,omitempty"`
	ByOp   Op  `json:"byOp,omitempty"`
	// Stack and ByStack are the full stacks behind Site and BySite. They index
	// TraceSummary.Stacks, 0 is unknown.
	Stack   int `json:"-"`
	ByStack int `json:"-"`
}

// Frame is one line of code in a stack.
type Frame struct {
	Func string `json:"func"`
	File string `json:"file"` // as recorded in the trace, always with forward slashes
	Line int    `json:"line"`
	// Own is whether the line belongs to the traced program itself, not to the
	// standard library, a dependency or generated code.
	Own bool `json:"-"`
}

// Goroutine is one goroutine's full lifetime and timeline.
type Goroutine struct {
	ID   int64  `json:"id"`
	Name string `json:"name"` // best-effort start function, may be ""
	// Label is what to call it, the way the program does: "worker" for go worker(jobs),
	// "run:17" for a function literal on line 17 of run, "func:17" for one in a test. It is
	// "" when nothing is known.
	// Package naming fills it in.
	Label string `json:"label,omitempty"`
	// Nth numbers the goroutines of one Run that have the same Label, from 1. It is 0
	// when there is only one.
	Nth       int        `json:"nth,omitempty"`
	Parent    int64      `json:"parent,omitempty"` // creator, 0 if created before the trace
	CreatedAt Time       `json:"createdAt"`
	EndedAt   Time       `json:"endedAt"` // 0 if it never ended within the trace
	Intervals []Interval `json:"intervals"`
	Regions   []Region   `json:"regions,omitempty"`
}

// Run is a part of the trace to look at on its own: one test, or the whole program.
type Run struct {
	// Name is the test, or "main". It is "" when the trace does not show main.
	Name string `json:"name"`
	// Goroutines are those that ran code of the program itself, in the order they
	// appear. The one the run began with comes first. Others, of the runtime or a
	// library, are in no run.
	Goroutines []int64 `json:"goroutines"`
	Start      Time    `json:"start"`
	End        Time    `json:"end"`
}

// SourceFile is a file of the traced program that some Site is in.
type SourceFile struct {
	Path string `json:"path"` // as in Frame.File
	Text string `json:"text"`
	// Missing is set when the file was not found. Text is then empty.
	Missing bool `json:"missing,omitempty"`
	// Changed is set when the file cannot be what the program was built from: some
	// function is not where the trace says. Lines may then be off.
	Changed bool `json:"changed,omitempty"`
}

// EdgeCategory is the inferred synchronization mechanism behind a causal edge.
type EdgeCategory string

const (
	CategoryChannel EdgeCategory = "channel"
	CategoryMutex   EdgeCategory = "mutex"
	CategoryOther   EdgeCategory = "other"
)

// CausalEdge records that goroutine From unblocked goroutine To at Time.
// The trace does not expose channel identities or transferred values, so
// Category is inferred from To's block reason and is best-effort.
type CausalEdge struct {
	From     int64        `json:"from"`
	To       int64        `json:"to"`
	Time     Time         `json:"time"`
	Category EdgeCategory `json:"category"`
}

// TraceSummary is the complete rendering-ready result of parsing a trace.
type TraceSummary struct {
	StartTime  Time         `json:"startTime"`
	EndTime    Time         `json:"endTime"`
	Goroutines []Goroutine  `json:"goroutines"`
	Edges      []CausalEdge `json:"edges"`
	Logs       []Log        `json:"logs,omitempty"`
	Tasks      []Task       `json:"tasks,omitempty"`
	// Procs is how many processors the program could use at most (GOMAXPROCS).
	Procs  int     `json:"procs"`
	Events []Event `json:"events"`
	// Sites are the lines Event.Site and Event.BySite point to. Sites[0] is empty.
	Sites []Frame `json:"sites"`
	// Objects are what Event.Object points to. Objects[0] is empty. Package naming
	// fills them in, from the source code of the traced program.
	Objects []SyncObject `json:"objects,omitempty"`
	// Runs are the parts to look at one at a time, tests first. There is always one.
	// Package runs fills them in.
	Runs []Run `json:"runs"`
	// Files is the code Sites are in. Package source fills it in.
	Files []SourceFile `json:"files"`
	// Stacks are what Event.Stack and Event.ByStack point to, innermost call first.
	// Stacks[0] is empty. Views get Sites instead, so these stay on the Go side.
	Stacks [][]Frame `json:"-"`
}
