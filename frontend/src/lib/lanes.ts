import { goroutineLabel } from './format'
import { orderLanes, type Link } from './laneOrder'
import type { Track } from './steps'
import type { ObjectKind, TraceEvent, TraceObject, TraceSummary } from './types'

// A lane is a vertical line of the sequence view: a goroutine, or something goroutines wait
// for.
export interface Lane {
  key: string // "g7" for a goroutine
  goId?: number
  kind?: ObjectKind // of an object
  name: string // without the number
  number: string // what tells it from others of that name: "2", "#1", or "×12" for a whole family
}

// laneName is the name to show, without the number. collector is what to call the garbage
// collector.
export function laneName(lane: Lane, collector: string): string {
  if (lane.kind === 'library' && lane.name === 'garbage collector') return collector
  return lane.name.replace(/\(\*(\w+)\)/, '$1')
}

export const laneKey = (goId: number) => `g${goId}`

// goroutineOf is the goroutine of a lane, or null when it is an object.
export function goroutineOf(key: string): number | null {
  return /^g\d+$/.test(key) ? Number(key.slice(1)) : null
}

// objectLane is the lane of an object that does not share it.
export function objectLane(o: TraceObject): Lane {
  const [, name, number = ''] = /^(.*?)(?: (#\d+))?$/s.exec(o.name)!
  return { key: `${o.kind} ${o.name}`, kind: o.kind, name, number }
}

// More objects than this that only differ in their number share a lane. A server makes a new
// channel for every request.
const FAMILY = 3

interface ObjectLanes {
  lanes: Lane[]
  of: Map<number, Lane> // by index in TraceSummary.objects
}

// objectLanes gives every object that the events are about a lane. Objects with the same name
// and no number may be one, so they share it.
function objectLanes(events: TraceEvent[], sum: TraceSummary): ObjectLanes {
  const families = new Map<string, Map<string, Set<number>>>() // by kind and name, then number
  for (const e of events) {
    const o = e.object ? sum.objects?.[e.object] : undefined
    if (!e.object || !o) continue
    const { name, number } = objectLane(o)
    const family = `${o.kind} ${name}`
    if (!families.has(family)) families.set(family, new Map())
    const numbers = families.get(family)!
    if (!numbers.has(number)) numbers.set(number, new Set())
    numbers.get(number)!.add(e.object)
  }
  const lanes: Lane[] = []
  const of = new Map<number, Lane>()
  for (const [family, numbers] of families) {
    const add = (number: string, objects: number[]) => {
      const { kind } = sum.objects![objects[0]]
      const lane = { key: number ? `${family} ${number}` : family, kind, name: family.slice(kind.length + 1), number }
      lanes.push(lane)
      for (const o of objects) of.set(o, lane)
    }
    if (numbers.size > FAMILY) add(`×${numbers.size}`, [...numbers.values()].flatMap((same) => [...same]))
    else for (const [number, same] of numbers) add(number, [...same])
  }
  return { lanes, of }
}

// More lanes than this can not be followed any more.
export const MAX_LANES = 120

const eventsOf = (t: Track) => t.steps.flatMap((s) => s.event ?? [])

// laneCount is how many lanes there would be. It is quick, also for a huge trace.
export function laneCount(view: TraceSummary, track: Track): number {
  return view.goroutines.length + objectLanes(eventsOf(track), view).lanes.length
}

export interface Lanes {
  list: Lane[] // from left to right
  goroutine: Map<number, number> // where in the list, by ID
  object: Map<number, number> // by index in TraceSummary.objects
}

// How strongly two lanes are pulled together, next to 1 for a wake-up.
const STARTED = 0.4 // a goroutine and the one that started it
const STUCK = 0.9 // a goroutine and what it waits for forever

// makeLanes decides which lanes there are and their order.
export function makeLanes(view: TraceSummary, track: Track): Lanes {
  const events = eventsOf(track)
  const objects = objectLanes(events, view)
  const all: Lane[] = [
    ...view.goroutines.map((g) => {
      const number = (g.label || g.name) && g.nth ? String(g.nth) : ''
      return { key: laneKey(g.id), goId: g.id, name: goroutineLabel({ ...g, nth: undefined }), number }
    }),
    ...objects.lanes,
  ]
  const at = new Map(all.map((lane, i) => [lane.key, i]))
  const goroutine = (id: number | undefined) => (id ? at.get(laneKey(id)) : undefined)
  const object = (o: number | undefined) => (o ? at.get(objects.of.get(o)?.key ?? '') : undefined)
  const links: Link[] = []
  const link = (from: number | undefined, to: number | undefined, weight: number) => {
    if (from !== undefined && to !== undefined) links.push({ from, to, weight })
  }
  for (const { event: e, forever } of track.steps) {
    if (!e) continue
    const [own, by, via] = [goroutine(e.goId), goroutine(e.by), object(e.object)]
    if (e.kind === 'create') link(by, own, STARTED)
    if (e.kind === 'block' && forever) link(own, via, STUCK)
    if (e.kind !== 'wake') continue
    const [from, to] = sentBack(e) ? [own, by] : [by, own]
    if (via === undefined) link(from, to, 1)
    link(from, via, 1)
    link(via, to, 1)
  }
  const list = orderLanes(all.length, links).map((i) => all[i])
  const place = new Map(list.map((lane, i) => [lane.key, i]))
  return {
    list,
    goroutine: new Map(view.goroutines.map((g) => [g.id, place.get(laneKey(g.id))!])),
    object: new Map([...objects.of].map(([o, lane]) => [o, place.get(lane.key)!])),
  }
}

// sentBack is whether a value went from the goroutine that woke up to the one that woke it:
// a sender waited until someone came to receive.
export const sentBack = (e: TraceEvent) => e.byOp === 'receive'
