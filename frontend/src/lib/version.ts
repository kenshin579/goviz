// What the app says about its own version. Pure: components/VersionButton.svelte shows it.
import type { Dict } from './i18n'

export interface Check {
  asking: boolean
  failed: boolean // the last time
  latest: string // the release that is newer, '' if there is none
  checked: string // when GitHub last answered, as an ISO time, '' for never
}

// verdict says what came out of looking for a new version, and when that was.
export function verdict(dict: Dict, check: Check, now: Date): string {
  if (check.asking) return dict.checking
  const what = check.failed ? dict.notChecked : check.latest ? dict.update(check.latest) : dict.upToDate
  if (!check.checked) return what
  const then = new Date(check.checked)
  const when = dict.when(then, daysAgo(then, now))
  return `${what} · ${check.failed ? dict.lastChecked(when) : dict.checked(when)}`
}

// daysAgo counts midnights, so what was at 23:59 is a day ago two minutes later.
export function daysAgo(then: Date, now: Date): number {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  // Not every day has 24 hours.
  return Math.round((midnight(now) - midnight(then)) / 86_400_000)
}
