import { describe, it, expect } from 'vitest'
import { detectLang, loadPrefs, savePref, KEYS, VIEWS } from './prefs'

function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    dump: () => Object.fromEntries(m),
  }
}

describe('detectLang', () => {
  it('maps ko locales to ko and everything else to en', () => {
    expect(detectLang('ko')).toBe('ko')
    expect(detectLang('ko-KR')).toBe('ko')
    expect(detectLang('en-US')).toBe('en')
    expect(detectLang(undefined)).toBe('en')
  })
})

describe('loadPrefs', () => {
  it('returns defaults from an empty storage (lang via locale)', () => {
    const p = loadPrefs(fakeStorage(), 'ko-KR')
    expect(p).toEqual({
      lang: 'ko', theme: 'dark', guide: 'tour', picture: 'sequence',
      loop: false, pace: 'event', cb: false, sys: false, onboarded: false, checked: '',
    })
  })
  it('reads stored values and validates enums', () => {
    const p = loadPrefs(
      fakeStorage({
        [KEYS.lang]: 'en', [KEYS.theme]: 'light', [KEYS.guide]: 'callouts', [KEYS.picture]: 'metro',
        [KEYS.loop]: 'true', [KEYS.pace]: 'time', [KEYS.cb]: 'true',
        [KEYS.sys]: 'true', [KEYS.onboarded]: 'true', [KEYS.checked]: '2026-12-30T00:12:00.000Z',
      }),
      'ko',
    )
    expect(p).toEqual({
      lang: 'en', theme: 'light', guide: 'callouts', picture: 'metro',
      loop: true, pace: 'time', cb: true, sys: true, onboarded: true, checked: '2026-12-30T00:12:00.000Z',
    })
  })
  it('falls back to defaults on garbage enum values and null storage', () => {
    const p = loadPrefs(fakeStorage({ [KEYS.theme]: 'neon', [KEYS.guide]: 'xxl', [KEYS.pace]: 'slow', [KEYS.picture]: '4d', [KEYS.checked]: 'lately' }), 'en')
    expect(p.checked).toBe('')
    expect(p.theme).toBe('dark')
    expect(p.guide).toBe('tour')
    expect(p.pace).toBe('event')
    expect(p.picture).toBe('sequence')
    expect(VIEWS).toEqual(['sequence', 'metro', 'critical', 'ring'])
    for (const v of VIEWS) expect(loadPrefs(fakeStorage({ [KEYS.picture]: v }), 'en').picture).toBe(v)
    expect(loadPrefs(null, 'en').lang).toBe('en')
  })
  it('shows the first view to those who chose the timeline, which is gone', () => {
    expect(loadPrefs(fakeStorage({ [KEYS.picture]: 'timeline' }), 'en').picture).toBe('sequence')
  })
})

describe('savePref', () => {
  it('stringifies values under the given key', () => {
    const s = fakeStorage()
    savePref(s, KEYS.loop, true)
    savePref(s, KEYS.lang, 'ko')
    expect(s.dump()).toEqual({ [KEYS.loop]: 'true', [KEYS.lang]: 'ko' })
  })
  it('goes on without a storage, or with one that is full', () => {
    expect(() => savePref(null, KEYS.loop, true)).not.toThrow()
    const full = { ...fakeStorage(), setItem: () => { throw new Error('full') } }
    expect(() => savePref(full, KEYS.loop, true)).not.toThrow()
  })
})
