import type { Axis } from './axis'
import { joined } from './critical'
import type { IntervalState } from './format'
import type { Mark, Sequence } from './sequence'

// The 3D view. Every goroutine is a pillar, or several that share a lane of the sequence are.
// The pillars stand in a circle, and time runs down.
// Heights are from 0, the top, to 1, the bottom.

// Pillar is a lane of the sequence and the heights where it begins and ends.
export interface Pillar {
  lane: number
  from: number
  to: number
}

export function pillarsOf(seq: Sequence, height: Axis): Pillar[] {
  return [...seq.spans].sort(([a], [b]) => a - b).map(([lane, spans]) => {
    const [first, last] = [spans[0], spans[spans.length - 1]]
    return first ? { lane, from: height(first.from), to: height(last.to) } : { lane, from: 0, to: 1 }
  })
}

// piecesOf is when a goroutine was in a state, in pixels of a pillar that is tall pixels high.
export function piecesOf(seq: Sequence, lane: number, state: IntervalState, height: Axis, tall: number): [number, number][] {
  const spans = (seq.spans.get(lane) ?? []).filter((s) => s.state === state)
  return joined(spans.map((s) => [height(s.from) * tall, height(s.to) * tall]))
}

// Arrow goes from one pillar to another, by their place in the circle. Within one it goes from
// one of its goroutines to another.
export interface Arrow {
  from: number
  to: number
  height: number
  mark: Mark
}

// arrowsOf is the wake-ups and starts between two goroutines, from one step until before another.
export function arrowsOf(seq: Sequence, pillars: Pillar[], height: Axis, first = 0, end = seq.marks.length): Arrow[] {
  const places = new Map(pillars.map((p, i) => [p.lane, i]))
  return seq.marks.slice(first, end).flatMap((mark) => {
    if (mark?.from === undefined || mark.to === undefined) return []
    const [from, to] = [places.get(mark.from), places.get(mark.to)]
    if (mark.from === mark.to && !seq.crowds.has(mark.to)) return []
    return from === undefined || to === undefined ? [] : [{ from, to, height: height(mark.step), mark }]
  })
}

const MANY = 1500

// thinned is as many of the arrows as can be drawn in every frame. Of those that go the same
// way it leaves out the ones that are too close to another, so a rare one stays.
export function thinned(arrows: Arrow[], tall: number): Arrow[] {
  let some = arrows
  for (let gap = 1; gap === 1 || (some.length > MANY && gap < tall); gap *= 1.5) {
    const last = new Map<string, number>()
    some = some.filter(({ from, to, height, mark }) => {
      const way = `${from} ${to} ${mark.kind} ${mark.category} ${mark.via}`
      if ((height - (last.get(way) ?? -Infinity)) * tall < gap) return false
      last.set(way, height)
      return true
    })
  }
  const each = Math.ceil(some.length / MANY)
  return some.filter((_, i) => i % each === 0)
}

const FEW = 120

// strengthOf is how strong arrows are drawn when there are so many. Thousands of them would be
// a wall in front of the pillars. From 0.2 to 1, for few of them.
export const strengthOf = (arrows: number) => Math.max(0.2, Math.min(1, Math.sqrt(FEW / Math.max(1, arrows))))

// Camera is from where one looks, in degrees: turned around the circle, and tilted from the
// side (0) to the top (90).
export interface Camera {
  turn: number
  tilt: number
}

export const START: Camera = { turn: 0, tilt: 24 }
const TILTS = [8, 80]
const PER_PIXEL = 0.3 // degrees
const PER_MS = 0.008

const round = (degrees: number) => ((degrees % 360) + 360) % 360

// dragged is the camera after the front of the picture was pulled by some pixels.
export function dragged(c: Camera, dx: number, dy: number): Camera {
  return { turn: round(c.turn - dx * PER_PIXEL), tilt: Math.min(TILTS[1], Math.max(TILTS[0], c.tilt + dy * PER_PIXEL)) }
}

// drifted is the camera after it went around by itself for some time.
export const drifted = (c: Camera, ms: number): Camera => ({ ...c, turn: round(c.turn + ms * PER_MS) })

export interface Room {
  width: number
  height: number
}

const BESIDE = 84 // pixels, for the names and for the words at the left
const ABOVE = 40 // for the names
const BELOW = 24
const HIGH = 1.15 // at least so much higher than half its depth
const HIGHEST = 2.25
const OVAL = 1.6 // how much wider than deep, where there is room

const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180)
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180)

// shape is how the picture fits. It has the same shape however one looks at it, but from the
// top it has to be smaller.
function shape(room: Room, tilt: number): { wide: number; deep: number; tall: number; free: number } {
  const across = Math.max(30, room.width / 2 - BESIDE)
  const high = Math.max(60, room.height - ABOVE - BELOW)
  const ratio = Math.min(HIGHEST, Math.max(HIGH, (high / across - 2 * sin(START.tilt)) / cos(START.tilt)))
  const whole = 2 * sin(tilt) + ratio * cos(tilt)
  const deep = Math.min(across, high / whole)
  return { wide: Math.min(across, deep * OVAL), deep, tall: deep * ratio * cos(tilt), free: high - deep * whole }
}

// tallOf is about how high the pillars are in pixels, whatever the camera.
export const tallOf = (room: Room) => shape(room, START.tilt).tall

// Scene says where things are for a camera. It has no vanishing point, so all pillars are
// upright and equally high.
export interface Scene {
  wide: number // half of what the circle looks like
  flat: number // and from the front to the back
  tall: number
  middle: (height: number) => [x: number, y: number]
  at: (place: number, height: number) => [x: number, y: number]
  near: (place: number) => number // from 0, in the back, to 1
}

export function sceneOf(pillars: number, room: Room, camera: Camera): Scene {
  const { wide, deep, tall, free } = shape(room, camera.tilt)
  const flat = deep * sin(camera.tilt)
  const middle = (height: number): [number, number] => [room.width / 2, ABOVE + free / 2 + flat + height * tall]
  // A quarter of the way to the next, so that no two of them stand behind each other at first.
  const angle = (place: number) => ((place + 0.25) / pillars) * 360 + camera.turn
  return {
    wide,
    flat,
    tall,
    middle,
    at: (place, height) => {
      const [x, y] = middle(height)
      return [x + wide * cos(angle(place)), y + flat * sin(angle(place))]
    },
    near: (place) => (sin(angle(place)) + 1) / 2,
  }
}

const WITHIN = 26 // pixels

// endsOf is where an arrow begins and ends. Within one pillar it comes from the inside of the
// circle, where all arrows are.
export function endsOf(a: { from: number; to: number; height: number }, scene: Scene): [[x: number, y: number], [x: number, y: number]] {
  const end = scene.at(a.to, a.height)
  if (a.from !== a.to) return [scene.at(a.from, a.height), end]
  const [x, y] = scene.middle(a.height)
  const share = WITHIN / Math.max(WITHIN, Math.hypot(x - end[0], y - end[1]))
  return [[end[0] + (x - end[0]) * share, end[1] + (y - end[1]) * share], end]
}

const NEAR = 8 // pixels

// pillarUnder is which pillar is at a point, or -1. Of several it is the one in front.
export function pillarUnder(pillars: Pillar[], scene: Scene, x: number, y: number): number {
  let best = -1
  let distance = Infinity
  pillars.forEach((p, i) => {
    const [at, top] = scene.at(i, p.from)
    const bottom = scene.at(i, p.to)[1]
    if (Math.abs(at - x) > NEAR || y < top - NEAR || y > bottom + NEAR) return
    const d = Math.max(4, Math.abs(at - x)) - scene.near(i)
    if (d < distance) [best, distance] = [i, d]
  })
  return best
}

// arrowUnder is the arrow at a point, or null. One that has not happened yet, after step, is
// hard to see, so any other goes first.
export function arrowUnder(arrows: Arrow[], scene: Scene, step: number, x: number, y: number): Arrow | null {
  let best: Arrow | null = null
  let distance = Infinity
  for (const a of arrows) {
    const later = a.mark.step > step ? NEAR : 0
    const d = away(...endsOf(a, scene), x, y)
    if (d <= NEAR && d + later < distance) [best, distance] = [a, d + later]
  }
  return best
}

// away is how far a point is from a line between two others.
function away([ax, ay]: [number, number], [bx, by]: [number, number], x: number, y: number): number {
  const [dx, dy] = [bx - ax, by - ay]
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(ax + t * dx - x, ay + t * dy - y)
}

// apart is which words can be there without being on top of others. What comes first goes
// first. x is their middle.
export function apart(words: { x: number; y: number; wide: number }[], high: number): boolean[] {
  const there: typeof words = []
  return words.map((w) => {
    const free = there.every((o) => Math.abs(o.y - w.y) >= high || Math.abs(o.x - w.x) >= (o.wide + w.wide) / 2)
    if (free) there.push(w)
    return free
  })
}
