import { IN_ORDER, type Counts } from './crowd'
import { duration, type IntervalState } from './format'
import type { Mark } from './sequence'
import type { EdgeCategory, Log, ObjectKind, TraceEvent, TraceObject } from './types'

// The slice of the i18n Dict that tooltips need (structural — pass the whole Dict).
export interface TooltipCopy {
  states: Record<IntervalState, string>
  notAlive: string
  cats: Record<EdgeCategory, string>
  inferred: string
  objects: Record<ObjectKind, (name: string) => string>
}

// intervalTooltip describes what a goroutine does for some time. The block reason is
// only meaningful (and shown) for blocked intervals that carry one; reasons are
// raw runtime strings ("chan receive") and are intentionally not translated. object is
// what it waits for, null when unknown.
export function intervalTooltip(
  label: string,
  state: IntervalState,
  blockReason: string,
  object: TraceObject | null,
  L: TooltipCopy,
): string {
  const detail = [L.states[state]]
  if (state === 'blocked' && blockReason) detail.push(blockReason)
  if (state === 'blocked' && object) detail.push(L.objects[object.kind](object.name))
  return `${label}\n${detail.join(' · ')}`
}

// spanTooltip describes what a goroutine did for some time in the sequence view: how long,
// and on which processor or for what it waited.
export function spanTooltip(
  label: string,
  span: { state: IntervalState; event?: TraceEvent },
  object: TraceObject | null,
  ns: number,
  L: TooltipCopy,
): string {
  const proc = span.state === 'running' && span.event?.proc !== undefined && span.event.proc >= 0 ? ` (P${span.event.proc})` : ''
  return `${intervalTooltip(label, span.state, span.event?.reason ?? '', object, L)}${proc} · ${duration(ns)}`
}

// crowdTooltip describes several goroutines that share a lane by how many are in which state.
export function crowdTooltip(label: string, counts: Counts, L: TooltipCopy): string {
  const parts = IN_ORDER.filter((s) => counts[s]).map((s) => `${L.states[s]} ${counts[s].toLocaleString('en-US')}`)
  return `${label}\n${parts.join(' · ') || L.notAlive}`
}

// markTooltip describes a wait, a start or a wake-up by who had to do with it. object is what
// it went through, null when unknown.
export function markTooltip(
  e: TraceEvent,
  m: Mark,
  object: TraceObject | null,
  nameOf: (goId: number) => string,
  L: TooltipCopy & { started: string },
): string {
  const [by, own] = [e.by ? nameOf(e.by) : '', nameOf(e.goId)]
  if (m.kind === 'wait') return intervalTooltip(own, 'blocked', e.reason ?? '', object, L)
  if (m.kind === 'start') return by ? `${by} → ${own}\n${L.started}` : own
  const [from, to] = m.woken === m.from ? [own, by] : [by, own]
  // Neither what it went through nor its category is in the trace itself.
  return `${from} → ${to}`.trimStart() + `\n${object ? L.objects[object.kind](object.name) : L.cats[m.category]} (${L.inferred})`
}

// stretchTooltip describes a task or a region: how long it took, and which task it is for.
// unnamed is what to call one without a name.
export function stretchTooltip(name: string, ns: number, unnamed: string, task = ''): string {
  return `${name || unnamed}\n${task && `${task} · `}${duration(ns)}`
}

const LOGS = 3
const LONG = 80 // characters

// logTooltip says what was logged, each on a line of its own. Of many it is the first few.
export function logTooltip(logs: Pick<Log, 'category' | 'message'>[]): string {
  const lines = logs.slice(0, LOGS).map((l) => {
    const line = [l.category, l.message].filter(Boolean).join(': ').replace(/\s+/g, ' ')
    return line.length > LONG ? `${line.slice(0, LONG)}…` : line
  })
  if (logs.length > LOGS) lines.push(`+${(logs.length - LOGS).toLocaleString('en-US')}`)
  return lines.join('\n')
}
