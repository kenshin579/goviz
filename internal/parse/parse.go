// Package parse turns a Go 1.22+ execution trace into a model.TraceSummary in a
// single forward pass over the event stream.
package parse

import (
	"cmp"
	"errors"
	"io"
	"slices"
	"sort"

	exptrace "golang.org/x/exp/trace"

	"github.com/kenshin579/goviz/internal/causality"
	"github.com/kenshin579/goviz/internal/model"
)

// openRegion is an in-progress region awaiting its EventRegionEnd.
type openRegion struct {
	name  string
	start model.Time
	depth int
	task  uint64
}

// gobuilder accumulates the in-progress state for one goroutine. openStart and
// the other bookkeeping fields live here (not on model.Goroutine) so they never
// leak into the serialized output.
type gobuilder struct {
	g           model.Goroutine
	created     bool
	hasOpen     bool         // an interval is currently open
	curState    model.State  // state of the open interval
	curReason   string       // block reason of the open interval (if blocked)
	lastWait    string       // reason of the most recent GoWaiting transition
	openStart   model.Time   // start time of the currently open interval
	waitStack   int          // where it last started waiting, as an Event.Stack
	regionStack []openRegion // in-progress (unclosed) regions for this goroutine
}

func (b *gobuilder) openAt(t model.Time) {
	b.openStart = t
	b.hasOpen = true
}

// Parse reads an execution trace and returns the normalized summary.
func Parse(r io.Reader) (*model.TraceSummary, error) {
	rd, err := exptrace.NewReader(r)
	if err != nil {
		return nil, err
	}

	builders := map[int64]*gobuilder{}
	// What is always in the JSON starts out empty, not nil: null would break the views.
	edges := []model.CausalEdge{}
	events := []model.Event{}
	var logs []model.Log
	stacks := newStackTable()
	procs := 0
	tasks := map[uint64]*model.Task{}
	var minT, maxT model.Time
	haveTime := false

	get := func(id int64) *gobuilder {
		b := builders[id]
		if b == nil {
			b = &gobuilder{g: model.Goroutine{ID: id, Intervals: []model.Interval{}}}
			builders[id] = b
		}
		return b
	}

	for {
		ev, err := rd.ReadEvent()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}

		now := model.Time(ev.Time())
		if !haveTime {
			minT, maxT, haveTime = now, now, true
		} else {
			if now < minT {
				minT = now
			}
			if now > maxT {
				maxT = now
			}
		}

		switch ev.Kind() {
		case exptrace.EventRegionBegin:
			gid := int64(ev.Goroutine())
			if gid != int64(exptrace.NoGoroutine) {
				b := get(gid)
				b.regionStack = append(b.regionStack, openRegion{
					name:  ev.Region().Type,
					start: now,
					depth: len(b.regionStack),
					task:  uint64(ev.Region().Task),
				})
			}
			continue
		case exptrace.EventRegionEnd:
			gid := int64(ev.Goroutine())
			if gid != int64(exptrace.NoGoroutine) {
				b := get(gid)
				if n := len(b.regionStack); n > 0 {
					reg := b.regionStack[n-1]
					b.regionStack = b.regionStack[:n-1]
					b.g.Regions = append(b.g.Regions, model.Region{
						Start: reg.start, End: now, Name: reg.name, Depth: reg.depth, Task: reg.task,
					})
				}
			}
			continue
		case exptrace.EventLog:
			// A log without a goroutine context keeps GoID == NoGoroutine; the
			// frontend groups logs by GoID, so it simply won't attach to a lane.
			lg := ev.Log()
			logs = append(logs, model.Log{
				Time: now, GoID: int64(ev.Goroutine()), Category: lg.Category, Message: lg.Message, Task: uint64(lg.Task),
			})
			continue
		case exptrace.EventTaskBegin:
			tk := ev.Task()
			t := tasks[uint64(tk.ID)]
			if t == nil {
				t = &model.Task{ID: uint64(tk.ID)}
				tasks[uint64(tk.ID)] = t
			}
			t.Parent = uint64(tk.Parent)
			t.Name = tk.Type
			t.Start = now
			continue
		case exptrace.EventTaskEnd:
			tk := ev.Task()
			t := tasks[uint64(tk.ID)]
			if t == nil {
				t = &model.Task{ID: uint64(tk.ID), Parent: uint64(tk.Parent), Name: tk.Type, Start: minT}
				tasks[uint64(tk.ID)] = t
			}
			t.End = now
			continue
		case exptrace.EventMetric:
			if m := ev.Metric(); m.Name == "/sched/gomaxprocs:threads" {
				procs = max(procs, int(m.Value.Uint64()))
			}
			continue
		}

		if ev.Kind() != exptrace.EventStateTransition {
			continue
		}
		st := ev.StateTransition()
		if st.Resource.Kind != exptrace.ResourceGoroutine {
			continue
		}

		id := int64(st.Resource.Goroutine())
		from, to := st.Goroutine()
		if from == to {
			// The tracer starts a new generation about every second and writes the
			// state of every goroutine again. Nothing changed, and these events carry
			// no reason, so taking one for a new wait would lose why it is blocked.
			continue
		}
		b := get(id)

		// The goroutine that executed this event, if it acted on another one.
		by := int64(ev.Goroutine())
		if by == int64(exptrace.NoGoroutine) || by == id {
			by = 0
		}

		e := model.Event{Time: now, Kind: kindOf(from, to), GoID: id, Proc: int64(ev.Proc())}
		if to != exptrace.GoNotExist {
			e.State, e.Reason = mapState(to, st.Reason)
			e.Stack = stacks.id(st.Stack)
		}
		switch e.Kind {
		case model.EventExisting:
			// Unless it runs, whoever wrote its state is on some unrelated processor.
			if to != exptrace.GoRunning {
				e.Proc = model.NoProc
			}
			b.waitStack = e.Stack
		case model.EventCreate:
			b.g.Parent = by
			e.By, e.ByStack = by, stacks.idBy(by, ev.Stack())
		case model.EventBlock:
			b.waitStack = e.Stack
		case model.EventWake:
			e.Reason, e.Stack = b.curReason, b.waitStack
			e.By, e.ByStack = by, stacks.idBy(by, ev.Stack())
		case model.EventYield:
			e.Reason = st.Reason
		}
		events = append(events, e)

		// Close any open interval at this transition time.
		if b.hasOpen {
			iv := model.Interval{Start: b.openStart, End: now, State: b.curState}
			if b.curState == model.StateBlocked {
				iv.BlockReason = b.curReason
			}
			b.g.Intervals = append(b.g.Intervals, iv)
			b.hasOpen = false
		}

		// Record creation the first time the goroutine leaves a non-existent state.
		if !b.created && (from == exptrace.GoNotExist || from == exptrace.GoUndetermined) {
			b.g.CreatedAt = now
			b.created = true
		}

		// Causal edge: a Waiting -> Runnable transition means the goroutine that
		// executed this event woke up the resource goroutine.
		if from == exptrace.GoWaiting && to == exptrace.GoRunnable && by != 0 {
			edges = append(edges, model.CausalEdge{
				From:     by,
				To:       id,
				Time:     now,
				Category: causality.Classify(b.lastWait),
			})
		}

		// Remember the reason we entered Waiting, for edge classification.
		if to == exptrace.GoWaiting {
			b.lastWait = st.Reason
		}

		// Goroutine ended: record end time, leave no open interval.
		if to == exptrace.GoNotExist {
			b.g.EndedAt = now
			continue
		}

		// Best-effort name: on goroutine creation (NotExist/Undetermined → *) the
		// state-transition stack holds the goroutine's start function. Falling back
		// to GoRunning captures it for goroutines whose creation we missed, though
		// in practice GoRunning transitions carry an empty stack in Go 1.22+ traces.
		if b.g.Name == "" {
			if from == exptrace.GoNotExist || from == exptrace.GoUndetermined {
				b.g.Name = startFunc(st.Stack)
			} else if to == exptrace.GoRunning {
				b.g.Name = startFunc(st.Stack)
			}
		}

		// Open the new interval.
		b.curState, b.curReason = mapState(to, st.Reason)
		b.openAt(now)
	}

	// Close intervals still open at trace end.
	for _, b := range builders {
		if b.hasOpen {
			iv := model.Interval{Start: b.openStart, End: maxT, State: b.curState}
			if b.curState == model.StateBlocked {
				iv.BlockReason = b.curReason
			}
			b.g.Intervals = append(b.g.Intervals, iv)
			b.hasOpen = false
		}
		for _, reg := range b.regionStack {
			b.g.Regions = append(b.g.Regions, model.Region{
				Start: reg.start, End: maxT, Name: reg.name, Depth: reg.depth, Task: reg.task,
			})
		}
		b.regionStack = nil
		sort.Slice(b.g.Regions, func(i, j int) bool {
			if b.g.Regions[i].Start != b.g.Regions[j].Start {
				return b.g.Regions[i].Start < b.g.Regions[j].Start
			}
			return b.g.Regions[i].Depth < b.g.Regions[j].Depth
		})
	}

	gs := make([]model.Goroutine, 0, len(builders))
	for _, b := range builders {
		gs = append(gs, b.g)
	}
	sort.Slice(gs, func(i, j int) bool { return gs[i].ID < gs[j].ID })

	sort.Slice(logs, func(i, j int) bool { return logs[i].Time < logs[j].Time })

	taskList := make([]model.Task, 0, len(tasks))
	for _, t := range tasks {
		if t.End == 0 {
			t.End = maxT // unended task: extend to trace end
		}
		taskList = append(taskList, *t)
	}
	sort.Slice(taskList, func(i, j int) bool { return taskList[i].Start < taskList[j].Start })

	sites, siteOf := stacks.sites()
	for i := range events {
		e := &events[i]
		e.Site, e.BySite = siteOf[e.Stack], siteOf[e.ByStack]
		if e.Kind == model.EventExisting {
			e.Time = minT
		}
	}
	slices.SortStableFunc(events, func(a, b model.Event) int { return cmp.Compare(a.Time, b.Time) })

	return &model.TraceSummary{
		StartTime:  minT,
		EndTime:    maxT,
		Goroutines: gs,
		Edges:      edges,
		Logs:       logs,
		Tasks:      taskList,
		Procs:      procs,
		Events:     events,
		Sites:      sites,
		Stacks:     stacks.stacks,
	}, nil
}

// kindOf names the change from one trace GoState to another. A syscall counts as
// waiting, the same way mapState shows it.
func kindOf(from, to exptrace.GoState) model.EventKind {
	switch {
	case from == exptrace.GoUndetermined:
		return model.EventExisting
	case from == exptrace.GoNotExist:
		return model.EventCreate
	case to == exptrace.GoNotExist:
		return model.EventEnd
	case to == exptrace.GoRunning:
		return model.EventRun
	case to == exptrace.GoRunnable && from == exptrace.GoRunning:
		return model.EventYield
	case to == exptrace.GoRunnable:
		return model.EventWake
	default:
		return model.EventBlock
	}
}

// mapState converts a trace GoState into our display State plus a reason.
func mapState(s exptrace.GoState, reason string) (model.State, string) {
	switch s {
	case exptrace.GoRunning:
		return model.StateRunning, ""
	case exptrace.GoRunnable:
		return model.StateRunnable, ""
	case exptrace.GoWaiting:
		return model.StateBlocked, reason
	case exptrace.GoSyscall:
		// The trace records a per-syscall reason, but we collapse all syscalls to
		// a single "syscall" label so that the UI groups them consistently.
		return model.StateBlocked, "syscall"
	default:
		// GoNotExist and any future GoStates added by the runtime are treated as
		// Runnable so they never silently drop from the timeline.
		return model.StateRunnable, ""
	}
}

// startFunc returns the outermost (start) function of a stack, best-effort.
func startFunc(s exptrace.Stack) string {
	last := ""
	for f := range s.Frames() {
		if f.Func != "" {
			last = f.Func
		}
	}
	return last
}
