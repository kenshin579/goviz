import { writable, derived, get, type Readable } from 'svelte/store'
import type { Goroutine, OpenedTrace, TraceSummary } from '../lib/types'
import { runView } from '../lib/view'
import { makeTrack, positionAt, stepAt, timeAt, type Track } from '../lib/steps'
import { codeModel, type CodeModel } from '../lib/code'
import { makeCritical, type Critical } from '../lib/critical'
import { bigGroups, stillClosed } from '../lib/grouping'
import { goroutineOf, laneKey, makeLanes, takeOut } from '../lib/lanes'
import { makeMetro, type Metro } from '../lib/metro'
import { advance, type Pace } from '../lib/playback'
import { makeSequence, spansOf, type Sequence } from '../lib/sequence'
import { prefs } from './prefs'

// dt seed for the first animation frame after play/resume (~one 60fps frame).
const SEED_FRAME_MS = 16

export interface TraceStore {
  summary: Readable<TraceSummary | null> // the whole trace
  path: Readable<string> // the file it is from, "" for the sample
  runIndex: Readable<number>
  view: Readable<TraceSummary | null> // the part of it that is shown, see lib/view.ts
  track: Readable<Track | null>
  code: Readable<CodeModel | null>
  sequence: Readable<Sequence | null>
  metro: Readable<Metro | null> // the same as a map
  critical: Readable<Critical | null> // and why it took that long
  position: Readable<number> // on the track. The playhead and the step follow from it
  playhead: Readable<number>
  step: Readable<number>
  playing: Readable<boolean>
  speed: Readable<number>
  showSystem: Readable<boolean>
  selected: Readable<string> // the key of a lane, see lib/lanes.ts, "" for none
  selectedId: Readable<number | null> // when it is a goroutine
  collapsedGroups: Readable<Set<string>> // by key, see lib/grouping.ts
  load(o: OpenedTrace): void
  refresh(o: OpenedTrace): void
  setRun(index: number): void
  setPlayhead(t: number): void
  seek(position: number): void
  nudge(steps: number): void
  play(): void
  pause(): void
  toggle(): void
  setSpeed(n: number): void
  setShowSystem(v: boolean): void
  advance(dtMs: number): void
  setSelected(id: number | null): void
  toggleSelected(id: number): void
  select(key: string): void
  toggleGroup(key: string): void
}

export interface PlaybackPrefs {
  loop: () => boolean
  pace: () => Pace
}

const NONE = new Set<string>()

// closedNow is which groups are closed: the big ones, unless someone opened them, and those
// that someone closed.
const closedNow = (goroutines: Goroutine[], toggled: Set<string>) => apart(new Set(bigGroups(goroutines)), toggled)

// apart is what is in one of two sets, but not in both.
const apart = (a: Set<string>, b: Set<string>) => new Set([...[...a].filter((k) => !b.has(k)), ...[...b].filter((k) => !a.has(k))])

// latest keeps what a function returned, for as long as it is given the same.
function latest<A extends unknown[], R>(make: (...given: A) => R): (...given: A) => R {
  let before: A | null = null
  let result: R
  return (...given) => {
    if (!before || given.some((x, i) => x !== before![i])) [before, result] = [given, make(...given)]
    return result
  }
}

// part is one of the things in a store. It only says that it changed when it did.
function part<S, T>(store: Readable<S>, of: (all: S) => T): Readable<T> {
  let before: T
  return derived(
    store,
    (all, set: (value: T) => void) => {
      const now = of(all)
      if (now !== before) set((before = now))
    },
    undefined as T,
  )
}

// State is what someone chose, apart from the playback.
interface State {
  summary: TraceSummary | null
  path: string
  index: number
  showSystem: boolean
  selected: string
  toggled: Set<string> // the groups that are not as they were at first
}

// createTraceStore holds the loaded trace, which part of it is shown, where playback is,
// and what is selected. Playback is driven by requestAnimationFrame, but the per-frame
// step (advance) is a plain method so it can be unit-tested without a real animation frame.
export function createTraceStore(how: PlaybackPrefs = { loop: () => false, pace: () => 'event' }): TraceStore {
  const state = writable<State>({ summary: null, path: '', index: 0, showSystem: false, selected: '', toggled: new Set() })
  const change = (next: Partial<State>) => state.update((s) => ({ ...s, ...next }))
  const summary = part(state, (s) => s.summary)
  const path = part(state, (s) => s.path)
  const runIndex = part(state, (s) => s.index)
  const showSystem = part(state, (s) => s.showSystem)
  const selected = part(state, (s) => s.selected)
  const selectedId = part(selected, goroutineOf)
  const position = writable(0)
  const playing = writable(false)
  const speed = writable(1)

  // All of this is made in one go. Stores that follow from each other are not updated at
  // once, and nothing can be made from the goroutines of one trace and the events of another.
  const [runOf, allOf, trackOf, closedOf] = [latest(runView), latest(runView), latest(makeTrack), latest(closedNow)]
  const [lanesOf, withOut, stateOf, sequenceOf] = [latest(makeLanes), latest(takeOut), latest(spansOf), latest(makeSequence)]
  const viewOf = (sum: TraceSummary, s: State) => (s.showSystem ? allOf(sum, s.index, true) : runOf(sum, s.index))
  const shown = derived(state, (s) => {
    if (!s.summary) return null
    const run = runOf(s.summary, s.index)
    const view = viewOf(s.summary, s)
    const track = trackOf(run)
    const closed = closedOf(view.goroutines, s.toggled)
    // A selected goroutine that shares its lane gets one of its own.
    const lanes = withOut(
      lanesOf(view, track, closed),
      view.goroutines.find((g) => laneKey(g.id) === s.selected),
    )
    return { summary: s.summary, run, view, track, closed, sequence: sequenceOf(view, track, lanes, stateOf(view, track)) }
  })
  const [codeOf, metroOf, criticalOf] = [latest(codeModel), latest(makeMetro), latest(makeCritical)]
  const view = part(shown, (s) => s && s.view)
  const track = part(shown, (s) => s && s.track)
  const collapsedGroups = part(shown, (s) => (s ? s.closed : NONE))
  const sequence = part(shown, (s) => s && s.sequence)
  const code = part(shown, (s) => s && codeOf(s.run, s.track))
  const metro = part(shown, (s) => s && metroOf(s.run, s.view, s.track, s.sequence))
  const critical = part(shown, (s) => s && criticalOf(s.summary, s.run, s.view, s.track, s.sequence))
  const playhead = derived([track, position], ([t, p]) => (t ? timeAt(t, p) : 0))
  const step = derived([track, position], ([t, p]) => (t ? stepAt(t, p) : 0))

  // Read many times a second, so it is kept here instead of computed by get.
  let current: Track | null = null
  track.subscribe((t) => (current = t))

  let rafId = 0
  let lastFrame = 0
  // show starts over with something else.
  function show(next: Partial<State>) {
    api.pause()
    position.set(0)
    change({ ...next, selected: '', toggled: NONE })
  }
  // dropSelected forgets a selected lane that is not there any more.
  function dropSelected() {
    const key = get(selected)
    if (key && goroutineOf(key) === null && !get(sequence)?.list.some((l) => l.key === key)) change({ selected: '' })
  }
  function stopRaf() {
    if (rafId && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafId)
    rafId = 0
  }
  function frame(now: number) {
    // On the first frame after play()/resume there is no previous timestamp, so
    // seed dt with one ~60fps frame instead of a huge now-0 jump.
    const dt = lastFrame === 0 ? SEED_FRAME_MS : now - lastFrame
    lastFrame = now
    api.advance(dt)
    if (get(playing) && typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(frame)
    }
  }

  const api: TraceStore = {
    summary,
    path,
    runIndex,
    view,
    track,
    code,
    sequence,
    metro,
    critical,
    position,
    playhead,
    step,
    playing,
    speed,
    showSystem,
    selected,
    selectedId,
    collapsedGroups,
    load(o) {
      show({ summary: o.summary, path: o.path, index: 0 })
    },
    // refresh takes the same trace again, read with more source code. Everything stays
    // where it is, but goroutines may have other names now.
    refresh(o) {
      const before = get(view)?.goroutines ?? []
      const closed = get(collapsedGroups)
      const after = viewOf(o.summary, get(state)).goroutines
      change({ summary: o.summary, toggled: closedNow(after, stillClosed(closed, before, after)) })
      dropSelected() // a channel may have a name now that it did not have before
    },
    setRun(index) {
      show({ index })
    },
    setPlayhead(t) {
      if (current) position.set(positionAt(current, t))
    },
    seek(p) {
      if (!current) return
      api.pause()
      position.set(Math.min(current.steps.length, Math.max(0, p)))
    },
    nudge(steps) {
      if (current) api.seek(Math.min(current.steps.length - 1, stepAt(current, get(position)) + steps))
    },
    play() {
      // Idempotent: ignore if nothing is loaded or a frame loop is already running
      // (prevents orphaning a scheduled rAF and double-stepping the position).
      if (!current || get(playing)) return
      // Restart from the beginning if parked at the end.
      if (get(position) >= current.steps.length) position.set(0)
      playing.set(true)
      lastFrame = 0
      if (typeof requestAnimationFrame !== 'undefined') rafId = requestAnimationFrame(frame)
    },
    pause() {
      playing.set(false)
      stopRaf()
    },
    toggle() {
      get(playing) ? api.pause() : api.play()
    },
    setSpeed(n) {
      speed.set(n)
    },
    setShowSystem(v) {
      change({ showSystem: v })
    },
    setSelected(id) {
      change({ selected: id === null ? '' : laneKey(id) })
    },
    toggleSelected(id) {
      change({ selected: get(selected) === laneKey(id) ? '' : laneKey(id) })
    },
    select(key) {
      change({ selected: key })
    },
    toggleGroup(key) {
      change({ toggled: apart(get(state).toggled, new Set([key])) })
      dropSelected()
    },
    advance(dtMs) {
      if (!current) return
      const r = advance(current, get(position), dtMs, get(speed), how.pace(), how.loop())
      position.set(r.position)
      if (r.atEnd) api.pause()
    },
  }
  return api
}

// The app-wide singleton store.
export const traceStore = createTraceStore({ loop: () => get(prefs.loop), pace: () => get(prefs.pace) })
