import { describe, it, expect } from 'vitest'
import { axisOf } from './axis'
import {
  apart, arrowsOf, arrowUnder, dragged, drifted, endsOf, pillarsOf, pillarUnder, piecesOf, sceneOf, START, strengthOf, tallOf, thinned,
  type Arrow, type Camera, type Pillar,
} from './ring'
import { makeLanes } from './lanes'
import { makeSequence } from './sequence'
import { makeTrack } from './steps'
import { handoff, play } from './testTrace'
import type { TraceSummary } from './types'

function build(sum: TraceSummary, pace: 'event' | 'time' = 'event', closed: string[] = []) {
  const track = makeTrack(sum)
  const seq = makeSequence(sum, track, makeLanes(sum, track, new Set(closed)))
  const axis = axisOf(track, pace)
  const height = (p: number) => axis(p) / track.steps.length
  const pillars = pillarsOf(seq, height)
  const idAt = (place: number) => seq.list[pillars[place].lane].goId!
  const way = (a: Arrow) => `${idAt(a.from)} → ${idAt(a.to)} ${a.mark.kind} at ${a.mark.step}`
  return { seq, height, pillars, idAt, way }
}
const passed = build(handoff()) // 9 steps from 100 to 200 ns, lanes: send, ch, main
const all = (n: number): Pillar[] => Array.from({ length: n }, (_, lane) => ({ lane, from: 0, to: 1 }))

describe('pillarsOf', () => {
  it('has a pillar for every goroutine, in the order of the lanes', () => {
    expect(passed.pillars.map((p) => p.lane)).toEqual([0, 2]) // 1 is the channel
    expect(passed.pillars.map((_, i) => passed.idAt(i))).toEqual([2, 1])
  })

  it('knows where each one begins and ends', () => {
    expect(passed.pillars).toEqual([{ lane: 0, from: 2 / 9, to: 6 / 9 }, { lane: 2, from: 0, to: 8 / 9 }])
    const byTime = build(handoff(), 'time').pillars[0]
    expect(byTime.from).toBeCloseTo(0.1)
    expect(byTime.to).toBeCloseTo(0.5)
  })

  it('leaves room for one that did nothing', () => {
    const seq = { ...passed.seq, spans: new Map([[3, []], [1, []]]) }
    expect(pillarsOf(seq, passed.height)).toEqual([{ lane: 1, from: 0, to: 1 }, { lane: 3, from: 0, to: 1 }])
  })
})

describe('piecesOf', () => {
  it('says when a goroutine was in a state, in pixels', () => {
    expect(piecesOf(passed.seq, 2, 'running', passed.height, 90)).toEqual([[10, 30], [70, 80]])
    expect(piecesOf(passed.seq, 2, 'blocked', passed.height, 90)).toEqual([[30, 50]])
    expect(piecesOf(passed.seq, 1, 'blocked', passed.height, 90)).toEqual([])
    expect(piecesOf(passed.seq, 2, 'running', passed.height, 1)).toHaveLength(1) // too close to tell them apart
  })
})

describe('arrowsOf', () => {
  it('goes from who woke or started to the other one', () => {
    expect(arrowsOf(passed.seq, passed.pillars, passed.height).map(passed.way)).toEqual(['1 → 2 start at 2', '2 → 1 wake at 5'])
    expect(arrowsOf(passed.seq, passed.pillars, passed.height)[1].height).toBeCloseTo(5 / 9)
  })

  it('only takes the steps it is asked for', () => {
    expect(arrowsOf(passed.seq, passed.pillars, passed.height, 3).map(passed.way)).toEqual(['2 → 1 wake at 5'])
    expect(arrowsOf(passed.seq, passed.pillars, passed.height, 0, 5).map(passed.way)).toEqual(['1 → 2 start at 2'])
    expect(arrowsOf(passed.seq, passed.pillars, passed.height, 5, 6)).toHaveLength(1)
  })

  it('goes the way of the value, also when the sender was waiting', () => {
    const b = build(play(2, '1 run', '2 create 1', '1 block a send', '2 run', '1 wake 2 receive'))
    expect(arrowsOf(b.seq, b.pillars, b.height).map(b.way)).toEqual(['1 → 2 start at 2', '1 → 2 wake at 5'])
  })

  it('has none from nobody and none back to the same one', () => {
    const b = build(play(2, '1 run', '2 create 1', '1 block a receive', '2 run', '1 wake', '1 run', '1 block a receive', '1 wake 1'))
    expect(arrowsOf(b.seq, b.pillars, b.height).map(b.way)).toEqual(['1 → 2 start at 2'])
  })
})

describe('goroutines that share a pillar', () => {
  const pair = play(3, '1 run', '2 create 1', '3 create 1', '2 run', '2 block a receive', '3 run', '2 wake 3', '3 end', '2 run', '2 end')
  const b = build(pair, 'event', ['w'])

  it('are one pillar, from the first of them to the last', () => {
    expect(b.pillars).toHaveLength(2)
    expect(b.pillars[1]).toEqual({ lane: b.seq.goroutine.get(2), from: b.height(2), to: b.height(10) }) // the first step is where all of it begins
  })

  it('have an arrow when one wakes the other', () => {
    expect(arrowsOf(b.seq, b.pillars, b.height).map((a) => [a.from, a.to])).toEqual([[0, 1], [0, 1], [1, 1]])
  })

  it('have it come from inside of the circle', () => {
    const scene = sceneOf(8, { width: 900, height: 700 }, { turn: 0.4, tilt: 0.5 })
    for (const height of [0.2, 0.7]) {
      for (let i = 0; i < 8; i++) {
        const [[x, y], end] = endsOf({ from: i, to: i, height }, scene)
        const [cx, cy] = scene.middle(height)
        expect(end).toEqual(scene.at(i, height))
        expect(Math.hypot(x - end[0], y - end[1])).toBeCloseTo(26)
        expect(Math.hypot(x - cx, y - cy)).toBeCloseTo(Math.hypot(end[0] - cx, end[1] - cy) - 26)
      }
    }
    expect(endsOf({ from: 1, to: 5, height: 0.2 }, scene)).toEqual([scene.at(1, 0.2), scene.at(5, 0.2)])
    const arrow = arrowsOf(b.seq, b.pillars, b.height)[2]
    const [[x, y], end] = endsOf(arrow, scene)
    expect(arrowUnder([arrow], scene, 0, (x + end[0]) / 2, (y + end[1]) / 2)).toBe(arrow)
  })

  it('never goes past the middle of a small circle', () => {
    const scene = sceneOf(2, { width: 900, height: 700 }, { turn: 0, tilt: 0 })
    const flat = [0, 1].map((i) => endsOf({ from: i, to: i, height: 0.5 }, { ...scene, middle: () => [scene.at(i, 0.5)[0] + 10, scene.at(i, 0.5)[1]] }))
    flat.forEach(([start, end]) => expect(start[0] - end[0]).toBeCloseTo(10))
  })
})

describe('thinned', () => {
  const mark = { step: 0, kind: 'wake', category: 'channel', via: 9 } as const
  const arrow = (from: number, to: number, height: number, more = {}): Arrow => ({ from, to, height, mark: { ...mark, ...more } })

  it('keeps what can be told apart', () => {
    const some = [arrow(0, 1, 0), arrow(0, 1, 0.01), arrow(1, 0, 0.011)]
    expect(thinned(some, 100)).toEqual(some)
    expect(thinned([], 100)).toEqual([])
  })

  it('has one of those that are at the same pixel and look the same', () => {
    const [first, second, third] = [arrow(0, 1, 0), arrow(0, 1, 0.004), arrow(0, 1, 0.012)]
    expect(thinned([first, second, third], 100)).toEqual([first, third])
    for (const other of [arrow(1, 0, 0), arrow(0, 2, 0), arrow(0, 1, 0, { via: 8 }), arrow(0, 1, 0, { kind: 'start' }), arrow(0, 1, 0, { category: 'mutex' })]) {
      expect(thinned([first, other], 100)).toEqual([first, other])
    }
  })

  it('has no more than can be drawn, and keeps a rare one', () => {
    const many = Array.from({ length: 40_000 }, (_, i) => arrow(i % 8, (i + 1 + (i % 3)) % 8, i / 40_000))
    const rare = Array.from({ length: 9 }, (_, i) => arrow(8, 9 + i, 0.5 + i / 40_000))
    const some = thinned([...many.slice(0, 20_000), ...rare, ...many.slice(20_008)], 400)
    expect(some.length).toBeLessThanOrEqual(1500)
    expect(some.length).toBeGreaterThan(900)
    for (const one of rare) expect(some).toContain(one)
    const heights = some.map((a) => a.height)
    expect(Math.max(...heights)).toBeGreaterThan(0.98) // over the whole height
  })

  it('has no more when nearly every one goes another way', () => {
    const many = Array.from({ length: 9000 }, (_, i) => arrow(i % 100, 100 + Math.floor(i / 100), i / 9000))
    const some = thinned(many, 400)
    expect(some.length).toBeLessThanOrEqual(1500)
    expect(some.length).toBeGreaterThan(900)
    expect(some[some.length - 1].height).toBeGreaterThan(0.98)
  })
})

describe('strengthOf', () => {
  it('is full for few arrows and never nothing', () => {
    expect([0, 1, 120].map(strengthOf)).toEqual([1, 1, 1])
    expect(strengthOf(480)).toBeCloseTo(0.5)
    expect(strengthOf(1e6)).toBe(0.2)
  })
})

const ROOMS = [[845, 549], [780, 185], [1440, 829], [500, 900], [320, 280], [150, 200]].map(([width, height]) => ({ width, height }))
const CAMERAS: Camera[] = [8, 24, 50, 80].flatMap((tilt) => [0, 77, 180, 301].map((turn) => ({ turn, tilt })))

describe('sceneOf', () => {
  it('stands every pillar upright, all equally high', () => {
    for (const camera of CAMERAS) {
      const scene = sceneOf(5, ROOMS[0], camera)
      for (let i = 0; i < 5; i++) {
        const [top, half, bottom] = [0, 0.5, 1].map((h) => scene.at(i, h))
        expect(half[0]).toBeCloseTo(top[0])
        expect(bottom[0]).toBeCloseTo(top[0])
        expect(bottom[1] - top[1]).toBeCloseTo(scene.tall)
        expect(half[1] - top[1]).toBeCloseTo(scene.tall / 2)
      }
    }
  })

  it('has all of them on the circle, around the middle', () => {
    for (const camera of CAMERAS) {
      const scene = sceneOf(7, ROOMS[2], camera)
      const [mx, my] = scene.middle(0.3)
      expect(mx).toBe(720)
      for (let i = 0; i < 7; i++) {
        const [x, y] = scene.at(i, 0.3)
        expect(((x - mx) / scene.wide) ** 2 + ((y - my) / scene.flat) ** 2).toBeCloseTo(1)
      }
    }
  })

  it('fits into every window from every side', () => {
    for (const room of ROOMS) {
      for (const camera of CAMERAS) {
        const scene = sceneOf(9, room, camera)
        const [x, top] = scene.middle(0)
        const bottom = scene.middle(1)[1]
        expect(x - scene.wide).toBeGreaterThanOrEqual(room.width > 400 ? 80 : 0)
        expect(top - scene.flat).toBeGreaterThanOrEqual(39.9)
        expect(bottom + scene.flat).toBeLessThanOrEqual(room.height - 23.9)
        expect(scene.wide).toBeGreaterThanOrEqual(30)
      }
    }
  })

  it('uses the height, and the width as far as it goes', () => {
    for (const room of ROOMS.slice(0, 3)) {
      const scene = sceneOf(3, room, START)
      expect(scene.middle(0)[1] - scene.flat).toBeCloseTo(40)
      expect(scene.middle(1)[1] + scene.flat).toBeCloseTo(room.height - 24)
    }
    expect(sceneOf(3, ROOMS[0], START).wide).toBeCloseTo(845 / 2 - 84)
    // In a low window the circle is an oval, but not any longer than that.
    const low = sceneOf(3, ROOMS[1], START)
    expect(low.wide / (low.flat / Math.sin((START.tilt * Math.PI) / 180))).toBeCloseTo(1.6)
    // In a high window it is in the middle, and not too high.
    const high = sceneOf(3, ROOMS[3], START)
    expect(high.middle(0)[1] - high.flat - 40).toBeCloseTo(ROOMS[3].height - 24 - (high.middle(1)[1] + high.flat))
    expect(high.middle(0)[1] - high.flat).toBeGreaterThan(60)
  })

  it('is flat from the side and shows the circle from the top', () => {
    const [side, top] = [8, 80].map((tilt) => sceneOf(3, ROOMS[0], { turn: 0, tilt }))
    expect(side.flat).toBeLessThan(side.wide / 5)
    expect(top.flat).toBeGreaterThan(top.tall * 3)
    expect(side.tall).toBeGreaterThan(top.tall)
  })

  it('has those in front further down', () => {
    const scene = sceneOf(4, ROOMS[0], START)
    const places = [0, 1, 2, 3].sort((a, b) => scene.near(a) - scene.near(b))
    const ys = places.map((i) => scene.at(i, 0)[1])
    expect([...ys].sort((a, b) => a - b)).toEqual(ys)
    for (const i of places) {
      expect(scene.near(i)).toBeGreaterThanOrEqual(0)
      expect(scene.near(i)).toBeLessThanOrEqual(1)
    }
    expect(scene.near(places[3])).toBeGreaterThan(0.9)
  })

  it('has no two behind each other at first', () => {
    for (let n = 2; n <= 12; n++) {
      const scene = sceneOf(n, ROOMS[0], START)
      const xs = Array.from({ length: n }, (_, i) => scene.at(i, 0)[0]).sort((a, b) => a - b)
      for (let i = 1; i < n; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThan(4)
    }
  })

  it('knows how high the pillars are before anyone turned it', () => {
    for (const room of ROOMS) expect(tallOf(room)).toBeCloseTo(sceneOf(3, room, START).tall)
  })
})

describe('the camera', () => {
  const front = (camera: Camera) => {
    const scene = sceneOf(1, ROOMS[0], camera) // one pillar, in front at first
    return scene.at(0, 0)
  }

  it('lets the front follow the pointer', () => {
    const before = front(START)
    expect(front(dragged(START, 40, 0))[0]).toBeGreaterThan(before[0])
    expect(front(dragged(START, -40, 0))[0]).toBeLessThan(before[0])
    const [scene, tilted] = [START, dragged(START, 0, 40)].map((c) => sceneOf(1, ROOMS[0], c))
    expect(tilted.flat).toBeGreaterThan(scene.flat)
    expect(dragged(START, 0, 40).turn).toBe(START.turn)
  })

  it('goes all the way around, but not over the top', () => {
    expect(dragged(START, 1200, 0).turn).toBeCloseTo(0)
    expect(dragged(START, 100, 0).turn).toBeCloseTo(330)
    expect(dragged(START, 0, 1e4).tilt).toBe(80)
    expect(dragged(START, 0, -1e4).tilt).toBe(8)
  })

  it('goes around slowly by itself, the same way', () => {
    expect(drifted(START, 1000)).toEqual({ turn: 8, tilt: START.tilt })
    expect(drifted({ turn: 359, tilt: 40 }, 250).turn).toBeCloseTo(1)
  })
})

describe('pillarUnder', () => {
  const scene = sceneOf(4, ROOMS[0], START)

  it('is the pillar at a point', () => {
    for (let i = 0; i < 4; i++) {
      const [x, y] = scene.at(i, 0.5)
      expect(pillarUnder(all(4), scene, x + 6, y)).toBe(i)
      expect(pillarUnder(all(4), scene, x + 12, y)).toBe(-1)
    }
  })

  it('ends where the goroutine does', () => {
    const some = all(4).map((p) => ({ ...p, from: 0.2, to: 0.6 }))
    const at = (h: number, more: number) => {
      const [x, y] = scene.at(2, h)
      return pillarUnder(some, scene, x, y + more)
    }
    expect([at(0.2, -7), at(0.6, 7)]).toEqual([2, 2])
    expect([at(0.2, -10), at(0.6, 10)]).toEqual([-1, -1])
  })

  it('takes the one in front', () => {
    const fronts = [45, 45.2, 225, 225.2].map((turn) => {
      const scene = sceneOf(2, ROOMS[0], { turn, tilt: 24 }) // one nearly behind the other
      const front = scene.near(0) > scene.near(1) ? 0 : 1
      const [x] = scene.at(1 - front, 0)
      const [near, y] = scene.at(front, 0.1)
      expect(Math.abs(near - x)).toBeLessThan(3)
      expect(pillarUnder(all(2), scene, x, y)).toBe(front)
      return front
    })
    expect(fronts).toEqual([0, 0, 1, 1])
  })
})

describe('arrowUnder', () => {
  const scene = sceneOf(4, ROOMS[0], START)
  const arrow = (from: number, to: number, height: number, step: number): Arrow => ({ from, to, height, mark: { step, kind: 'wake', category: 'channel' } })
  const [first, later] = [arrow(0, 2, 0.5, 5), arrow(1, 3, 0.5, 9)] // they cross in the middle
  const middle = scene.middle(0.5)

  it('is the nearest one that is near enough', () => {
    const [ax, ay] = scene.at(0, 0.5)
    const [bx, by] = scene.at(2, 0.5)
    const at = [(ax * 3 + bx) / 4, (ay * 3 + by) / 4] as const
    expect(arrowUnder([first, later], scene, 20, at[0], at[1] + 5)).toBe(first)
    expect(arrowUnder([first, later], scene, 20, at[0], at[1] + 15)).toBeNull()
    expect(arrowUnder([], scene, 20, ...at)).toBeNull()
  })

  it('ends where the arrow does', () => {
    const [ax, ay] = scene.at(0, 0.5)
    const [bx, by] = scene.at(2, 0.5)
    const along = (t: number) => [ax + (bx - ax) * t, ay + (by - ay) * t] as const
    expect([-0.005, 1.005].map((t) => arrowUnder([first], scene, 20, ...along(t)))).toEqual([first, first])
    expect([-0.05, 1.05].map((t) => arrowUnder([first], scene, 20, ...along(t)))).toEqual([null, null])
  })

  it('takes one that has happened before one that has not', () => {
    const [x, y] = middle
    expect(arrowUnder([later, first], scene, 6, x, y)).toBe(first)
    expect(arrowUnder([first, later], scene, 6, x, y)).toBe(first)
    expect(arrowUnder([later], scene, 6, x, y)).toBe(later)
  })
})

describe('apart', () => {
  const word = (x: number, y: number) => ({ x, y, wide: 40 })

  it('leaves out words that would be on top of one before', () => {
    expect(apart([word(0, 0), word(39, 0), word(41, 0), word(0, 16), word(0, 18)], 17)).toEqual([true, false, true, false, true])
    expect(apart([], 17)).toEqual([])
  })

  it('does not count one that was left out', () => {
    expect(apart([word(0, 0), word(30, 0), word(60, 0)], 17)).toEqual([true, false, true])
  })
})
