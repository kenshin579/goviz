import { describe, it, expect } from 'vitest'
import { bigGroups, groupGoroutines, stillClosed } from './grouping'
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
    expect(bigGroups([...many(50, 'some'), ...many(51, 'many')])).toEqual(['many'])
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
