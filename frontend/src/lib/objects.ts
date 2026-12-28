import type { EdgeCategory, TraceEvent, TraceObject } from './types'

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
