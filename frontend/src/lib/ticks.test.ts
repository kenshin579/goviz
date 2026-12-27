import { describe, it, expect } from 'vitest'
import { makeTrack } from './steps'
import { goroutine, handoff } from './testTrace'
import { fractionOf, positionOf, ticks } from './ticks'
import type { TraceEvent, TraceObject } from './types'

const t = makeTrack(handoff()) // 9 steps, time 100 to 200

describe('the slider', () => {
  it('has the events evenly, or by time', () => {
    expect(fractionOf(t, 0, 'event')).toBe(0)
    expect(fractionOf(t, 4.5, 'event')).toBe(0.5)
    expect(fractionOf(t, 9, 'event')).toBe(1)
    expect(fractionOf(t, 3, 'time')).toBeCloseTo(0.2)
    expect(fractionOf(t, 9, 'time')).toBe(1)
  })

  it('stops at events, or anywhere in time', () => {
    expect(positionOf(t, 0.5, 'event')).toBe(5)
    expect(positionOf(t, 1, 'event')).toBe(9)
    expect(positionOf(t, 0.25, 'time')).toBe(3.5)
    for (const f of [0.1, 0.37, 0.8]) expect(fractionOf(t, positionOf(t, f, 'time'), 'time')).toBeCloseTo(f)
  })

  it('takes a run that took no time', () => {
    const none = makeTrack({ startTime: 5, endTime: 5, goroutines: [], edges: [] })
    expect(fractionOf(none, 0, 'time')).toBe(0)
  })
})

describe('ticks', () => {
  const wake = (time: number, more: Partial<TraceEvent>): TraceEvent => ({ time, kind: 'wake', goId: 1, ...more })
  const track = (events: TraceEvent[], endTime = 100) => makeTrack({ startTime: 0, endTime, goroutines: [goroutine(1)], edges: [], events })
  const objects: TraceObject[] = [
    { kind: 'channel', name: '' },
    { kind: 'channel', name: 'ch' },
    { kind: 'mutex', name: 'mu' },
    { kind: 'waitgroup', name: 'wg' },
  ]

  it('sorts wake-ups by what they went through', () => {
    const at = ticks(
      track([
        wake(10, { object: 1 }),
        wake(20, { op: 'send' }), // a channel, though not which
        wake(30, { object: 2, op: 'lock' }),
        wake(40, { object: 3 }),
        wake(50, {}),
        { time: 60, kind: 'run', goId: 1 },
      ]),
      objects,
      'time',
    )
    expect(at).toEqual({ rest: [0.6], channel: [0.1, 0.2], mutex: [0.3], other: [0.4, 0.5] })
  })

  it('has one tick for events too close to tell apart, of the kind that is there most', () => {
    const near = track([wake(1, {}), wake(2, { object: 2 }), wake(3, { object: 2 }), { time: 4, kind: 'run', goId: 1 }], 100000)
    expect(ticks(near, objects, 'time')).toEqual({ rest: [], channel: [], mutex: [0], other: [] })
    expect(ticks(near, objects, 'event').mutex).toHaveLength(2)
  })

  it('leaves out the start, which is no event', () => {
    expect(ticks(track([]), objects, 'event')).toEqual({ rest: [], channel: [], mutex: [], other: [] })
  })
})
