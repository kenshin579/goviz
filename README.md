<img src="frontend/src/assets/images/logo.svg" alt="" width="96" height="96">

# GoViz

A desktop tool for **seeing** Go concurrency. `goviz` reads a standard Go execution trace and plays it back event by event: a picture of who waits and who wakes whom, with **your own source code** next to it, both at the same moment. Step through it and see who waits at which line, and which line woke them.

It is built on the same official trace data that `go tool trace` consumes (produced by `runtime/trace`), so it works with any Go 1.22+ program **without patching the runtime**.

**[Try it in your browser](https://goviz.advenoh.pe.kr)**, or [download the app](https://github.com/kenshin579/goviz/releases/latest) for a Mac with Apple Silicon. The app is not notarized by Apple, so macOS stops it the first time: try to open it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**.

## Why

The inspiration, [divan/gotrace](https://github.com/divan/gotrace), made goroutine concurrency wonderfully tangible — but it patched the Go runtime to collect events, and that approach broke with each Go release and became unmaintained. `goviz` deliberately uses only the stable, public Go 1.22+ execution-trace format (via `golang.org/x/exp/trace`), trading some richness for longevity.

## Features

- **Sequence** — every goroutine, channel and lock is a vertical line, and time runs down. An arrow shows which way a value or a signal went, through the channel or lock in between, and a dot marks the goroutine it woke. Lanes are put in an order that keeps the arrows short. A goroutine that never woke ends in a red ✕, so a leak is hard to miss. Click an arrow to go to that event.
- **Metro map** — every goroutine is a line, and time runs to the right. A line moves between bands: the CPU, the queue for it, and every channel or lock somebody waits for. Where lines pile up, goroutines queue; the number beside the name of a band says how many are there now. Click a line or the name of a band to focus on it.
- **Critical path** — why it took this long. From the end it walks back, always to the goroutine that woke the next one, and the solid path that comes out is what the time went by with. The line above the picture adds it up: running, waiting for a core, asleep, waiting for the network. What was not on the path is faint. If your program writes tasks, regions or logs into its trace ([`runtime/trace`](https://pkg.go.dev/runtime/trace#hdr-User_annotation)), they are here as well: tasks as bands above the goroutines, regions below the row of a goroutine, logs as diamonds on it. Click an arrow to go to that event.
- **3D** — the shape of the whole program. Every goroutine is a pillar, the pillars stand in a circle, and time runs down. A disc shows where now is: what is above it has happened, what is below it is still to come. An arrow across the circle shows which way a value or a signal went. Drag to turn the picture; it also turns slowly by itself while it plays. Click a pillar to focus on it, or an arrow to go to that event.
- **Thousands of goroutines** — goroutines that run the same function share a lane once there are more than 24 of them (`s.handle ×1,500`). It shows how many of them run, wait for a core or are blocked, and grows wider the more of them wait. The numbers next to it say which one an event is about; click a number to follow that one in a lane of its own. A button above the picture opens the group, if there is room. The metro map needs no groups: it draws every single line.
- **Source code** — the lines of the current event light up: the one that woke somebody in green, the one that was waiting in blue. Names at the right of a line are the goroutines that wait there now. Click a line to go to its next event. Functions in which nothing happened are folded.
- **In words** — every event has a sentence: “`produce → jobs → worker 2` — The value sent at line 28 `jobs <- i` woke the side waiting at line 34 `for j := range jobs`.”
- **Playback** — `←` and `→` go from event to event, Space plays. *By event* gives every event the same time, so that a microsecond with ten events in it can be followed; *Real time* shows how long things took. Speed 0.25×–4×.
- **Six examples** — a worker pool, a pipeline, a prime sieve, a contended lock, a goroutine leak and a canceled context. They come with the app, with their source code, so there is something to look at before you have a trace of your own.
- **One test at a time** — a trace of `go test` is split into its tests; pick one at the top.
- **Names you know** — goroutines are called by the function they run (`worker 2`), or by the line of a function literal (`run:17`), instead of by a number.
- **Focus** — goroutines of the runtime and of libraries are hidden by default (toggle in the settings); click the name of a goroutine or a channel, or pick it at the top, to see only what it had to do with.
- **New versions** — when it starts, the app asks GitHub for the version of the latest release. If that is newer, a button at the top says so. Click it, and GoViz downloads the new version, checks that it is the file GitHub has, takes its place and starts again. Where it cannot do that, the button opens the download page. The version you have is always at the top right: point at it to see whether it is the latest and when GoViz last asked, and click it to ask again. This is all it uses the network for: your traces and your code stay on your computer.

### Start screen

![GoViz start screen — what the views show, six examples, and how to record a program](docs/images/onboarding.png)

Before a trace is loaded, GoViz explains its views and offers two ways in: pick one of the **six examples**, or record a program of your own with one of the two commands and choose **Open trace…**. The examples were recorded once and are the same for everyone. While one is open, the list at the top goes to the others.

### A loaded trace

![The worker pool — the sequence on the left, source code on the right, playback at the bottom](docs/images/sequence.png)

This is the first example: `produce` hands nine jobs to three workers, and each of them needs the lock `mu` for a part of its work. On the left is the **sequence**: green while a goroutine runs, gray while it waits for a processor, a dotted red line while it is blocked. An open circle is where it began to wait, a filled one is where somebody woke it. What is above the blue line has happened; what comes next is faint below it. On the right is the **source code** with the lines of the current event, and at the bottom left the event in words. The bar at the bottom has a mark for every event, colored by what a wake-up went through.

![The same moment on the metro map](docs/images/metro.png)

The second tab shows the same moment on the **metro map**: `worker 1` has just unlocked `mu`. The white line goes from there to where `worker 3` waited for it, and `worker 3` now waits for a core. `worker 2` is still in the band of the lock. How many lines are in the band of the CPU says how many goroutines ran at once, not on which core. Waits that have no name, because the source leaves a doubt, share a band that says so.

![Why the worker pool takes 1,584µs: the critical path](docs/images/critical.png)

The third tab shows the **critical path**, always in real time: why the pool takes 1,584µs. More than half of that went by while the goroutine whose turn it was waited for a core, because this example was recorded with two of them. Near the end, `worker 2`, `worker 3` and `worker 1` pass the lock `mu` on to each other. `pool:18`, which only waits for the workers to finish, is not on the path. An arrow goes from who woke to who was woken, and beside a name is how long it was up to that goroutine. When the first goroutine still waits at the end, as in a server, the path leads back from the goroutine that ran last.

![The same moment in 3D](docs/images/ring.png)

The fourth tab shows the same moment in **3D**: the thick arrow at the height of the disc is `worker 1`, which wakes `worker 3`. At the top `pool` starts the five others with the dashed arrows. Below the disc, the arrows of the lock `mu` go around between the three workers until the end. It is the view for the overall shape, such as a pipeline, a pool of workers or a crowd around one lock, and for showing it to somebody. For the exact order of events, the sequence is easier to read.

![A server with 3,001 goroutines: 1,500 of them share a lane](docs/images/many.png)

A server that handles 1,500 requests, each with a goroutine for its query, has **3,001 goroutines** and still fits on one screen. All `s.handle` share one lane, and so do all `query` and the 1,500 channels `reply`. Below the blue line it says what they do now: one `s.handle` waits for a core and 79 are blocked, most of them because only eight at a time get a slot. The arrow is still about two of them, `query 738` and `s.handle 741`.

## Honest limitations

The Go execution trace records *that* one goroutine unblocked another and *why it was blocked* (channel, mutex, …), but it does **not** record channel identities or transferred values. GoViz works out which channel or lock it was from your **source code**: it reads the lines where a goroutine waits and where it is woken, and follows the variables to where they come from. So arrows and names are **inferred**, and the UI says so. When the source leaves a doubt, there is no name rather than a wrong one. Different things with the same name get numbers (`reply #1`, `reply #2`); without a number they may be one and the same.

The critical path follows those wake-ups. It says what the end waited for in this one run: make something on it faster, and another path may turn out to be the longest. Work that is not on it can still take a core from what is.

The place of a pillar in the 3D view means nothing, only its height does. In a trace with thousands of wake-ups, only some of the older and later arrows are drawn. Of the last 40 events, none is left out.

Apart from the metro map, a picture has about 120 lanes at most. When there are more kinds of goroutines than that, those in which the least happens share a lane called “others”. Of channels and locks, the 40 that the most events are about get a lane. A lane that several goroutines share looks like the busiest of them: it is green while one of them runs, even if all others wait.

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

or `go test -trace trace.out .` for one package, or `curl -o trace.out localhost:6060/debug/pprof/trace` for one second of a running server that has [`net/http/pprof`](https://pkg.go.dev/net/http/pprof). Then launch the app and choose **Open trace…**.

## How it works

```
trace.out → internal/load (parse → source → naming → runs) → model.TraceSummary (JSON)
          → Wails binding → frontend store → pure view logic (src/lib) → Svelte components
```

The Go side parses the trace into a fully rendering-ready `TraceSummary` (the states of every goroutine and a list of events, with who caused each) in a single forward pass, then reads the source code, names goroutines, channels and locks from it, and splits a test trace into its tests; the frontend never re-parses. What a view shows and where (lanes, layout, the critical path, what is under the pointer) is decided in small, unit-tested TypeScript modules, while the Svelte components only draw.

## Tech stack

Go (parsing) · [Wails v2](https://wails.io) (desktop shell) · Svelte + TypeScript + Vite · HTML Canvas.

## Development

```bash
go test ./...                  # Go tests
cd frontend && npm test        # frontend (Vitest) unit tests
cd frontend && npm run check   # svelte-check type-check
make examples                  # record the examples again, after a change to one
```

See [CLAUDE.md](CLAUDE.md) for architecture details and contributor conventions.

## Status

All four views and the code panel work with any trace, also with thousands of goroutines.

## License

[MIT](LICENSE)
