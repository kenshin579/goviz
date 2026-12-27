import type { Goroutine } from './types'

export interface GoroutineGroup {
  key: string // group identifier = shared label; goroutines without one get a unique solo key
  name: string // display name
  members: Goroutine[] // 1 = solo (no header); 2+ = a real group (header)
}

// Groups with more members than this start out closed. Thousands of lanes help nobody.
const MAX_OPEN = 50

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
