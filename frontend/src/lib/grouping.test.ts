import { describe, it, expect } from 'vitest'
import { bigGroups, bundlesOf, groupGoroutines, stillClosed } from './grouping'
import type { Goroutine } from './types'

function g(id: number, name: string): Goroutine {
  return { id, name, createdAt: 0, endedAt: 0, intervals: [] }
}

describe('groupGoroutines', () => {
  it('groups goroutines that share a non-empty start function (>=2)', () => {
    const groups = groupGoroutines([g(1, 'main.worker'), g(2, 'main.worker'), g(3, 'main.worker')])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('main.worker')
    expect(groups[0].name).toBe('main.worker')
    expect(groups[0].members.map((m) => m.id)).toEqual([1, 2, 3])
  })

  it('keeps a unique-named goroutine as a solo group (1 member)', () => {
    const groups = groupGoroutines([g(1, 'main.a'), g(2, 'main.b')])
    expect(groups).toHaveLength(2)
    expect(groups.every((gr) => gr.members.length === 1)).toBe(true)
  })

  it('mixes a shared group and solo goroutines, preserving first-appearance order', () => {
    const groups = groupGoroutines([g(1, 'main.solo'), g(2, 'main.w'), g(3, 'main.w')])
    expect(groups.map((gr) => gr.key)).toEqual(['main.solo', 'main.w'])
    expect(groups[1].members.map((m) => m.id)).toEqual([2, 3])
  })

  it('never groups empty-name goroutines together (each is solo with a unique key)', () => {
    const groups = groupGoroutines([g(1, ''), g(2, '')])
    expect(groups).toHaveLength(2)
    expect(groups[0].members).toHaveLength(1)
    expect(groups[1].members).toHaveLength(1)
    expect(groups[0].key).not.toBe(groups[1].key)
  })

  it('goes by what goroutines are called, not by the function they began with', () => {
    const [a, b, c] = [g(1, 'main.run.func1'), g(2, 'main.run.func1'), g(3, 'sync.(*WaitGroup).Go.func1')]
    const groups = groupGoroutines([{ ...a, label: 'worker' }, { ...b, label: 'printer' }, { ...c, label: 'worker' }])
    expect(groups.map((gr) => [gr.name, gr.members.map((m) => m.id)])).toEqual([
      ['worker', [1, 3]],
      ['printer', [2]],
    ])
  })
})

describe('bigGroups', () => {
  it('has the groups with too many members to look at', () => {
    const many = (n: number, name: string) => Array.from({ length: n }, (_, i) => g(i, name))
    expect(bigGroups([...many(24, 'some'), ...many(25, 'many')])).toEqual(['many'])
  })
})

describe('bundlesOf', () => {
  // As many of each name as it says, with IDs from 1 on.
  const crowd = (...of: [name: string, n: number][]) => {
    let id = 0
    return of.flatMap(([name, n]) => Array.from({ length: n }, () => g(++id, name)))
  }
  const bundles = (all: Goroutine[], closed: string[], most: number, busy = (_: number) => 1) =>
    bundlesOf(all, new Set(closed), most, busy).map((b) => `${b.group || 'left over'} ${b.members.length}`)

  it('has the closed groups', () => {
    const all = crowd(['main', 1], ['a', 5], ['b', 3])
    expect(bundles(all, [], 9)).toEqual([])
    expect(bundles(all, ['b', 'gone'], 9)).toEqual(['b 3'])
    expect(bundles(all, ['main'], 9)).toEqual([]) // one alone is not a bundle
  })

  it('closes the biggest groups until the rest fits', () => {
    const all = crowd(['main', 1], ['a', 5], ['b', 30], ['c', 8])
    expect(bundles(all, [], 44)).toEqual([])
    expect(bundles(all, [], 43)).toEqual(['b 30'])
    expect(bundles(all, [], 15)).toEqual(['b 30'])
    expect(bundles(all, [], 14)).toEqual(['b 30', 'c 8'])
    expect(bundles(all, ['a'], 14)).toEqual(['a 5', 'b 30'])
    expect(bundles(all, ['b'], 14)).toEqual(['b 30', 'c 8'])
  })

  it('puts those together in which the least happens when there are too many kinds', () => {
    const all = crowd(['main', 1], ['a', 1], ['b', 3], ['c', 1], ['d', 1], ['e', 1])
    // b has three of them, with one event each. In 5 (c) the most happens, and in 1 (main) nothing.
    const busy = (id: number) => (id === 1 ? 0 : id === 6 ? 9 : 1)
    expect(bundles(all, [], 4, busy)).toEqual(['b 3', 'left over 3'])
    expect(bundlesOf(all, new Set(), 4, busy)[1].members.map((m) => m.id)).toEqual([2, 7, 8])
    expect(bundles(all, [], 3, busy)).toEqual(['left over 6']) // main, c and the rest
    const least = bundlesOf(all, new Set(), 2, busy)
    expect(least).toHaveLength(1)
    expect(least[0].members.map((m) => m.id)).not.toContain(1) // what it began with stays
  })

  it('never merges goroutines without a name, unless there are too many', () => {
    const all = crowd(['', 30])
    expect(bundles(all, [''], 30)).toEqual([])
    expect(bundles(all, [], 10)).toEqual(['left over 21'])
  })
})

describe('stillClosed', () => {
  const called = (labels: string[]) => labels.map((label, i) => ({ ...g(i, ''), label }))

  it('follows closed groups to their new names, and leaves open ones open', () => {
    const before = called(['run:14', 'run:14', 'run:20', 'run:20'])
    const after = called(['worker', 'worker', 'printer', 'printer'])
    expect([...stillClosed(new Set(['run:14']), before, after)]).toEqual(['run:14', 'worker'])
  })

  it('keeps groups that are not shown at the moment', () => {
    expect([...stillClosed(new Set(['runtime.bgsweep']), called(['a']), called(['b']))]).toEqual(['runtime.bgsweep'])
  })

  it('closes what a closed group is now part of', () => {
    const closed = stillClosed(new Set(['run:20']), called(['run:14', 'run:20', 'main']), called(['worker', 'worker', 'main']))
    expect([...closed]).toEqual(['run:20', 'worker'])
  })
})
