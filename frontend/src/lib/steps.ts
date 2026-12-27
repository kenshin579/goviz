import type { TraceEvent, TraceSummary } from './types'

// A step is an event to stop at. Numbers of sites are indexes in TraceSummary.sites, 0 is
// unknown.
export interface Step {
  time: number
  event?: TraceEvent // none for step 0, before anything happened
  site: number // the line its goroutine is at. When it runs, the line it goes on from
  bySite: number // the line that created or woke it
  begins: boolean // it runs for the first time
  forever: boolean // it waits and nothing ends that
  returned: boolean // the last function of a WaitGroup.Go ended. bySite is where it was started
}

// A goroutine waits at a line from one step until another.
export interface Wait {
  goId: number
  site: number
  from: number
  to: number
}

// Track is what playback goes along. A position on it is a number: 3 is at step 3, 3.5 is
// halfway to step 4, and steps.length is the end.
export interface Track {
  steps: Step[]
  end: number // time
  waits: Wait[]
  stuck: number[] // the goroutines that still wait at the end, also those from before the trace
}

// makeTrack makes a step of every event of a run, but not of the noise: the goroutine it
// began with being started, and system calls that were over before anyone noticed.
export function makeTrack(run: TraceSummary): Track {
  const events = run.events ?? []
  const root = run.goroutines[0]?.id
  const noise = new Set<TraceEvent>()
  const last = new Map<number, TraceEvent>() // by goroutine
  for (const e of events) {
    const before = last.get(e.goId)
    // One that lasts takes the processor away, and then the goroutine has to queue again.
    if (e.kind === 'run' && before?.kind === 'block' && before.reason === 'syscall') noise.add(before).add(e)
    if (e.kind === 'create' && e.goId === root) noise.add(e)
    last.set(e.goId, e)
  }

  const steps: Step[] = [{ time: run.startTime, site: 0, bySite: 0, begins: false, forever: false, returned: false }]
  const waits: Wait[] = []
  const waiting = new Map<number, Wait>()
  const at = new Map<number, number>() // the line a goroutine goes on from
  const startedAt = new Map<number, number>()
  const ran = new Set<number>()
  for (const e of events) {
    const site = e.site ?? 0
    if (e.kind === 'create') startedAt.set(e.goId, e.bySite ?? 0)
    if (e.kind === 'run') {
      const begins = startedAt.has(e.goId) && !ran.has(e.goId)
      ran.add(e.goId)
      if (!noise.has(e)) steps.push({ ...steps[0], time: e.time, event: e, site: at.get(e.goId) ?? 0, begins })
      continue
    }
    at.set(e.goId, site)
    if (noise.has(e)) continue
    if (e.kind !== 'existing') {
      steps.push({
        time: e.time,
        event: e,
        site,
        bySite: e.bySite ?? 0,
        begins: false,
        forever: e.kind === 'block' && last.get(e.goId) === e,
        returned: e.byOp === 'done' && !!e.bySite && startedAt.get(e.by ?? 0) === e.bySite,
      })
    }
    const k = steps.length - 1
    const wait = waiting.get(e.goId)
    if (wait) wait.to = k
    waiting.delete(e.goId)
    if (site && (e.kind === 'block' || (e.kind === 'existing' && e.state === 'blocked'))) {
      const w = { goId: e.goId, site, from: k, to: Infinity }
      waiting.set(e.goId, w)
      waits.push(w)
    }
  }
  const waitsStill = (e: TraceEvent) => e.kind === 'block' || (e.kind === 'existing' && e.state === 'blocked')
  return { steps, end: run.endTime, waits, stuck: [...last.values()].filter(waitsStill).map((e) => e.goId) }
}

const timeOf = (t: Track, k: number) => (k < t.steps.length ? t.steps[k].time : t.end)

// stepAt is the last step a position has passed.
export function stepAt(t: Track, position: number): number {
  return Math.min(t.steps.length - 1, Math.max(0, Math.floor(position)))
}

export function timeAt(t: Track, position: number): number {
  const k = stepAt(t, position)
  return timeOf(t, k) + (timeOf(t, k + 1) - timeOf(t, k)) * Math.min(1, Math.max(0, position - k))
}

// positionAt is the inverse of timeAt. Of several steps at one time it takes the last.
export function positionAt(t: Track, time: number): number {
  if (time >= t.end) return t.steps.length
  let lo = 0
  let hi = t.steps.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (t.steps[mid].time <= time) lo = mid
    else hi = mid - 1
  }
  const gap = timeOf(t, lo + 1) - timeOf(t, lo)
  return gap > 0 ? lo + Math.max(0, time - timeOf(t, lo)) / gap : lo
}
