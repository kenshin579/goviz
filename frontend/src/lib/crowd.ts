import type { Axis } from './axis'
import type { IntervalState } from './format'
import type { Span } from './sequence'

export type Counts = Record<IntervalState, number>

export const IN_ORDER: IntervalState[] = ['running', 'runnable', 'blocked']

// Crowd is how many of several goroutines are in which state. Between two positions on the
// track nothing changes.
export interface Crowd {
  at: number[] // positions
  counts: Counts[] // from there until the next one
  most: number // that were there at once
}

// crowdOf counts goroutines that share a lane, by what each of them does.
export function crowdOf(members: Span[][]): Crowd {
  const changes = new Map<number, Counts>()
  const change = (at: number, state: IntervalState, by: 1 | -1) => {
    let c = changes.get(at)
    if (!c) changes.set(at, (c = { running: 0, runnable: 0, blocked: 0 }))
    c[state] += by
  }
  for (const spans of members) {
    for (const { from, to, state } of spans) {
      change(from, state, 1)
      change(to, state, -1)
    }
  }
  const at = [...changes.keys()].sort((a, b) => a - b)
  const now: Counts = { running: 0, runnable: 0, blocked: 0 }
  let most = 0
  const counts = at.map((p) => {
    const c = changes.get(p)!
    now.running += c.running
    now.runnable += c.runnable
    now.blocked += c.blocked
    most = Math.max(most, now.running + now.runnable + now.blocked)
    return { ...now }
  })
  return { at, counts, most }
}

// busiest is what those do that do the most: they run when one of them does, and wait when
// nobody can go on.
export function busiest(c: Crowd): Span[] {
  const spans: Span[] = []
  c.at.forEach((from, i) => {
    const { running, runnable, blocked } = c.counts[i]
    const state = running ? 'running' : runnable ? 'runnable' : blocked ? 'blocked' : null
    if (!state) return
    const last = spans[spans.length - 1]
    const to = c.at[i + 1]
    if (last?.state === state && last.to === from) last.to = to
    else spans.push({ state, from, to })
  })
  return spans
}

// indexAt is which of the counts hold at a place on the axis, or -1 before the first.
function indexAt(c: Crowd, along: number, axis: Axis): number {
  let lo = 0
  let hi = c.at.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (axis(c.at[mid]) <= along) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

// countsAt is how many are in which state at a place on the axis. Who is there until end, where
// the recording stops, is still there then.
export function countsAt(c: Crowd, along: number, axis: Axis, end = Infinity): Counts {
  const i = indexAt(c, along, axis)
  return c.counts[c.at[i] >= end ? i - 1 : i] ?? { running: 0, runnable: 0, blocked: 0 }
}

// Shares is how much of the crowd can not run, as parts of the most that were there at once:
// first those that wait for a processor, then all that wait.
export type Shares = [ready: number, all: number]

// riverOf is the shares in n pieces of the axis that are equally long. In each it is the
// average, so that a moment does not look longer than it is.
export function riverOf(c: Crowd, axis: Axis, from: number, to: number, n: number): Shares[] {
  const long = (to - from) / n
  const river = Array.from({ length: n }, (): Shares => [0, 0])
  for (let i = Math.max(0, indexAt(c, from, axis)); i < c.at.length - 1; i++) {
    const [start, end] = [Math.max(from, axis(c.at[i])), axis(c.at[i + 1])]
    if (start >= to) break
    const { runnable, blocked } = c.counts[i]
    if (end <= start || !(runnable + blocked)) continue
    for (let k = Math.floor((start - from) / long); k < n && from + k * long < end; k++) {
      const part = (Math.min(end, from + (k + 1) * long) - Math.max(start, from + k * long)) / long / c.most
      river[k][0] += part * runnable
      river[k][1] += part * (runnable + blocked)
    }
  }
  return river
}
