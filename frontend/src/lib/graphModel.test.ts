import { describe, it, expect } from 'vitest'
import { buildGraphModel, keepInside, type GraphNode } from './graphModel'
import type { Goroutine, CausalEdge } from './types'

const goroutines: Goroutine[] = [
  { id: 1, name: 'main.a', createdAt: 0, endedAt: 100, intervals: [] },
  { id: 2, name: '', createdAt: 0, endedAt: 100, intervals: [] },
]
const edges: CausalEdge[] = [
  { from: 1, to: 2, time: 10, category: 'channel' },
  { from: 1, to: 2, time: 20, category: 'mutex' }, // duplicate pair, different category
  { from: 2, to: 9, time: 30, category: 'mutex' }, // 9 not in visible set -> dropped
]

describe('buildGraphModel', () => {
  it('makes one node per goroutine with a display label', () => {
    const m = buildGraphModel(goroutines, edges)
    expect(m.nodes.map((n) => n.id)).toEqual([1, 2])
    expect(m.nodes[0].label).toBe('main.a')
    expect(m.nodes[1].label).toBe('g2') // empty name fallback
  })

  it('dedups links per pair (first category wins) and drops links to hidden goroutines', () => {
    const m = buildGraphModel(goroutines, edges)
    expect(m.links).toHaveLength(1)
    // First occurrence's category is kept even though a later 1->2 edge is mutex.
    expect(m.links[0]).toMatchObject({ source: 1, target: 2, category: 'channel' })
  })

  it('handles an empty goroutine set', () => {
    const m = buildGraphModel([], edges)
    expect(m.nodes).toEqual([])
    expect(m.links).toEqual([])
  })
})

describe('keepInside', () => {
  const at = (x: number, y: number): GraphNode => ({ id: 1, label: '', x, y })
  it('moves only what is outside, and as little as it can', () => {
    const nodes = [at(50, 50), at(-20, 50), at(500, 500)]
    keepInside(nodes, 200, 100)
    expect(nodes.map((n) => [n.x, n.y])).toEqual([[50, 50], [14, 50], [186, 86]])
  })
  it('leaves room for names on the right', () => {
    const nodes = [at(500, 50)]
    keepInside(nodes, 200, 100, 70)
    expect(nodes[0].x).toBe(116)
  })
  it('takes nodes that have no place yet', () => {
    expect(() => keepInside([{ id: 1, label: '' }], 200, 100)).not.toThrow()
  })
})
