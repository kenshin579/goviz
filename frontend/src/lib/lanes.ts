import { labelParts, times } from './format'
import { bigGroups, bundlesOf, groupGoroutines, type Bundle, type GoroutineGroup } from './grouping'
import { orderLanes, type Link } from './laneOrder'
import type { Track } from './steps'
import type { Goroutine, ObjectKind, TraceEvent, TraceObject, TraceSummary } from './types'

// A lane is a vertical line of the sequence view: a goroutine, several of them, or something
// goroutines wait for.
export interface Lane {
  key: string // "g7" for a goroutine
  goId?: number // when it is only one
  count?: number // how many, when they share the lane
  kind?: ObjectKind // of an object
  name: string // without the number. "" for goroutines that only have in common that they are left over
  number: string // what tells it from others of that name: "2", "#1", or "×12" for several
}

// The slice of the i18n Dict that names of lanes need.
export interface LaneCopy {
  collector: string // the garbage collector
  others: string
}

// laneName is the name to show, without the number.
export function laneName(lane: Pick<Lane, 'kind' | 'name'>, L: LaneCopy): string {
  if (lane.kind === 'library' && lane.name === 'garbage collector') return L.collector
  return lane.name.replace(/\(\*(\w+)\)/, '$1') || L.others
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

// objectLanes gives every object that the events are about a lane, or when there are too many
// those that the most are about. Objects with the same name and no number may be one, so they
// share it.
function objectLanes(events: TraceEvent[], sum: TraceSummary): ObjectLanes {
  const families = new Map<string, Map<string, Set<number>>>() // by kind and name, then number
  const busy = new Map<number, number>()
  for (const e of events) {
    const o = e.object ? sum.objects?.[e.object] : undefined
    if (!e.object || !o) continue
    busy.set(e.object, (busy.get(e.object) ?? 0) + 1)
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
    if (numbers.size > FAMILY) add(times(numbers.size), [...numbers.values()].flatMap((same) => [...same]))
    else for (const [number, same] of numbers) add(number, [...same])
  }
  if (lanes.length <= MAX_OBJECTS) return { lanes, of }
  const much = new Map<Lane, number>()
  for (const [o, lane] of of) much.set(lane, (much.get(lane) ?? 0) + busy.get(o)!)
  const kept = new Set([...lanes].sort((a, b) => much.get(b)! - much.get(a)!).slice(0, MAX_OBJECTS))
  return { lanes: lanes.filter((l) => kept.has(l)), of }
}

// More lanes than this can not be followed any more, and more than so many of them are not
// for objects.
export const MAX_LANES = 120
const MAX_OBJECTS = 40

// Group is goroutines that could be one lane, for the switch that opens and closes it.
export interface Group {
  key: string // see lib/grouping.ts
  name: string
  count: number
  closed: boolean
  fixed: boolean // it can not be opened, there would be too many lanes
}

export interface Lanes {
  list: Lane[] // from left to right
  goroutine: Map<number, number> // where in the list, by ID. Several can have the same place
  object: Map<number, number> // by index in TraceSummary.objects. Those in which little happens can be missing
  groups: Group[] // those that are one lane, or were at first
}

// How strongly two lanes are pulled together, next to 1 for a wake-up.
const STARTED = 0.4 // a goroutine and the one that started it
const STUCK = 0.9 // a goroutine and what it waits for forever

function goroutineLane(g: Goroutine): Lane {
  const [name, number] = labelParts(g)
  return { key: laneKey(g.id), goId: g.id, name, number }
}

// makeLanes decides which lanes there are and their order. The goroutines of closed groups
// share one, see lib/grouping.ts.
export function makeLanes(view: TraceSummary, track: Track, closed: Set<string> = new Set()): Lanes {
  const events = track.steps.flatMap((s) => s.event ?? [])
  const objects = objectLanes(events, view)
  const busy = new Map<number, number>()
  for (const e of events) for (const id of [e.goId, e.by ?? 0]) busy.set(id, (busy.get(id) ?? 0) + 1)
  const bundled = (shut: Set<string>) => bundlesOf(view.goroutines, shut, MAX_LANES - objects.lanes.length, (id) => busy.get(id) ?? 0)
  const bundles = bundled(closed)

  const all: Lane[] = []
  const at = new Map<number, number>() // place in all, by goroutine
  const shared = new Map(bundles.flatMap((b) => b.members.map((g) => [g.id, b] as const)))
  const places = new Map<Bundle, number>()
  for (const g of view.goroutines) {
    const b = shared.get(g.id)
    if (!b || !places.has(b)) {
      const count = b?.members.length ?? 0
      if (b) places.set(b, all.length)
      at.set(g.id, all.length)
      all.push(b ? { key: `× ${b.group}`, count, name: b.name, number: times(count) } : goroutineLane(g))
    } else at.set(g.id, places.get(b)!)
  }
  const objectAt = new Map(objects.lanes.map((lane) => [lane, all.push(lane) - 1]))
  const goroutine = (id: number | undefined) => (id ? at.get(id) : undefined)
  const object = (o: number | undefined) => (o ? objectAt.get(objects.of.get(o)!) : undefined)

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
  const order = orderLanes(all.length, links)
  const place = new Map(order.map((lane, i) => [lane, i]))

  const big = new Set(bigGroups(view.goroutines))
  // A group can also be one of those that are left over.
  const isShut = ({ members }: GoroutineGroup, among: Bundle[]) => among.some((b) => b.members.includes(members[0]))
  const groups = groupGoroutines(view.goroutines)
    .filter((g) => big.has(g.key) || bundles.some((b) => b.group === g.key))
    .map((g): Group => {
      const shut = isShut(g, bundles)
      const fixed = shut && isShut(g, bundled(new Set([...closed].filter((k) => k !== g.key))))
      return { key: g.key, name: g.name, count: g.members.length, closed: shut, fixed }
    })
  return {
    list: order.map((i) => all[i]),
    goroutine: new Map([...at].map(([id, lane]) => [id, place.get(lane)!])),
    object: new Map([...objects.of].flatMap(([o, lane]) => (objectAt.has(lane) ? [[o, place.get(objectAt.get(lane)!)!] as const] : []))),
    groups,
  }
}

// takeOut gives a goroutine that shares its lane one of its own, next to it.
export function takeOut(lanes: Lanes, g: Goroutine | undefined): Lanes {
  const at = g && lanes.goroutine.get(g.id)
  const { count } = lanes.list[at ?? -1] ?? {}
  if (!g || at === undefined || !count) return lanes
  const rest = { ...lanes.list[at], count: count - 1, number: times(count - 1) }
  const moved = (places: Map<number, number>) => new Map([...places].map(([id, i]) => [id, i > at ? i + 1 : i]))
  return {
    ...lanes,
    list: [...lanes.list.slice(0, at), rest, goroutineLane(g), ...lanes.list.slice(at + 1)],
    goroutine: moved(lanes.goroutine).set(g.id, at + 1),
    object: moved(lanes.object),
  }
}

// sentBack is whether a value went from the goroutine that woke up to the one that woke it:
// a sender waited until someone came to receive.
export const sentBack = (e: TraceEvent) => e.byOp === 'receive'
