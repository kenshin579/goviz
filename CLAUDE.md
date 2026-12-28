# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`goviz` is a Wails v2 desktop app that visualizes Go concurrency. It parses a Go **execution trace** (the same data `go tool trace` consumes, produced by `runtime/trace`) into a normalized model and plays it back event by event. On the left is one of five views to choose from: a sequence of who woke whom, a metro map of where goroutines wait, the critical path that says why it took so long, the whole run in 3D, or a goroutine timeline with a live, force-directed graph. On the right is the program's source code. A single shared position drives all of them.

Core constraint: **no runtime patching.** Unlike the project that inspired it (divan/gotrace, which patched the Go runtime and died from version churn), this tool only reads the official, stable Go 1.22+ trace format via `golang.org/x/exp/trace`.

## Commands

Go backend (run from repo root):
- `go build ./...` — build all Go packages (includes the Wails `main` package; `//go:embed all:frontend/dist` requires `frontend/dist/gitkeep` to exist — keep it tracked).
- `go test ./...` — full Go test suite.
- `go test ./internal/parse -run TestParseProducesChannelCausalEdge -v` — single Go test.
- `go run ./cmd/tracedump [-src folder] <trace.out>` — load a trace the way the app does and print the `TraceSummary` JSON (the fastest way to inspect the output without the GUI). `-src` is where the source is when it is not at the recorded paths.

Frontend (run from `frontend/`):
- `npm test` — Vitest unit suite. `npm test -- timelineLayout` runs one file by name substring.
- `npm run check` — `svelte-check` type-check (treat any error as blocking).
- `npm run dev` / `npm run build` — Vite dev server / production bundle (usually driven by Wails, below).

Desktop app (run from repo root; needs the `wails` CLI, Node, and a C toolchain):
- `wails dev` — hot-reloading dev app. `wails build` — production `build/bin/GoViz.app`. Either one regenerates the TypeScript bindings in `frontend/wailsjs/` from the bound Go methods.
- Generating a trace to open: run any Go program under `runtime/trace.Start/Stop` (see `app_test.go:writeSampleTrace` for the in-process pattern), then File → "Open trace…".

After `wails build`/`wails dev`, the working tree may show spurious changes to `frontend/dist/gitkeep` and `frontend/wailsjs/runtime/*` — `git checkout --` those before committing. `frontend/package.json.md5` is gitignored.

## Architecture

**One-way data pipeline:**
```
trace.out → internal/load.Trace: parse.Parse → source.Fill (files) → runs.Find (tests)
            → naming.Name (labels, objects) → model.TraceSummary
          → JSON → app.OpenTrace binding
          → frontend stores/trace.ts → lib/view, lib/steps, lib/code, … (pure) → *.svelte (draw)
```

**Layering principle — "heavy compute in Go, draw in JS":** the Go side produces a fully rendering-ready `model.TraceSummary`; the frontend never re-parses. Swapping the data source later (e.g. a different collector) would not touch the frontend. `cmd/tracedump` and the Wails `app.go` binding are both thin wrappers over `internal/load.Trace`.

**Go packages (`internal/`):**
- `model` — pure data types only (no logic). `TraceSummary{startTime,endTime,goroutines[],edges[],events[],sites[],objects[],files[],runs[]}`; JSON tags are the frontend contract. `Stacks` is `json:"-"`: full stacks stay on the Go side, views get one source line per event (`Sites`).
- `parse` — a **single forward pass** over `x/exp/trace` events. Builds per-goroutine state intervals (Running/Runnable/Blocked), causal edges AND the flat event list (`existing create block wake run yield end`) in one loop. Causal edges come from `GoWaiting → GoRunnable` transitions: the goroutine that *executed* that event (`ev.Goroutine()`) is recorded as the unblocker. The block reason is captured when entering `GoWaiting` (not on the unblock) and classified via `causality`. `stacks.go` keeps each distinct stack once and picks the innermost frame of the program's own code as the event's `Site`/`BySite` (not the standard library, dependencies or generated files; works for `-trimpath` builds too).
- `source` — finds the source files of a trace: `Disk` at the recorded path, `Under` in a folder the user picked. There a directory is only used when the recorded functions are at the recorded lines (`outline.go`), since every program has a `main.go`. A file that is not there is `missing`, one that does not fit the trace is `changed`. It only ever reads `.go` files.
- `runs` — splits a trace into parts to look at on their own: one per test, or the whole program. A run has the goroutines a test started, directly or not, that run code of the program at some point. The others, of the runtime and of libraries, are in no run and only shown on request.
- `load` — puts these together. `sample` is the built-in sample; `program.go` is what it runs and is embedded, because the installed app has no source to show.
- `naming` — `label.go` gives goroutines a name (`worker`, or `run:17` for a function literal) and a number when several share it. The rest finds which channel, lock or WaitGroup each wait was about (`Event.Object`, `Op`, `ByOp`, `TraceSummary.Objects`) and what the program calls it. `stack.go` tells from the library frames what a stack was doing (exact matches only), `code.go` parses and type-checks the traced packages without following imports, `resolve.go` follows a variable through parameters, closures and `go` statements to its owner and tells the calls of a function apart, `static.go` does the same from the source alone for goroutines from before the trace, `source.go` knows which fields and variables are set to something else later, and `naming.go` joins both ends of every wake-up (union-find).
- `causality` — pure `Classify(reason)` → channel/mutex/other from the block-reason string.

**Frontend split — this is the testing strategy, follow it:** all view *decisions* live in pure, Vitest-tested modules under `src/lib/`. Svelte components are thin: they wire the pure functions to a `<canvas>` or to HTML and are verified visually, not by unit tests. **When adding behavior, put the math in a `lib/` function with tests and keep the component a thin renderer.** `testTrace.ts` has a small trace for tests.
- What is shown: `view` cuts the trace down to one run, `steps` makes the list of events to stop at (the *track*), `playback` moves along it, `ticks` puts it on the slider.
- The code panel: `goLines` colors a file and finds its functions, `code` decides which lines are shown, lit and waited at, `reveal` where to scroll, `caption` says it in words.
- The sequence: `grouping` decides which goroutines share a lane, `lanes` which lanes there are, `laneOrder` their order (a deterministic search for short arrows), `crowd` what several goroutines in one lane do, `sequence` everything else: spans and marks, where rows are, what is under the pointer, what stays bright, what labels say. `SequenceCanvas.svelte` only draws it.
- The metro map: `metro` is made from the sequence (its objects, marks and the spans of every goroutine). Goroutines never share a line there. It says which places there are and in what order, who has which row there, where the lines and dots are, what is under the pointer, what places are called. `lineColor` gives goroutines their colors. `MetroCanvas.svelte` only draws it.
- The critical path: `critical` is made from the sequence too. It walks back from the end to who woke whom (the *holds*, each with why its time went by), and says in what order the rows are, where everything is, what is under the pointer and which arrows are at one pixel. `CriticalCanvas.svelte` makes shapes of that once and only draws those while it plays.
- The 3D view: `ring` is made from the sequence as well. Every lane of goroutines is a pillar in a circle. It says where they begin and end, which arrows there are and which of them are drawn, where everything is for a camera, what is under the pointer and which names fit. `RingCanvas.svelte` draws it, without a 3D library: there is no vanishing point, so a pillar keeps its shape and only moves when the picture turns.
- These share `axis` (where a position on the track is, and the line for now), `stores/line.ts` (that line while it moves, not for the critical path), `wheel` (steps by scrolling) and `components/pen.ts`.
- Timeline and graph: `timeMap` time↔pixel scale, `timelineLayout`, `activeAt` state-at-time + active-edges, `graphModel`, `hit` hit-testing, `tooltip` text, `format` labels/durations.

`ViewTabs.svelte` switches between the views; the choice is a preference (`picture`). `GroupBar.svelte` opens and closes the groups of goroutines that share a lane. All views work with any number of goroutines.

`stores/trace.ts` is the single source of truth. **The position on the track is what everything follows from**; `playhead` (time) and `step` (event) are derived from it. Everything that draws uses `view`, not `summary`: that is one run, with or without the goroutines of the runtime. What is made of the trace comes from one store, `shown`, and `view`, `track`, `sequence` and the others are parts of it: Svelte does not update stores that follow from each other at once, so a sequence could otherwise be made from the goroutines of one trace and the events of the last one. `latest` keeps what does not change, `part` only says something when its part did.

## Invariants & gotchas (these bite if missed)

- **Several events can have the same time**, so a time does not tell where playback is. Move by `seek`/`nudge` (positions), and use `setPlayhead` only for a place someone picked on the timeline.
- **Steps are not events:** `makeTrack` leaves out short system calls and the start of the first goroutine. The numbers in `CodeModel` and `Track.waits` are steps. The track is made from the run without goroutines of the runtime, so the setting that shows them does not renumber the steps.
- **Graph stability:** in `GraphCanvas.svelte` the d3-force simulation must be rebuilt ONLY when the node set changes (`$view`/`$collapsedGroups`), never on `$playhead`/`$selectedId` — time/selection changes only *redraw* (recolor + re-emphasize) against persisted node positions. Rebuilding on playhead re-jitters the layout every frame.
- **Data-contract quirks the frontend must honor:** `name` is the function a goroutine began with and often `""` (main + goroutines alive at trace start) → show it by `goroutineLabel` (`label` and `nth`, then `name`, then `g<id>`); `endedAt === 0` is a "never ended" sentinel (≠ a real time) → extend to `endTime` (`effectiveEnd`); times are large absolute ns → normalize against `startTime` for display; a `Blocked` interval's `blockReason` may be empty; parked `runtime.*` goroutines often only appear near the trace end (their pre-history isn't in the trace — do not fabricate it).
- **Same state written twice is not an event:** about once a second the tracer starts a new generation and writes every goroutine's state again (`from == to`, no reason). `parse` skips these; treating one as a new wait loses the block reason and turns channel edges into "other". `trace.FlightRecorder.WriteTo` forces a new generation in tests.
- **What events can't know:** zero numbers are left out of the JSON. No `by` means no goroutine did it (timer, network poller, finished syscall), and no `site`/`bySite` means unknown. A goroutine that waited since before the trace and is woken within the first second has no recorded wait line. `existing` events sit at `startTime` because the state is known to have held since then; intervals still start where the tracer wrote it.
- **Edges and names are inferred, not authoritative:** the trace has no channel identity or transferred values. Names come from the source at the recorded lines. UI labels causal edges "(inferred)" on purpose (`tooltip.ts`) — preserve that honesty.
- **No name beats a wrong name:** calling two channels one is the worst thing `naming` can do, so every doubt ends in no object (0). Numbers (`reply #1`, `reply #2`) are only given to objects that surely differ; the same name without a number may be the same object, so anything that lists objects should list such a name once (`wokenThrough`). Source that is missing, or no longer has the function at the recorded line, gives no names. `static.go` may only claim what holds for the whole program: whatever another package or an interface could also do ends in no answer.
- **The source can be anything:** it may have changed in any way since the trace was recorded. Lines and types from it can be missing or wrong, and following a variable must not lead back to itself. A panic in `naming` would make the trace impossible to open.
- **The trace does not show calls:** two events of one goroutine at the same line can be one call or two, and a local channel is another one in every call. `enter` takes it for the same call only when that is proven (a statement in between always leaves an event, or the callers cannot call twice). Otherwise the frame gets a new `call` but keeps its `era`: it may be the same, so the two are neither joined nor numbered. Every event has to go through `enter`, also sleeps and yields. Fields and package variables that are set again get a new object at every use.
- **`naming` is tested against real addresses:** scenarios in `scenarios_test.go` call `note(name, x)` right before they may wait, which logs the address into the trace. `TestNamesMatchAddresses` then checks that one address is one object; `open: true` is for scenarios where the source does not tell. Add a scenario when you add a rule, and check that it fails without the rule: joining both ends hides many mistakes. `record` runs the scenario in a goroutine of its own, because then it is surely called once. Goroutines from before the trace need a hand-written trace, see `TestGoroutinesFromBeforeTheTrace`.
- **Go types bound to the frontend must not be called like JavaScript built-ins:** Wails puts them in a namespace where they hide the real ones, so it is `SyncObject`, not `Object`. A struct of another package goes into a field (`OpenedTrace.Summary`): Wails does not write out embedded ones.
- **Tests are invariant-based, not golden:** goroutine scheduling is nondeterministic, so Go parser tests generate a trace in-process and assert structural invariants (e.g. "an unbuffered rendezvous always yields a `chan` Blocked interval and a Channel causal edge"), never exact event sequences. Keep new tests in this style.
- **Go version:** the `go` directive is `1.26.4` (matches the dev toolchain; the pinned `golang.org/x/exp` requires ≥1.25); the trace format support is Go 1.22+ only (old-format traces are rejected by the reader).

- **An arrow goes the way the value went, not from the waker to the woken:** when a receiver comes to a waiting sender, `by` is the receiver, and the arrow still starts at the sender (`sentBack` in `lanes.ts`). The dot says who woke. `caption` says it in the same direction.
- **Selection is a lane key** (`g7`, `× worker` for a group, or kind and name of an object), so a channel can be selected too. `selectedId` is only set for a goroutine. The key of an object has its name in it, so it can be gone after `refresh` with more source.
- **A lane is not a goroutine:** several goroutines share one when their group is closed (`count` is set, `goId` is not, the key is `× ` and the group). `Sequence.spans` and `goroutine` go by lane, `Sequence.of` by goroutine ID, and in a shared lane the span is only what the busiest does. Whatever is about one goroutine takes `of`, `Hold.goId` or the ID, never `list[lane].goId`. The metro map goes by ID everywhere. An arrow can begin and end in the same lane.
- **Which groups are closed** is one set for all views (`collapsedGroups`): those with more than `MAX_OPEN` goroutines, except for what someone switched. `makeLanes` closes more when there would be more than `MAX_LANES` lanes (`Group.fixed`: a switch would do nothing), and puts the least busy together when even that is not enough. A selected goroutine gets a lane of its own next to its group (`takeOut`), which does not change the order of the others.
- **How wide a shared lane is** says how many wait, as a part of the most that were there at once. `riverOf` takes the average of each piece, so that a moment does not look longer than it is.
- **Rows of the sequence are positions on the track**, and so is what is to the right on the metro map: by event, step k is at row k and the line for now half a row below it. By time the picture is as long, but steps are where they happened. Everything goes through `axisOf`; do not compute a row from a step.
- **On the metro map a line is where the goroutine is**, so its dot has to be on it at any time: `heightAt` (the dot) and `legsOf` (the line) describe the same curve. By event a line bends within half a step after the event, which is where the line for now stands; in real time it goes straight up or down.
- **A row on the metro map means nothing but "one more":** in the band of the CPU it is not a P, and waits without an object may be for different things (the band says "name unknown").
- **Where the critical path begins and what is on it:** it walks back from the end of the first goroutine of the run, or from who ran last when that one still waits (`track.stuck`). It goes to `by` only for goroutines of the run. A wait that anything else ended (a timer, the network, a goroutine of a library) stays on the path, and `Why` says so. A goroutine without a creator was started by a timer; before it, the path goes on with whom it woke. It is made from the run without goroutines of the runtime, so showing those does not change it. The parts of the holds have no gaps and add up to `total`.
- **When a run begins and ends is decided in `runs.go`, and the views rely on it:** a run begins when its first goroutine is created, unless that was there before the trace or another one of the run created it. A program ends right before the first wait inside `trace.Stop`. With that wait in the run, `main` would look stuck, and the critical path would lead back from someone else.
- **A short piece only gets a whole pixel when it is on its own** (`joined`). Thousands of short runs in a row would else look like one that lasts, while the goroutine mostly waited. Do not pass a list that grows with the trace as arguments (`push(...list)`): WebKit has a limit.
- **The critical path is always in real time**, whatever the pace of the playback, because it is about how long things took. Its arrows go from who woke to who was woken (`towardsWoken`), not the way the value went.
- **Do not say that only the path matters:** what is not on it can still take a core from what is, and a shorter path can make another one the longest.
- **The order in which the 3D view draws is what makes it look right:** what is below the disc of now, the disc, what is above it; and in each of these the pillars in the back, the arrows, the pillars in front. That is exact, because every arrow is inside the circle.
- **While it plays, the 3D view draws everything in every frame**, because it turns. Shapes that do not depend on the camera are made once (`shapesOf`), and there are never more than `MANY` arrows (`thinned`). The arrows of the last steps (`LATELY`) come from the sequence itself, so none of those is left out. It does not turn when the system asks for less motion (`calm`).
- **Colors of lines are never used twice:** with more than `COLORS` goroutines, those that do the same share one, and the rest is gray. `Palette.lines` was searched so that any two can be told apart, also by the color-blind and on the tinted bands. `palette.test.ts` only checks the contrast, so check the distances again when you change one.
- **In a Svelte 3 component**, a variable that a function called from `$:` sets is not seen by the order of the reactive statements. Return the value and assign it in the statement. A store or variable that only a called function reads has to be named in the statement (`$: void [layout, top], draw()`).
- **Browsers:** the app runs in the WebKit of the installed macOS. No lookbehind in regular expressions, no `color-mix`, no `roundRect`.

## Workflow conventions

Substantial features were built plan-by-plan (parser → timeline → playback/filter → graph → tooltips), each as its own PR. Follow the existing branch-per-feature + PR flow; never commit directly to `main`.
