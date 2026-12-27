import { goroutineLabel } from './format'
import type { Palette } from './palette'
import type { Goroutine } from './types'

// A color is an index in Palette.lines, or one of these.
export const FIRST = -1 // the goroutine a run began with
export const OTHER = -2 // no color is left, or it does not belong to the run
export const COLORS = 6 // more than that nobody tells apart

export interface LineColors {
  of: Map<number, number> // by ID of the goroutine
  legend: { color: number; name: string; count: number }[] // name is "" for all that share OTHER
}

// lineColors gives every goroutine of a run a color. When there are too many, those that do
// the same get the same one.
export function lineColors(run: Goroutine[]): LineColors {
  const [first, ...others] = run
  const of = new Map<number, number>()
  const legend: LineColors['legend'] = []
  if (!first) return { of, legend }
  of.set(first.id, FIRST)
  legend.push({ color: FIRST, name: goroutineLabel(first), count: 1 })

  const groups = new Map<string, Goroutine[]>()
  for (const g of others) {
    const key = others.length <= COLORS ? String(g.id) : goroutineLabel({ ...g, nth: undefined })
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(g)
  }
  let left = 0
  for (const [name, group] of groups) {
    const color = legend.length <= COLORS ? legend.length - 1 : OTHER
    for (const g of group) of.set(g.id, color)
    if (color === OTHER) left += group.length
    else legend.push({ color, name: group.length > 1 ? name : goroutineLabel(group[0]), count: group.length })
  }
  if (left) legend.push({ color: OTHER, name: '', count: left })
  return { of, legend }
}

// paintOf is what to draw a color with.
export function paintOf(color: number | undefined, P: Pick<Palette, 'lines' | 'ring' | 'muted'>): string {
  return color === FIRST ? P.ring : (P.lines[color ?? OTHER] ?? P.muted)
}
