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

export type IntervalState = 'running' | 'runnable' | 'blocked'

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

// clock is the time of the day, as in 09:05.
export function clock(d: Date): string {
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
}
