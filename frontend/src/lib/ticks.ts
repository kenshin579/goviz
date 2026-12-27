import type { Pace } from './playback'
import { positionAt, timeAt, type Track } from './steps'
import type { EdgeCategory, TraceEvent, TraceObject } from './types'

// The slider of the transport bar goes from 0 to 1. What that means depends on the pace.

export function fractionOf(t: Track, position: number, pace: Pace): number {
  if (pace === 'event') return position / t.steps.length
  const start = t.steps[0].time
  return t.end > start ? (timeAt(t, position) - start) / (t.end - start) : 0
}

// positionOf is the inverse. By event it only stops at events.
export function positionOf(t: Track, fraction: number, pace: Pace): number {
  if (pace === 'event') return Math.round(fraction * t.steps.length)
  const start = t.steps[0].time
  return positionAt(t, start + fraction * (t.end - start))
}

export type Tick = EdgeCategory | 'rest'

// How many places there are for ticks, about one every 1.5 pixels. A long trace has more
// events than that.
const PLACES = 500

// ticks says where on the slider the events are, wake-ups by what they went through. Of
// several at one place, the kind that is there most often stands for all.
export function ticks(t: Track, objects: TraceObject[], pace: Pace): Record<Tick, number[]> {
  const places = new Map<number, Record<Tick, number>>()
  t.steps.forEach((s, k) => {
    if (!s.event) return
    const place = Math.round(fractionOf(t, k, pace) * PLACES)
    if (!places.has(place)) places.set(place, { rest: 0, channel: 0, mutex: 0, other: 0 })
    places.get(place)![tickOf(s.event, objects)]++
  })
  const out: Record<Tick, number[]> = { rest: [], channel: [], mutex: [], other: [] }
  for (const [place, n] of places) {
    const most = Math.max(n.channel, n.mutex, n.other)
    const kind = !most ? 'rest' : n.channel === most ? 'channel' : n.mutex === most ? 'mutex' : 'other'
    out[kind].push(place / PLACES)
  }
  return out
}

function tickOf(e: TraceEvent, objects: TraceObject[]): Tick {
  if (e.kind !== 'wake') return 'rest'
  const kind = e.object ? objects[e.object]?.kind : undefined
  if (kind === 'channel' || (!kind && (e.op === 'send' || e.op === 'receive'))) return 'channel'
  return kind === 'mutex' ? 'mutex' : 'other'
}
