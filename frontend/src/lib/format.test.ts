import { describe, it, expect } from 'vitest'
import { cutText, duration, goroutineLabel, labelParts, labelsOf, effectiveEnd, stateColor, categoryColor, taskColor, times } from './format'

describe('goroutineLabel', () => {
  it('uses the name when present', () => {
    expect(goroutineLabel({ id: 7, name: 'main.worker' })).toBe('main.worker')
  })
  it('falls back to g<id> when the name is empty', () => {
    expect(goroutineLabel({ id: 7, name: '' })).toBe('g7')
  })
  it('prefers the label, with its number', () => {
    expect(goroutineLabel({ id: 7, name: 'main.run.func1', label: 'worker', nth: 2 })).toBe('worker 2')
    expect(goroutineLabel({ id: 7, name: 'main.run.func1', label: 'worker' })).toBe('worker')
  })
})

describe('labelParts', () => {
  it('has the name that others share and the number apart', () => {
    expect(labelParts({ id: 7, name: 'main.run.func1', label: 'worker', nth: 3 })).toEqual(['worker', '3'])
    expect(labelParts({ id: 7, name: 'worker', nth: 3 })).toEqual(['worker', '3'])
    expect(labelParts({ id: 7, name: 'main.main' })).toEqual(['main.main', ''])
    expect(labelParts({ id: 7, name: '' })).toEqual(['g7', ''])
    expect(labelParts({ id: 7, name: '', nth: 3 })).toEqual(['g7', '']) // which is a number already
  })
})

describe('times', () => {
  it('is how many there are', () => {
    expect([times(12), times(1500)]).toEqual(['×12', '×1,500'])
  })
})

describe('labelsOf', () => {
  it('has a label for every ID', () => {
    expect([...labelsOf([{ id: 7, name: '' }, { id: 9, name: 'f' }])]).toEqual([[7, 'g7'], [9, 'f']])
  })
})

describe('cutText', () => {
  const upTo = (n: number) => (s: string) => s.length <= n
  it('shortens what is too long, but keeps the end', () => {
    expect(cutText('worker', ' 12', upTo(9))).toBe('worker 12')
    expect(cutText('worker', ' 12', upTo(8))).toBe('work… 12')
    expect(cutText('worker', '', upTo(4))).toBe('wor…')
    expect(cutText('worker', ' 12', upTo(1))).toBe('w… 12')
  })
})

describe('duration', () => {
  it('has a unit and digits that suit the length', () => {
    expect([0, 400, 1234, 9990, 1539000, 9999999].map(duration)).toEqual(['0µs', '0.4µs', '1.2µs', '10.0µs', '1,539µs', '10,000µs'])
    expect([1e7, 12.44e6, 830e6, 2.5e9].map(duration)).toEqual(['10.0ms', '12.4ms', '830ms', '2,500ms'])
  })
})

describe('effectiveEnd', () => {
  it('returns endedAt when the goroutine ended', () => {
    expect(effectiveEnd({ endedAt: 900 }, 1000)).toBe(900)
  })
  it('returns the trace end when endedAt is the 0 sentinel', () => {
    expect(effectiveEnd({ endedAt: 0 }, 1000)).toBe(1000)
  })
})

describe('stateColor', () => {
  it('maps known states to distinct colors and falls back for unknown', () => {
    const r = stateColor('running')
    const b = stateColor('blocked')
    const u = stateColor('runnable')
    expect(new Set([r, b, u]).size).toBe(3)
    expect(typeof stateColor('???' as any)).toBe('string')
  })
})

describe('categoryColor', () => {
  it('maps each edge category to a distinct color', () => {
    const c = categoryColor('channel')
    const m = categoryColor('mutex')
    const o = categoryColor('other')
    expect(new Set([c, m, o]).size).toBe(3)
  })
  it('falls back to the channel color for an unknown category', () => {
    expect(typeof categoryColor('???' as any)).toBe('string')
  })
})

describe('taskColor', () => {
  it('is deterministic per id and cycles a palette', () => {
    expect(taskColor(5)).toBe(taskColor(5))
    expect(typeof taskColor(0)).toBe('string')
  })
})
