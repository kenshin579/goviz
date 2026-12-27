import { describe, it, expect } from 'vitest'
import { cost, orderLanes, type Link } from './laneOrder'

const link = (from: number, to: number, weight = 1): Link => ({ from, to, weight })

// The cheapest order of all, by trying each one.
function cheapest(n: number, links: Link[]): number {
  const orders = (rest: number[]): number[][] => (rest.length ? rest.flatMap((x) => orders(rest.filter((y) => y !== x)).map((o) => [x, ...o])) : [[]])
  return Math.min(...orders(Array.from({ length: n }, (_, i) => i)).map((o) => cost(o, links)))
}

describe('orderLanes', () => {
  it('puts a chain in the order the values go', () => {
    expect(orderLanes(5, [link(3, 1), link(1, 4), link(4, 0), link(0, 2)])).toEqual([3, 1, 4, 0, 2])
  })

  it('puts what everyone uses into the middle', () => {
    const order = orderLanes(5, [link(1, 0), link(2, 0), link(0, 3), link(0, 4)])
    expect(order[2]).toBe(0)
    expect(new Set(order.slice(0, 2))).toEqual(new Set([1, 2]))
  })

  it('keeps those with more in common closer', () => {
    const right = (links: Link[]) => {
      const order = orderLanes(4, links)
      return order[order.indexOf(0) + 1]
    }
    expect(right([link(0, 1, 2), link(0, 2, 9), link(0, 3, 2)])).toBe(2)
    // Many times a little counts as well.
    expect(right([link(0, 1, 2), link(0, 3, 2), ...Array.from({ length: 5 }, () => link(0, 2, 1))])).toBe(2)
  })

  it('finds the cheapest order of a few lanes', () => {
    let seed = 1
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 25; i++) {
      const links = Array.from({ length: 9 }, () => link(random(6), random(6), 1 + random(3))).filter((l) => l.from !== l.to)
      const order = orderLanes(6, links)
      expect(cost(order, links)).toBeCloseTo(cheapest(6, links))
    }
  })

  it('has every lane once, those without links at the end in their old order', () => {
    expect(orderLanes(6, [link(5, 2), link(3, 3)])).toEqual([5, 2, 0, 1, 3, 4])
    expect(orderLanes(3, [])).toEqual([0, 1, 2])
    expect(orderLanes(0, [])).toEqual([])
  })

  it('always gives the same order', () => {
    const links = Array.from({ length: 60 }, (_, i) => link(i % 17, (i * 7) % 19))
    expect(orderLanes(19, links)).toEqual(orderLanes(19, links))
  })

  it('is quick enough for the most lanes there can be', () => {
    const links = Array.from({ length: 4000 }, (_, i) => link((i * 31) % 120, (i * 17 + 3) % 120))
    const start = performance.now()
    orderLanes(120, links)
    expect(performance.now() - start).toBeLessThan(1500)
  })
})
