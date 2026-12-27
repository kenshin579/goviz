import { describe, it, expect } from 'vitest'
import { goroutine } from './testTrace'
import type { TraceSummary } from './types'
import { runView } from './view'

// Two tests one after the other, and a goroutine of the runtime that is there all along.
const two = (): TraceSummary => ({
  startTime: 0,
  endTime: 300,
  goroutines: [
    goroutine(1, { intervals: [{ start: 0, end: 300, state: 'blocked' }] }),
    goroutine(5, { endedAt: 90, intervals: [{ start: 10, end: 90, state: 'running' }] }),
    goroutine(6, { endedAt: 150, intervals: [{ start: 20, end: 150, state: 'blocked' }], regions: [{ start: 30, end: 140, name: 'r', depth: 0, task: 2 }] }),
    goroutine(7, { endedAt: 250, intervals: [{ start: 200, end: 250, state: 'running' }] }),
    goroutine(9, { endedAt: 9, intervals: [{ start: 0, end: 9, state: 'running' }] }),
  ],
  edges: [
    { from: 5, to: 6, time: 50, category: 'channel' },
    { from: 1, to: 6, time: 60, category: 'other' },
    { from: 5, to: 6, time: 120, category: 'channel' },
  ],
  events: [
    { time: 5, kind: 'create', goId: 5 },
    { time: 50, kind: 'wake', goId: 6, by: 5 },
    { time: 60, kind: 'run', goId: 1 },
    { time: 120, kind: 'wake', goId: 6, by: 5 },
    { time: 210, kind: 'run', goId: 7 },
  ],
  logs: [
    { time: 40, goId: 6, category: '', message: 'in' },
    { time: 130, goId: 6, category: '', message: 'late' },
    { time: 220, goId: 7, category: '', message: 'other test', task: 4 },
  ],
  tasks: [
    { id: 1, parent: 0, name: 'parent', start: 0, end: 300 },
    { id: 2, parent: 1, name: 'used', start: 20, end: 90 },
    { id: 4, parent: 0, name: 'of the other test', start: 20, end: 220 },
  ],
  runs: [
    { name: 'TestA', goroutines: [6, 5], start: 10, end: 100 },
    { name: 'TestB', goroutines: [7], start: 200, end: 250 },
  ],
})

describe('runView', () => {
  it('has the goroutines of the run in its order, and what they did while it lasted', () => {
    const v = runView(two(), 0)
    expect([v.startTime, v.endTime]).toEqual([10, 100])
    expect(v.goroutines.map((g) => g.id)).toEqual([6, 5])
    expect(v.edges.map((e) => e.time)).toEqual([50])
    expect(v.events?.map((e) => e.time)).toEqual([50])
    expect(v.logs?.map((l) => l.message)).toEqual(['in'])
  })

  it('cuts off what goes on after the run', () => {
    const g = runView(two(), 0).goroutines[0]
    expect(g.intervals).toEqual([{ start: 20, end: 100, state: 'blocked' }])
    expect(g.regions?.[0].end).toBe(100)
    expect(g.endedAt).toBe(0) // later is not in this run
    expect(runView(two(), 0).goroutines[1].endedAt).toBe(90)
  })

  it('takes the tasks its goroutines worked on and the ones above them', () => {
    expect(runView(two(), 0).tasks?.map((t) => [t.name, t.start, t.end])).toEqual([
      ['parent', 10, 100],
      ['used', 20, 90],
    ])
    expect(runView(two(), 1).tasks?.map((t) => t.name)).toEqual(['of the other test'])
  })

  it('keeps every task when there is only one run', () => {
    const one = two()
    one.runs = [one.runs![0]]
    expect(runView(one, 0).tasks).toHaveLength(3)
  })

  it('survives tasks that are part of each other', () => {
    const odd = two()
    odd.tasks![0].parent = 2
    expect(runView(odd, 0).tasks).toHaveLength(2)
  })

  it('adds goroutines of no run on request, but not those of another run', () => {
    expect(runView(two(), 0, true).goroutines.map((g) => g.id)).toEqual([6, 5, 1]) // 9 was gone by then
  })

  it('does not change the trace', () => {
    const sum = two()
    runView(sum, 0, true)
    expect(sum).toEqual(two())
  })

  it('shows everything when there are no runs', () => {
    const sum = { ...two(), runs: undefined }
    expect(runView(sum, 0)).toBe(sum)
  })
})
