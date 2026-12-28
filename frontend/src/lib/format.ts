// Pure display helpers shared by the layout and the canvas renderer.

// goroutineLabel is what to call a goroutine: "worker 2", or its ID when the trace says
// nothing about it.
export function goroutineLabel(g: { id: number; name: string; label?: string; nth?: number }): string {
  const name = g.label || g.name
  if (!name) return `g${g.id}`
  return g.nth ? `${name} ${g.nth}` : name
}

// labelParts is the same in two parts: the name, which others can have too, and the number.
export function labelParts(g: Parameters<typeof goroutineLabel>[0]): [name: string, number: string] {
  return [goroutineLabel({ ...g, nth: undefined }), (g.label || g.name) && g.nth ? String(g.nth) : '']
}

// times writes how many there are of one name: ×12, ×1,500.
export const times = (n: number) => `×${n.toLocaleString('en-US')}`

// duration writes nanoseconds the way they are easiest to compare: 1,539µs, 12.4ms, 830ms.
export function duration(ns: number): string {
  const [value, unit] = ns < 1e7 ? [ns / 1e3, 'µs'] : [ns / 1e6, 'ms']
  const digits = value > 0 && value < (unit === 'µs' ? 10 : 100) ? 1 : 0
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + unit
}

// effectiveEnd resolves the 0 "never ended" sentinel to the trace end time.
export function effectiveEnd(g: { endedAt: number }, traceEnd: number): number {
  return g.endedAt === 0 ? traceEnd : g.endedAt
}

export type IntervalState = 'running' | 'runnable' | 'blocked'

import type { EdgeCategory } from './types'
import { makePalette } from './palette'

// Default palette (dark theme, standard colors). Theme-aware rendering paths
// get a live palette from stores/prefs.ts instead; these exports remain as the
// single fallback so pure layout code and tests need no theme plumbing.
const DEFAULT_PALETTE = makePalette('dark', false)

// stateColor returns a fill for a known state, or a neutral gray for anything
// unexpected (defensive against future trace states).
export function stateColor(state: IntervalState): string {
  return DEFAULT_PALETTE.state[state] ?? '#5b6270'
}

export const DIM_COLOR = DEFAULT_PALETTE.dim // node not alive / inactive edge
export const EDGE_ACTIVE_COLOR = DEFAULT_PALETTE.category.channel // edge firing near the playhead

// Per-category edge/comet colors. These encode the inferred synchronization
// kind, NOT a transferred value (the trace has no channel identity).
// Copied so consumers can't mutate the shared palette object.
export const CATEGORY_COLORS: Record<EdgeCategory, string> = { ...DEFAULT_PALETTE.category }

export function categoryColor(category: EdgeCategory): string {
  return CATEGORY_COLORS[category] ?? CATEGORY_COLORS.channel
}

// Distinct task colors, indexed by task id (stable across redraws).
const TASK_PALETTE = ['#7a6bb0', '#5b8def', '#3a8a63', '#c08457', '#b05a8a', '#4aa3a3']

export function taskColor(id: number): string {
  return TASK_PALETTE[id % TASK_PALETTE.length]
}

// labelsOf is the label of every goroutine of a trace by ID.
export function labelsOf(goroutines: { id: number; name: string; label?: string; nth?: number }[]): Map<number, string> {
  return new Map(goroutines.map((g) => [g.id, goroutineLabel(g)]))
}

// cutText shortens a text until it fits. end stays: it is what tells the text from others.
export function cutText(text: string, end: string, fits: (text: string) => boolean): string {
  if (fits(text + end)) return text + end
  while (text.length > 1 && !fits(`${text}…${end}`)) text = text.slice(0, -1)
  return `${text}…${end}`
}
