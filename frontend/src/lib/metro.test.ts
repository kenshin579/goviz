import { describe, it, expect } from 'vitest'
import { axisOf, type Axis } from './axis'
import { t } from './i18n'
import { makeLanes } from './lanes'
import { FIRST } from './lineColor'
import {
  crowds, dimmed, heightAt, lastStop, layoutMetro, leftAt, legsOf, lineUnder, makeMetro, NAME_ROW, placesOf, placeText, placeTooltip, pullUnder, stopAt,
  type Metro, type Place,
} from './metro'
import { focusOn, makeSequence } from './sequence'
import { makeTrack } from './steps'
import { goroutine, handoff, play } from './testTrace'
import type { TraceSummary } from './types'

function build(sum: TraceSummary, view = sum) {
  const track = makeTrack(sum)
  const seq = makeSequence(view, track)
  return { track, seq, metro: makeMetro(sum, view, track, seq) }
}
const { track, seq, metro } = build(handoff()) // 9 steps
const [SEND, MAIN] = [2, 1]
const byEvent: Axis = (p) => p
const names = (m: Metro) => m.places.map((p) => (p.what === 'wait' ? `${p.object?.name ?? '?'} ${p.wait}`.trim() : p.what))
const L = t('en')

describe('makeMetro', () => {
  it('has the processors, the queue for them, and a place for everything someone waits for', () => {
    expect(names(metro)).toEqual(['queue', 'cpu', 'ch receive'])
    expect(metro.queue).toBe(0)
    expect(metro.places.map((p) => p.rows)).toEqual([1, 1, 1])
    expect(metro.places[2]).toMatchObject({ category: 'channel', object: { key: 'channel ch' } })
  })

  it('follows every goroutine from place to place', () => {
    const way = (goId: number) => metro.stops.get(goId)!.map((s) => [names(metro)[s.place], s.from, s.to])
    expect(way(MAIN)).toEqual([['queue', 0, 1], ['cpu', 1, 3], ['ch receive', 3, 5], ['queue', 5, 7], ['cpu', 7, 8]])
    expect(way(SEND)).toEqual([['queue', 2, 4], ['cpu', 4, 6]])
  })

  it('lets a line begin where the one was that started the goroutine', () => {
    expect(metro.forks.get(SEND)).toEqual({ place: 1, row: 0 })
    expect(metro.forks.has(MAIN)).toBe(false)
  })

  it('knows for every wake-up where both were', () => {
    expect(metro.pulls.flatMap((p, k) => (p ? [[k, p]] : []))).toEqual([[5, { at: { place: 2, row: 0 }, by: { place: 1, row: 0 } }]])
    const timer = build(play(1, '1 run', '1 block ? sleep', '1 wake', '1 run'))
    expect(timer.metro.pulls[3]).toEqual({ at: { place: 2, row: 0 }, by: undefined })
    // Nobody knows where 2 was.
    expect(build(play(2, '1 run', '2 wake 1', '2 run')).metro.pulls.every((p) => p === null)).toBe(true)
  })

  it('finds the waker also when the value went the other way', () => {
    const sum = handoff()
    Object.assign(sum.events!.find((e) => e.kind === 'wake')!, { byOp: 'receive' })
    expect(build(sum).metro.pulls[5]).toEqual({ at: { place: 2, row: 0 }, by: { place: 1, row: 0 } })
  })

  it('gives everyone a row that nobody else has in the meantime, and the same one again', () => {
    const m = build(play(4, '1 run', '2 create 1', '3 create 1', '4 create 1', '2 run', '2 block ch receive', '3 run', '3 block ch receive', '2 wake 1', '4 run', '4 block ch receive', '2 run', '2 block ch receive', '4 wake 1', '3 wake 1')).metro
    const place = names(m).indexOf('ch receive')
    expect(m.places[place].rows).toBe(3)
    const rows = [...m.stops.values()].map((stops) => stops.filter((s) => s.place === place).map((s) => s.row))
    // 2 comes first, 3 below it, 4 takes the row 2 has left, and so 2 has to take another.
    expect(rows.filter((r) => r.length).sort()).toEqual([[0], [0, 2], [1]])
    for (let at = 0; at <= m.end; at++) {
      const taken = [...m.stops.keys()].flatMap((goId) => stopAt(m, goId, at) ?? []).map((s) => `${s.place} ${s.row}`)
      expect(new Set(taken).size).toBe(taken.length)
    }
  })

  it('goes back to the row it had before when that is free', () => {
    const m = build(play(3, '1 run', '2 create 1', '3 create 1', '2 run', '2 block ch receive', '3 run', '3 block ch receive', '2 wake 1', '3 wake 1', '3 run', '3 block ch receive')).metro
    const place = names(m).indexOf('ch receive')
    expect([...m.stops.values()].map((stops) => stops.filter((s) => s.place === place).map((s) => s.row))).toContainEqual([1, 1])
  })

  it('has one place for different waits for the same thing only if they want the same', () => {
    const m = build(play(3, '1 run', '2 create 1', '3 create 1', '2 run', '2 block ch receive', '3 run', '3 block ch send', '1 block ch receive')).metro
    expect(names(m)).toEqual(expect.arrayContaining(['ch send', 'ch receive']))
    expect(m.places).toHaveLength(4)
    // They are next to each other, also when it would be shorter with the processors in between.
    expect(names(m).join().includes('ch send,ch receive')).toBe(true)
  })

  it('has one place for everything inside of a library function', () => {
    const m = build(play(1, '1 run', '1 block lib.Get select', '1 wake', '1 run', '1 block lib.Get receive', '1 wake', '1 run')).metro
    expect(names(m)).toEqual(['queue', 'cpu', 'lib.Get'])
  })

  it('does not take one that was paused for waiting', () => {
    const sum = play(1, '1 run', '1 block lib.Get preempted', '1 wake')
    delete sum.events![1].op
    expect(names(build(sum).metro)).toEqual(['queue', 'cpu', '? preempted'])
  })

  it('knows what one waits for since before the trace, although no step is about it', () => {
    const sum = play(2, '1 run', '1 block ch receive', '1 wake', '1 run')
    sum.objects!.push({ kind: 'mutex', name: 'mu #3' })
    sum.events!.unshift({ time: 0, kind: 'existing', goId: 2, state: 'blocked', object: 2, op: 'lock' })
    const m = build(sum).metro
    expect(names(m).filter((n) => n !== 'queue' && n !== 'cpu')).toEqual(['ch receive', 'mu lock'])
    expect(m.places[3]).toMatchObject({ category: 'mutex', object: { key: 'mutex mu #3', number: '#3' } })
  })

  it('puts unknown waits last, and the processors where the lines are short', () => {
    const often = Array.from({ length: 6 }, () => ['1 block b receive', '1 wake', '1 run']).flat()
    const { seq: s, metro: m } = build(play(1, '1 run', '1 block a send', '1 wake', '1 run', ...often, '1 block ? sleep', '1 wake', '1 run', '1 block c receive', '1 wake', '1 run'))
    const objects = s.list.filter((l) => l.kind).map((l) => l.name)
    expect(names(m).filter((n) => n !== 'queue' && n !== 'cpu').map((n) => n.split(' ')[0])).toEqual([...objects, '?'])
    const far = (name: string) => Math.abs(names(m).findIndex((n) => n.startsWith(name)) - (m.queue + 0.5))
    expect(far('b')).toBe(1.5)
    expect(m.places[m.queue + 1].what).toBe('cpu')
  })

  it('puts places in the order of the sequence', () => {
    const sum = play(1, '1 run', '1 block a receive', '1 wake', '1 run', '1 block b receive', '1 wake', '1 run', '1 block c receive', '1 wake', '1 run')
    const { track: tr, seq: s } = build(sum)
    const flip = (i: number) => s.list.length - 1 - i
    const flipped = { ...s, list: [...s.list].reverse(), object: new Map([...s.object].map(([o, i]) => [o, flip(i)])), goroutine: new Map([...s.goroutine].map(([g, i]) => [g, flip(i)])), spans: new Map([...s.spans].map(([l, x]) => [flip(l), x])) }
    const waits = (m: Metro) => names(m).filter((n) => n.endsWith('receive'))
    expect(waits(makeMetro(sum, sum, tr, flipped))).toEqual(waits(makeMetro(sum, sum, tr, s)).reverse())
  })

  it('has those that are visited most next to the processors', () => {
    const visit = (what: string, n: number) => Array.from({ length: n }, () => [`1 block ? ${what}`, '1 wake', '1 run']).flat()
    const order = (...n: number[]) => names(build(play(1, '1 run', ...visit('receive', n[0]), ...visit('lock', n[1]), ...visit('sleep', n[2]), ...visit('network', n[3]))).metro).map((s) => s.split(' ').pop())
    expect(order(1, 1, 1, 1)).toEqual(['receive', 'lock', 'queue', 'cpu', 'sleep', 'network'])
    expect(order(9, 1, 1, 1)).toEqual(['receive', 'queue', 'cpu', 'lock', 'sleep', 'network'])
    expect(order(1, 9, 1, 1)).toEqual(['receive', 'lock', 'queue', 'cpu', 'sleep', 'network'])
    expect(order(1, 1, 1, 9)).toEqual(['receive', 'lock', 'sleep', 'queue', 'cpu', 'network'])
  })

  it('has gray lines for goroutines that are not of the run', () => {
    const sum = handoff()
    const view = { ...sum, goroutines: [...sum.goroutines, goroutine(9, { intervals: [{ start: 100, end: 200, state: 'blocked' }] })] }
    const { metro: m } = build(sum, view)
    expect(m.colors.of.has(9)).toBe(false)
    expect(m.colors.of.get(1)).toBe(FIRST)
    expect(m.stops.get(9)).toMatchObject([{ from: 0, to: 9 }])
    expect(names(m)).toContain('?')
  })
})

describe('with goroutines that share a lane', () => {
  it('still has a line for each of them', () => {
    const crowd = play(31, '1 run', ...Array.from({ length: 30 }, (_, i) => `${i + 2} create 1`), ...Array.from({ length: 30 }, (_, i) => [`${i + 2} run`, `${i + 2} block ch receive`]).flat())
    const tr = makeTrack(crowd)
    const s = makeSequence(crowd, tr, makeLanes(crowd, tr, new Set(['w'])))
    expect(s.list).toHaveLength(3)
    const m = makeMetro(crowd, crowd, tr, s)
    expect(m.stops.size).toBe(31)
    expect(m.places[names(m).indexOf('ch receive')].rows).toBe(30)
    // An object is still the same place as its lane.
    expect(m.places.map((p) => p.object?.key)).toContain('channel ch')
    expect(lineUnder(m, layoutMetro(m, { width: 800, height: 400 }, 100, m.end), byEvent, 'event', 700, -50)).toBeNull()
  })
})

describe('where they are', () => {
  it('is by position, until the end of the track', () => {
    expect(stopAt(metro, SEND, 1.9)).toBeNull()
    expect(stopAt(metro, SEND, 2)).toMatchObject({ place: 0 })
    expect(stopAt(metro, SEND, 4)).toMatchObject({ place: 1 })
    expect(stopAt(metro, SEND, 6)).toBeNull() // it has ended
    const stuck = build(play(1, '1 run', '1 block ch receive')).metro
    expect(stopAt(stuck, 1, stuck.end)).toMatchObject({ state: 'blocked' })
    expect([lastStop(metro, MAIN), lastStop(metro, 99)]).toEqual([metro.stops.get(MAIN)![4], undefined])
  })

  it('is known for the one they leave in a step', () => {
    const stops = metro.stops.get(MAIN)!
    expect([1, 3, 5, 7, 8].map((k) => leftAt(metro, MAIN, k))).toEqual(stops)
    expect([0, 2, 6, 9].map((k) => leftAt(metro, MAIN, k))).toEqual([undefined, undefined, undefined, undefined])
    expect(leftAt(metro, 99, 1)).toBeUndefined()
  })

  it('counts who is where', () => {
    expect([0, 3, 4, 5, 6, 8].map((k) => crowds(metro, k))).toEqual([[1, 0, 0], [1, 0, 1], [0, 1, 1], [1, 1, 0], [1, 0, 0], [0, 0, 0]])
  })

  it('names the places of a step, first where its goroutine goes', () => {
    expect(placesOf(metro, MAIN, 3)).toEqual([2, 1])
    expect(placesOf(metro, MAIN, 5)).toEqual([0, 2, 1])
    expect(placesOf(metro, SEND, 2)).toEqual([0, 1]) // from where main was
    expect(placesOf(metro, SEND, 6)).toEqual([1]) // it ends there
    expect(placesOf(metro, SEND, 5)).toEqual([1, 1]) // it stays
    expect(placesOf(metro, MAIN, 0)).toEqual([0])
  })
})

describe('layoutMetro', () => {
  const room = { width: 800, height: 400 }
  const layout = layoutMetro(metro, room, 100, 5)

  it('fits everything when it can', () => {
    expect([layout.from, layout.height]).toEqual([0, 400])
    expect(layout.x(0)).toBe(100)
    expect(layout.x(metro.end)).toBeLessThan(800)
    expect(layout.x(metro.end)).toBeGreaterThan(770)
    for (const at of [0, 3.5, 9]) expect(layout.along(layout.x(at))).toBeCloseTo(at)
    const bands = metro.places.map((_, i) => layout.band(i))
    bands.slice(1).forEach((b, i) => expect(b.top).toBeCloseTo(bands[i].top + bands[i].height + 5))
    expect(bands[0].top).toBeCloseTo(400 - bands[2].top - bands[2].height) // in the middle
  })

  it('has row 0 next to the processors', () => {
    const many = build(play(3, '1 run', '2 create 1', '3 create 1', '2 run', '3 run', '2 block ch receive', '3 block ch receive')).metro
    expect(names(many)).toEqual(['queue', 'cpu', 'ch receive'])
    const l = layoutMetro(many, room, 100, 0)
    const y = (place: number) => [0, 1].map((row) => l.y({ place, row }))
    expect(y(0)[0] - y(0)[1]).toBeCloseTo(l.row)
    expect(y(1)[1] - y(1)[0]).toBeCloseTo(l.row)
    expect(y(2)[1] - y(2)[0]).toBeCloseTo(l.row)
  })

  it('keeps every row inside of its band', () => {
    metro.places.forEach((p, place) => {
      const b = layout.band(place)
      for (let row = 0; row < p.rows; row++) {
        const y = layout.y({ place, row })
        expect(y).toBeGreaterThan(b.top)
        expect(y).toBeLessThan(b.top + b.height)
        expect(layout.placeAt(y)).toBe(place)
      }
      expect(layout.placeAt(b.top + b.height + 1)).toBe(-1)
    })
  })

  it('moves along when a run is long', () => {
    const long = { ...metro, end: 1000 }
    const at = (line: number) => layoutMetro(long, room, 100, line)
    expect([at(0).from, at(20).from]).toEqual([0, 0])
    const middle = at(500)
    expect(middle.x(500)).toBeGreaterThan(100 + 680 * 0.55)
    expect(middle.x(500)).toBeLessThan(100 + 680 * 0.65)
    expect(at(1000).to).toBeCloseTo(1000)
    expect(at(1000).x(1000)).toBeCloseTo(780)
    expect(middle.step).toBe(7)
  })

  it('has lower rows when there are many, but always room for the name of a place', () => {
    const crowd = { ...metro, places: metro.places.map((p, i) => ({ ...p, rows: [80, 1, 60][i] })) }
    const l = layoutMetro(crowd, { width: 800, height: 550 }, 100, 0)
    expect(l.row).toBeLessThan(NAME_ROW)
    expect(l.height).toBe(550)
    expect(l.band(1).height).toBe(18)
    expect(l.band(2).top + l.band(2).height).toBeLessThanOrEqual(550)
    // Hundreds and thousands of them get less than a pixel each.
    const more = { ...crowd, places: crowd.places.map((p) => ({ ...p, rows: p.rows * 30 })) }
    const low = layoutMetro(more, { width: 800, height: 550 }, 100, 0)
    expect(low.height).toBe(550)
    expect(low.row).toBeLessThan(0.2)
    expect(low.y({ place: 2, row: 1799 })).toBeLessThan(low.band(2).top + low.band(2).height)
    expect(low.band(0).height / low.band(2).height).toBeCloseTo(80 / 60, 1) // how high a place is says how many are there
  })

  it('is higher than the window when there are too many places', () => {
    const places = Array.from({ length: 40 }, () => metro.places[2])
    const high = layoutMetro({ ...metro, places: [...metro.places, ...places] }, { width: 800, height: 550 }, 100, 0)
    expect(high.height).toBeGreaterThan(550)
    expect(high.band(42).top + high.band(42).height).toBeCloseTo(high.height - 6)
  })

  it('has rows that can be told apart also then, unless there are too many of those as well', () => {
    const with40 = (rows: number) => {
      const places = Array.from({ length: 40 }, () => metro.places[2])
      const crowded = { ...metro.places[1], rows }
      return layoutMetro({ ...metro, places: [crowded, ...places] }, { width: 800, height: 550 }, 100, 0)
    }
    expect(with40(3).row).toBeCloseTo(2.5)
    expect(with40(80).row).toBeCloseTo(2.5)
    expect(with40(80).band(0).height).toBeCloseTo(80.55 * 2.5)
    const many = with40(2000)
    expect(many.row).toBeLessThan(0.2)
    expect(many.band(0).height).toBeCloseTo(18 + 550 * 0.4, 0)
  })

  it('takes a window without any room', () => {
    const none = layoutMetro(metro, { width: 0, height: 0 }, 0, 3)
    expect(Number.isFinite(none.x(3)) && Number.isFinite(none.y({ place: 0, row: 0 }))).toBe(true)
  })
})

describe('the lines', () => {
  const layout = layoutMetro(metro, { width: 800, height: 400 }, 100, 5)
  const y = (place: number, row = 0) => layout.y({ place, row })

  it('get to another place within half a step', () => {
    const legs = legsOf(metro, layout, MAIN, byEvent, 'event')
    expect(legs).toHaveLength(5)
    expect(legs[2]).toEqual({ start: layout.x(3), there: layout.x(3.5), end: layout.x(5), from: y(1), y: y(2), dense: false })
    expect(legs[0].from).toBe(legs[0].y)
    expect(legsOf(metro, layout, SEND, byEvent, 'event')[0].from).toBe(y(1)) // where main was
  })

  it('do not take longer to get somewhere than they are there', () => {
    const short = { ...metro, stops: new Map([[MAIN, [{ ...metro.stops.get(MAIN)![0], from: 3, to: 3.2 }]]]) }
    expect(legsOf(short, layout, MAIN, byEvent, 'event')[0].there).toBeCloseTo(layout.x(3.2))
  })

  it('go straight up and down in real time', () => {
    const axis = axisOf(track, 'time')
    const legs = legsOf(metro, layout, MAIN, axis, 'time')
    expect(legs.every((l) => l.start === l.there)).toBe(true)
    expect(legs[2].start).toBeCloseTo(layout.x(1.8))
  })

  it('are dense where there is no room between them, which depends on the place', () => {
    const crowd = { ...metro, places: metro.places.map((p, i) => ({ ...p, rows: [1, 1, 900][i] })) }
    const l = layoutMetro(crowd, { width: 800, height: 400 }, 100, 5)
    expect(legsOf(crowd, l, MAIN, byEvent, 'event').map((leg) => leg.dense)).toEqual([false, false, true, false, false])
    expect(l.pitch(2)).toBeLessThan(0.5)
    expect(l.y({ place: 2, row: 1 }) - l.y({ place: 2, row: 0 })).toBeCloseTo(l.pitch(2))
    expect(l.y({ place: 0, row: 0 })).toBeCloseTo(l.band(0).top + l.band(0).height / 2)
  })

  it('are left out where they can not be seen', () => {
    const part = { ...layout, from: 3.2, to: 4.8 }
    expect(legsOf(metro, part, MAIN, byEvent, 'event')).toHaveLength(1)
    expect(legsOf(metro, part, MAIN, byEvent, 'event')[0].from).toBe(y(1))
    expect(legsOf(metro, { ...layout, from: 6.5, to: 9 }, SEND, byEvent, 'event')).toEqual([])
  })

  it('have the dot on them at any time', () => {
    const at = (along: number, goId = MAIN) => heightAt(metro, layout, goId, along, byEvent, 'event')
    expect(at(3)).toBe(y(1))
    expect(at(3.25)).toBeCloseTo((y(1) + y(2)) / 2)
    expect(at(3.125)).toBeCloseTo(y(1) + (y(2) - y(1)) * 0.15625) // a quarter of the way along the curve
    expect([at(3.5), at(4.9)]).toEqual([y(2), y(2)])
    expect(at(2, SEND)).toBe(y(1))
    expect(at(1.5, SEND)).toBeNull()
    // In real time it is there at once.
    expect(heightAt(metro, layout, MAIN, 3, byEvent, 'time')).toBe(y(2))
  })

  it('can be found under the pointer, the closest one', () => {
    const find = (along: number, py: number, pace: 'event' | 'time' = 'event') => lineUnder(metro, layout, pace === 'event' ? byEvent : axisOf(track, 'time'), pace, layout.x(along), py)
    expect(find(4.5, y(2) + 5)).toBe(MAIN)
    expect(find(4.5, y(1) - 5)).toBe(SEND)
    expect(find(4.5, y(2) + 12)).toBeNull()
    expect(find(8.5, y(1))).toBeNull() // all have ended
    expect(find(2.5, y(2), 'time')).toBe(MAIN) // it waits from 1.8 to 3.6
    const close = { ...layout, row: 4, y: (s: { place: number; row: number }) => 100 + s.place * 4 }
    expect([100, 104, 108].map((py) => lineUnder(metro, close, byEvent, 'event', layout.x(4.9), py))).toEqual([null, SEND, MAIN])
    const near = { ...layout, row: 30, y: (s: { place: number; row: number }) => 100 + s.place * 10 }
    expect([112, 118].map((py) => lineUnder(metro, near, byEvent, 'event', layout.x(4.9), py))).toEqual([SEND, MAIN])
  })

  it('have wake-ups that can be found by their dots', () => {
    const [x, at] = [layout.x(5), y(2)]
    expect(pullUnder(metro, layout, byEvent, x + 4, at - 4)).toBe(5)
    expect(pullUnder(metro, layout, byEvent, x, y(1))).toBeNull()
    expect(pullUnder(metro, layout, byEvent, x + 9, at)).toBeNull()
    expect(pullUnder(metro, layout, axisOf(track, 'time'), layout.x(3.6), at)).toBe(5)
    const two = { ...metro, pulls: [null, metro.pulls[5], metro.pulls[5], null], end: 1000 }
    const l = layoutMetro(two, { width: 800, height: 400 }, 100, 0)
    expect([1, 2].map((k) => pullUnder(two, l, byEvent, l.x(k) + 1, l.y(metro.pulls[5]!.at)))).toEqual([1, 2])
  })
})

describe('dimmed', () => {
  it('is every other place when an object is picked', () => {
    const dim = (key: string) => metro.places.map((p) => dimmed(p, focusOn(seq, key), seq))
    expect(dim('channel ch')).toEqual([true, true, false])
    expect(dim('g1')).toEqual([false, false, false])
    expect(dim('')).toEqual([false, false, false])
  })
})

describe('the names of places', () => {
  const place = (more: Partial<Place>): Place => ({ what: 'wait', wait: '', category: 'other', rows: 1, ...more })
  const text = (p: Place) => Object.values(placeText(p, L))
  it('say what they wait for and to do what', () => {
    expect(text(metro.places[2])).toEqual(['ch', '', 'to receive'])
    expect(text(place({ object: { key: '', kind: 'channel', name: 'reply', number: '#2' }, wait: 'send' }))).toEqual(['reply', '#2', 'to send'])
    expect(text(metro.places[0])).toEqual(['runnable', '', 'waiting for a core'])
    expect(text(place({ what: 'cpu', rows: 3 }))).toEqual(['CPU', '', 'up to 3 at once'])
    expect(text(place({ what: 'cpu' }))).toEqual(['CPU', '', 'one at a time'])
  })
  it('say when there is no name for it, but not for what never has one', () => {
    expect(text(place({ wait: 'receive' }))).toEqual(['to receive', '', 'name unknown'])
    expect(text(place({}))).toEqual(['blocked', '', 'name unknown'])
    expect(text(place({ wait: 'sleep' }))).toEqual(['sleep', '', ''])
    expect(text(place({ wait: 'wait for debug call' }))).toEqual(['wait for debug call', '', ''])
  })
  it('tell the inside of a library function from an object', () => {
    const library = (name: string) => place({ object: { key: '', kind: 'library', name, number: '' } })
    expect(text(library('http.Get'))).toEqual(['http.Get', '', 'inside'])
    expect(text(library('garbage collector'))).toEqual(['garbage collector', '', ''])
    expect(placeTooltip(library('http.Get'), L)).toBe('inside http.Get')
  })
  it('are written in full in a tooltip', () => {
    expect(placeTooltip(metro.places[2], L)).toBe('channel ch · to receive')
    expect(placeTooltip(place({ object: { key: '', kind: 'mutex', name: 'mu', number: '#2' }, wait: 'lock' }), L)).toBe('mutex mu #2 · to lock')
    expect(placeTooltip(place({ wait: 'sleep' }), L)).toBe('sleep')
  })
})

describe('with a trace of nothing', () => {
  it('is an empty map', () => {
    const { metro: m } = build({ startTime: 0, endTime: 0, goroutines: [], edges: [] })
    expect(names(m)).toEqual(['queue', 'cpu'])
    expect(crowds(m, 0)).toEqual([0, 0])
    expect(layoutMetro(m, { width: 800, height: 400 }, 100, 0).x(1)).toBe(780)
  })
})
