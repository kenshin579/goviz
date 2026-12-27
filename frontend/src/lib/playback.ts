import { positionAt, timeAt, type Track } from './steps'

// Pace is what playback goes by. With "event" every event takes equally long, so that a
// microsecond with much in it can be followed. With "time" the clock runs evenly.
export type Pace = 'event' | 'time'

export const EVENT_MS = 800 // for one event, at 1x
export const TIME_MS = 15000 // for a whole run, at 1x

export interface Advance {
  position: number
  atEnd: boolean
}

// advance moves a position on by dtMs of real time. At the end it stops, or with loop
// goes on from the start.
export function advance(t: Track, position: number, dtMs: number, speed: number, pace: Pace, loop = false): Advance {
  const end = t.steps.length
  let next: number
  if (pace === 'event') {
    next = position + (dtMs / EVENT_MS) * speed
  } else {
    const span = t.end - t.steps[0].time
    const time = timeAt(t, position) + (dtMs / TIME_MS) * span * speed
    next = positionAt(t, time)
  }
  if (next < end) return { position: next, atEnd: false }
  return loop ? { position: 0, atEnd: false } : { position: end, atEnd: true }
}
