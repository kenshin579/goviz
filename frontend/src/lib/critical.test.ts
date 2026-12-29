import { describe, it, expect } from 'vitest'
import { axisOf } from './axis'
import {
  arrowsOf, downTo, FOOT, HEAD, holdAt, joined, lasts, layoutCritical, linkUnder, makeCritical, mostOf, partOf, roundTimes, shaftEnd, stateOf, TASK, totalText, towardsWoken, WORDS,
  type Critical,
} from './critical'
import { t } from './i18n'
import { makeLanes } from './lanes'
import { makeSequence } from './sequence'
import { makeTrack } from './steps'
import { goroutine, handoff, play } from './testTrace'
import type { TraceSummary } from './types'

// build walks back through a run of the goroutines own, all of them if not given.
function build(sum: TraceSummary, own = sum.goroutines.map((g) => g.id), view?: TraceSummary, closed: string[] = []) {
  const run = { ...sum, goroutines: sum.goroutines.filter((g) => own.includes(g.id)), events: sum.events!.filter((e) => own.includes(e.goId)) }
  const track = makeTrack(run)
  const seq = makeSequence(view ?? run, track, makeLanes(view ?? run, track, new Set(closed)))
  const c = makeCritical(sum, run, view ?? run, track, seq)
  const idOf = (lane: number) => seq.list[lane].goId!
  return {
    run, track, seq, c,
    way: c.holds.map((h) => `${idOf(h.lane)}: ${h.from}-${h.to}`),
    spent: Object.fromEntries(c.shares.map((s) => [s.why, s.ns])),
    rows: c.rows.map(idOf),
  }
}
const passed = build(handoff()) // 9 steps from 100 to 200 ns
const [MAIN, SEND] = [passed.seq.goroutine.get(1)!, passed.seq.goroutine.get(2)!]

describe('makeCritical', () => {
  it('walks back from the end to whoever made it go on', () => {
    expect(passed.way).toEqual(['1: 0-2', '2: 2-5', '1: 5-8'])
    expect(passed.c.holds.map((h) => h.parts.map((p) => [p.why, p.from, p.to]))).toEqual([
      [['runnable', 0, 1], ['running', 1, 2]],
      [['runnable', 2, 4], ['running', 4, 5]],
      [['runnable', 5, 7], ['running', 7, 8]],
    ])
  })

  it('knows by what each one was made to go on', () => {
    const [first, second, third] = passed.c.holds.map((h) => h.link)
    expect(first).toBeNull()
    expect(second).toMatchObject({ kind: 'start', from: MAIN, to: SEND })
    expect(third).toMatchObject({ kind: 'wake', from: SEND, to: MAIN, via: passed.seq.object.get(1), category: 'channel' })
  })

  it('adds up what the time went by with', () => {
    expect(passed.c.total).toBe(80)
    expect(passed.c.shares).toEqual([{ why: 'running', ns: 40 }, { why: 'runnable', ns: 40 }])
    expect([...passed.c.held]).toEqual([[MAIN, 50], [SEND, 30]])
  })

  it('leaves out a wait that was over before the path got there', () => {
    // 1 waits for 2 and later for 3. While it waited for 3, it does not matter that 2 waited too.
    const b = build(play(3, '1 run', '2 create 1', '3 create 1', '1 block a receive', '2 run', '3 run', '1 wake 2', '1 run', '1 block b receive', '2 block c receive', '+90 1 wake 3', '1 run', '1 end'))
    expect(b.way).toEqual(['1: 0-3', '3: 3-11', '1: 11-13'])
    expect(b.spent).toEqual({ running: 160, runnable: 40 })
    expect(b.rows).toEqual([1, 3, 2])
    expect(b.c.onPath).toBe(2)
  })

  it('stays with a goroutine that nobody in the run woke, and says what it waited for', () => {
    const why = (wait: string, wake: string, own?: number[]) => {
      const b = build(play(2, '1 run', `1 block ${wait}`, `+70 1 wake ${wake}`, '1 run', '1 end'), own)
      expect(b.way).toEqual(['1: 0-5'])
      const [last] = b.c.shares.slice(-1)
      expect(last.ns).toBe(70)
      return last.why
    }
    expect(why('? sleep', '0 timer')).toBe('sleep')
    expect(why('? network', '0')).toBe('network')
    expect(why('? syscall', '0')).toBe('syscall')
    expect(why('? preempted', '0')).toBe('preempted')
    expect(why('? GC', '0')).toBe('gc')
    expect(why('time.After receive', '0 timer')).toBe('timer')
    expect(why('ch receive', '0')).toBe('outside')
    expect(why('ch receive', '2 send', [1])).toBe('outside')
  })

  it('takes a wake-up by a goroutine that a timer started for one of that timer', () => {
    const script = ['1 run', '1 block ctx receive', '+70 2 create 0', '2 run', '1 wake 2 cancel', '1 run', '1 end']
    expect(build(play(2, ...script), [1]).spent).toEqual({ running: 20, runnable: 10, timer: 90 }) // it is of a library
  })

  it('does not say that the one before started what a library did', () => {
    const sum = play(3, '1 run', '1 block ctx receive', '3 run', '+70 2 create 3', '2 run', '1 wake 2 cancel', '1 run', '1 end')
    for (const view of [undefined, sum]) { // also when 3, which is of the library, is shown
      const { c, way } = build(sum, [1, 2], view)
      expect(way).toEqual(['1: 0-3', '2: 3-5', '1: 5-7'])
      expect(c.holds.map((h) => h.link && [h.link.kind, h.link.from])).toEqual([null, ['start', undefined], ['wake', c.holds[1].lane]])
    }
  })

  it('goes on with who waited for it when a timer started the one that woke', () => {
    const b = build(play(2, '1 run', '1 block ctx receive', '+70 2 create 0', '2 run', '1 wake 2 cancel', '1 run', '1 end'))
    expect(b.way).toEqual(['1: 0-3', '2: 3-5', '1: 5-7'])
    expect(b.c.holds[1].link).toMatchObject({ kind: 'start', from: undefined })
    expect(b.spent).toEqual({ running: 30, runnable: 20, timer: 70 })
    // The one it woke, not the one that was woken after that.
    const chain = ['1 run', '2 create 1', '1 block a receive', '2 run', '2 block ctx receive', '+70 3 create 0', '3 run', '2 wake 3 cancel', '2 run', '1 wake 2 send', '1 run', '1 end']
    expect(build(play(3, ...chain)).way).toEqual(['1: 0-2', '2: 2-6', '3: 6-8', '2: 8-10', '1: 10-12'])
    // There is no way back from it when it woke no one, or only one that came after it.
    const alone = build(play(2, '1 run', '1 block a receive', '2 create 0', '2 run', '2 end'))
    expect(alone.way).toEqual(['2: 3-5'])
    expect(alone.c.total).toBe(20)
    expect(build(play(3, '1 run', '1 block a receive', '2 create 0', '2 run', '3 create 2', '2 end', '3 run', '3 end')).way).toEqual(['2: 3-5', '3: 5-8'])
  })

  it('does the same for one that a goroutine outside of the run started', () => {
    const b = build(play(3, '1 run', '1 block ch receive', '2 create 3', '2 run', '1 wake 2 send', '1 run', '1 end'), [1, 2])
    expect(b.way).toEqual(['1: 0-3', '2: 3-5', '1: 5-7'])
    expect(b.c.holds[0].parts.map((p) => p.why)).toEqual(['running', 'outside'])
  })

  it('begins at the end of the first goroutine, also when others go on after that', () => {
    expect(passed.c.ending).toBe('returned')
    expect(build({ ...handoff(), endTime: 180 }).c.ending).toBe('end')
    const running = build(play(1, '1 run'))
    expect(running.c).toMatchObject({ ending: 'end', total: 20 })
    const left = build(play(2, '1 run', '2 create 1', '1 end', '2 run', '2 block ? sleep', '+500 2 wake', '2 run'))
    expect(left.way).toEqual(['1: 0-3'])
    expect(left.c).toMatchObject({ ending: 'returned', total: 30 })
  })

  it('begins at who ran last when the first goroutine still waits', () => {
    const b = build(play(3, '1 run', '2 create 1', '3 create 1', '1 block ch receive', '2 run', '3 run', '3 block ch receive', '2 block ch receive'))
    expect(b.way).toEqual(['1: 0-2', '2: 2-8'])
    expect(b.c).toMatchObject({ ending: 'last', total: 80 })
    expect(b.c.holds[1].parts.map((p) => p.state)).toEqual(['runnable', 'running']) // and not that it waits after that
    // Of two that run until the end, it is the one that came last.
    expect(build(play(3, '1 run', '2 create 1', '3 create 1', '1 block ch receive', '2 run', '3 run')).way).toEqual(['1: 0-3', '3: 3-7'])
  })

  it('has no path when nothing ran', () => {
    const b = build(play(2, '1 block ch receive', '2 block ch receive'))
    expect(b.c).toMatchObject({ holds: [], total: 0, shares: [], onPath: 0 })
    expect(b.rows).toEqual([1, 2])
    expect(build({ ...play(1), goroutines: [] }).c).toMatchObject({ holds: [], rows: [] })
  })

  it('does not depend on whether goroutines of the runtime are shown', () => {
    const sum = handoff()
    const view = { ...sum, goroutines: [...sum.goroutines, goroutine(9, { name: 'runtime.bgsweep' })] }
    const b = build(sum, [1, 2], view)
    expect(b.way).toEqual(passed.way)
    expect(b.c.total).toBe(passed.c.total)
    expect(b.rows).toEqual([1, 2, 9])
    expect(b.c.onPath).toBe(2)
  })

  it('puts waits last, the longest first, and leaves out what took no time', () => {
    const b = build(play(1, '1 run', '1 block ? sleep', '+30 1 wake', '+0 1 run', '1 block ? network', '+60 1 wake', '+50 1 run', '1 end'))
    expect(b.c.shares).toEqual([{ why: 'running', ns: 30 }, { why: 'runnable', ns: 50 }, { why: 'network', ns: 60 }, { why: 'sleep', ns: 30 }])
    const quick = build(play(1, '1 run', '1 block ? sleep', '+30 1 wake', '+0 1 run', '1 end'))
    expect(quick.c.shares.map((s) => s.why)).toEqual(['running', 'sleep'])
  })
})

describe('goroutines that share a lane', () => {
  // 1 starts 2 and waits for 3, which 2 wakes. 2 and 3 share a lane, 4 is another one.
  const chain = play(
    4, '1 run', '2 create 1', '3 create 1', '4 create 1', '1 block a receive', '3 run', '3 block b receive',
    '2 run', '3 wake 2', '2 end', '3 run', '1 wake 3', '3 end', '1 run', '1 end',
  )
  chain.goroutines[3].label = 'x'
  const b = build(chain, undefined, undefined, ['w'])
  const [M, W, X] = [1, 2, 4].map((id) => b.seq.goroutine.get(id)!)

  it('are one row, in which the path goes from one to the other', () => {
    expect(b.c.holds.map((h) => [h.goId, h.lane])).toEqual([[1, M], [2, W], [3, W], [1, M]])
    expect(b.c.rows).toEqual([M, W, X])
    expect(b.c.onPath).toBe(2)
    expect([...b.c.passed]).toEqual([[M, 1], [W, 2]])
    expect(b.c.held.get(W)).toBe(b.c.holds.slice(1, 3).reduce((ns, h) => ns + lasts(b.track, h), 0))
    // It is the same path as with a row for each, only the rows are others.
    expect(b.c.holds.map((h) => [h.from, h.to, h.parts])).toEqual(build(chain).c.holds.map((h) => [h.from, h.to, h.parts]))
  })

  it('are one row when the path does not go through them', () => {
    const others = play(3, '1 run', '2 create 1', '3 create 1', '2 run', '2 end', '3 run', '3 end', '1 end')
    const o = build(others, undefined, undefined, ['w'])
    expect(o.c.rows).toEqual([1, 2].map((id) => o.seq.goroutine.get(id)))
    expect(o.c.onPath).toBe(1)
  })

  it('knows who woke, also in the same row', () => {
    expect(b.c.holds.map((h) => h.link && [h.link.kind, h.link.from, h.link.to])).toEqual([null, ['start', M, W], ['wake', W, W], ['wake', W, M]])
  })

  it('only has the head of an arrow within a row, and it can be pointed at', () => {
    const layout = layoutCritical(b.c, b.track.steps.length, { width: 1000, height: 600 }, 100)
    expect([downTo(layout, M, W), downTo(layout, W, M), downTo(layout, W, W)]).toEqual([1, -1, -1])
    const arrows = arrowsOf(b.c, layout, axisOf(b.track, 'time'), () => '').get('')!
    expect(arrows.lines).toHaveLength(2)
    expect(arrows.heads.map((h) => [h.lane, h.down])).toEqual([[W, 1], [W, -1], [M, -1]])
    const x = layout.x(axisOf(b.track, 'time')(b.c.holds[2].from))
    const under = (y: number) => linkUnder(b.c, layout, axisOf(b.track, 'time'), x, y)
    expect(under(layout.y(W) + layout.bar / 2 + 5)).toBe(2)
    expect(under(layout.y(W))).toBe(-1) // that is the bar
  })

  it('has no arrow within a row from nobody', () => {
    const c = { ...b.c, holds: b.c.holds.map((h, i) => (i === 2 ? { ...h, link: { ...h.link!, from: undefined } } : h)) }
    const layout = layoutCritical(c, b.track.steps.length, { width: 1000, height: 600 }, 100)
    const axis = axisOf(b.track, 'time')
    expect(arrowsOf(c, layout, axis, () => '').get('')!.heads.map((h) => h.lane)).toEqual([W, M])
    expect(linkUnder(c, layout, axis, layout.x(axis(c.holds[2].from)), layout.y(W) + layout.bar / 2 + 5)).toBe(-1)
  })
})

describe('towardsWoken', () => {
  it('turns around an arrow that goes to who woke', () => {
    // 2 sends and waits. 1 comes to receive, and so 2 can go on.
    const b = build(play(2, '1 run', '2 create 1', '2 run', '2 block ch send', '2 wake 1 receive', '1 block ch receive', '2 run', '1 wake 2 send', '1 run', '1 end'))
    const mark = b.seq.marks[5]!
    const [one, two] = [b.seq.goroutine.get(1)!, b.seq.goroutine.get(2)!]
    expect(mark).toMatchObject({ from: two, to: one })
    expect(towardsWoken(mark)).toMatchObject({ from: one, to: two, woken: two })
    expect(b.way).toEqual(['1: 0-5', '2: 5-8', '1: 8-10'])
    expect(b.c.holds[1].link).toMatchObject({ from: one, to: two })
    expect(towardsWoken(b.seq.marks[8]!)).toBe(b.seq.marks[8])
    expect(towardsWoken(b.seq.marks[2]!)).toBe(b.seq.marks[2])
  })
})

describe('at a position', () => {
  const { c, track } = passed
  it('holdAt is who it is up to', () => {
    expect([0, 1.9, 2, 4.9, 5, 8].map((p) => holdAt(c, p))).toEqual([0, 0, 1, 1, 2, 2])
    expect(holdAt(c, 8.1)).toBe(-1) // the path is over
    expect(holdAt(build(play(1, '1 block ch receive')).c, 0)).toBe(-1)
    expect(holdAt(build(play(2, '1 run', '1 block a receive', '2 create 0', '2 run')).c, 1)).toBe(-1)
  })

  it('partOf is what that one does', () => {
    expect([2, 3.9, 4, 5].map((p) => partOf(c.holds[1], p).why)).toEqual(['runnable', 'runnable', 'running', 'running'])
  })

  it('mostOf is what most of the time went by with, all of a kind together', () => {
    expect(mostOf(c.holds[1], track)).toEqual({ why: 'runnable', ns: 20 })
    const b = build(play(1, '+0 1 run', '+30 1 block ? sleep', '+40 1 wake', '+0 1 run', '+30 1 block ? network', '1 wake', '+0 1 run', '1 end'))
    expect(mostOf(b.c.holds[0], b.track)).toEqual({ why: 'running', ns: 70 })
  })

  it('lasts is in ns', () => {
    expect(lasts(track, { from: 5, to: 8 })).toBe(40)
  })

  it('has the color of a wait for whatever is none of the program', () => {
    expect((['running', 'runnable', 'sleep', 'outside'] as const).map(stateOf)).toEqual(['running', 'runnable', 'blocked', 'blocked'])
  })
})

describe('layoutCritical', () => {
  const { c, track } = build(play(4, '1 run', '2 create 1', '3 create 1', '4 create 1', '1 block ch receive', '3 run', '1 wake 3', '1 run', '1 end'))
  const room = { width: 700, height: 400 }
  const L = layoutCritical(c, track.steps.length, room, 100)

  it('shows the whole time and all rows, with a gap where the path ends', () => {
    expect(c.onPath).toBe(2)
    expect(L.height).toBe(400)
    expect(L.x(0)).toBe(100)
    expect(L.x(track.steps.length)).toBeLessThan(700)
    expect(L.y(c.rows[1]) - L.y(c.rows[0])).toBeCloseTo(L.row)
    expect(L.y(c.rows[2]) - L.y(c.rows[1])).toBeGreaterThan(L.row)
    expect(L.y(c.rows[1]) + L.row / 2).toBeLessThan(L.split!)
    expect(L.y(c.rows[2]) - L.row / 2).toBeGreaterThan(L.split!)
    expect(L.top).toBeGreaterThanOrEqual(HEAD)
    expect(L.bottom).toBeLessThanOrEqual(400 - FOOT)
  })

  it('is higher than the window when there are too many rows', () => {
    const low = layoutCritical(c, track.steps.length, { width: 700, height: 80 }, 100)
    expect(low.height).toBeGreaterThan(80)
    expect(low.top).toBe(HEAD)
    expect(low.height - low.bottom).toBe(FOOT)
    expect(low.bar).toBeLessThan(low.row)
  })

  it('does not get too large', () => {
    const high = layoutCritical(c, track.steps.length, { width: 700, height: 4000 }, 100)
    expect(high.row).toBeLessThan(60)
    expect(high.height).toBe(4000)
  })

  it('has a gap only between the path and others', () => {
    expect(layoutCritical(passed.c, 9, room, 100).split).toBeNull()
    expect(layoutCritical(build(play(2, '1 block ch receive', '2 block ch receive')).c, 3, room, 100).split).toBeNull()
  })

  it('finds what is at a point', () => {
    for (const lane of c.rows) for (const d of [-0.49, 0, 0.49]) expect(L.laneAt(L.y(lane) + d * L.row)).toBe(lane)
    for (const y of [L.top - 1, L.split!, L.bottom + 1]) expect(L.laneAt(y)).toBe(-1)
    expect(L.along(L.x(3.5))).toBeCloseTo(3.5)
    expect(L.along(0)).toBe(0)
    expect(L.along(9999)).toBe(track.steps.length)
  })

  describe('with tasks and regions', () => {
    const deep = [2, 0, 1, 0] // rows of regions, by row
    const regions = new Map(c.rows.map((lane, i) => [lane, Array(deep[i])]))
    const more = (height: number, tasks = 2) => layoutCritical(c, track.steps.length, { width: 700, height }, 100, { tasks, regions })

    it('has room for regions below the bar and for tasks above everything', () => {
      const high = more(600)
      const [a, b, d, e] = c.rows
      expect(high.head).toBeGreaterThanOrEqual(HEAD + 2 * TASK)
      expect(high.top).toBeGreaterThanOrEqual(high.head)
      expect(high.end(a) - high.y(a)).toBeCloseTo(high.row / 2 + 2 * high.region)
      expect(high.y(b) - high.y(a)).toBeCloseTo(high.row + 2 * high.region)
      expect(high.y(e) - high.y(d)).toBeCloseTo(high.row + high.region)
      expect(high.end(b)).toBeLessThan(high.split!)
      expect(high.split!).toBeLessThan(high.y(d) - high.row / 2)
      expect(high.end(e)).toBeCloseTo(high.bottom)
      expect(high.bottom).toBeLessThanOrEqual(600 - FOOT)
    })

    it('finds the row of a region too', () => {
      const high = more(600)
      for (const lane of c.rows) for (const y of [high.y(lane) - high.row / 2 + 0.1, high.end(lane) - 0.1]) expect(high.laneAt(y)).toBe(lane)
      for (const y of [high.top - 1, high.split!, high.bottom + 1]) expect(high.laneAt(y)).toBe(-1)
    })

    it('has regions without names before the rows have no room for words', () => {
      for (const height of [100, 200, 260, 300, 400, 600]) {
        const l = more(height)
        if (l.region > 10) expect(l.row).toBeGreaterThanOrEqual(WORDS)
        expect(l.height).toBeGreaterThanOrEqual(height)
        expect(l.height - l.bottom).toBeGreaterThanOrEqual(FOOT)
      }
      expect(more(330).height).toBe(330) // the rows are lower, so that everything fits
      expect(more(200).region).toBeLessThan(6)
      expect(more(600).region).toBeGreaterThan(12)
    })

    it('is as without them when there are none', () => {
      const none = layoutCritical(c, track.steps.length, room, 100, { tasks: 0, regions: new Map() })
      expect(c.rows.map(none.y)).toEqual(c.rows.map(L.y))
      expect([none.head, none.top, none.bottom, none.split]).toEqual([HEAD, L.top, L.bottom, L.split])
    })
  })
})

describe('joined', () => {
  const total = (pieces: [number, number][]) => pieces.reduce((sum, [from, to]) => sum + to - from, 0)

  it('joins what no one can see apart', () => {
    expect(joined([[0, 2], [2, 5], [9, 12]])).toEqual([[0, 5], [9, 12]])
    expect(joined([])).toEqual([])
  })

  it('shows a short piece on its own', () => {
    expect(joined([[10, 10.01], [40, 42], [50, 50]])).toEqual([[10, 11], [40, 42], [50, 51]])
    expect(joined([[0, 5], [5.9, 6], [30, 31]])).toEqual([[0, 5], [5.9, 6], [30, 31]]) // no room before it
    expect(joined([[0, 5], [8, 8.1], [9.9, 12]])).toEqual([[0, 5], [8, 8.1], [9.9, 12]].map(([from, to]) => [from, expect.closeTo(to)])) // nor after it
  })

  it('does not make many short pieces look like a long one', () => {
    const short = Array.from({ length: 30_000 }, (_, i): [number, number] => [i / 50, i / 50 + 0.001]) // 5% of 600 pixels
    const all = joined(short)
    expect(all.length).toBeLessThan(2 * 600)
    expect(total(all)).toBeCloseTo(total(short), 0)
    for (const [i, [from]] of all.slice(1).entries()) expect(from - all[i][1]).toBeGreaterThanOrEqual(0.5)
  })
})

describe('arrowsOf', () => {
  const axis = axisOf(passed.track, 'time')
  const L = layoutCritical(passed.c, passed.track.steps.length, { width: 700, height: 300 }, 100)
  const x = (hold: number) => L.x(axis(passed.c.holds[hold].from))

  it('goes from the bar of who woke to the edge of that of who was woken', () => {
    const all = arrowsOf(passed.c, L, axis, (m) => m.kind)
    expect([...all.keys()]).toEqual(['start', 'wake'])
    expect(all.get('start')).toEqual({ lines: [{ x: x(1), ys: [L.y(MAIN), shaftEnd(L, SEND, 1)] }], heads: [{ x: x(1), lane: SEND, down: 1 }] })
    expect(all.get('wake')).toEqual({ lines: [{ x: x(2), ys: [shaftEnd(L, MAIN, -1), L.y(SEND)] }], heads: [{ x: x(2), lane: MAIN, down: -1 }] })
    expect(L.y(SEND) - shaftEnd(L, SEND, 1)).toBeGreaterThan(L.bar / 2)
  })

  it('has a line without a head from nobody', () => {
    const b = build(play(2, '1 run', '1 block ctx receive', '2 create 0', '2 run', '1 wake 2 cancel', '1 run', '1 end'))
    const l = layoutCritical(b.c, b.track.steps.length, { width: 700, height: 300 }, 100)
    const [timer, wake] = [...arrowsOf(b.c, l, axisOf(b.track, 'time'), (m) => m.kind).values()]
    expect(timer).toMatchObject({ lines: [{ ys: [l.y(b.c.rows[0]), l.y(b.c.rows[1])] }], heads: [] })
    expect(wake.heads).toHaveLength(1)
    const start = build(play(2, '1 run', '1 block a receive', '2 create 0', '2 run', '2 end'))
    expect(arrowsOf(start.c, l, axisOf(start.track, 'time'), (m) => m.kind).size).toBe(0) // nothing is before it
  })

  it('has what is at one pixel once', () => {
    // Three hand each other something in turns, far more often than there are pixels.
    const turn = [[2, 1], [3, 2], [1, 3]].flatMap(([to, by]) => [`+1 ${to} wake ${by}`, `+1 ${by} block ch receive`, `+1 ${to} run`])
    const b = build(play(3, '1 run', '2 create 1', '3 create 1', '2 run', '3 run', '2 block ch receive', '3 block ch receive', ...Array.from({ length: 400 }, () => turn).flat()))
    const l = layoutCritical(b.c, b.track.steps.length, { width: 220, height: 300 }, 100)
    const { lines, heads } = arrowsOf(b.c, l, axisOf(b.track, 'time'), () => '').get('')!
    expect(b.c.holds.length).toBeGreaterThan(1000)
    expect(lines.length).toBeLessThanOrEqual(2 * 100 + 1)
    expect(heads.length).toBeLessThanOrEqual(3 * 101)
    const ys = b.c.rows.map(l.y)
    for (const line of lines.slice(1, -1)) expect(line.ys).toEqual([Math.min(...ys), Math.max(...ys)]) // it covers what was joined
    expect(new Set(heads.filter((h) => Math.round(h.x) === 150).map((h) => h.lane)).size).toBe(3)
    // Also when those of one look are not next to each other.
    const looks = arrowsOf(b.c, l, axisOf(b.track, 'time'), (m) => String(m.to === b.c.rows[0]))
    for (const { lines } of looks.values()) expect(lines.length).toBeLessThanOrEqual(2 * 100 + 1)
    expect(l.strong).toBe(0.15)
    expect(L.strong).toBe(1)
  })
})

describe('linkUnder', () => {
  const L = layoutCritical(passed.c, passed.track.steps.length, { width: 700, height: 300 }, 100)
  const axis = axisOf(passed.track, 'time')
  const at = (hold: number) => L.x(axis(passed.c.holds[hold].from))
  const [top, bottom] = [L.y(MAIN), L.y(SEND)]

  it('finds the arrow that is near', () => {
    expect(linkUnder(passed.c, L, axis, at(1) + 4, (top + bottom) / 2)).toBe(1)
    expect(linkUnder(passed.c, L, axis, at(2) - 4, top)).toBe(2)
    expect(linkUnder(passed.c, L, axis, at(1) + 20, top)).toBe(-1)
    expect(linkUnder(passed.c, L, axis, at(1), bottom + 20)).toBe(-1)
    expect(linkUnder(passed.c, L, axis, at(1), top - 20)).toBe(-1)
    expect(linkUnder(passed.c, L, axis, at(0), top)).toBe(-1) // nothing leads to the start
  })

  it('takes the nearest one', () => {
    const near: Critical = { ...passed.c, holds: passed.c.holds.map((h, i) => (i === 2 ? { ...h, from: passed.c.holds[1].from + 0.05 } : h)) }
    const x = (hold: number) => L.x(axis(near.holds[hold].from))
    expect(x(2) - x(1)).toBeLessThan(6)
    expect(linkUnder(near, L, axis, x(1), top)).toBe(1)
    expect(linkUnder(near, L, axis, x(2), top)).toBe(2)
  })
})

describe('roundTimes', () => {
  const texts = (ns: number, room: number) => roundTimes(ns, room).map((t) => t.text)
  it('steps by 1, 2 or 5', () => {
    expect(texts(1_725_000, 5)).toEqual(['0', '500µs', '1,000µs', '1,500µs'])
    expect(texts(1_000_000, 5)).toEqual(['0', '200µs', '400µs', '600µs', '800µs', '1,000µs'])
    expect(texts(80_200_000, 9)).toEqual(['0', '10ms', '20ms', '30ms', '40ms', '50ms', '60ms', '70ms', '80ms'])
    expect(texts(950, 4)).toEqual(['0', '0.5µs'])
    expect(roundTimes(950, 4)[1].ns).toBe(500)
  })

  it('never has more than there is room for, and the start always', () => {
    for (const ns of [7, 999, 123_456, 9_999_999, 3.3e9]) for (const room of [1, 3, 8]) expect(roundTimes(ns, room).length).toBeLessThanOrEqual(room + 1)
    expect(texts(0, 5)).toEqual(['0'])
    expect(texts(1000, 0.2)).toEqual(['0', '1µs'])
  })
})

describe('totalText', () => {
  it('says until when it is', () => {
    const L = t('en')
    const text = (ending: Critical['ending']) => totalText({ ...passed.c, total: 50_100_000, ending }, 'worker 1', L)
    expect(text('end')).toBe('50.1ms in all =')
    expect(text('returned')).toContain('worker 1')
    expect(text('last')).toContain('worker 1')
    expect(text('last')).not.toBe(text('returned'))
  })
})
