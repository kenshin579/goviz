import type { Goroutine, TraceSummary } from './types'

// runView cuts a trace down to one of its runs: the goroutines of that run, while it
// lasted. Everything that is drawn comes from here. With showSystem the goroutines that
// are in no run, those of the runtime and of libraries, are there too.
export function runView(sum: TraceSummary, index: number, showSystem = false): TraceSummary {
  const run = sum.runs?.[index]
  if (!run) return sum
  const { start, end } = run
  const byId = new Map(sum.goroutines.map((g) => [g.id, g]))
  const shown = run.goroutines.flatMap((id) => byId.get(id) ?? [])
  if (showSystem) {
    const inRuns = new Set((sum.runs ?? []).flatMap((r) => r.goroutines))
    shown.push(...sum.goroutines.filter((g) => !inRuns.has(g.id) && g.intervals.some((iv) => iv.start < end && iv.end > start)))
  }
  const ids = new Set(shown.map((g) => g.id))
  const during = (time: number) => time >= start && time <= end
  const cut = <T extends { start: number; end: number }>(spans: T[]): T[] =>
    spans
      .filter((s) => s.start < end && s.end > start)
      .map((s) => (s.start >= start && s.end <= end ? s : { ...s, start: Math.max(s.start, start), end: Math.min(s.end, end) }))

  const goroutines: Goroutine[] = shown.map((g) => ({
    ...g,
    endedAt: g.endedAt > end ? 0 : g.endedAt, // it was still there when the run was over
    intervals: cut(g.intervals),
    regions: cut(g.regions ?? []),
  }))
  const logs = (sum.logs ?? []).filter((l) => ids.has(l.goId) && during(l.time))

  // A task does not say who works on it. With several runs, take the ones that show up in
  // this one, and what those are part of.
  let tasks = sum.tasks ?? []
  if ((sum.runs ?? []).length > 1) {
    const parents = new Map(tasks.map((t) => [t.id, t.parent]))
    const used = new Set<number>()
    for (let id of [...goroutines.flatMap((g) => g.regions ?? []), ...logs].map((x) => x.task ?? 0)) {
      while (id && !used.has(id)) {
        used.add(id)
        id = parents.get(id) ?? 0
      }
    }
    tasks = tasks.filter((t) => used.has(t.id))
  }

  return {
    ...sum,
    startTime: start,
    endTime: end,
    goroutines,
    edges: sum.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && during(e.time)),
    events: (sum.events ?? []).filter((e) => ids.has(e.goId) && during(e.time)),
    logs,
    tasks: cut(tasks),
  }
}
