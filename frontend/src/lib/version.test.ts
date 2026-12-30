import { describe, it, expect } from 'vitest'
import { t } from './i18n'
import { daysAgo, verdict, type Check } from './version'

// Local times, as somebody in front of the app reads them.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
const now = at(30, 14, 5)
const check = (c: Partial<Check>): Check => ({ asking: false, failed: false, latest: '', checked: at(30, 9, 12).toISOString(), ...c })

describe('verdict', () => {
  const both = (c: Partial<Check>) => [verdict(t('ko'), check(c), now), verdict(t('en'), check(c), now)]

  it('says that there is nothing newer, and when that was', () => {
    expect(both({})).toEqual(['최신입니다 · 오늘 09:12 확인', 'Up to date · checked today at 09:12'])
  })
  it('names the new version', () => {
    expect(both({ latest: 'v0.6.0' })).toEqual(['새 버전 v0.6.0 · 오늘 09:12 확인', 'New version v0.6.0 · checked today at 09:12'])
  })
  it('does not call the app up to date when it could not look', () => {
    const checked = at(29, 18, 40).toISOString()
    expect(both({ failed: true, checked })).toEqual([
      '확인하지 못했습니다 · 마지막 확인 어제 18:40',
      'Could not check · last checked yesterday at 18:40',
    ])
    // A version that was found before is no answer to this one either.
    expect(both({ failed: true, checked, latest: 'v0.6.0' })).toEqual(both({ failed: true, checked }))
  })
  it('has no time when it never worked', () => {
    expect(both({ failed: true, checked: '' })).toEqual(['확인하지 못했습니다', 'Could not check'])
  })
  it('says nothing about the last time while it is asking', () => {
    expect(both({ asking: true, failed: true, latest: 'v0.6.0' })).toEqual(['확인하는 중…', 'Checking…'])
  })
  it('gives the date for what is longer ago, or in the future after the clock was set back', () => {
    expect(both({ checked: at(28, 7, 3).toISOString() })).toEqual([
      '최신입니다 · 12월 28일 07:03 확인',
      'Up to date · checked on December 28 at 07:03',
    ])
    expect(both({ checked: at(31, 0).toISOString() })[1]).toBe('Up to date · checked on December 31 at 00:00')
  })
})

describe('daysAgo', () => {
  it('counts midnights, not hours', () => {
    expect(daysAgo(at(30, 0), at(30, 23, 59))).toBe(0)
    expect(daysAgo(at(29, 23, 59), at(30, 0, 1))).toBe(1)
    expect(daysAgo(at(28, 23, 59), at(30, 0, 1))).toBe(2)
    expect(daysAgo(at(31, 0), at(30, 12))).toBe(-1)
  })
  it('is right on every day of the year, also where some have 23 or 25 hours', () => {
    for (let d = 1; d <= 365; d++) expect(daysAgo(new Date(2026, 0, d, 23), new Date(2026, 0, d + 1, 1))).toBe(1)
  })
})
