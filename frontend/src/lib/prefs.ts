// Persistent user preferences: types, defaults, and (de)serialization against a
// localStorage-like store. Pure — the Svelte store wrapper lives in stores/prefs.ts.
import type { Pace } from './playback'

export type Lang = 'en' | 'ko'
export type Theme = 'dark' | 'light'
export type GuideVariant = 'tour' | 'callouts' | 'inline'
export const VIEWS = ['sequence', 'metro', 'critical', 'ring'] as const
export type ViewKind = (typeof VIEWS)[number]

export interface Prefs {
  lang: Lang
  theme: Theme
  guide: GuideVariant
  picture: ViewKind // which one to show beside the code
  loop: boolean
  pace: Pace
  cb: boolean // colorblind-friendly palette
  sys: boolean // show goroutines of the runtime and of libraries
  onboarded: boolean // first-run guide already shown
  checked: string // when GitHub last said which version is the latest, as an ISO time, '' for never
}

export const KEYS = {
  lang: 'goviz.lang',
  theme: 'goviz.theme',
  guide: 'goviz.guide',
  picture: 'goviz.picture',
  loop: 'goviz.loop',
  pace: 'goviz.pace',
  cb: 'goviz.cb',
  sys: 'goviz.sys',
  onboarded: 'goviz.onboarded',
  checked: 'goviz.checked',
} as const

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export type PrefKey = (typeof KEYS)[keyof typeof KEYS]

export function detectLang(navLang: string | undefined): Lang {
  return navLang && navLang.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

export function loadPrefs(storage: StorageLike | null, navLang?: string): Prefs {
  const get = (k: string): string | null => {
    try {
      return storage ? storage.getItem(k) : null
    } catch {
      return null
    }
  }
  const bool = (k: string) => get(k) === 'true'
  const lang = get(KEYS.lang)
  const theme = get(KEYS.theme)
  const guide = get(KEYS.guide)
  const picture = get(KEYS.picture)
  const checked = get(KEYS.checked) ?? ''
  return {
    lang: lang === 'en' || lang === 'ko' ? lang : detectLang(navLang),
    theme: theme === 'light' ? 'light' : 'dark',
    guide: guide === 'callouts' || guide === 'inline' ? guide : 'tour',
    picture: VIEWS.find((v) => v === picture) ?? VIEWS[0],
    loop: bool(KEYS.loop),
    pace: get(KEYS.pace) === 'time' ? 'time' : 'event',
    cb: bool(KEYS.cb),
    sys: bool(KEYS.sys),
    onboarded: bool(KEYS.onboarded),
    checked: Number.isNaN(Date.parse(checked)) ? '' : checked,
  }
}

// Best-effort persist.
export function savePref(storage: StorageLike | null, key: PrefKey, value: string | boolean): void {
  try {
    storage?.setItem(key, String(value))
  } catch {
    // storage unavailable (private mode etc.) — prefs just won't survive restarts
  }
}
