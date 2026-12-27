import { describe, it, expect } from 'vitest'
import { TOUR_TARGETS } from './guide'
import { t, withColorWords } from './i18n'
import { VIEWS } from './prefs'

describe('t', () => {
  it('returns the dictionary for each language', () => {
    expect(t('en').speed).toBe('Speed')
    expect(t('ko').speed).toBe('속도')
  })
  it('en and ko dictionaries have identical key sets (recursively)', () => {
    const keysOf = (o: unknown, prefix = ''): string[] =>
      o !== null && typeof o === 'object' && !Array.isArray(o)
        ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
            typeof v === 'function' ? [prefix + k] : keysOf(v, prefix + k + '.'),
          )
        : [prefix.slice(0, -1)]
    expect(keysOf(t('ko')).sort()).toEqual(keysOf(t('en')).sort())
  })
  it('has a tour step for every target, in both languages and for every view', () => {
    for (const lang of ['en', 'ko'] as const) {
      const tours = VIEWS.map((v) => t(lang).tour(v))
      // Only the step about the picture is different.
      expect(TOUR_TARGETS.map((_, i) => new Set(tours.map((steps) => steps[i].body)).size)).toEqual([1, VIEWS.length, 1, 1])
      expect(tours.map((steps) => steps.length)).toEqual(VIEWS.map(() => TOUR_TARGETS.length))
    }
  })
  it('info interpolates counts and duration', () => {
    expect(t('en').info(8, 1234, '12.4ms')).toBe('8 goroutines · 1,234 events · 12.4ms')
    expect(t('ko').info(8, 1234, '12.4ms')).toBe('고루틴 8 · 사건 1,234 · 12.4ms')
  })
})

describe('withColorWords', () => {
  it('substitutes {run}/{blk} using the standard color words', () => {
    expect(withColorWords('{run} running, {blk} blocked', t('en'), false)).toBe('green running, red blocked')
    expect(withColorWords('{run} 실행, {blk} 차단', t('ko'), false)).toBe('초록 실행, 빨강 차단')
  })
  it('uses colorblind words when cb is on', () => {
    expect(withColorWords('{run}/{blk}', t('en'), true)).toBe('blue/orange')
  })
})
