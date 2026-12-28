import type { Goroutine } from './types'

export interface GoroutineGroup {
  key: string // group identifier = shared label; goroutines without one get a unique solo key
  name: string // display name
  members: Goroutine[] // 1 = solo (no header); 2+ = a real group (header)
}

// Groups with more members than this start out closed. That is about as many lanes of the
// sequence as fit in two windows, and thousands help nobody.
const MAX_OPEN = 24

// groupGoroutines buckets goroutines that share a label into one group, preserving
// first-appearance order; their members keep input order. A goroutine without a label, or
// with one shared by no one else, becomes a solo group (members.length === 1). Goroutines
// without a label never merge: each gets a unique key so they stay separate solo rows.
export function groupGoroutines(goroutines: Goroutine[]): GoroutineGroup[] {
  const order: string[] = []
  const byKey = new Map<string, GoroutineGroup>()
  for (const g of goroutines) {
    const name = g.label || g.name
    const key = name || `g${g.id}`
    let group = byKey.get(key)
    if (!group) {
      group = { key, name, members: [] }
      byKey.set(key, group)
      order.push(key)
    }
    group.members.push(g)
  }
  return order.map((k) => byKey.get(k)!)
}

// stillClosed is what stays closed when the same goroutines come back under other names:
// what was, and each group that now has a goroutine of a closed one.
export function stillClosed(closed: Set<string>, before: Goroutine[], after: Goroutine[]): Set<string> {
  const hidden = new Set(groupGoroutines(before).flatMap((g) => (closed.has(g.key) ? g.members.map((m) => m.id) : [])))
  const now = groupGoroutines(after).filter((g) => g.members.some((m) => hidden.has(m.id)))
  return new Set([...closed, ...now.map((g) => g.key)])
}

// bigGroups lists the keys of the groups that start out closed.
export function bigGroups(goroutines: Goroutine[]): string[] {
  return groupGoroutines(goroutines).flatMap((g) => (g.members.length > MAX_OPEN ? g.key : []))
}

// Bundle is goroutines that are shown as one. group is the key of what they have in common,
// and "" for those that are only left over.
export interface Bundle {
  group: string
  name: string
  members: Goroutine[]
}

// bundlesOf says which goroutines are shown as one: the closed groups, and as many more as it
// takes until no more than most things are left. The biggest go first. When there are still too
// many, those in which the least happens go together, but never the first one. busy is how much
// happens in a goroutine.
export function bundlesOf(goroutines: Goroutine[], closed: Set<string>, most: number, busy: (id: number) => number): Bundle[] {
  const groups = groupGoroutines(goroutines)
  const shut = new Set(groups.filter((g) => g.members.length > 1 && closed.has(g.key)))
  let things = groups.reduce((n, g) => n + (shut.has(g) ? 1 : g.members.length), 0)
  for (const g of [...groups].sort((a, b) => b.members.length - a.members.length)) {
    if (things <= most || g.members.length < 2) break
    if (shut.has(g)) continue
    shut.add(g)
    things -= g.members.length - 1
  }
  const bundle = (g: GoroutineGroup): Bundle => ({ group: g.key, name: g.name, members: g.members })
  if (things <= most) return [...shut].map(bundle)
  const [first, ...others] = groups
  const much = new Map(others.map((g) => [g, g.members.reduce((n, m) => n + busy(m.id), 0)]))
  const kept = new Set([first, ...others.sort((a, b) => much.get(b)! - much.get(a)!).slice(0, most - 2)])
  const left = groups.filter((g) => !kept.has(g)).flatMap((g) => g.members)
  return [...[...shut].filter((g) => kept.has(g)).map(bundle), { group: '', name: '', members: left }]
}
