import { describe, it, expect } from 'vitest'
import { COLORS, FIRST, OTHER, lineColors, paintOf } from './lineColor'
import { makePalette } from './palette'
import { goroutine } from './testTrace'

const named = (from: number, count: number, label: string) => Array.from({ length: count }, (_, i) => goroutine(from + i, { label, nth: count > 1 ? i + 1 : 0 }))
const main = goroutine(1, { label: 'main' })

describe('lineColors', () => {
  it('gives everyone a color of their own while there are enough', () => {
    const { of, legend } = lineColors([main, ...named(2, 4, 'worker'), ...named(6, 2, 'send')])
    expect([...of.values()]).toEqual([FIRST, 0, 1, 2, 3, 4, 5])
    expect(legend.map((l) => l.name)).toEqual(['main', 'worker 1', 'worker 2', 'worker 3', 'worker 4', 'send 1', 'send 2'])
    expect(legend.every((l) => l.count === 1)).toBe(true)
  })

  it('gives those that do the same the same one when there are more', () => {
    const { of, legend } = lineColors([main, ...named(2, 5, 'worker'), ...named(7, 1, 'send'), goroutine(8)])
    expect([...of.values()]).toEqual([FIRST, 0, 0, 0, 0, 0, 1, 2])
    expect(legend).toEqual([
      { color: FIRST, name: 'main', count: 1 },
      { color: 0, name: 'worker', count: 5 },
      { color: 1, name: 'send', count: 1 },
      { color: 2, name: 'g8', count: 1 },
    ])
  })

  it('never uses a color twice', () => {
    const { of, legend } = lineColors([main, ...Array.from({ length: COLORS + 3 }, (_, i) => goroutine(i + 2))])
    expect([...of.values()].filter((c) => c >= 0)).toEqual([0, 1, 2, 3, 4, 5])
    expect(legend).toHaveLength(COLORS + 2)
    expect(legend[COLORS + 1]).toEqual({ color: OTHER, name: '', count: 3 })
  })

  it('counts all that have no color of their own', () => {
    const { legend } = lineColors([main, ...Array.from({ length: COLORS + 1 }, (_, i) => named(10 * i + 10, 3, `f${i}`)).flat()])
    expect(legend[COLORS + 1]).toEqual({ color: OTHER, name: '', count: 3 })
  })

  it('takes a run without goroutines', () => {
    expect(lineColors([])).toEqual({ of: new Map(), legend: [] })
  })
})

describe('paintOf', () => {
  it('has something to draw every color with', () => {
    const P = makePalette('dark', false)
    expect(P.lines).toHaveLength(COLORS)
    expect([FIRST, 0, 5, OTHER, undefined].map((c) => paintOf(c, P))).toEqual([P.ring, P.lines[0], P.lines[5], P.muted, P.muted])
  })
})
