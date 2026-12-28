import { IN_ORDER, type Counts } from './crowd'
import { duration, type IntervalState } from './format'
import type { Mark } from './sequence'
import type { EdgeCategory, ObjectKind, TraceEvent, TraceObject } from './types'

// The slice of the i18n Dict that tooltips need (structural — pass the whole Dict).
export interface TooltipCopy {
  states: Record<IntervalState, string>
  notAlive: string
  cats: Record<EdgeCategory, string>
  inferred: string
  objects: Record<ObjectKind, (name: string) => string>
}

// intervalTooltip describes a hovered timeline interval. The block reason is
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

// nodeTooltip describes a hovered graph node at the current playhead time.
export function nodeTooltip(label: string, state: IntervalState | null, L: TooltipCopy): string {
  return `${label}\n${state ? L.states[state] : L.notAlive}`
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
  return edgeTooltip(m.category, object ? [object] : [], from, to, L).replace(/^ → /, '→ ')
}

// How many objects an edge tooltip names before it just says there are more.
const MAX_OBJECTS = 3

// edgeTooltip describes a hovered causal edge by the objects it goes through, or by its
// category when none is known. Neither is in the trace itself: objects come from the
// source code around the wake-ups. So every relation is labelled inferred.
export function edgeTooltip(
  category: EdgeCategory,
  objects: TraceObject[],
  fromLabel: string,
  toLabel: string,
  L: TooltipCopy,
): string {
  const names = objects.slice(0, MAX_OBJECTS).map((o) => L.objects[o.kind](o.name))
  if (objects.length > MAX_OBJECTS) names.push('…')
  return `${fromLabel} → ${toLabel}\n${names.join(', ') || L.cats[category]} (${L.inferred})`
}

// regionTooltip shows a hovered region's name and its duration (ms, 3 decimals).
export function regionTooltip(name: string, start: number, end: number): string {
  return `${name}\n${((end - start) / 1e6).toFixed(3)} ms`
}

// logTooltip shows a hovered log's category and message on two lines.
export function logTooltip(category: string, message: string): string {
  return `${category}\n${message}`
}

// taskTooltip shows a hovered task's name and its duration (ms, 3 decimals).
export function taskTooltip(name: string, start: number, end: number): string {
  return `${name}\n${((end - start) / 1e6).toFixed(3)} ms`
}
