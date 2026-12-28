import { firstNot, joined, type Critical } from './critical'
import type { Sequence } from './sequence'
import { timeAt, type Track } from './steps'
import type { Log, Region, Task, TraceSummary } from './types'

// A program can write into its own trace what it is doing, with the functions of runtime/trace:
// tasks, which several goroutines can work on, and regions and logs of one goroutine. The
// critical path shows them, because there it is about what took so long.

export interface Annotations {
  regions: Map<number, Region[][]> // by lane, and then by how deep they are in others
  logs: Map<number, Log[]> // by lane
}

// annotate says which regions and logs are at which lane. In a lane that several goroutines
// share, they are those of the one that it is up to at that time.
export function annotate(view: TraceSummary, track: Track, seq: Sequence, c: Critical): Annotations {
  const all: Annotations = { regions: new Map(), logs: new Map() }
  const logsOf = new Map<number, Log[]>()
  for (const l of view.logs ?? []) {
    if (!logsOf.has(l.goId)) logsOf.set(l.goId, [])
    logsOf.get(l.goId)!.push(l)
  }
  const shared = new Map<number, Region[][]>() // of the goroutines in shared lanes, by ID
  for (const g of view.goroutines) {
    const lane = seq.goroutine.get(g.id)!
    const [regions, logs] = [byDepth(g.regions ?? []), logsOf.get(g.id)]
    if (seq.list[lane].count) shared.set(g.id, regions)
    else {
      if (regions.length) all.regions.set(lane, regions)
      if (logs) all.logs.set(lane, logs)
    }
  }
  for (const { goId, lane, from, to } of c.holds) {
    if (!shared.has(goId)) continue
    const [start, end] = [timeAt(track, from), timeAt(track, to)]
    shared.get(goId)!.forEach((row, depth) => {
      const within = row.slice(
        firstNot(row, (r) => r.end <= start),
        firstNot(row, (r) => r.start < end),
      )
      if (!within.length) return
      if (!all.regions.has(lane)) all.regions.set(lane, [])
      const rows = all.regions.get(lane)!
      while (rows.length <= depth) rows.push([])
      for (const r of within) rows[depth].push({ ...r, start: Math.max(r.start, start), end: Math.min(r.end, end) })
    })
    const logs = logsOf.get(goId) ?? []
    for (let i = firstNot(logs, (l) => l.time < start); i < logs.length && logs[i].time < end; i++) {
      if (!all.logs.has(lane)) all.logs.set(lane, [])
      all.logs.get(lane)!.push(logs[i])
    }
  }
  return all
}

function byDepth(regions: Region[]): Region[][] {
  const rows: Region[][] = []
  for (const r of regions) {
    while (rows.length <= r.depth) rows.push([])
    rows[r.depth].push(r)
  }
  return rows
}

// packTasks puts tasks into rows, each below the one it is a part of and where no other is at
// that time. left is how many there is no room for.
export function packTasks(tasks: Task[], most: number): { rows: Task[][]; left: number } {
  const rows: Task[][] = []
  const rowOf = new Map<number, number>()
  let left = 0
  for (const t of [...tasks].sort((a, b) => a.start - b.start || a.id - b.id)) {
    let i = (rowOf.get(t.parent) ?? -1) + 1
    while (i < rows.length && rows[i][rows[i].length - 1].end > t.start) i++
    rowOf.set(t.id, i)
    if (i >= most) left++
    else if (i < rows.length) rows[i].push(t)
    else rows.push([t])
  }
  return { rows, left }
}

type Stretch = { start: number; end: number; name: string }

// Strip is a row of tasks or regions in pixels.
export interface Strip<T> {
  pieces: [from: number, to: number][]
  begins: number[] // where a line has to tell one from the one before
  named: { item: T; x: number; room: number }[] // those that are wide enough for a name
}

const WIDE = 3
const NAMED = 30

export function stripOf<T extends Stretch>(row: T[], xAt: (time: number) => number): Strip<T> {
  const all = row.map((item): [number, number] => [xAt(item.start), xAt(item.end)])
  const wide = row.flatMap((item, i) => (all[i][1] - all[i][0] < WIDE ? [] : { item, x: all[i][0], room: all[i][1] - all[i][0] }))
  return { pieces: joined(all), begins: wide.map((w) => w.x), named: wide.filter((w) => w.item.name && w.room >= NAMED) }
}

// stretchAt is the task or region of a row at a time. One that is too short to point at counts
// from slack before it until slack after it.
export function stretchAt<T extends Stretch>(row: T[], time: number, slack: number): T | null {
  const away = (t: T) => Math.max(t.start - time, time - t.end, 0)
  let best: T | null = null
  for (const t of row) if (away(t) <= slack && (!best || away(t) < away(best) || (away(t) === away(best) && t.end - t.start < best.end - best.start))) best = t
  return best
}

const APART = 5 // pixels between the marks of two logs

// marksOf is where to draw something for the logs of a lane: not for each when many are close.
export function marksOf(logs: Log[], xAt: (time: number) => number): number[] {
  const marks: number[] = []
  for (const l of logs) {
    const x = xAt(l.time)
    if (!marks.length || x - marks[marks.length - 1] >= APART) marks.push(x)
  }
  return marks
}

// logsAt is which logs of a lane are at a time, or up to slack from it.
export const logsAt = (logs: Log[], time: number, slack: number): Log[] =>
  logs.slice(
    firstNot(logs, (l) => l.time < time - slack),
    firstNot(logs, (l) => l.time <= time + slack),
  )
