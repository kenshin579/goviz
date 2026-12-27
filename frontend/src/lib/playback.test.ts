import { describe, it, expect } from 'vitest'
import { advance, EVENT_MS, TIME_MS } from './playback'
import { makeTrack, timeAt } from './steps'
import { handoff } from './testTrace'

const t = makeTrack(handoff()) // 9 steps, time 100 to 200

describe('advance by event', () => {
  it('gives every event the same time, whatever it took', () => {
    expect(advance(t, 0, EVENT_MS, 1, 'event')).toEqual({ position: 1, atEnd: false })
    expect(advance(t, 7, EVENT_MS / 2, 1, 'event').position).toBe(7.5)
    expect(advance(t, 0, EVENT_MS, 4, 'event').position).toBe(4)
  })

  it('stops at the end, or starts over', () => {
    expect(advance(t, 8.5, EVENT_MS, 1, 'event')).toEqual({ position: 9, atEnd: true })
    expect(advance(t, 8.5, EVENT_MS, 1, 'event', true)).toEqual({ position: 0, atEnd: false })
  })
})

describe('advance by time', () => {
  it('goes through the run evenly', () => {
    expect(timeAt(t, advance(t, 2, TIME_MS / 10, 1, 'time').position)).toBeCloseTo(120)
    expect(timeAt(t, advance(t, 2, TIME_MS / 10, 2, 'time').position)).toBeCloseTo(130)
    expect(advance(t, 0, TIME_MS, 1, 'time').atEnd).toBe(true)
  })

  it('gets past several steps at one time and never goes back', () => {
    expect(advance(t, 0, 1, 1, 'time').position).toBeGreaterThan(1)
    const still = makeTrack({ ...handoff(), endTime: 180 })
    expect(advance(still, 8.5, 0, 1, 'time')).toMatchObject({ position: 9 })
    expect(advance(t, 0.5, 0, 1, 'time').position).toBeGreaterThanOrEqual(0.5)
  })

  it('ends at once when the run took no time', () => {
    const none = makeTrack({ startTime: 5, endTime: 5, goroutines: [], edges: [] })
    expect(advance(none, 0, 16, 1, 'time')).toEqual({ position: 1, atEnd: true })
  })
})
