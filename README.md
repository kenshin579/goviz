<img src="frontend/src/assets/images/logo.svg" alt="" width="96" height="96">

# GoViz

A desktop tool for **seeing** Go concurrency. `goviz` reads a standard Go execution trace and plays it back event by event: a goroutine timeline, a live goroutine graph and **your own source code** next to them, all at the same moment. Step through it and see who waits at which line, and which line woke them.

It is built on the same official trace data that `go tool trace` consumes (produced by `runtime/trace`), so it works with any Go 1.22+ program **without patching the runtime**.

## Why

The inspiration, [divan/gotrace](https://github.com/divan/gotrace), made goroutine concurrency wonderfully tangible — but it patched the Go runtime to collect events, and that approach broke with each Go release and became unmaintained. `goviz` deliberately uses only the stable, public Go 1.22+ execution-trace format (via `golang.org/x/exp/trace`), trading some richness for longevity.

## Features

- **Timeline** — one lane per goroutine; colored segments for running / runnable / blocked state; hover an interval to see its block reason and what it waited for, by the name your code gives it (e.g. `chan receive · channel jobs`).
- **Live graph** — goroutines as nodes colored by their state *at the current playhead*, connected by inferred causal edges; edges light up when they fire near the playhead. Hover an edge to see which channels or locks it goes through.
- **Source code** — the lines of the current event light up: the one that woke somebody in green, the one that was waiting in blue. Names at the right of a line are the goroutines that wait there now. Click a line to go to its next event. Functions in which nothing happened are folded.
- **In words** — every event has a sentence: “`produce → jobs → worker 2` — The value sent at line 28 `jobs <- i` woke the side waiting at line 34 `for j := range jobs`.”
- **Playback** — `←` and `→` go from event to event, Space plays. *By event* gives every event the same time, so that a microsecond with ten events in it can be followed; *Real time* shows how long things took. Speed 0.25×–4×.
- **One test at a time** — a trace of `go test` is split into its tests; pick one at the top.
- **Names you know** — goroutines are called by the function they run (`worker 2`), or by the line of a function literal (`run:17`), instead of by a number.
- **Focus** — goroutines of the runtime and of libraries are hidden by default (toggle in the settings); click a goroutine to highlight it in both views.

### Start screen

![GoViz start screen — open a trace or explore a sample](docs/images/onboarding.png)

Before a trace is loaded, GoViz explains its three panels and offers two ways in: **Explore a sample trace** runs a built-in workload so you can try the app immediately, or **Open trace… (.out)** loads a trace you produced with `go test -trace trace.out .`.

### A loaded trace

![GoViz with a trace — timeline and graph on the left, source code on the right, playback at the bottom](docs/images/hybrid-view.png)

On the left the **timeline** has one lane per goroutine, with green / gray / red segments for running / runnable / blocked, grouped by what the goroutines are called (`worker ×3`) and annotated with user tasks and regions. Below it is the **live graph**: each goroutine is a node colored by its state *at the playhead*, and an edge lights up (blue = channel, orange = mutex) when one goroutine unblocks another. On the right is the **source code** with the lines of the current event, and between them the event in words. The bar at the bottom has a mark for every event, colored by what a wake-up went through.

## Honest limitations

The Go execution trace records *that* one goroutine unblocked another and *why it was blocked* (channel, mutex, …), but it does **not** record channel identities or transferred values. GoViz works out which channel or lock it was from your **source code**: it reads the lines where a goroutine waits and where it is woken, and follows the variables to where they come from. So causal edges and names are **inferred**, and the UI says so. When the source leaves a doubt, there is no name rather than a wrong one. Different things with the same name get numbers (`reply #1`, `reply #2`); without a number they may be one and the same.

Code and names need the source as it was when the program was built. For a trace from another machine, or from a program built with `-trimpath`, GoViz asks for the folder that has the source. Without it the trace still opens, with line numbers only. A file that has changed since then is marked, and its lines may be off.

Goroutines that stay parked for the whole trace (many runtime internals) only appear at the trace's end, because that's all the trace says about them.

## Requirements

- Go 1.26+ (the module's `go` directive; trace *format* support is Go 1.22+)
- [Wails v2](https://wails.io) CLI, Node.js, and a C toolchain (for building the desktop app)

## Build & run

```bash
# Desktop app (hot-reloading dev, or a packaged build)
wails dev
wails build      # → build/bin/GoViz.app

# Inspect a trace's parsed summary as JSON, no GUI needed
go run ./cmd/tracedump path/to/trace.out
go run ./cmd/tracedump -src path/to/source path/to/trace.out   # when the source is elsewhere
```

### Producing a trace to open

Run any program (or test) with the execution tracer enabled, then open the resulting file from the app:

```go
import "runtime/trace"

f, _ := os.Create("trace.out")
trace.Start(f)
defer trace.Stop()
// ... your concurrent code ...
```

or `go test -trace trace.out .` for one package. Then launch the app and choose **Open trace…**.

## How it works

```
trace.out → internal/load (parse → source → naming → runs) → model.TraceSummary (JSON)
          → Wails binding → frontend store → pure view logic (src/lib) → Svelte components
```

The Go side parses the trace into a fully rendering-ready `TraceSummary` (goroutine timelines + inferred causal edges) in a single forward pass, then reads the source code, names goroutines, channels and locks from it, and splits a test trace into its tests; the frontend never re-parses. View math (time/pixel scales, layout, hit-testing, the at-time-t state) lives in small, unit-tested TypeScript modules, while the Svelte components stay thin.

## Tech stack

Go (parsing) · [Wails v2](https://wails.io) (desktop shell) · Svelte + TypeScript + Vite · HTML Canvas · [d3-force](https://github.com/d3/d3-force) (graph layout).

## Development

```bash
go test ./...                  # Go tests
cd frontend && npm test        # frontend (Vitest) unit tests
cd frontend && npm run check   # svelte-check type-check
```

See [CLAUDE.md](CLAUDE.md) for architecture details and contributor conventions.

## Status

The timeline, the graph and the code panel work with any trace. Next are more ways to look at the same events besides the timeline and the graph, and a better view of traces with thousands of goroutines.
