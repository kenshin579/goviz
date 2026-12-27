import { describe, it, expect } from 'vitest'
import { goroutineOf, laneCount, laneName, makeLanes, objectLane, sentBack } from './lanes'
import { makeTrack } from './steps'
import { goroutine, handoff } from './testTrace'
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
    expect(laneCount(sum, makeTrack(sum))).toBe(4)
    const { object, list } = lanesOf(sum)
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
    expect(laneCount(none, makeTrack(none))).toBe(1)
  })

  it('counts lanes without ordering them', () => {
    const sum = through(ch('a'), ch('b #1'), ch('b #2'))
    expect(laneCount(sum, makeTrack(sum))).toBe(lanesOf(sum).list.length)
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
    const lane = { key: '', kind: 'library', name: 'http.(*Client).Do', number: '' } as const
    expect(laneName(lane, 'GC')).toBe('http.Client.Do')
    expect(laneName({ ...lane, name: 'garbage collector' }, '가비지 컬렉터')).toBe('가비지 컬렉터')
    expect(laneName({ ...lane, kind: 'channel', name: 'garbage collector' }, 'GC')).toBe('garbage collector')
  })
})
