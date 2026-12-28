import { describe, it, expect } from 'vitest'
import { goroutineOf, laneName, makeLanes, MAX_LANES, objectLane, sentBack, takeOut } from './lanes'
import { makeTrack } from './steps'
import { goroutine, handoff, play } from './testTrace'
import type { TraceEvent, TraceObject, TraceSummary } from './types'

const lanesOf = (sum: TraceSummary) => makeLanes(sum, makeTrack(sum))
const titles = (sum: TraceSummary) => lanesOf(sum).list.map((l) => l.name + (l.number && ` ${l.number}`))

// One goroutine wakes another through each of the objects.
function through(...objects: TraceObject[]): TraceSummary {
  const events = objects.map((_, i): TraceEvent => ({ time: i, kind: 'wake', goId: 1, by: 2, object: i + 1 }))
  return { startTime: 0, endTime: 100, goroutines: [goroutine(1), goroutine(2)], edges: [], events, objects: [{ kind: 'channel', name: '' }, ...objects] }
}
const ch = (name: string): TraceObject => ({ kind: 'channel', name })

describe('makeLanes', () => {
  it('puts a channel between the sides that use it, in the direction of the value', () => {
    const lanes = lanesOf(handoff())
    expect(lanes.list.map((l) => l.name)).toEqual(['send', 'ch', 'main'])
    expect([lanes.goroutine.get(1), lanes.goroutine.get(2), lanes.object.get(1)]).toEqual([2, 0, 1])
    expect(lanes.list.map((l) => [l.key, l.goId, l.kind])).toEqual([['g2', 2, undefined], ['channel ch', undefined, 'channel'], ['g1', 1, undefined]])
  })

  it('knows that a value goes the other way when the sender was waiting', () => {
    const sum = handoff()
    const wake = sum.events!.find((e) => e.kind === 'wake')!
    Object.assign(wake, { op: 'send', byOp: 'receive' })
    expect(sentBack(wake)).toBe(true)
    expect(lanesOf(sum).list.map((l) => l.name)).toEqual(['main', 'ch', 'send'])
  })

  it('puts those next to each other that have to do with each other', () => {
    const run = (...events: Partial<TraceEvent>[]): TraceSummary => ({
      ...through(ch('ch')),
      goroutines: [1, 2, 3, 4].map((id) => goroutine(id)),
      events: events.map((e, i) => ({ time: i, kind: 'run', goId: 1, ...e })),
    })
    expect(titles(run({ kind: 'create', goId: 4, by: 2 }))).toEqual(['g2', 'g4', 'g1', 'g3'])
    expect(titles(run({ kind: 'wake', goId: 2, by: 4 }))).toEqual(['g4', 'g2', 'g1', 'g3'])
    // It waits for the channel forever.
    expect(titles(run({ kind: 'block', goId: 3, object: 1 }))).toEqual(['g3', 'ch', 'g1', 'g2', 'g4'])
  })

  it('shares a lane between objects of one name that may be the same', () => {
    const sum = through(ch('ch'), ch('ch'), { kind: 'mutex', name: 'ch' })
    const { object, list } = lanesOf(sum)
    expect(list).toHaveLength(4)
    expect(object.get(1)).toBe(object.get(2))
    expect(object.get(3)).not.toBe(object.get(1))
    expect(new Set(list.map((l) => l.key)).size).toBe(4)
  })

  it('keeps a few numbered ones apart, and puts many into one lane', () => {
    const numbered = (n: number) => through(...Array.from({ length: n }, (_, i) => ch(`out #${i + 1}`)), ch('in'))
    expect(titles(numbered(3)).sort()).toEqual(['g1', 'g2', 'in', 'out #1', 'out #2', 'out #3'])
    expect(titles(numbered(4)).sort()).toEqual(['g1', 'g2', 'in', 'out ×4'])
    const { object } = lanesOf(numbered(4))
    expect(new Set([1, 2, 3, 4].map((o) => object.get(o))).size).toBe(1)
  })

  it('has no lane for an object that nothing happens with', () => {
    const sum = through(ch('ch'))
    sum.objects!.push(ch('unused'))
    expect(titles(sum)).not.toContain('unused')
    expect(lanesOf(sum).object.has(2)).toBe(false)
  })

  it('numbers goroutines that were started at the same place', () => {
    const sum = handoff()
    Object.assign(sum.goroutines[1], { label: 'worker', nth: 2 })
    expect(titles(sum)).toContain('worker 2')
    expect(lanesOf(sum).list.find((l) => l.goId === 2)).toMatchObject({ name: 'worker', number: '2' })
  })

  it('takes a run without events', () => {
    const none = { startTime: 0, endTime: 1, goroutines: [goroutine(1)], edges: [] }
    expect(lanesOf(none).list.map((l) => l.key)).toEqual(['g1'])
  })

  it('only has the objects with which the most happens', () => {
    const sum = through(...Array.from({ length: 60 }, (_, i) => ch(`c${i}`)))
    sum.events!.push(...[59, 58].map((i): TraceEvent => ({ time: 99, kind: 'wake', goId: 1, by: 2, object: i + 1 })))
    const { list, object } = lanesOf(sum)
    expect(list).toHaveLength(2 + 40)
    expect([object.has(60), object.has(59), object.has(1), object.has(58)]).toEqual([true, true, true, false])
    expect(new Set(object.values()).size).toBe(40)
  })
})

describe('goroutines that share a lane', () => {
  // main starts as many workers as it says, and wakes the first of them.
  const crowd = (n: number) => play(n + 1, '1 run', ...Array.from({ length: n }, (_, i) => `${i + 2} create 1`), '2 run', '2 block ch receive', '2 wake 1 send', '2 run')
  const of = (sum: TraceSummary, ...closed: string[]) => makeLanes(sum, makeTrack(sum), new Set(closed))
  const all = (l: ReturnType<typeof of>) => l.list.map((lane) => [lane.key, lane.goId, lane.count, lane.name, lane.number])

  it('are those of a closed group', () => {
    const sum = crowd(5)
    expect(of(sum).list).toHaveLength(7)
    const lanes = of(sum, 'w')
    expect(all(lanes)).toEqual([['g1', 1, undefined, 'main', ''], ['× w', undefined, 5, 'w', '×5'], ['channel ch', undefined, undefined, 'ch', '']])
    expect([1, 2, 6].map((id) => lanes.goroutine.get(id))).toEqual([0, 1, 1])
  })

  it('are also others when there would be too many lanes', () => {
    const many = of(crowd(MAX_LANES + 1))
    expect(many.list).toHaveLength(3)
    expect(many.groups).toEqual([{ key: 'w', name: 'w', count: MAX_LANES + 1, closed: true, fixed: true }])
    // With room for them they can be opened.
    expect(of(crowd(MAX_LANES - 2)).groups).toEqual([{ key: 'w', name: 'w', count: MAX_LANES - 2, closed: false, fixed: false }])
    expect(of(crowd(MAX_LANES - 2)).list).toHaveLength(MAX_LANES)
    expect(of(crowd(MAX_LANES - 2), 'w').groups).toMatchObject([{ closed: true, fixed: false }])
  })

  it('may only have in common that there are too many of them', () => {
    const sum = crowd(200)
    sum.goroutines.forEach((g, i) => i && Object.assign(g, { label: `kind${i}`, nth: 0 }))
    sum.events!.push({ time: 9999, kind: 'wake', goId: 2, by: 151 })
    const { list, groups, goroutine: place } = of(sum)
    expect(list).toHaveLength(MAX_LANES)
    expect(groups).toEqual([]) // nothing that could be opened
    const rest = list.find((l) => l.count)!
    expect(rest).toMatchObject({ key: '× ', name: '', count: 200 - (MAX_LANES - 3), number: `×${200 - (MAX_LANES - 3)}` })
    expect(laneName(rest, { collector: 'GC', others: 'others' })).toBe('others')
    expect(list[place.get(1)!].key).toBe('g1')
    expect(list[place.get(2)!].key).toBe('g2') // the most happens in it
    expect(list[place.get(151)!].key).toBe('g151') // it did something
  })

  it('may be a big group that has too little to do for a lane of its own', () => {
    const sum = crowd(MAX_LANES + 60)
    sum.goroutines.forEach((g, i) => i > 30 && Object.assign(g, { label: `kind${i}`, nth: 0 }))
    for (const g of sum.goroutines.slice(31)) sum.events!.push(...Array.from({ length: 40 }, () => ({ time: 9999, kind: 'yield', goId: g.id }) as const))
    const lanes = of(sum)
    expect(lanes.list[lanes.goroutine.get(2)!].name).toBe('') // among the others
    expect(lanes.groups).toEqual([{ key: 'w', name: 'w', count: 30, closed: true, fixed: true }])
  })

  it('have a switch only where it can be needed', () => {
    expect(of(crowd(24)).groups).toEqual([])
    expect(of(crowd(25)).groups).toMatchObject([{ closed: false }])
    expect(of(crowd(3), 'w').groups).toMatchObject([{ key: 'w', closed: true }])
  })

  it('can have one of them taken out, right next to the others', () => {
    const sum = crowd(5)
    const lanes = of(sum, 'w')
    const out = takeOut(lanes, sum.goroutines[3])
    expect(all(out)).toEqual([['g1', 1, undefined, 'main', ''], ['× w', undefined, 4, 'w', '×4'], ['g4', 4, undefined, 'w', '3'], ['channel ch', undefined, undefined, 'ch', '']])
    expect([1, 2, 4, 6].map((id) => out.goroutine.get(id))).toEqual([0, 1, 2, 1])
    expect([lanes.object.get(1), out.object.get(1)]).toEqual([2, 3])
    expect(lanes.list).toHaveLength(3) // which stay as they were
  })

  it('are left alone when it is about another one', () => {
    const sum = crowd(5)
    const lanes = of(sum, 'w')
    expect(takeOut(lanes, undefined)).toBe(lanes)
    expect(takeOut(lanes, sum.goroutines[0])).toBe(lanes)
    expect(takeOut(lanes, goroutine(99))).toBe(lanes)
  })
})

describe('keys and names', () => {
  it('tell the number of an object from its name', () => {
    expect(objectLane({ kind: 'channel', name: 'reply #2' })).toEqual({ key: 'channel reply #2', kind: 'channel', name: 'reply', number: '#2' })
    expect(objectLane({ kind: 'mutex', name: 's.mu' })).toEqual({ key: 'mutex s.mu', kind: 'mutex', name: 's.mu', number: '' })
  })

  it('tell goroutines from objects', () => {
    expect([goroutineOf('g7'), goroutineOf('g70'), goroutineOf(''), goroutineOf('channel g7')]).toEqual([7, 70, null, null])
  })
  it('are short, and the garbage collector is in the language of the reader', () => {
    const L = { collector: 'GC', others: 'others' }
    const lane = { key: '', kind: 'library', name: 'http.(*Client).Do', number: '' } as const
    expect(laneName(lane, L)).toBe('http.Client.Do')
    expect(laneName({ ...lane, name: 'garbage collector' }, { ...L, collector: '가비지 컬렉터' })).toBe('가비지 컬렉터')
    expect(laneName({ ...lane, kind: 'channel', name: 'garbage collector' }, L)).toBe('garbage collector')
  })
})
