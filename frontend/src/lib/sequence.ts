import type { IntervalState } from './format'
import { makeLanes, sentBack, type Lanes } from './lanes'
import { categoryOf, waitKind } from './objects'
import type { Pace } from './playback'
import { positionAt, stepAt, timeAt, type Step, type Track } from './steps'
import type { EdgeCategory, TraceEvent, TraceSummary } from './types'

// Span is a time in which the state of a goroutine does not change, from one position on the
// track until another.
export interface Span {
  state: IntervalState
  from: number
  to: number
  event?: TraceEvent // what began it
}

// Mark is what is drawn at a step between lanes, by their place in Sequence.lanes. Ends that
// are not known, or are not a lane, are absent.
export interface Mark {
  step: number
  kind: 'start' | 'wait' | 'wake'
  from?: number
  via?: number // the object
  to?: number
  woken?: number // the goroutine that can go on
  category: EdgeCategory
}

export interface Sequence extends Lanes {
  spans: Map<number, Span[]> // by lane, only for goroutines
  marks: (Mark | null)[] // by step, null for one that only changes a state
  stuck: number[] // lanes of the goroutines that nothing woke before the recording ended
}

export function makeSequence(view: TraceSummary, track: Track): Sequence {
  const lanes = makeLanes(view, track)
  const marks = track.steps.map((s, k) => (s.event ? markOf(s.event, k, lanes, view) : null))
  const stuck = track.steps.flatMap((s) => (s.event && s.forever ? (lanes.goroutine.get(s.event.goId) ?? []) : []))
  return { ...lanes, spans: spansOf(view, track, lanes), marks, stuck }
}

function markOf(e: TraceEvent, step: number, lanes: Lanes, view: TraceSummary): Mark | null {
  const own = lanes.goroutine.get(e.goId)
  const by = lanes.goroutine.get(e.by ?? 0)
  const via = lanes.object.get(e.object ?? 0)
  const category = categoryOf(e, view.objects ?? [])
  switch (e.kind) {
    case 'create':
      return { step, kind: 'start', from: by, to: own, category }
    case 'block':
      return { step, kind: 'wait', from: own, via, category }
    case 'wake':
      return { step, kind: 'wake', via, woken: own, category, ...(sentBack(e) ? { from: own, to: by } : { from: by, to: own }) }
  }
  return null
}

// spansOf follows the state of every goroutine. Those of the runtime have no steps of their
// own, so they change at a position between steps.
function spansOf(view: TraceSummary, track: Track, lanes: Lanes): Map<number, Span[]> {
  const stepOf = new Map(track.steps.flatMap((s, k) => (s.event ? [[s.event, k] as const] : [])))
  const own = new Set(track.steps.flatMap((s) => s.event?.goId ?? []))
  const spans = new Map<number, Span[]>()
  const open = new Map<number, Span>()
  const close = (lane: number, at: number) => {
    const span = open.get(lane)
    open.delete(lane)
    if (span && at > span.from) spans.get(lane)!.push({ ...span, to: at })
  }
  const change = (lane: number, at: number, state: IntervalState | undefined, event?: TraceEvent) => {
    if (open.get(lane)?.state === state) return
    close(lane, at)
    if (state) open.set(lane, { state, from: at, to: at, event })
  }
  for (const g of view.goroutines) {
    const lane = lanes.goroutine.get(g.id)!
    spans.set(lane, [])
    const first = g.intervals[0]
    if (!own.has(g.id) && first && first.start <= view.startTime) change(lane, 0, first.state)
  }
  for (const e of view.events ?? []) {
    const lane = lanes.goroutine.get(e.goId)
    if (lane === undefined) continue
    let at = stepOf.get(e)
    // The track has no steps for what was there from the start, and for noise.
    if (at === undefined && e.kind === 'existing') at = 0
    if (at === undefined && !own.has(e.goId)) at = positionAt(track, e.time)
    if (at === undefined && e.kind === 'create') at = 0
    if (at !== undefined) change(lane, at, e.state, e)
  }
  for (const lane of [...open.keys()]) close(lane, track.steps.length)
  return spans
}

// Axis is how far down a position is, in rows. By event every step has a row of its own. By
// time the whole run is just as long, but the steps are where they happened.
export type Axis = (position: number) => number

export function axisOf(track: Track, pace: Pace): Axis {
  const start = track.steps[0].time
  const span = track.end - start
  return pace === 'event' || span <= 0 ? (p) => p : (p) => ((timeAt(track, p) - start) / span) * track.steps.length
}

// lineAt is how far down the line for "now" is: right below the row of the current step, or
// at the current time.
export function lineAt(track: Track, position: number, pace: Pace): number {
  if (position >= track.steps.length) return track.steps.length
  return pace === 'event' ? stepAt(track, position) + 0.5 : axisOf(track, pace)(position)
}

export const HEAD = 46 // pixels, for the names of the lanes
export const ROW = 28 // pixels
const NOW = 0.66 // of the height below the names is for what has happened

const SETTLE_MS = 60 // for about two thirds of the way

// approach moves the line on towards where it belongs, by dtMs of real time.
export function approach(line: number, target: number, dtMs: number): number {
  const next = target + (line - target) * Math.exp(-dtMs / SETTLE_MS)
  return Math.abs(target - next) < 0.01 ? target : next
}

const MIN_LANE = 64 // pixels
const MAX_LANE = 190

// Layout says where things are on a picture of the whole width, as high as the window.
export interface Layout {
  width: number // of the whole picture, may be more than fits
  lane: number // width
  x: (lane: number) => number // of its middle
  laneAt: (x: number) => number // -1 beside the lanes
  y: (row: number) => number
  row: (y: number) => number
}

export function layoutOf(lanes: number, room: { width: number; height: number }, line: number): Layout {
  const lane = Math.min(MAX_LANE, Math.max(MIN_LANE, room.width / Math.max(1, lanes)))
  const width = Math.max(room.width, lane * lanes)
  const left = (width - lane * lanes) / 2
  const now = HEAD + (room.height - HEAD) * NOW
  return {
    width,
    lane,
    x: (i) => left + (i + 0.5) * lane,
    laneAt: (x) => {
      const i = Math.floor((x - left) / lane)
      return i >= 0 && i < lanes ? i : -1
    },
    y: (row) => now + (row - line) * ROW,
    row: (y) => line + (y - now) / ROW,
  }
}

// stepsWithin is which steps are from row a to row b: from the first one until before the
// second one.
export function stepsWithin(count: number, axis: Axis, a: number, b: number): [number, number] {
  const firstFrom = (row: number) => {
    let lo = 0
    let hi = count
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (axis(mid) < row) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return [firstFrom(a), Math.max(firstFrom(a), firstFrom(b))]
}

// pathOf is the lanes an arrow or a line goes through. It turns back at an object that is not
// between its ends.
export function pathOf(m: Mark): number[] {
  const path = [m.from, m.via, m.to].filter((lane): lane is number => lane !== undefined)
  if (path.length < 3) return path
  const [a, o, b] = path
  return (o - a) * (b - o) > 0 ? [a, b] : path
}

const NEAR = 8 // pixels

// markAt is the step of the arrow or line at a point, or null.
export function markAt(seq: Sequence, layout: Layout, axis: Axis, x: number, y: number): number | null {
  const [first, end] = stepsWithin(seq.marks.length, axis, layout.row(y - NEAR), layout.row(y + NEAR))
  let best: number | null = null
  let distance = Infinity
  for (let k = first; k < end; k++) {
    const mark = seq.marks[k]
    if (!mark) continue
    const xs = pathOf(mark).map(layout.x)
    const d = Math.abs(layout.y(axis(k)) - y)
    if (d < distance && x >= Math.min(...xs) - NEAR && x <= Math.max(...xs) + NEAR) {
      best = k
      distance = d
    }
  }
  return best
}

// spanAt is what a goroutine did at a row, or null.
export function spanAt(seq: Sequence, lane: number, axis: Axis, row: number): Span | null {
  return seq.spans.get(lane)?.find((s) => axis(s.from) <= row && row < axis(s.to)) ?? null
}

// Focus is what stays bright when one lane is picked: that lane and all arrows from or to it.
export interface Focus {
  lane: number
  bright: Set<number> // goroutines. For an object those that had to do with it
}

export function focusOn(seq: Sequence, key: string): Focus | null {
  const lane = key ? seq.list.findIndex((l) => l.key === key) : -1
  if (lane < 0) return null
  const bright = new Set([lane])
  if (seq.list[lane].goId === undefined) {
    for (const m of seq.marks) if (m?.via === lane) for (const end of [m.from, m.to]) if (end !== undefined) bright.add(end)
  }
  return { lane, bright }
}

export const touches = (f: Focus, m: Mark) => m.from === f.lane || m.via === f.lane || m.to === f.lane

// revealAcross says how far to scroll sideways so that lanes can be seen, or null to stay.
// main is the one that matters most when they do not all fit.
export function revealAcross(lanes: number[], main: number, layout: Layout, left: number, width: number): number | null {
  const ends = (of: number[]) => {
    const xs = of.map(layout.x)
    const beside = layout.lane * 0.75
    return { from: Math.max(0, Math.min(...xs) - beside), to: Math.min(layout.width, Math.max(...xs) + beside) }
  }
  const all = ends(lanes)
  const want = all.to - all.from <= width ? all : ends([main])
  if (want.from >= left && want.to <= left + width) return null
  return Math.min(Math.max(0, layout.width - width), Math.max(0, (want.from + want.to - width) / 2))
}

// The slice of the i18n Dict that labels need.
export interface LabelCopy {
  waits: Record<string, string>
  waitsAt: (line: number) => string
  lineNo: (line: number) => string
  freedAt: (line: number) => string
  timeUp: string
  lastEnded: string
}

// What Go calls the things that end a wait.
const CALLS: Record<string, string> = { close: 'close', cancel: 'cancel', unlock: 'Unlock', done: 'Done', signal: 'Signal' }

// labelOf is the word next to an arrow or a line. lineOf gives the number of the line of a
// site, 0 when unknown. What only matters while it happens is said for the current step alone.
export function labelOf(s: Step, m: Mark, current: boolean, lineOf: (site: number) => number, L: LabelCopy): string {
  const e = s.event!
  const at = lineOf(s.site)
  const from = lineOf(s.bySite)
  if (m.kind === 'start') return current ? 'go' : ''
  if (m.kind === 'wait') {
    if (m.via === undefined) return wait(e, L)
    return current && at ? L.waitsAt(at) : ''
  }
  if (s.returned) return L.lastEnded
  if (e.byOp === 'timer') return L.timeUp
  if (e.byOp === 'send' || e.byOp === 'receive') {
    const lines = sentBack(e) ? [at, from] : [from, at]
    return lines.filter(Boolean).map(L.lineNo).join(' → ')
  }
  if (e.byOp) return CALLS[e.byOp] ?? ''
  if (m.via !== undefined) return at ? L.freedAt(at) : ''
  return wait(e, L)
}

function wait(e: TraceEvent, L: LabelCopy): string {
  const kind = waitKind(e)
  return L.waits[kind] ?? kind
}

// headerLines writes a name above its lane in at most two lines. fits says whether a text is
// short enough for the first or the second line. What is too long is cut, but never the
// number: it tells the lane from others.
export function headerLines(name: string, number: string, fits: (text: string, line: 0 | 1) => boolean): [string, string] {
  const cut = (text: string, line: 0 | 1, end = '') => {
    if (fits(text + end, line)) return text + end
    while (text.length > 1 && !fits(`${text}…${end}`, line)) text = text.slice(0, -1)
    return `${text}…${end}`
  }
  if (fits(name, 0)) return [name, number]
  // "TestPool:23" and "p.results" break in front of what tells them from others, other names
  // at the last space or new word that fits.
  const parts = /^(.+)(:\d+)$/.exec(name) ?? /^(.+?)(\.[^.]+)$/.exec(name)
  let [first, second] = parts ? parts.slice(1) : [name, '']
  for (let i = 1; !parts && i < name.length; i++) {
    const begins = name[i] === ' ' || (/[A-Z]/.test(name[i]) && /[a-z\d]/.test(name[i - 1]))
    if (begins && fits(name.slice(0, i), 0)) [first, second] = [name.slice(0, i), name.slice(i).trim()]
  }
  return [cut(first, 0), second ? cut(second, 1, number && ` ${number}`) : number]
}
