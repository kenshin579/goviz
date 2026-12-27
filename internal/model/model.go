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
	// the trace and ended within its first second or so.
	Site   int `json:"site,omitempty"`
	BySite int `json:"bySite,omitempty"`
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
}

// Goroutine is one goroutine's full lifetime and timeline.
type Goroutine struct {
	ID        int64      `json:"id"`
	Name      string     `json:"name"`             // best-effort start function, may be ""
	Parent    int64      `json:"parent,omitempty"` // creator, 0 if created before the trace
	CreatedAt Time       `json:"createdAt"`
	EndedAt   Time       `json:"endedAt"` // 0 if it never ended within the trace
	Intervals []Interval `json:"intervals"`
	Regions   []Region   `json:"regions,omitempty"`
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
	// Stacks are what Event.Stack and Event.ByStack point to, innermost call first.
	// Stacks[0] is empty. Views get Sites instead, so these stay on the Go side.
	Stacks [][]Frame `json:"-"`
}
