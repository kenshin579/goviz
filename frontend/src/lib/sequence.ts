import { stepsWithin, type Axis } from './axis'
import { busiest, crowdOf, type Crowd } from './crowd'
import { cutText, type IntervalState } from './format'
import { laneName, makeLanes, sentBack, type LaneCopy, type Lanes } from './lanes'
import { categoryOf, waitKind } from './objects'
import { bring } from './reveal'
import { positionAt, type Step, type Track } from './steps'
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
  of: Map<number, Span[]> // what every goroutine does, by ID
  spans: Map<number, Span[]> // the same by lane. Of several in one lane it is what the busiest does
  crowds: Map<number, Crowd> // by lane, only of those with several goroutines
  marks: (Mark | null)[] // by step, null for one that only changes a state
  stuck: Map<number, number> // by lane, how many goroutines nothing woke before the recording ended
}

// makeSequence takes what can be known before, so that it is only done once for all lanes.
export function makeSequence(view: TraceSummary, track: Track, lanes: Lanes = makeLanes(view, track), of = spansOf(view, track)): Sequence {
  const members = new Map<number, Span[][]>()
  for (const g of view.goroutines) {
    const lane = lanes.goroutine.get(g.id)!
    if (!members.has(lane)) members.set(lane, [])
    members.get(lane)!.push(of.get(g.id)!)
  }
  const spans = new Map<number, Span[]>()
  const crowds = new Map<number, Crowd>()
  for (const [lane, each] of members) {
    if (lanes.list[lane].count) crowds.set(lane, crowdOf(each))
    spans.set(lane, crowds.has(lane) ? busiest(crowds.get(lane)!) : each[0])
  }
  const stuck = new Map<number, number>()
  for (const id of track.stuck) {
    const lane = lanes.goroutine.get(id)
    if (lane !== undefined) stuck.set(lane, (stuck.get(lane) ?? 0) + 1)
  }
  const marks = track.steps.map((s, k) => (s.event ? markOf(s.event, k, lanes, view) : null))
  return { ...lanes, of, spans, crowds, marks, stuck }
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

// spansOf follows the state of every goroutine, by ID. Those of the runtime have no steps of
// their own, so they change at a position between steps.
export function spansOf(view: TraceSummary, track: Track): Map<number, Span[]> {
  const stepOf = new Map(track.steps.flatMap((s, k) => (s.event ? [[s.event, k] as const] : [])))
  const own = new Set(track.steps.flatMap((s) => s.event?.goId ?? []))
  const spans = new Map<number, Span[]>()
  const open = new Map<number, Span>()
  const close = (id: number, at: number) => {
    const span = open.get(id)
    open.delete(id)
    if (span && at > span.from) spans.get(id)!.push({ ...span, to: at })
  }
  const change = (id: number, at: number, state: IntervalState | undefined, event?: TraceEvent) => {
    if (open.get(id)?.state === state) return
    close(id, at)
    if (state) open.set(id, { state, from: at, to: at, event })
  }
  for (const g of view.goroutines) {
    spans.set(g.id, [])
    const first = g.intervals[0]
    if (!own.has(g.id) && first && first.start <= view.startTime) change(g.id, 0, first.state)
  }
  for (const e of view.events ?? []) {
    if (!spans.has(e.goId)) continue
    let at = stepOf.get(e)
    // The track has no steps for what was there from the start, and for noise.
    if (at === undefined && e.kind === 'existing') at = 0
    if (at === undefined && !own.has(e.goId)) at = positionAt(track, e.time)
    if (at === undefined && e.kind === 'create') at = 0
    if (at !== undefined) change(e.goId, at, e.state, e)
  }
  for (const id of [...open.keys()]) close(id, track.steps.length)
  return spans
}

export const HEAD = 46 // pixels, for the names of the lanes
export const ROW = 28 // pixels
const NOW = 0.66 // of the height below the names is for what has happened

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

// pathOf is the lanes an arrow or a line goes through. It turns back at an object that is not
// between its ends. Between two goroutines that share a lane it goes nowhere.
export function pathOf(m: Mark): number[] {
  const path = [m.from, m.via, m.to].filter((lane): lane is number => lane !== undefined)
  if (path.length < 3) return [...new Set(path)]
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

// spanAt is what a goroutine did at a row, or null. Who is there until end, where the recording
// stops, is still there then.
export function spanAt(spans: Span[] = [], axis: Axis, row: number, end = Infinity): Span | null {
  let lo = 0
  let hi = spans.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (axis(spans[mid].from) <= row) lo = mid + 1
    else hi = mid
  }
  const last = spans[lo - 1] // that began before
  return last && (row < axis(last.to) || last.to >= end) ? last : null
}

// linkName is what a wake-up or a wait went through, "" when unknown.
export function linkName(seq: Sequence, m: Mark, L: LaneCopy): string {
  if (m.kind === 'start') return 'go'
  const lane = m.via === undefined ? null : seq.list[m.via]
  return lane ? laneName(lane, L) + (lane.number && ` ${lane.number}`) : ''
}

// Member is who of the goroutines in one lane a step is about: the one it happens to and the
// one that did it, in the direction of the arrow.
export interface Member {
  lane: number
  ids: number[] // one or two
}

// membersAt says for every lane that several goroutines share who a step is about.
export function membersAt(seq: Sequence, e: TraceEvent | undefined): Member[] {
  if (!e) return []
  const ids = [e.by ?? 0, e.goId]
  if (sentBack(e)) ids.reverse()
  const all: Member[] = []
  for (const id of ids) {
    const lane = seq.goroutine.get(id)
    if (lane === undefined || !seq.crowds.has(lane)) continue
    const known = all.find((m) => m.lane === lane)
    if (known) known.ids.push(id)
    else all.push({ lane, ids: [id] })
  }
  return all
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
  if (seq.list[lane].kind) {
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
    return { top: Math.max(0, Math.min(...xs) - beside), bottom: Math.min(layout.width, Math.max(...xs) + beside) }
  }
  return bring(ends(lanes), ends([main]), left, width, layout.width)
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
  const cut = (text: string, line: 0 | 1, end = '') => cutText(text, end, (t) => fits(t, line))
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
