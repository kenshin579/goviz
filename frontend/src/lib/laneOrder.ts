// Link is a pull between two lanes. It likes from to be left of to.
export interface Link {
  from: number
  to: number
  weight: number
}

const BACKWARD = 1.35 // how much longer an arrow to the left counts
const ROUNDS = 10 // from how many different orders to start
const FEW = 40 // lanes. With more than that, only from two

// orderLanes puts lanes 0 to n-1 in an order in which arrows are short and mostly go to the
// right. Lanes without links come last. The same input always gives the same order.
export function orderLanes(n: number, links: Link[]): number[] {
  const used = new Set(links.flatMap((l) => (l.from === l.to ? [] : [l.from, l.to])))
  const lanes = Array.from({ length: n }, (_, i) => i)
  const linked = lanes.filter((i) => used.has(i))
  const pull = merge(links)
  let best = linked
  let low = Infinity
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let round = 0; round < (linked.length > FEW ? 2 : ROUNDS); round++) {
    const start = [...linked]
    if (round) {
      for (let i = start.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[start[i], start[j]] = [start[j], start[i]]
      }
    }
    const order = settle(start, pull)
    const c = cost(order, pull)
    if (c < low - 1e-9) {
      low = c
      best = order
    }
  }
  return [...best, ...lanes.filter((i) => !used.has(i))]
}

// merge makes one link of all that go from one lane to the same other one.
function merge(links: Link[]): Link[] {
  const byEnds = new Map<string, Link>()
  for (const l of links) {
    if (l.from === l.to) continue
    const key = `${l.from} ${l.to}`
    const known = byEnds.get(key)
    if (known) known.weight += l.weight
    else byEnds.set(key, { ...l })
  }
  return [...byEnds.values()]
}

const length = (from: number, to: number) => (to > from ? to - from : (from - to) * BACKWARD)

export function cost(order: number[], links: Link[]): number {
  const at = new Map(order.map((lane, i) => [lane, i]))
  return links.reduce((sum, l) => sum + l.weight * length(at.get(l.from)!, at.get(l.to)!), 0)
}

// settle moves one lane at a time to where it fits best, until no move helps.
function settle(order: number[], links: Link[]): number[] {
  for (let moved = true; moved; ) {
    moved = false
    for (const lane of [...order]) {
      const now = order.indexOf(lane)
      const rest = order.filter((other) => other !== lane)
      const costs = costsOf(lane, rest, links)
      const slot = costs.indexOf(Math.min(...costs))
      if (costs[slot] >= costs[now] - 1e-9) continue
      order = [...rest.slice(0, slot), lane, ...rest.slice(slot)]
      moved = true
    }
  }
  return order
}

// costsOf says for every place in rest what it costs to put lane there, leaving out what is
// the same for all of them: its own links, and those of others that it makes longer.
function costsOf(lane: number, rest: number[], links: Link[]): number[] {
  const at = new Map(rest.map((other, i) => [other, i]))
  const costs = new Array<number>(rest.length + 1).fill(0)
  const step = new Array<number>(rest.length + 2).fill(0) // change from one place to the next
  for (const l of links) {
    if (l.from === lane || l.to === lane) {
      const other = at.get(l.from === lane ? l.to : l.from)!
      for (let i = 0; i < costs.length; i++) {
        const o = other >= i ? other + 1 : other
        costs[i] += l.weight * (l.from === lane ? length(i, o) : length(o, i))
      }
      continue
    }
    const a = at.get(l.from)!
    const b = at.get(l.to)!
    const more = l.weight * (b > a ? 1 : BACKWARD)
    step[Math.min(a, b) + 1] += more
    step[Math.max(a, b) + 1] -= more
  }
  let sum = 0
  return costs.map((c, i) => c + (sum += step[i]))
}
