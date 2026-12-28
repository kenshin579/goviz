import { describe, it, expect } from 'vitest'
import { busiest, countsAt, crowdOf, riverOf } from './crowd'
import type { IntervalState } from './format'

// spans is what one goroutine does: a state and until when, one after another.
function spans(from: number, ...what: [state: IntervalState | null, to: number][]) {
  return what.flatMap(([state, to]) => {
    const span = state ? [{ state, from, to }] : []
    from = to
    return span
  })
}
const crowd = crowdOf([
  spans(0, ['runnable', 2], ['running', 4], ['blocked', 10]),
  spans(2, ['runnable', 3], ['blocked', 8]),
  spans(2, ['runnable', 6], ['running', 7]),
])
const axis = (p: number) => p * 10

describe('crowdOf', () => {
  it('counts them from one change to the next', () => {
    expect(crowd.at).toEqual([0, 2, 3, 4, 6, 7, 8, 10])
    expect(crowd.counts.map((c) => [c.running, c.runnable, c.blocked])).toEqual([
      [0, 1, 0], [1, 2, 0], [1, 1, 1], [0, 1, 2], [1, 0, 2], [0, 0, 2], [0, 0, 1], [0, 0, 0],
    ])
  })

  it('knows how many were there at once', () => {
    expect(crowd.most).toBe(3)
    expect(crowdOf([spans(0, ['running', 1]), spans(1, ['running', 2])]).most).toBe(1)
    expect(crowdOf([[], []])).toEqual({ at: [], counts: [], most: 0 })
  })
})

describe('busiest', () => {
  it('runs when one of them does, and waits when none can go on', () => {
    expect(busiest(crowd)).toEqual(spans(0, ['runnable', 2], ['running', 4], ['runnable', 6], ['running', 7], ['blocked', 10]))
  })

  it('has a gap where none of them is there', () => {
    const gone = crowdOf([spans(0, ['running', 1]), spans(3, ['running', 4], ['running', 5])])
    expect(busiest(gone)).toEqual([{ state: 'running', from: 0, to: 1 }, { state: 'running', from: 3, to: 5 }])
  })
})

describe('countsAt', () => {
  it('is what holds at a place on the axis', () => {
    expect(countsAt(crowd, 20, axis)).toEqual({ running: 1, runnable: 2, blocked: 0 })
    expect(countsAt(crowd, 29.9, axis)).toEqual({ running: 1, runnable: 2, blocked: 0 })
    expect(countsAt(crowd, 30, axis)).toEqual({ running: 1, runnable: 1, blocked: 1 })
  })

  it('is none before and after all of them', () => {
    const none = { running: 0, runnable: 0, blocked: 0 }
    expect(countsAt(crowd, -1, axis)).toEqual(none)
    expect(countsAt(crowd, 100, axis)).toEqual(none)
    expect(countsAt(crowd, 900, axis)).toEqual(none)
    expect(countsAt(crowd, 100, axis, 11)).toEqual(none)
  })
})

describe('countsAt the end of the recording', () => {
  it('still has those that were there until then', () => {
    const waits = { running: 0, runnable: 0, blocked: 1 }
    expect(countsAt(crowd, 100, axis, 10)).toEqual(waits)
    expect(countsAt(crowd, 85, axis, 10)).toEqual(waits)
    expect(countsAt(crowdOf([]), 100, axis, 10)).toEqual({ running: 0, runnable: 0, blocked: 0 })
  })
})

describe('riverOf', () => {
  const rounded = (...args: Parameters<typeof riverOf>) => riverOf(...args).map((s) => s.map((v) => Math.round(v * 300) / 100))

  it('is how many wait, as a share of the most there were', () => {
    // In thirds of a goroutine, so that 3 is all of them.
    expect(rounded(crowd, axis, 0, 100, 10)).toEqual([[1, 1], [1, 1], [2, 2], [1, 2], [1, 3], [1, 3], [0, 2], [0, 2], [0, 1], [0, 1]])
  })

  it('takes the average where one piece has several', () => {
    expect(rounded(crowd, axis, 0, 100, 2)).toEqual([[1.2, 1.8], [0.2, 1.8]])
    expect(rounded(crowd, axis, 25, 45, 1)).toEqual([[1.25, 2.25]])
  })

  it('can begin and end anywhere', () => {
    expect(rounded(crowd, axis, 60, 80, 2)).toEqual([[0, 2], [0, 2]])
    expect(rounded(crowd, axis, -20, 20, 2)).toEqual([[0, 0], [1, 1]])
    expect(rounded(crowd, axis, 90, 130, 4)).toEqual([[0, 1], [0, 0], [0, 0], [0, 0]])
  })

  it('has no more pieces than asked for, whatever the rounding', () => {
    expect(49 * (1 / 49)).toBeLessThan(1)
    expect(riverOf(crowd, (p) => p / 10, 0, 1, 49)).toHaveLength(49)
  })

  it('has nothing where nothing can be seen', () => {
    expect(riverOf(crowd, axis, 50, 50, 2)).toEqual([[0, 0], [0, 0]])
    expect(riverOf(crowd, axis, 0, 100, 0)).toEqual([])
    expect(riverOf(crowd, axis, 100, 0, 2)).toEqual([[0, 0], [0, 0]])
    expect(riverOf(crowdOf([]), axis, 0, 100, 1)).toEqual([[0, 0]])
  })
})
