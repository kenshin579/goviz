import type { Axis } from './axis'
import { duration, type IntervalState } from './format'
import { waitKind } from './objects'
import type { Mark, Sequence, Span } from './sequence'
import { timeAt, type Track } from './steps'
import type { TraceSummary } from './types'

// The critical path says why a run took as long as it did. It is found by walking back from
// the end: a goroutine that waited could only go on when another one woke it, so until then
// it was up to that one.

// Why is what the time on the path went by with. A wait is only there when nobody in the run
// ended it. Otherwise the path goes on with who did.
export type Why = 'running' | 'runnable' | 'sleep' | 'timer' | 'network' | 'syscall' | 'gc' | 'preempted' | 'outside'

const PLAIN: Why[] = ['sleep', 'network', 'syscall', 'gc', 'preempted'] // waitKind says it already

export const stateOf = (why: Why): IntervalState => (why === 'running' || why === 'runnable' ? why : 'blocked')

export type Part = Span & { why: Why }

// Hold is a time in which it was up to one goroutine when the run would end.
export interface Hold {
  goId: number
  lane: number // of the sequence, several goroutines can share it
  from: number // position on the track. In that step the one before woke or started it
  to: number
  parts: Part[]
  link: Mark | null // from the one before, none at the start. Without a from when a timer or a library started this one
}

export interface Critical {
  holds: Hold[] // each begins where the one before ends. None when nothing ran
  // The path ends with the run, when the goroutine the run began with returned before that,
  // or with who ran last, when that one still waits.
  ending: 'end' | 'returned' | 'last'
  total: number // ns
  shares: { why: Why; ns: number }[] // of the total. Waits come last, the longest first
  held: Map<number, number> // ns, by lane
  passed: Map<number, number> // how many goroutines the path goes through, by lane
  rows: number[] // lanes from top to bottom: those on the path, in the order it gets to them, then the others
  onPath: number // how many of the rows
}

// makeCritical walks back through a run. sum is the whole trace, and view the run with
// everything that is shown.
export function makeCritical(sum: TraceSummary, run: TraceSummary, view: TraceSummary, track: Track, seq: Sequence): Critical {
  // Only a timer starts a goroutine without another one.
  const timers = new Set((sum.events ?? []).flatMap((e) => (e.kind === 'create' && !e.by ? e.goId : [])))
  const why = (s: Span): Why => {
    if (s.state !== 'blocked') return s.state
    const kind = s.event ? waitKind(s.event) : ''
    const plain = PLAIN.find((w) => w === kind)
    const woke = track.steps[s.to]?.event
    return plain ?? (woke?.byOp === 'timer' || timers.has(woke?.by ?? 0) ? 'timer' : 'outside')
  }
  const goal = goalOf(run, track, seq)
  const holds = (goal ? walkBack(run, track, goal) : []).map(({ goId, from, to }, i, way): Hold => {
    const lane = seq.goroutine.get(goId)!
    const parts = spansWithin(seq.of.get(goId)!, from, to).map((s) => ({ ...s, why: why(s), to: Math.min(s.to, to) }))
    const mark = seq.marks[from] && towardsWoken(seq.marks[from]!)
    const before = track.steps[from].event?.by === way[i - 1]?.goId
    return { goId, lane, from, to, parts, link: mark && (before ? mark : { ...mark, from: undefined }) }
  })

  const spent = new Map<Why, number>()
  const held = new Map<number, number>()
  for (const h of holds) {
    held.set(h.lane, (held.get(h.lane) ?? 0) + lasts(track, h))
    for (const p of h.parts) spent.set(p.why, (spent.get(p.why) ?? 0) + lasts(track, p))
  }
  const first = (w: Why) => (w === 'running' ? 0 : w === 'runnable' ? 1 : 2)
  const shares = [...spent].map(([w, ns]) => ({ why: w, ns })).filter((s) => s.ns > 0)
  shares.sort((a, b) => first(a.why) - first(b.why) || b.ns - a.ns)
  const passed = new Map<number, number>()
  for (const goId of new Set(holds.map((h) => h.goId))) passed.set(seq.goroutine.get(goId)!, (passed.get(seq.goroutine.get(goId)!) ?? 0) + 1)
  const others = [...new Set(view.goroutines.map((g) => seq.goroutine.get(g.id)!))].filter((lane) => !held.has(lane))
  return {
    holds,
    ending: goal?.ending ?? 'last',
    total: holds.length ? lasts(track, { from: holds[0].from, to: holds[holds.length - 1].to }) : 0,
    shares,
    held,
    passed,
    rows: [...held.keys(), ...others],
    onPath: held.size,
  }
}

// lasts is how long something on the track takes, in ns.
export const lasts = (track: Track, s: { from: number; to: number }) => timeAt(track, s.to) - timeAt(track, s.from)

// towardsWoken turns an arrow around that goes to who woke: the path goes on with who was
// woken, wherever the value went.
export const towardsWoken = (m: Mark): Mark => (m.woken !== undefined && m.woken === m.from ? { ...m, from: m.to, to: m.from } : m)

interface Goal {
  goId: number
  to: number
  ending: Critical['ending']
}

// goalOf is where to walk back from.
function goalOf(run: TraceSummary, track: Track, seq: Sequence): Goal | null {
  const spansOf = (goId: number) => seq.of.get(goId) ?? []
  const root = run.goroutines[0]
  if (root && !track.stuck.includes(root.id)) {
    const spans = spansOf(root.id)
    const to = spans[spans.length - 1]?.to
    return to === undefined ? null : { goId: root.id, to, ending: timeAt(track, to) < track.end ? 'returned' : 'end' }
  }
  let last: { goId: number; from: number; to: number } | null = null
  for (const { id } of run.goroutines) {
    for (const { state, from, to } of spansOf(id)) {
      if (state === 'running' && (!last || to > last.to || (to === last.to && from > last.from))) last = { goId: id, from, to }
    }
  }
  return last && { goId: last.goId, to: last.to, ending: 'last' }
}

// walkBack goes from the goal to the start, from every goroutine to the one that made it go
// on, and returns the way from the start to the goal.
function walkBack(run: TraceSummary, track: Track, goal: Goal): { goId: number; from: number; to: number }[] {
  const known = new Set(run.goroutines.map((g) => g.id))
  const begun = new Map<number, number>() // the step in which it was started, by goroutine
  const freed = new Map<number, number[]>() // and those in which someone else made it go on
  track.steps.forEach(({ event: e }, k) => {
    if (e?.kind === 'create') begun.set(e.goId, k)
    if (e?.kind !== 'create' && !(e?.kind === 'wake' && known.has(e.by ?? 0))) return
    if (!freed.has(e.goId)) freed.set(e.goId, [])
    freed.get(e.goId)!.push(k)
  })

  const way: { goId: number; from: number; to: number }[] = [] // from the goal
  let { goId, to } = goal
  for (;;) {
    const steps = freed.get(goId) ?? []
    const from = steps[firstNot(steps, (k) => k < to) - 1] ?? 0
    way.push({ goId, from, to })
    if (!from) break
    const by = track.steps[from].event!.by ?? 0
    if (known.has(by)) goId = by
    else {
      // It came from outside of the run. Until then, whom it woke later was still waiting for
      // that, or not even waiting yet.
      let i = way.length - 1
      while (i >= 0 && (begun.get(way[i].goId) ?? 0) >= from) i--
      if (i < 0) break
      goId = way[i].goId
    }
    to = from
  }
  return way.reverse()
}

// firstNot is how many items at the beginning of a list are so.
export function firstNot<T>(list: T[], so: (x: T) => boolean): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (so(list[mid])) lo = mid + 1
    else hi = mid
  }
  return lo
}

const spansWithin = (spans: Span[], from: number, to: number) =>
  spans.slice(
    firstNot(spans, (s) => s.to <= from),
    firstNot(spans, (s) => s.from < to),
  )

// holdAt is which goroutine it is up to at a position, as an index in holds, or -1 when the
// path is over or has not begun.
export function holdAt(c: Critical, position: number): number {
  const i = firstNot(c.holds, (h) => h.from <= position) - 1
  return i >= 0 && position <= c.holds[i].to ? i : -1
}

// partOf is what the goroutine of a hold does at a position.
export const partOf = (h: Hold, position: number): Part => h.parts.find((p) => position < p.to) ?? h.parts[h.parts.length - 1]

// mostOf is what most of the time of a hold went by with, and how long that was.
export function mostOf(h: Hold, track: Track): { why: Why; ns: number } {
  const spent = new Map<Why, number>()
  for (const p of h.parts) spent.set(p.why, (spent.get(p.why) ?? 0) + lasts(track, p))
  return [...spent].map(([why, ns]) => ({ why, ns })).reduce((a, b) => (b.ns > a.ns ? b : a))
}

export const HEAD = 30 // pixels above the rows, for who it is up to. Tasks are above that
export const TASK = 18 // height of a row of tasks
export const FOOT = 24 // and below them, for the time
const RIGHT = 20 // to the right of the end, for who never woke
const SPLIT = 24 // between the path and the others, for how many those are
const MIN_ROW = 17
const MAX_ROW = 54
export const WORDS = 28 // rows this high have room for words
const REGION = 15 // height of a row of regions with their names, which is below the bar
const THIN = 4 // and without
const APART = 3 // pixels between arrows, or they get faint

// CriticalLayout says where things are on a picture as wide as the window and of the whole
// height. It always shows the whole time.
export interface CriticalLayout {
  height: number // may be more than fits
  head: number // of that, how much stays in sight above the rows. When there is room to spare, some of it is above that
  names: number // width of the column with the names
  row: number // height, without the regions
  bar: number // height of the bar in it
  region: number // height of a row of regions
  top: number // of the first row
  bottom: number // of the last one
  split: number | null // the middle between the path and the others
  strong: number // up to 1, how visible arrows are. A lot of them would hide what is behind
  x: (along: number) => number
  along: (x: number) => number
  y: (lane: number) => number // of the middle of its bar
  end: (lane: number) => number // of its bottom, below its regions
  laneAt: (y: number) => number // -1 beside the rows
}

// Extra is what needs room besides the rows: how many rows of tasks there are, and of regions
// by lane.
export interface Extra {
  tasks: number
  regions: Map<number, unknown[]>
}

// layoutCritical fits a picture into the room. steps is the length of the axis.
export function layoutCritical(c: Critical, steps: number, room: { width: number; height: number }, names: number, extra?: Extra): CriticalLayout {
  const wide = Math.max(1, room.width - names - RIGHT)
  const others = c.rows.length - c.onPath
  const split = others && c.onPath ? SPLIT : 0
  const head = HEAD + (extra?.tasks ? extra.tasks * TASK + 8 : 0)
  const free = room.height - head - FOOT - split
  const deep = c.rows.map((lane) => extra?.regions.get(lane)?.length ?? 0)
  const deepest = deep.reduce((n, d) => n + d, 0)
  const rowWith = (region: number) => Math.min(MAX_ROW, Math.max(MIN_ROW, (free - region * deepest) / Math.max(1, c.rows.length)))
  const region = rowWith(REGION) >= WORDS ? REGION : THIN
  const row = rowWith(region)
  const rows = row * c.rows.length + region * deepest + split
  const height = Math.max(room.height, head + rows + FOOT)
  const top = head + (height - head - rows - FOOT) * 0.3
  const tops: number[] = []
  for (let i = 0, y = top; i < c.rows.length; i++) {
    if (i === c.onPath) y += split
    tops.push(y)
    y += row + region * deep[i]
  }
  const at = new Map(c.rows.map((lane, i) => [lane, i]))
  const endOf = (i: number) => tops[i] + row + region * deep[i]
  return {
    height,
    head,
    names,
    row,
    bar: Math.min(20, Math.max(6, row * 0.44)),
    region,
    top,
    bottom: top + rows,
    split: split ? tops[c.onPath] - split / 2 : null,
    strong: Math.min(1, Math.max(0.15, wide / (c.holds.length * APART))),
    x: (along) => names + (along / steps) * wide,
    along: (x) => Math.min(steps, Math.max(0, ((x - names) / wide) * steps)),
    y: (lane) => tops[at.get(lane)!] + row / 2,
    end: (lane) => endOf(at.get(lane)!),
    laneAt: (y) => {
      const i = firstNot(tops, (t) => t <= y) - 1
      return i >= 0 && y < endOf(i) ? c.rows[i] : -1
    },
  }
}

// joined joins pieces of a line that have less than half a pixel between them. A long trace has
// many more of them than there are pixels. A short piece on its own gets a whole pixel, so that
// it can be seen. Among others it does not: many short ones would look like one that is long.
export function joined(pieces: [number, number][]): [number, number][] {
  const all: [number, number][] = []
  pieces.forEach(([from, to], i) => {
    const last = all[all.length - 1]
    const before = last ? from - last[1] : Infinity
    const after = i + 1 < pieces.length ? pieces[i + 1][0] - from : Infinity
    const wide = before >= 1 && after >= 2 ? Math.max(1, to - from) : to - from
    if (before < 0.5) last[1] += wide // not up to its end: what is between them stays free
    else all.push([from, from + wide])
  })
  return all
}

// Arrows is those of one look: their lines, each from one height to another, and what they
// point at. Several at one pixel are there once.
export interface Arrows {
  lines: { x: number; ys: [number, number] }[]
  heads: { x: number; lane: number; down: number }[] // down is 1 or -1
}

// downTo is whether an arrow comes from above (1) or from below (-1). Within one row it comes
// from below, and is only a head.
export const downTo = (layout: CriticalLayout, from: number, to: number) => Math.sign(layout.y(to) - layout.y(from)) || -1

// shaftEnd is where the line of an arrow ends: inside its head, which ends at the bar.
export const shaftEnd = (layout: CriticalLayout, lane: number, down: number) => layout.y(lane) - down * (layout.bar / 2 + 4)

// arrowsOf is the arrows of the path, by how lookOf says they look. That of a timer comes from
// nobody, so it only has a line.
export function arrowsOf(c: Critical, layout: CriticalLayout, axis: Axis, lookOf: (m: Mark) => string): Map<string, Arrows> {
  const all = new Map<string, Arrows>()
  const seen = new Set<string>()
  for (let i = 1; i < c.holds.length; i++) {
    const { link, lane, from } = c.holds[i]
    const before = c.holds[i - 1].lane
    if (!link) continue
    const look = lookOf(link)
    if (!all.has(look)) all.set(look, { lines: [], heads: [] })
    const { lines, heads } = all.get(look)!
    const x = layout.x(axis(from))
    const start = layout.y(before)
    const down = downTo(layout, before, lane)
    const end = link.from === undefined ? layout.y(lane) : shaftEnd(layout, lane, down)
    const [low, high] = [Math.min(start, end), Math.max(start, end)]
    const last = lines[lines.length - 1]
    if (before !== lane) {
      if (last && x - last.x < 0.5) last.ys = [Math.min(last.ys[0], low), Math.max(last.ys[1], high)]
      else lines.push({ x, ys: [low, high] })
    }
    const key = `${look} ${Math.round(x)} ${lane} ${down}`
    if (link.from === undefined || seen.has(key)) continue
    seen.add(key)
    heads.push({ x, lane, down })
  }
  return all
}

const NEAR = 6 // pixels

// linkUnder is which hold the arrow at a point leads to, or -1.
export function linkUnder(c: Critical, layout: CriticalLayout, axis: Axis, x: number, y: number): number {
  let best = -1
  let distance = NEAR
  for (let i = 1; i < c.holds.length; i++) {
    const { lane, link } = c.holds[i]
    const before = c.holds[i - 1].lane
    if (before === lane && link?.from === undefined) continue
    const below = before === lane ? layout.bar / 2 + NEAR : 0
    const ends = [layout.y(before) + below, layout.y(lane) + below]
    const d = Math.abs(layout.x(axis(c.holds[i].from)) - x)
    if (d < distance && y >= Math.min(...ends) - NEAR && y <= Math.max(...ends) + NEAR) [best, distance] = [i, d]
  }
  return best
}

// roundTimes is what to write below the picture: round times from 0 up to ns, about as many
// as there is room for.
export function roundTimes(ns: number, room: number): { ns: number; text: string }[] {
  if (ns <= 0) return [{ ns: 0, text: '0' }]
  const rough = ns / Math.max(1, room)
  const ten = 10 ** Math.floor(Math.log10(rough))
  const step = ten * [1, 2, 5, 10].find((n) => n * ten >= rough)!
  const [unit, name] = ns < 1e7 ? [1e3, 'µs'] : [1e6, 'ms'] // like duration
  return Array.from({ length: Math.floor(ns / step) + 1 }, (_, i) => ({
    ns: i * step,
    text: i ? ((i * step) / unit).toLocaleString('en-US', { maximumFractionDigits: 3 }) + name : '0',
  }))
}

// The slice of the i18n Dict that the sum needs.
export interface TotalCopy {
  total: (time: string) => string
  untilReturned: (name: string, time: string) => string
  untilLast: (name: string, time: string) => string
}

// totalText is what the shares are of. name is the goroutine the path ends with.
export function totalText(c: Critical, name: string, L: TotalCopy): string {
  const time = duration(c.total)
  return c.ending === 'end' ? L.total(time) : (c.ending === 'returned' ? L.untilReturned : L.untilLast)(name, time)
}
