import { describe, it, expect } from 'vitest'
import { waitedFor, wokenThrough } from './objects'
import type { TraceSummary } from './types'

const jobs = { kind: 'channel', name: 'jobs' } as const
const mu = { kind: 'mutex', name: 'mu' } as const
const sum: TraceSummary = {
  startTime: 0,
  endTime: 100,
  goroutines: [],
  edges: [],
  objects: [{ kind: 'channel', name: '' }, jobs, mu],
  events: [
    { time: 0, kind: 'existing', goId: 3, object: 2 },
    { time: 10, kind: 'block', goId: 1, object: 1 },
    { time: 20, kind: 'wake', goId: 1, by: 2, object: 1 },
    { time: 30, kind: 'block', goId: 1, object: 2 },
    { time: 40, kind: 'wake', goId: 1, by: 2, object: 2 },
    { time: 50, kind: 'block', goId: 1 },
    { time: 60, kind: 'wake', goId: 1, by: 3 },
    { time: 70, kind: 'wake', goId: 1, by: 2, object: 1 },
  ],
}

describe('waitedFor', () => {
  it('finds the object of the wait that starts then', () => {
    expect(waitedFor(sum, 1, 10)).toBe(jobs)
    expect(waitedFor(sum, 1, 30)).toBe(mu)
  })
  it('is null when the wait has no object', () => {
    expect(waitedFor(sum, 1, 50)).toBeNull()
    expect(waitedFor(sum, 2, 50)).toBeNull()
    expect(waitedFor({ ...sum, events: undefined, objects: undefined }, 1, 10)).toBeNull()
  })
  it('finds the first wait of a goroutine that was there before the trace', () => {
    expect(waitedFor(sum, 3, 5)).toBe(mu)
  })
})

describe('wokenThrough', () => {
  it('lists every object once, for single goroutines and groups', () => {
    expect(wokenThrough(sum, [2], [1])).toEqual([jobs, mu])
    expect(wokenThrough(sum, [2, 3], [1, 4])).toEqual([jobs, mu])
  })
  it('lists a name once when its objects may be the same', () => {
    const again = { ...sum, objects: [sum.objects![0], jobs, { ...jobs }] }
    expect(wokenThrough(again, [2], [1])).toEqual([jobs])
  })
  it('keeps numbered objects and other kinds apart', () => {
    const [one, two] = [{ ...jobs, name: 'jobs #1' }, { ...jobs, name: 'jobs #2' }]
    expect(wokenThrough({ ...sum, objects: [sum.objects![0], one, two] }, [2], [1])).toEqual([one, two])
    const lock = { ...mu, name: 'jobs' }
    expect(wokenThrough({ ...sum, objects: [sum.objects![0], jobs, lock] }, [2], [1])).toEqual([jobs, lock])
  })
  it('is empty when nothing is known', () => {
    expect(wokenThrough(sum, [3], [1])).toEqual([])
    expect(wokenThrough(sum, [1], [2])).toEqual([])
  })
})
