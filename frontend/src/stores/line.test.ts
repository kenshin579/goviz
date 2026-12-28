import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { get, writable } from 'svelte/store'
import { handoff } from '../lib/testTrace'
import type { Pace } from '../lib/playback'
import { createLine } from './line'
import { createTraceStore } from './trace'

// Frames only come when asked for.
let frames = new Map<number, (now: number) => void>()
let id = 0
let now = 0
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) {
    now += 16
    const due = [...frames.values()]
    frames.clear()
    due.forEach((f) => f(now))
  }
}
beforeEach(() => {
  frames = new Map()
  globalThis.requestAnimationFrame = (f) => (frames.set(++id, f), id)
  globalThis.cancelAnimationFrame = (i) => void frames.delete(i)
})
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
  Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
})

function setup(calm = false) {
  const pace = writable<Pace>('event')
  const store = createTraceStore({ loop: () => false, pace: () => get(pace) })
  store.load({ path: '', example: '', summary: handoff() })
  const line = createLine(store, pace, calm)
  const seen: number[] = []
  const leave = line.subscribe((v) => seen.push(v))
  return { store, pace, line, seen, leave }
}

describe('the line for now', () => {
  it('begins where it belongs, and moves on from there', () => {
    const { store, line } = setup()
    expect(get(line)).toBe(0.5)
    store.nudge(1)
    expect(get(line)).toBe(0.5)
    tick()
    expect(get(line)).toBeGreaterThan(0.5)
    expect(get(line)).toBeLessThan(1.5)
    tick(40)
    expect(get(line)).toBe(1.5)
    expect(frames.size).toBe(0)
  })

  it('takes on a new target on its way', () => {
    const { store, line, seen } = setup()
    store.nudge(1)
    tick(2)
    store.nudge(1)
    tick(60)
    expect(get(line)).toBe(2.5)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })

  it('jumps in another picture, and to where it is far', () => {
    const { store, pace, line } = setup()
    store.nudge(3)
    tick()
    pace.set('time')
    expect(get(line)).toBeCloseTo(1.8)
    expect(frames.size).toBe(0)
    store.nudge(1)
    expect(get(line)).toBeCloseTo(1.8)
    store.load({ path: '', example: '', summary: handoff() })
    expect(get(line)).toBe(0)
    const long = handoff()
    long.events = [...long.events!, ...Array.from({ length: 30 }, (_, i) => ({ time: 181 + i / 10, kind: 'yield' as const, goId: 1, state: 'runnable' as const }))]
    pace.set('event')
    store.load({ path: '', example: '', summary: long })
    store.nudge(20)
    expect(get(line)).toBe(20.5)
  })

  it('goes with the clock while that plays', () => {
    const { store, pace, line } = setup()
    pace.set('time')
    store.play()
    store.advance(1500)
    expect(get(line)).toBeCloseTo(0.9)
  })

  it('does not move for who does not like that', () => {
    const { store, line } = setup(true)
    store.nudge(1)
    expect(get(line)).toBe(1.5)
  })

  it('stops when nobody looks', () => {
    const { store, leave } = setup()
    store.nudge(1)
    store.nudge(1)
    expect(frames.size).toBe(1)
    leave()
    expect(frames.size).toBe(0)
  })
})
