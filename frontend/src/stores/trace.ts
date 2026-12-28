import { writable, derived, get, type Readable, type Writable } from 'svelte/store'
import type { OpenedTrace, TraceSummary } from '../lib/types'
import { runView } from '../lib/view'
import { makeTrack, positionAt, stepAt, timeAt, type Track } from '../lib/steps'
import { codeModel, type CodeModel } from '../lib/code'
import { makeCritical, type Critical } from '../lib/critical'
import { bigGroups, stillClosed } from '../lib/grouping'
import { goroutineOf, laneCount, laneKey, MAX_LANES } from '../lib/lanes'
import { makeMetro, type Metro } from '../lib/metro'
import { advance, type Pace } from '../lib/playback'
import { makeSequence, type Sequence } from '../lib/sequence'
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
  sequence: Readable<Sequence | null> // null when it would have too many lanes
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
  collapsedGroups: Readable<Set<string>>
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

// createTraceStore holds the loaded trace, which part of it is shown, where playback is,
// and what is selected. Playback is driven by requestAnimationFrame, but the per-frame
// step (advance) is a plain method so it can be unit-tested without a real animation frame.
export function createTraceStore(how: PlaybackPrefs = { loop: () => false, pace: () => 'event' }): TraceStore {
  // In one store, so that no run of a new trace is ever computed with the old index.
  const opened = writable<{ summary: TraceSummary | null; path: string; index: number }>({ summary: null, path: '', index: 0 })
  const summary = derived(opened, (o) => o.summary)
  const path = derived(opened, (o) => o.path)
  const runIndex = derived(opened, (o) => o.index)
  const position = writable(0)
  const playing = writable(false)
  const speed = writable(1)
  const showSystem = writable(false)
  const selected = writable('')
  const selectedId = derived(selected, goroutineOf)
  const collapsedGroups: Writable<Set<string>> = writable(new Set())

  const run = derived(opened, (o) => o.summary && runView(o.summary, o.index))
  const view = derived([opened, showSystem, run], ([o, sys, r]) => (o.summary && sys ? runView(o.summary, o.index, true) : r))
  const track = derived(run, (r) => r && makeTrack(r))
  const code = derived([run, track], ([r, t]) => (r && t ? codeModel(r, t) : null))
  const sequence = derived([view, track], ([v, t]) => (v && t && laneCount(v, t) <= MAX_LANES ? makeSequence(v, t) : null))
  const metro = derived([run, view, track, sequence], ([r, v, t, s]) => (r && v && t && s ? makeMetro(r, v, t, s) : null))
  const critical = derived([summary, run, view, track, sequence], ([o, r, v, t, s]) => (o && r && v && t && s ? makeCritical(o, r, v, t, s) : null))
  const playhead = derived([track, position], ([t, p]) => (t ? timeAt(t, p) : 0))
  const step = derived([track, position], ([t, p]) => (t ? stepAt(t, p) : 0))

  // Read many times a second, so it is kept here instead of computed by get.
  let current: Track | null = null
  track.subscribe((t) => (current = t))

  let rafId = 0
  let lastFrame = 0
  // show starts over with something else.
  function show(next: { summary: TraceSummary | null; path: string; index: number }) {
    api.pause()
    position.set(0)
    selected.set('')
    opened.set(next)
    collapsedGroups.set(new Set(bigGroups(get(view)?.goroutines ?? [])))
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
      show({ ...o, index: 0 })
    },
    // refresh takes the same trace again, read with more source code. Everything stays
    // where it is, but goroutines may have other names now.
    refresh(o) {
      const before = get(view)?.goroutines ?? []
      opened.update((cur) => ({ ...cur, summary: o.summary }))
      collapsedGroups.update((closed) => stillClosed(closed, before, get(view)?.goroutines ?? []))
      // A channel may have a name now that it did not have before.
      if (get(selectedId) === null && !get(sequence)?.list.some((l) => l.key === get(selected))) selected.set('')
    },
    setRun(index) {
      show({ ...get(opened), index })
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
      showSystem.set(v)
    },
    setSelected(id) {
      selected.set(id === null ? '' : laneKey(id))
    },
    toggleSelected(id) {
      selected.update((cur) => (cur === laneKey(id) ? '' : laneKey(id)))
    },
    select(key) {
      selected.set(key)
    },
    toggleGroup(key) {
      collapsedGroups.update((cur) => {
        const next = new Set(cur)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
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
