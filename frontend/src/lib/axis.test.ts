import { describe, it, expect } from 'vitest'
import { alongAt, approach, axisOf, lineAt, positionOn, stepsWithin } from './axis'
import { makeTrack } from './steps'
import { handoff } from './testTrace'

const track = makeTrack(handoff()) // 9 steps, time 100 to 200

describe('the axis', () => {
  it('has a place for every step, or goes by time and is as long', () => {
    expect([0, 3.5, 9].map(axisOf(track, 'event'))).toEqual([0, 3.5, 9])
    const byTime = axisOf(track, 'time')
    expect([0, 3, 9].map((p) => Math.round(byTime(p) * 100) / 100)).toEqual([0, 1.8, 9]) // step 3 is at 120
  })

  it('knows where a time is that is no event', () => {
    expect([100, 110, 200].map((time) => alongAt(track, time))).toEqual([0, expect.closeTo(0.9), 9])
    for (const p of [1, 3, 8]) expect(alongAt(track, track.steps[p].time)).toBeCloseTo(axisOf(track, 'time')(p))
  })

  it('takes a run that took no time', () => {
    const none = makeTrack({ startTime: 5, endTime: 5, goroutines: [] })
    expect(axisOf(none, 'time')(1)).toBe(1)
    expect(alongAt(none, 5)).toBe(0)
  })

  it('finds the position at a place, by event only whole ones', () => {
    expect([-2, 0, 3.9, 4, 9, 12].map((a) => positionOn(track, 'event', a))).toEqual([0, 0, 3, 4, 9, 9])
    expect(positionOn(track, 'time', 1.8)).toBeCloseTo(3)
    expect(positionOn(track, 'time', 0)).toBe(1) // the last of two at once
    for (const p of [1, 2.5, 6, 9]) expect(positionOn(track, 'time', axisOf(track, 'time')(p))).toBeCloseTo(p)
    expect(positionOn(track, 'time', 50)).toBe(9)
    const none = makeTrack({ startTime: 5, endTime: 5, goroutines: [] })
    expect([0, 1].map((a) => positionOn(none, 'time', a))).toEqual([0, 1])
  })

  it('has the line for now below the current step, or at the current time', () => {
    expect([0, 3, 3.9, 9].map((p) => lineAt(track, p, 'event'))).toEqual([0.5, 3.5, 3.5, 9])
    expect(lineAt(track, 3, 'time')).toBeCloseTo(1.8)
    expect(lineAt(track, 9, 'time')).toBe(9)
  })
})

describe('approach', () => {
  it('comes closer without going past it, and gets there', () => {
    let line = 0
    for (let ms = 0; ms < 600; ms += 16) {
      const next = approach(line, 1, 16)
      expect(next).toBeGreaterThanOrEqual(line)
      expect(next).toBeLessThanOrEqual(1)
      line = next
    }
    expect(line).toBe(1)
    expect(approach(3, 1, 16)).toBeLessThan(3)
  })
})

describe('stepsWithin', () => {
  it('is every step in a range, also when they are uneven', () => {
    expect(stepsWithin(9, axisOf(track, 'event'), 2, 5)).toEqual([2, 5])
    expect(stepsWithin(9, axisOf(track, 'event'), -3, 99)).toEqual([0, 9])
    expect(stepsWithin(9, axisOf(track, 'event'), 20, 30)).toEqual([9, 9])
    expect(stepsWithin(9, axisOf(track, 'time'), 1, 3)).toEqual([3, 5]) // at 120 and 130
  })
})
