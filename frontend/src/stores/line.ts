import { derived, readable, type Readable } from 'svelte/store'
import { approach, lineAt } from '../lib/axis'
import type { Pace } from '../lib/playback'
import type { Track } from '../lib/steps'
import { prefs } from './prefs'
import { traceStore, type TraceStore } from './trace'

const FAR = 12 // steps. Further than that it jumps

// createLine is where the line for "now" is on the axis (lib/axis.ts) right now. When it has
// not far to go it moves there, but in another picture it starts where it belongs.
export function createLine(store: Pick<TraceStore, 'track' | 'position' | 'playing'>, pace: Readable<Pace>, calm: boolean): Readable<number> {
  const smooth = !calm && typeof requestAnimationFrame !== 'undefined'
  return readable(0, (set) => {
    let line = 0
    let target = 0
    let raf = 0
    let ticked = 0
    let drawn: { track: Track | null; pace: Pace } | null = null
    function frame(now: number) {
      line = approach(line, target, ticked ? now - ticked : 16)
      ticked = line === target ? 0 : now
      raf = line === target ? 0 : requestAnimationFrame(frame)
      set(line)
    }
    const stop = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = ticked = 0
    }
    const all = derived([store.track, store.position, store.playing, pace], (v) => v)
    const leave = all.subscribe(([track, position, playing, by]) => {
      target = track ? lineAt(track, position, by) : 0
      const other = drawn?.track !== track || drawn?.pace !== by
      drawn = { track, pace: by }
      if (other || !smooth || (playing && by === 'time') || Math.abs(target - line) > FAR) {
        stop()
        set((line = target))
      } else if (line !== target && !raf) raf = requestAnimationFrame(frame)
    })
    return () => {
      stop()
      leave()
    }
  })
}

export const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

export const line = createLine(traceStore, prefs.pace, calm)
