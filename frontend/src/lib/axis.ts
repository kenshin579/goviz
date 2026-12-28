import type { Pace } from './playback'
import { positionAt, stepAt, timeAt, type Track } from './steps'

// The sequence and the metro map both put the track on an axis: down, or to the right.

// Axis is how far along a position is. By event every step is 1 from the next. By time the
// whole run is just as long, but the steps are where they happened.
export type Axis = (position: number) => number

const timeSpan = (track: Track) => track.end - track.steps[0].time

export function axisOf(track: Track, pace: Pace): Axis {
  if (pace === 'event' || timeSpan(track) <= 0) return (p) => p
  return (p) => alongAt(track, timeAt(track, p))
}

// alongAt is where a time is on the axis, when that goes by time.
export const alongAt = (track: Track, time: number) => ((time - track.steps[0].time) / (timeSpan(track) || 1)) * track.steps.length

// positionOn is the inverse. By event it only stops at events.
export function positionOn(track: Track, pace: Pace, along: number): number {
  const count = track.steps.length
  const at = Math.min(count, Math.max(0, along))
  const span = timeSpan(track)
  return pace === 'event' || span <= 0 ? Math.floor(at) : positionAt(track, track.steps[0].time + (at / count) * span)
}

// lineAt is where the line for "now" is: halfway from the current step to the next, or at the
// current time.
export function lineAt(track: Track, position: number, pace: Pace): number {
  if (position >= track.steps.length) return track.steps.length
  return pace === 'event' ? stepAt(track, position) + 0.5 : axisOf(track, pace)(position)
}

const SETTLE_MS = 60 // for about two thirds of the way

// approach moves the line on towards where it belongs, by dtMs of real time.
export function approach(line: number, target: number, dtMs: number): number {
  const next = target + (line - target) * Math.exp(-dtMs / SETTLE_MS)
  return Math.abs(target - next) < 0.01 ? target : next
}

// stepsWithin is which steps are from a to b on the axis: from the first one until before the
// second one.
export function stepsWithin(count: number, axis: Axis, a: number, b: number): [number, number] {
  const firstFrom = (along: number) => {
    let lo = 0
    let hi = count
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (axis(mid) < along) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return [firstFrom(a), Math.max(firstFrom(a), firstFrom(b))]
}
