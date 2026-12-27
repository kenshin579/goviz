import { describe, it, expect } from 'vitest'
import { makeTrack, positionAt, stepAt, timeAt } from './steps'
import { goroutine, handoff } from './testTrace'
import type { Op, TraceEvent, TraceSummary } from './types'

const run = (events: TraceEvent[], ids = [1, 2]): TraceSummary => ({ startTime: 0, endTime: 100, goroutines: ids.map((id) => goroutine(id)), edges: [], events })
const kinds = (sum: TraceSummary) => makeTrack(sum).steps.map((s) => s.event && `${s.event.kind} ${s.event.goId}`)

describe('makeTrack', () => {
  it('begins with a step before anything happened and leaves out that the first one was started', () => {
    expect(kinds(handoff())).toEqual([undefined, 'run 1', 'create 2', 'block 1', 'run 2', 'wake 1', 'end 2', 'run 1', 'end 1'])
  })

  it('leaves out system calls nobody noticed, but not long ones', () => {
    const short: TraceEvent[] = [
      { time: 1, kind: 'block', goId: 1, reason: 'syscall' },
      { time: 2, kind: 'run', goId: 1 },
    ]
    const long: TraceEvent[] = [
      { time: 1, kind: 'block', goId: 1, reason: 'syscall' },
      { time: 5, kind: 'wake', goId: 1 },
      { time: 6, kind: 'run', goId: 1 },
    ]
    expect(kinds(run(short))).toEqual([undefined])
    expect(kinds(run(long))).toHaveLength(4)
    expect(makeTrack(run(short)).waits).toEqual([])
  })

  it('does not mix up the system calls of two goroutines', () => {
    const events: TraceEvent[] = [
      { time: 1, kind: 'block', goId: 1, reason: 'syscall' },
      { time: 2, kind: 'run', goId: 2 },
    ]
    expect(kinds(run(events))).toHaveLength(3)
  })

  it('keeps a wait of another kind that ended unseen', () => {
    const events: TraceEvent[] = [
      { time: 1, kind: 'block', goId: 1 },
      { time: 2, kind: 'run', goId: 1 },
    ]
    expect(kinds(run(events))).toHaveLength(3)
  })

  it('does not say that one that ended waits forever', () => {
    expect(makeTrack(handoff()).steps.some((s) => s.forever)).toBe(false)
  })

  it('knows the line a goroutine goes on from', () => {
    const { steps } = makeTrack(handoff())
    expect(steps.filter((s) => s.event?.kind === 'run').map((s) => [s.site, s.begins])).toEqual([
      [0, true],
      [0, true],
      [2, false],
    ])
  })

  it('does not say that one from before the trace runs for the first time', () => {
    const t = makeTrack(run([{ time: 0, kind: 'existing', goId: 1, state: 'runnable' }, { time: 1, kind: 'run', goId: 1 }]))
    expect(t.steps[1].begins).toBe(false)
  })

  it('has who waits where, also from the start and until the end', () => {
    const t = makeTrack(
      run([
        { time: 0, kind: 'existing', goId: 1, state: 'blocked', site: 7 },
        { time: 0, kind: 'existing', goId: 2, state: 'runnable', site: 8 },
        { time: 5, kind: 'wake', goId: 1, site: 7 },
        { time: 6, kind: 'block', goId: 2, site: 9 },
        { time: 7, kind: 'block', goId: 1 },
      ]),
    )
    expect(t.waits).toEqual([
      { goId: 1, site: 7, from: 0, to: 1 },
      { goId: 2, site: 9, from: 2, to: Infinity },
    ])
    expect(t.steps.map((s) => s.forever)).toEqual([false, false, true, true])
    expect(t.stuck).toEqual([1, 2])
  })

  it('knows who still waits at the end, also when that began before the trace', () => {
    const t = makeTrack(
      run(
        [
          { time: 0, kind: 'existing', goId: 1, state: 'blocked' },
          { time: 0, kind: 'existing', goId: 2, state: 'running' },
          { time: 0, kind: 'existing', goId: 3, state: 'blocked' },
          { time: 5, kind: 'wake', goId: 3 },
        ],
        [1, 2, 3],
      ),
    )
    expect(t.stuck).toEqual([1])
  })

  it('tells a WaitGroup.Go that returned from a Done', () => {
    const events = (bySite: number, byOp: Op = 'done'): TraceEvent[] => [
      { time: 1, kind: 'create', goId: 2, by: 1, bySite: 4 },
      { time: 2, kind: 'wake', goId: 1, by: 2, bySite, byOp },
    ]
    expect(makeTrack(run(events(4))).steps[2].returned).toBe(true)
    expect(makeTrack(run(events(5))).steps[2].returned).toBe(false)
    expect(makeTrack(run(events(4, 'send'))).steps[2].returned).toBe(false) // go func() { ch <- 1 }()
  })

  it('takes a run without events', () => {
    const t = makeTrack({ startTime: 5, endTime: 9, goroutines: [], edges: [] })
    expect(t.steps).toHaveLength(1)
    expect(timeAt(t, 0.5)).toBe(7)
  })
})

describe('positions', () => {
  const t = makeTrack(handoff()) // steps at 100 100 110 120 130 140 150 160 180, end 200

  it('go evenly from one step to the next', () => {
    expect(timeAt(t, 0)).toBe(100)
    expect(timeAt(t, 3.5)).toBe(125)
    expect(timeAt(t, 8.5)).toBe(190)
    expect(timeAt(t, 9)).toBe(200)
    expect(timeAt(t, 99)).toBe(200)
  })

  it('are found by time, the last of several at one time', () => {
    expect(positionAt(t, 100)).toBe(1)
    expect(positionAt(t, 125)).toBe(3.5)
    expect(positionAt(t, 190)).toBe(8.5)
    expect(positionAt(t, 200)).toBe(9)
    expect(positionAt(t, 0)).toBe(0)
    for (const time of [101, 119, 120, 159, 199]) expect(timeAt(t, positionAt(t, time))).toBeCloseTo(time)
  })

  it('belong to the last step they passed', () => {
    expect([0, 0.9, 3, 3.99, 8, 9, -1].map((p) => stepAt(t, p))).toEqual([0, 0, 3, 3, 8, 8, 0])
  })
})
