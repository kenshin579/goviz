import type { TraceObject, TraceSummary } from './types'

// waitedFor returns what goroutine goId waits for in the blocked interval that starts
// at time start, or null when that is not known.
export function waitedFor(sum: TraceSummary, goId: number, start: number): TraceObject | null {
  let object = 0
  for (const e of sum.events ?? []) {
    if (e.time > start) break
    // A goroutine from before the trace has its event at the very start of it, a little
    // before its first interval.
    if (e.goId === goId && (e.kind === 'block' || e.kind === 'existing')) object = e.object ?? 0
  }
  return object ? (sum.objects?.[object] ?? null) : null
}

// wokenThrough lists the different objects through which goroutines in from woke
// goroutines in to, in the order they first did.
export function wokenThrough(sum: TraceSummary, from: number[], to: number[]): TraceObject[] {
  const wakers = new Set(from)
  const woken = new Set(to)
  const seen = new Set<number>()
  for (const e of sum.events ?? []) {
    if (e.kind === 'wake' && e.object && e.by && wakers.has(e.by) && woken.has(e.goId)) seen.add(e.object)
  }
  return [...seen].flatMap((i) => sum.objects?.[i] ?? [])
}
