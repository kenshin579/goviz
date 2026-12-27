# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`goviz` is a Wails v2 desktop app that visualizes Go concurrency. It parses a Go **execution trace** (the same data `go tool trace` consumes, produced by `runtime/trace`) into a normalized model and renders a **hybrid view**: a goroutine timeline (top) plus a live, force-directed goroutine graph (bottom), both driven by a single shared playhead.

Core constraint: **no runtime patching.** Unlike the project that inspired it (divan/gotrace, which patched the Go runtime and died from version churn), this tool only reads the official, stable Go 1.22+ trace format via `golang.org/x/exp/trace`.

## Commands

Go backend (run from repo root):
- `go build ./...` — build all Go packages (includes the Wails `main` package; `//go:embed all:frontend/dist` requires `frontend/dist/gitkeep` to exist — keep it tracked).
- `go test ./...` — full Go test suite.
- `go test ./internal/parse -run TestParseProducesChannelCausalEdge -v` — single Go test.
- `go run ./cmd/tracedump <trace.out>` — parse a trace, name its channels and locks, and print the `TraceSummary` JSON (the fastest way to inspect the output without the GUI).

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
trace.out → internal/parse.Parse → model.TraceSummary → internal/naming.Name (adds objects)
          → JSON → app.OpenTrace binding
          → frontend stores/trace.ts → lib/* (pure view math) → *Canvas.svelte (draw)
```

**Layering principle — "heavy compute in Go, draw in JS":** the Go side produces a fully rendering-ready `model.TraceSummary`; the frontend never re-parses. Swapping the data source later (e.g. a different collector) would not touch the frontend. `cmd/tracedump` and the Wails `app.go` binding are both thin wrappers over `internal/parse.Parse` and `internal/naming.Name`. `sample.go` holds the built-in sample and embeds itself, because the installed app has no source to name `ch`, `mu` and `wg` from.

**Go packages (`internal/`):**
- `model` — pure data types only (no logic). `TraceSummary{startTime,endTime,goroutines[],edges[],events[],sites[],objects[]}`; JSON tags are the frontend contract. `Stacks` is `json:"-"`: full stacks stay on the Go side, views get one source line per event (`Sites`).
- `parse` — a **single forward pass** over `x/exp/trace` events. Builds per-goroutine state intervals (Running/Runnable/Blocked), causal edges AND the flat event list (`existing create block wake run yield end`) in one loop. Causal edges come from `GoWaiting → GoRunnable` transitions: the goroutine that *executed* that event (`ev.Goroutine()`) is recorded as the unblocker. The block reason is captured when entering `GoWaiting` (not on the unblock) and classified via `causality`. `stacks.go` keeps each distinct stack once and picks the innermost frame of the program's own code as the event's `Site`/`BySite` (not the standard library, dependencies or generated files; works for `-trimpath` builds too).
- `naming` — finds which channel, lock or WaitGroup each wait was about (`Event.Object`, `Op`, `ByOp`, `TraceSummary.Objects`) and what the program calls it. `stack.go` tells from the library frames what a stack was doing (exact matches only), `code.go` parses and type-checks the traced packages without following imports, `resolve.go` follows a variable through parameters, closures and `go` statements to its owner and tells the calls of a function apart, `static.go` does the same from the source alone for goroutines from before the trace, `source.go` knows which fields and variables are set to something else later, and `naming.go` joins both ends of every wake-up (union-find).
- `causality` — pure `Classify(reason)` → channel/mutex/other from the block-reason string.

**Frontend split — this is the testing strategy, follow it:** all view *decisions* live in pure, Vitest-tested modules under `src/lib/` (`timeMap` time↔pixel scale, `timelineLayout`, `activeAt` state-at-time + active-edges, `graphModel`, `filter`, `hit` hit-testing, `tooltip` text, `format` colors/labels). Svelte components (`TimelineCanvas`, `GraphCanvas`, `Controls`, `Legend`) are thin: they wire the pure functions to a `<canvas>` and are verified visually, not by unit tests. **When adding canvas behavior, put the math in a `lib/` function with tests and keep the component a thin renderer.** `stores/trace.ts` is the single source of truth (loaded summary, `playhead`, `playing`, `speed`, `showSystem`, `selectedId`); both canvases subscribe to it, which is what keeps the timeline and graph in lockstep.

## Invariants & gotchas (these bite if missed)

- **Graph stability:** in `GraphCanvas.svelte` the d3-force simulation must be rebuilt ONLY when the node set changes (`$summary`/`$showSystem`), never on `$playhead`/`$selectedId` — time/selection changes only *redraw* (recolor + re-emphasize) against persisted node positions. Rebuilding on playhead re-jitters the layout every frame.
- **Data-contract quirks the frontend must honor:** `name` is often `""` (main + goroutines alive at trace start) → fall back to `g<id>` (`goroutineLabel`); `endedAt === 0` is a "never ended" sentinel (≠ a real time) → extend to `endTime` (`effectiveEnd`); times are large absolute ns → normalize against `startTime` for display; a `Blocked` interval's `blockReason` may be empty; parked `runtime.*` goroutines often only appear near the trace end (their pre-history isn't in the trace — do not fabricate it) and are filtered by default via `isSystemGoroutine`.
- **Same state written twice is not an event:** about once a second the tracer starts a new generation and writes every goroutine's state again (`from == to`, no reason). `parse` skips these; treating one as a new wait loses the block reason and turns channel edges into "other". `trace.FlightRecorder.WriteTo` forces a new generation in tests.
- **What events can't know:** zero numbers are left out of the JSON. No `by` means no goroutine did it (timer, network poller, finished syscall), and no `site`/`bySite` means unknown. A goroutine that waited since before the trace and is woken within the first second has no recorded wait line. `existing` events sit at `startTime` because the state is known to have held since then; intervals still start where the tracer wrote it.
- **Edges and names are inferred, not authoritative:** the trace has no channel identity or transferred values. Names come from the source at the recorded lines. UI labels causal edges "(inferred)" on purpose (`tooltip.ts`) — preserve that honesty.
- **No name beats a wrong name:** calling two channels one is the worst thing `naming` can do, so every doubt ends in no object (0). Numbers (`reply #1`, `reply #2`) are only given to objects that surely differ; the same name without a number may be the same object, so anything that lists objects should list such a name once (`wokenThrough`). Source that is missing, or no longer has the function at the recorded line, gives no names. `static.go` may only claim what holds for the whole program: whatever another package or an interface could also do ends in no answer.
- **The source can be anything:** it may have changed in any way since the trace was recorded. Lines and types from it can be missing or wrong, and following a variable must not lead back to itself. A panic in `naming` would make the trace impossible to open.
- **The trace does not show calls:** two events of one goroutine at the same line can be one call or two, and a local channel is another one in every call. `enter` takes it for the same call only when that is proven (a statement in between always leaves an event, or the callers cannot call twice). Otherwise the frame gets a new `call` but keeps its `era`: it may be the same, so the two are neither joined nor numbered. Every event has to go through `enter`, also sleeps and yields. Fields and package variables that are set again get a new object at every use.
- **`naming` is tested against real addresses:** scenarios in `scenarios_test.go` call `note(name, x)` right before they may wait, which logs the address into the trace. `TestNamesMatchAddresses` then checks that one address is one object; `open: true` is for scenarios where the source does not tell. Add a scenario when you add a rule, and check that it fails without the rule: joining both ends hides many mistakes. `record` runs the scenario in a goroutine of its own, because then it is surely called once. Goroutines from before the trace need a hand-written trace, see `TestGoroutinesFromBeforeTheTrace`.
- **Go types bound to the frontend must not be called like JavaScript built-ins:** Wails puts them in a namespace where they hide the real ones, so it is `SyncObject`, not `Object`.
- **Tests are invariant-based, not golden:** goroutine scheduling is nondeterministic, so Go parser tests generate a trace in-process and assert structural invariants (e.g. "an unbuffered rendezvous always yields a `chan` Blocked interval and a Channel causal edge"), never exact event sequences. Keep new tests in this style.
- **Go version:** the `go` directive is `1.26.4` (matches the dev toolchain; the pinned `golang.org/x/exp` requires ≥1.25); the trace format support is Go 1.22+ only (old-format traces are rejected by the reader).

## Workflow conventions

Substantial features were built plan-by-plan (parser → timeline → playback/filter → graph → tooltips), each as its own PR. Follow the existing branch-per-feature + PR flow; never commit directly to `main`.
