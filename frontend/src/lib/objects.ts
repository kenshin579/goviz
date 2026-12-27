import type { EdgeCategory, TraceEvent, TraceObject, TraceSummary } from './types'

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
// goroutines in to, in the order they first did. Objects with the same name and no
// number may be one, so they are listed once.
export function wokenThrough(sum: TraceSummary, from: number[], to: number[]): TraceObject[] {
  const wakers = new Set(from)
  const woken = new Set(to)
  const seen = new Map<string, TraceObject>()
  for (const e of sum.events ?? []) {
    if (e.kind !== 'wake' || !e.object || !e.by || !wakers.has(e.by) || !woken.has(e.goId)) continue
    const o = sum.objects?.[e.object]
    if (o && !seen.has(`${o.kind} ${o.name}`)) seen.set(`${o.kind} ${o.name}`, o)
  }
  return [...seen.values()]
}

// categoryOf sorts a wait or a wake-up by what it is about, for its color. What was done
// tells it too when the object is not known.
export function categoryOf(e: TraceEvent, objects: TraceObject[]): EdgeCategory {
  const kind = e.object ? objects[e.object]?.kind : undefined
  if (kind) return kind === 'channel' || kind === 'mutex' ? kind : 'other'
  if (e.op === 'lock') return 'mutex'
  return [e.op, e.byOp].some((op) => op === 'send' || op === 'receive' || op === 'close') ? 'channel' : 'other'
}

// waitKind is what a goroutine waits to do, or for other waits the runtime's word for it.
// A Cond waits for a signal, not for others to finish.
export function waitKind(e: TraceEvent): string {
  const reason = e.reason ?? ''
  if (e.op === 'wait' && reason.includes('Cond')) return 'signal'
  return e.op ?? (reason.startsWith('GC') ? 'gc' : reason)
}
