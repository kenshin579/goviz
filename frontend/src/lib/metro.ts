import { stepsWithin, type Axis } from './axis'
import type { IntervalState } from './format'
import { laneName, objectLane, type Lane } from './lanes'
import { lineColors, type LineColors } from './lineColor'
import { categoryOf, waitKind } from './objects'
import type { Pace } from './playback'
import type { Focus, Sequence, Span } from './sequence'
import type { Track } from './steps'
import type { EdgeCategory, ObjectKind, TraceSummary } from './types'

// On the metro map every goroutine is a line that goes to the right, and what it does decides
// how high it is. A place is a band of the map: the processors, the queue for them, or
// something goroutines wait for.
export interface Place {
  what: 'cpu' | 'queue' | 'wait'
  object?: Lane // what they wait for, when it is known
  wait: string // what they wait to do with it, see waitKind. "" inside of a library function
  category: EdgeCategory
  rows: number // how many were there at once, at most
}

// Seat is one row of a place. Row 0 is the one next to the processors.
export interface Seat {
  place: number // in Metro.places
  row: number
}

export type Stop = Span & Seat

// Pull is a wake-up: who is woken leaves the seat at, and the one that did it is at by.
export interface Pull {
  at: Seat
  by?: Seat
}

export interface Metro {
  places: Place[] // from top to bottom
  queue: number // which one is the queue. The processors are right below it
  stops: Map<number, Stop[]> // by goroutine
  forks: Map<number, Seat> // by goroutine, where the one was that started it. The line begins there
  pulls: (Pull | null)[] // by step
  colors: LineColors
  end: number // of the track
}

// In this order from top to bottom. The program has a name for what the first ones are about.
const NAMED = ['send', 'receive', 'select', 'lock', 'wait', 'signal']
const WAITS = [...NAMED, 'sleep', 'network', 'syscall']

// Air is what a place has above and below its rows together, in rows.
const AIR = 0.55

// makeMetro makes the map of what the sequence shows. run is the same without goroutines of
// the runtime.
export function makeMetro(run: TraceSummary, view: TraceSummary, track: Track, seq: Sequence): Metro {
  const waits = new Map<string, Place>()
  const cpu: Place = { what: 'cpu', wait: '', category: 'other', rows: 1 }
  const queue: Place = { what: 'queue', wait: '', category: 'other', rows: 1 }
  const placeOf = (span: Span): Place => {
    if (span.state !== 'blocked') return span.state === 'running' ? cpu : queue
    const e = span.event
    // One the runtime paused was not waiting for the function it happened to be in.
    const about = (e?.reason !== 'preempted' && e?.object) || 0
    const lane = seq.object.get(about)
    // One that no step is about has no lane, but it has a name.
    const own = about ? view.objects?.[about] : undefined
    const object = lane !== undefined ? seq.list[lane] : own && objectLane(own)
    const wait = !e || object?.kind === 'library' ? '' : waitKind(e)
    const key = `${object?.key ?? ''}\n${wait}`
    if (!waits.has(key)) waits.set(key, { what: 'wait', object, wait, category: e ? categoryOf(e, view.objects ?? []) : 'other', rows: 0 })
    return waits.get(key)!
  }

  const stays = [...seq.of].flatMap(([goId, spans]) => spans.map((span) => ({ goId, span, place: placeOf(span), row: 0 })))
  stays.sort((a, b) => a.span.from - b.span.from)
  seat(stays)

  const visits = new Map<Place, number>()
  for (const s of stays) visits.set(s.place, (visits.get(s.place) ?? 0) + 1)
  const order = new Map(seq.list.map((lane, i) => [lane.key, i]))
  const lane = (p: Place) => (p.object ? (order.get(p.object.key) ?? seq.list.length) : Infinity)
  const kind = (p: Place) => (WAITS.includes(p.wait) ? WAITS.indexOf(p.wait) : WAITS.length)
  const by = (a: number, b: number) => (a === b ? 0 : a - b)
  const list = [...waits.values()].sort((a, b) => by(lane(a), lane(b)) || kind(a) - kind(b))
  // What has to do with one object stays together.
  const groups: Place[][] = []
  for (const p of list) {
    const group = groups[groups.length - 1]
    if (p.object && group?.[0].object?.key === p.object.key) group.push(p)
    else groups.push([p])
  }
  const above = splitAt(groups.map((g) => ({ size: sum(g, (p) => p.rows + AIR), visits: sum(g, (p) => visits.get(p) ?? 0), places: g.length })))
  const places = [...list.slice(0, above), queue, cpu, ...list.slice(above)]

  const at = new Map(places.map((p, i) => [p, i]))
  const stops = new Map<number, Stop[]>([...seq.of.keys()].map((id) => [id, []]))
  for (const s of stays) stops.get(s.goId)!.push({ ...s.span, place: at.get(s.place)!, row: s.row })
  const metro: Metro = { places, queue: above, stops, forks: new Map(), pulls: [], colors: lineColors(run.goroutines), end: track.steps.length }
  const seatAt = (goId: number | undefined, position: number): Seat | undefined => {
    const s = goId ? stopAt(metro, goId, position) : null
    return s ? { place: s.place, row: s.row } : undefined
  }
  for (const [id, [first]] of stops) {
    const from = first?.event?.kind === 'create' ? seatAt(first.event.by, first.from) : undefined
    if (from) metro.forks.set(id, from)
  }
  metro.pulls = track.steps.map(({ event: e }, k) => {
    const before = e?.kind === 'wake' ? leftAt(metro, e.goId, k) : undefined
    return before ? { at: { place: before.place, row: before.row }, by: seatAt(e!.by, k) } : null
  })
  return metro
}

// seat gives everyone a row that nobody else has in the meantime: the one they had there
// before, or the first that is free.
function seat(stays: { goId: number; span: Span; place: Place; row: number }[]) {
  const taken = new Map<Place, number[]>() // until when, by row
  const had = new Map<Place, Map<number, number>>() // row by goroutine
  for (const s of stays) {
    if (!taken.has(s.place)) taken.set(s.place, []), had.set(s.place, new Map())
    const until = taken.get(s.place)!
    const before = had.get(s.place)!.get(s.goId)
    const free = (row: number | undefined) => row !== undefined && until[row] <= s.span.from
    s.row = free(before) ? before! : until.findIndex((_, row) => free(row))
    if (s.row < 0) s.row = until.length
    until[s.row] = s.span.to
    had.get(s.place)!.set(s.goId, s.row)
    s.place.rows = until.length
  }
}

// splitAt is how many places come above the processors, so that all lines together have the
// shortest way to them.
function splitAt(groups: { size: number; visits: number; places: number }[]): number {
  let best = 0
  let least = Infinity
  for (let split = 0; split <= groups.length; split++) {
    let way = 0
    for (const side of [groups.slice(0, split).reverse(), groups.slice(split)]) {
      let far = 0
      for (const g of side) {
        way += g.visits * far // the way through a group itself is always the same
        far += g.size
      }
    }
    if (way < least - 1e-9) [best, least] = [split, way]
  }
  return sum(groups.slice(0, best), (g) => g.places)
}

const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((n, x) => n + of(x), 0)

const whole: Axis = (p) => p

// indexAt is which stop a goroutine is at, or -1. At the end of the track they stay where
// they were.
function indexAt(stops: Stop[], along: number, axis: Axis, end: number): number {
  let lo = -1
  let hi = stops.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (axis(stops[mid].from) <= along) lo = mid
    else hi = mid - 1
  }
  return lo >= 0 && (along < axis(stops[lo].to) || stops[lo].to >= end) ? lo : -1
}

// stopAt is where a goroutine is at a place on the axis, or null when it is not there yet or
// not any more.
export function stopAt(metro: Metro, goId: number, along: number, axis: Axis = whole): Stop | null {
  const stops = metro.stops.get(goId) ?? []
  return stops[indexAt(stops, along, axis, metro.end)] ?? null
}

// until is the first stop that does not end before a place on the axis.
function until(stops: Stop[], along: number, axis: Axis): number {
  let lo = 0
  let hi = stops.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (axis(stops[mid].to) < along) lo = mid + 1
    else hi = mid
  }
  return lo
}

// leftAt is the stop a goroutine leaves in a step.
export function leftAt(metro: Metro, goId: number, step: number): Stop | undefined {
  const stops = metro.stops.get(goId) ?? []
  const stop = stops[until(stops, step, whole)]
  return stop?.to === step ? stop : undefined
}

// lastStop is where a goroutine was when it ended or the recording did.
export function lastStop(metro: Metro, goId: number): Stop | undefined {
  const stops = metro.stops.get(goId) ?? []
  return stops[stops.length - 1]
}

// crowds is how many are at every place at a position.
export function crowds(metro: Metro, position: number): number[] {
  const n = metro.places.map(() => 0)
  for (const goId of metro.stops.keys()) {
    const s = stopAt(metro, goId, position)
    if (s) n[s.place]++
  }
  return n
}

const BEND = 0.5 // steps, for a line to get to another place
const MIN_STEP = 7 // pixels
const MIN_ROW = 2.5 // even when the places alone are higher than the window, but not for
const CROWD = 0.4 // so many lines that this much of the window goes to them. Of thousands one only sees where they pile up
const MAX_ROW = 40
export const NAME_ROW = 10 // rows this high have room for a name each
const MIN_BAND = 18 // for a name
const GAP = 5 // between places
const EDGE = 6 // above the first and below the last one
const RIGHT = 20 // to the right of the end, for who never woke
const NOW = 0.6 // of the width is for what has happened, when there is more than fits

// MetroLayout says where things are on a picture as wide as the window and of the whole
// height.
export interface MetroLayout {
  height: number // may be more than fits
  names: number // width of the column with the names of the places
  step: number // width
  row: number // height, but in a low place with few of them they are higher
  from: number // what is at the left edge, on the axis
  to: number // and at the right one
  x: (along: number) => number
  along: (x: number) => number
  band: (place: number) => { top: number; height: number }
  pitch: (place: number) => number // from one row to the next there
  y: (seat: Seat) => number
  placeAt: (y: number) => number // -1 between places
}

// layoutMetro fits the whole map into the room. When the steps would be too narrow it shows
// a part, and moves along with line.
export function layoutMetro(metro: Metro, room: { width: number; height: number }, names: number, line: number): MetroLayout {
  const wide = Math.max(1, room.width - names - RIGHT)
  const step = Math.max(MIN_STEP, wide / metro.end)
  const seen = wide / step
  const from = Math.min(Math.max(0, metro.end - seen), Math.max(0, line - seen * NOW))

  const gaps = GAP * (metro.places.length - 1) + 2 * EDGE
  const heights = (row: number) => metro.places.map((p) => Math.max(MIN_BAND, (p.rows + AIR) * row))
  const total = (row: number) => sum(heights(row), (h) => h) + gaps
  const fits = (row: number) => total(row) <= room.height || (row <= MIN_ROW && total(row) <= total(0) + room.height * CROWD)
  let row = 0
  for (let more = MAX_ROW / 2; more > 1e-4; more /= 2) if (fits(row + more)) row += more
  const height = Math.max(room.height, total(row))
  const bands: { top: number; height: number }[] = []
  let top = EDGE + (height - total(row)) / 2
  for (const h of heights(row)) {
    bands.push({ top, height: h })
    top += h + GAP
  }
  const pitch = (place: number) => bands[place].height / (metro.places[place].rows + AIR)
  return {
    height,
    names,
    step,
    row,
    from,
    to: from + seen,
    x: (along) => names + (along - from) * step,
    along: (x) => from + (x - names) / step,
    band: (place) => bands[place],
    pitch,
    y: ({ place, row: r }) => bands[place].top + (AIR / 2 + 0.5 + (place <= metro.queue ? metro.places[place].rows - 1 - r : r)) * pitch(place),
    placeAt: (y) => bands.findIndex((b) => y >= b.top && y < b.top + b.height),
  }
}

// Leg is a piece of a line: from height from it gets to height y between start and there, and
// stays until end.
export interface Leg {
  start: number
  there: number
  end: number
  from: number
  y: number
  dense: boolean // the lines there have no room between them, and look like an area
}

const DENSE = 1.5 // pixels from one line to the next

// In real time nothing takes time to get somewhere, or it would seem to be there too late.
const bendOf = (start: number, end: number, pace: Pace) => (pace === 'event' ? Math.min(BEND, end - start) : 0)

// legsOf is what can be seen of the line of a goroutine.
export function legsOf(metro: Metro, layout: MetroLayout, goId: number, axis: Axis, pace: Pace): Leg[] {
  const stops = metro.stops.get(goId) ?? []
  const legs: Leg[] = []
  for (let i = until(stops, layout.from, axis); i < stops.length; i++) {
    const [start, end] = [axis(stops[i].from), axis(stops[i].to)]
    if (start > layout.to) break
    const from = i ? stops[i - 1] : metro.forks.get(goId)
    const y = layout.y(stops[i])
    legs.push({ start: layout.x(start), there: layout.x(start + bendOf(start, end, pace)), end: layout.x(end), from: from ? layout.y(from) : y, y, dense: layout.pitch(stops[i].place) < DENSE })
  }
  return legs
}

// heightAt is how high the line of a goroutine is at a place on the axis, or null when it is
// not there. A leg is drawn as a curve with the same shape.
export function heightAt(metro: Metro, layout: MetroLayout, goId: number, along: number, axis: Axis, pace: Pace): number | null {
  const stops = metro.stops.get(goId) ?? []
  const i = indexAt(stops, along, axis, metro.end)
  if (i < 0) return null
  const y = layout.y(stops[i])
  const before = i ? stops[i - 1] : metro.forks.get(goId)
  const start = axis(stops[i].from)
  const bend = bendOf(start, axis(stops[i].to), pace)
  const part = bend ? (along - start) / bend : 1
  if (!before || part >= 1) return y
  return layout.y(before) + (y - layout.y(before)) * part * part * (3 - 2 * part)
}

const NEAR = 8 // pixels

// lineUnder is the goroutine whose line is at a point, or null.
export function lineUnder(metro: Metro, layout: MetroLayout, axis: Axis, pace: Pace, x: number, y: number): number | null {
  let best: number | null = null
  let distance = Math.min(NEAR, layout.row / 2) + 1
  for (const goId of metro.stops.keys()) {
    const at = heightAt(metro, layout, goId, layout.along(x), axis, pace)
    if (at === null || Math.abs(at - y) >= distance) continue
    best = goId
    distance = Math.abs(at - y)
  }
  return best
}

// pullUnder is the step of the wake-up whose dot is at a point, or null.
export function pullUnder(metro: Metro, layout: MetroLayout, axis: Axis, x: number, y: number): number | null {
  const [first, end] = stepsWithin(metro.pulls.length, axis, layout.along(x - NEAR), layout.along(x + NEAR))
  let best: number | null = null
  let distance = NEAR
  for (let k = first; k < end; k++) {
    const pull = metro.pulls[k]
    const d = pull ? Math.hypot(layout.x(axis(k)) - x, layout.y(pull.at) - y) : Infinity
    if (d < distance) [best, distance] = [k, d]
  }
  return best
}

// dimmed is whether a place has nothing to do with the lane that was picked.
export function dimmed(place: Place, focus: Focus | null, seq: Sequence): boolean {
  const picked = focus && seq.list[focus.lane]
  return !!picked?.kind && place.object?.key !== picked.key
}

// placesOf is where a step happens: where its goroutine goes, where it was, and where the one
// is that woke it. The first is the one that matters most.
export function placesOf(metro: Metro, goId: number, step: number): number[] {
  const stops = metro.stops.get(goId) ?? []
  const now = stopAt(metro, goId, step)
  const before = leftAt(metro, goId, step) ?? (now === stops[0] ? metro.forks.get(goId) : undefined)
  return [now, before, metro.pulls[step]?.by].flatMap((s) => (s ? [s.place] : []))
}

// The slice of the i18n Dict that the names of places need.
export interface PlaceCopy {
  states: Record<IntervalState, string>
  waits: Record<string, string>
  objects: Record<ObjectKind, (name: string) => string>
  collector: string
  others: string
  inside: string
  cpu: string
  atOnce: (n: number) => string
  forCore: string
  unnamed: string
}

export interface PlaceText {
  name: string
  number: string // what tells it from others of that name
  below: string
}

// placeText is what to write in front of a place. Goroutines that wait for something unknown
// may wait for different things, and it says so.
export function placeText(p: Place, L: PlaceCopy): PlaceText {
  if (p.what === 'cpu') return { name: L.cpu, number: '', below: L.atOnce(p.rows) }
  if (p.what === 'queue') return { name: L.states.runnable, number: '', below: L.forCore }
  const wait = L.waits[p.wait] ?? p.wait
  if (!p.object) return { name: wait || L.states.blocked, number: '', below: !wait || NAMED.includes(p.wait) ? L.unnamed : '' }
  const name = laneName(p.object, L)
  return { name, number: p.object.number, below: p.object.kind !== 'library' ? wait : name === L.collector ? '' : L.inside }
}

// placeTooltip says it in full, where there is room.
export function placeTooltip(p: Place, L: PlaceCopy): string {
  const { name, number, below } = placeText(p, L)
  const full = p.object ? L.objects[p.object.kind ?? 'channel'](name) + (number && ` ${number}`) : name
  return below && below !== L.inside ? `${full} · ${below}` : full
}
