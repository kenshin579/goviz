import { describe, it, expect } from 'vitest'
import { t } from './i18n'
import {
  HEAD, ROW, approach, axisOf, focusOn, headerLines, labelOf, layoutOf, lineAt, makeSequence, markAt, pathOf, revealAcross, spanAt, stepsWithin, touches,
  type Mark,
} from './sequence'
import { makeTrack, type Step } from './steps'
import { goroutine, handoff } from './testTrace'
import type { TraceEvent, TraceSummary } from './types'

const trace = handoff()
const track = makeTrack(trace) // 9 steps, time 100 to 200
const seq = makeSequence(trace, track) // lanes: send, ch, main
const [SEND, CH, MAIN] = [0, 1, 2]
const byEvent = axisOf(track, 'event')

describe('makeSequence', () => {
  it('has a mark for every step that is between two lanes', () => {
    const { category: _, ...first } = seq.marks[2]!
    expect(first).toEqual({ step: 2, kind: 'start', from: MAIN, to: SEND })
    expect(seq.marks[3]).toEqual({ step: 3, kind: 'wait', from: MAIN, via: CH, category: 'channel' })
    expect(seq.marks[5]).toEqual({ step: 5, kind: 'wake', from: SEND, via: CH, to: MAIN, woken: MAIN, category: 'channel' })
    expect([0, 1, 4, 6, 7, 8].map((k) => seq.marks[k])).toEqual([null, null, null, null, null, null])
  })

  it('lets the arrow start at the sender when that one was waiting', () => {
    const sum = handoff()
    Object.assign(sum.events!.find((e) => e.kind === 'wake')!, { op: 'send', byOp: 'receive' })
    const s = makeSequence(sum, makeTrack(sum))
    const [main, send] = [s.goroutine.get(1), s.goroutine.get(2)]
    expect(s.marks[5]).toMatchObject({ from: main, to: send, woken: main })
  })

  it('leaves out ends that are not known', () => {
    const sum = handoff()
    const wake = sum.events!.find((e) => e.kind === 'wake')!
    delete wake.by
    delete wake.object
    const m = makeSequence(sum, makeTrack(sum)).marks[5]!
    expect([m.from, m.via]).toEqual([undefined, undefined])
    expect(m.to).toBe(m.woken)
  })

  it('follows what every goroutine does, from step to step', () => {
    const spans = (lane: number) => seq.spans.get(lane)!.map((s) => [s.state, s.from, s.to])
    expect(spans(MAIN)).toEqual([['runnable', 0, 1], ['running', 1, 3], ['blocked', 3, 5], ['runnable', 5, 7], ['running', 7, 8]])
    expect(spans(SEND)).toEqual([['runnable', 2, 4], ['running', 4, 6]])
    expect(seq.spans.has(CH)).toBe(false)
  })

  it('has one span when only the event is new, and knows what began it', () => {
    const sum = handoff()
    sum.events!.splice(2, 0, { time: 105, kind: 'yield', goId: 1, state: 'running' })
    const s = makeSequence(sum, makeTrack(sum))
    const running = s.spans.get(s.goroutine.get(1)!)!.find((x) => x.state === 'running')!
    expect(running).toMatchObject({ from: 1, to: 4, event: { kind: 'run' } })
  })

  it('shows goroutines without steps where they are in time', () => {
    const other = goroutine(9, { intervals: [{ start: 90, end: 125, state: 'blocked' }, { start: 125, end: 200, state: 'running' }] })
    const events: TraceEvent[] = [...trace.events!.slice(0, 4), { time: 125, kind: 'run', goId: 9, state: 'running' }, ...trace.events!.slice(4)]
    const s = makeSequence({ ...trace, goroutines: [...trace.goroutines, other], events }, track)
    expect(s.spans.get(s.goroutine.get(9)!)!.map((x) => [x.state, x.from, x.to])).toEqual([['blocked', 0, 3.5], ['running', 3.5, 9]])
  })

  it('knows what one from before the trace did at the start', () => {
    const sum = handoff()
    sum.goroutines.push(goroutine(3))
    sum.events!.splice(1, 0, { time: 100, kind: 'existing', goId: 3, state: 'blocked' })
    sum.events!.splice(5, 0, { time: 125, kind: 'wake', goId: 3, by: 1, state: 'runnable' })
    const s = makeSequence(sum, makeTrack(sum))
    expect(s.spans.get(s.goroutine.get(3)!)!.map((x) => [x.state, x.from, x.to])).toEqual([['blocked', 0, 4], ['runnable', 4, 10]])
  })

  it('lists who never woke', () => {
    expect(seq.stuck).toEqual([])
    const sum = handoff()
    sum.events = sum.events!.filter((e) => e.time < 140)
    const s = makeSequence(sum, makeTrack(sum))
    expect(s.stuck).toEqual([s.goroutine.get(1)])
  })

  it('does not say that of goroutines of the runtime, which only wait for work', () => {
    const idle = goroutine(9, { intervals: [{ start: 100, end: 200, state: 'blocked' }] })
    const events: TraceEvent[] = [{ time: 100, kind: 'existing', goId: 9, state: 'blocked' }, ...trace.events!]
    expect(makeSequence({ ...trace, goroutines: [...trace.goroutines, idle], events }, track).stuck).toEqual([])
  })
})

describe('the axis', () => {
  it('has a row for every step, or goes by time and is as long', () => {
    expect([0, 3.5, 9].map(byEvent)).toEqual([0, 3.5, 9])
    const byTime = axisOf(track, 'time')
    expect([0, 3, 9].map((p) => Math.round(byTime(p) * 100) / 100)).toEqual([0, 1.8, 9]) // step 3 is at 120
  })

  it('takes a run that took no time', () => {
    const none = makeTrack({ startTime: 5, endTime: 5, goroutines: [], edges: [] })
    expect(axisOf(none, 'time')(1)).toBe(1)
  })

  it('has the line for now below the current step, or at the current time', () => {
    expect([0, 3, 3.9, 9].map((p) => lineAt(track, p, 'event'))).toEqual([0.5, 3.5, 3.5, 9])
    expect(lineAt(track, 3, 'time')).toBeCloseTo(1.8)
    expect(lineAt(track, 9, 'time')).toBe(9)
  })
})

describe('approach', () => {
  it('comes closer without going past it, and gets there', () => {
    let line = 0
    for (let ms = 0; ms < 600; ms += 16) {
      const next = approach(line, 1, 16)
      expect(next).toBeGreaterThanOrEqual(line)
      expect(next).toBeLessThanOrEqual(1)
      line = next
    }
    expect(line).toBe(1)
    expect(approach(3, 1, 16)).toBeLessThan(3)
  })
})

describe('layoutOf', () => {
  const room = { width: 800, height: 500 }
  it('shares the width, with wide lanes in the middle', () => {
    const few = layoutOf(2, room, 0)
    expect([few.width, few.lane]).toEqual([800, 190])
    expect(few.x(0) + few.x(1)).toBe(800)
    const some = layoutOf(8, room, 0)
    expect([some.lane, some.x(0), some.x(7)]).toEqual([100, 50, 750])
  })
  it('is wider than the window when there are many', () => {
    const many = layoutOf(100, room, 0)
    expect(many.width).toBe(100 * many.lane)
    expect(many.width).toBeGreaterThan(800)
  })
  it('knows the lane and the row of a point', () => {
    const l = layoutOf(2, room, 4.5)
    expect([0, 1].map((i) => l.laneAt(l.x(i)))).toEqual([0, 1])
    expect([l.laneAt(5), l.laneAt(795)]).toEqual([-1, -1])
    for (const r of [0, 4.5, 7]) expect(l.row(l.y(r))).toBeCloseTo(r)
    expect(l.y(5) - l.y(4)).toBe(ROW)
    expect(l.y(4.5)).toBeGreaterThan(HEAD)
  })
  it('takes no lanes at all', () => {
    expect(layoutOf(0, room, 0).width).toBe(800)
  })
})

describe('stepsWithin', () => {
  it('is every step in a range of rows, also when they are uneven', () => {
    expect(stepsWithin(9, byEvent, 2, 5)).toEqual([2, 5])
    expect(stepsWithin(9, byEvent, -3, 99)).toEqual([0, 9])
    expect(stepsWithin(9, byEvent, 20, 30)).toEqual([9, 9])
    expect(stepsWithin(9, axisOf(track, 'time'), 1, 3)).toEqual([3, 5]) // at 120 and 130
  })
})

describe('arrows', () => {
  const mark = (from?: number, via?: number, to?: number): Mark => ({ step: 0, kind: 'wake', from, via, to, category: 'channel' })
  it('go through the object when it is between the ends, and turn back at it when not', () => {
    expect(pathOf(mark(0, 1, 2))).toEqual([0, 2])
    expect(pathOf(mark(2, 1, 0))).toEqual([2, 0])
    expect(pathOf(mark(0, 5, 2))).toEqual([0, 5, 2])
    expect(pathOf(mark(3, 1, 5))).toEqual([3, 1, 5])
    expect(pathOf(mark(3, 1, 3))).toEqual([3, 1, 3])
    expect(pathOf(mark(undefined, 1, 2))).toEqual([1, 2])
    expect(pathOf(mark(undefined, undefined, 2))).toEqual([2])
  })

  it('are found near them, the closest one', () => {
    const l = layoutOf(3, { width: 600, height: 600 }, 5)
    const at = (x: number, row: number, dy = 0) => markAt(seq, l, byEvent, x, l.y(row) + dy)
    expect(at(l.x(CH), 5, 3)).toBe(5)
    expect(at(l.x(SEND) + 40, 5)).toBe(5)
    expect(at(l.x(SEND) + 40, 3)).toBeNull() // that wait is between ch and main
    expect(at(l.x(CH), 5, 13)).toBeNull()
    expect(at(l.x(CH), 4)).toBeNull() // no mark there
    // By time they can be very close to each other.
    const byTime = axisOf({ ...track, end: 940 }, 'time')
    expect(l.y(byTime(5)) - l.y(byTime(3))).toBeLessThan(8)
    expect([3, 5].map((k) => markAt(seq, l, byTime, l.x(CH) + 20, l.y(byTime(k))))).toEqual([3, 5])
  })
})

describe('spanAt', () => {
  it('is what a goroutine did then', () => {
    expect(spanAt(seq, MAIN, byEvent, 3.2)?.state).toBe('blocked')
    expect(spanAt(seq, MAIN, byEvent, 5)?.state).toBe('runnable')
    expect(spanAt(seq, SEND, byEvent, 1)).toBeNull()
    expect(spanAt(seq, CH, byEvent, 3)).toBeNull()
  })
})

describe('focus', () => {
  it('is on a goroutine and its arrows, or on an object and all who use it', () => {
    const main = focusOn(seq, 'g1')!
    expect([main.lane, [...main.bright]]).toEqual([MAIN, [MAIN]])
    const ch = focusOn(seq, 'channel ch')!
    expect([ch.lane, [...ch.bright].sort()]).toEqual([CH, [SEND, CH, MAIN]])
    expect(touches(ch, seq.marks[5]!)).toBe(true)
    expect(touches(ch, seq.marks[2]!)).toBe(false) // a start is not about the channel
    expect(touches(main, seq.marks[2]!)).toBe(true)
  })
  it('leaves those out that have nothing to do with the object', () => {
    const sum = handoff()
    sum.goroutines.push(goroutine(3))
    sum.events!.push({ time: 190, kind: 'wake', goId: 3, by: 1 })
    const s = makeSequence(sum, makeTrack(sum))
    expect(focusOn(s, 'channel ch')!.bright.has(s.goroutine.get(3)!)).toBe(false)
  })
  it('is on nothing without a lane', () => {
    expect(focusOn(seq, '')).toBeNull()
    expect(focusOn(seq, 'g99')).toBeNull()
  })
})

describe('revealAcross', () => {
  const l = layoutOf(50, { width: 640, height: 400 }, 0) // 10 lanes fit
  const visible = (lane: number, left: number) => l.x(lane) - l.lane / 2 >= left && l.x(lane) + l.lane / 2 <= left + 640
  it('stays when everything can be seen', () => {
    expect(revealAcross([2, 5], 2, l, 0, 640)).toBeNull()
    expect(revealAcross([0], 0, l, 0, 640)).toBeNull()
    expect(revealAcross([49], 49, l, l.width - 640, 640)).toBeNull()
  })
  it('scrolls so that all of them can be seen', () => {
    const left = revealAcross([20, 26], 20, l, 0, 640)!
    expect([20, 26].map((i) => visible(i, left))).toEqual([true, true])
    expect(revealAcross([20, 26], 20, l, left, 640)).toBeNull()
  })
  it('goes to the main one when they are too far apart', () => {
    const left = revealAcross([0, 40], 40, l, 0, 640)!
    expect(visible(40, left)).toBe(true)
    expect(revealAcross([0, 40], 40, l, left, 640)).toBeNull()
  })
  it('stays inside of the picture', () => {
    expect(revealAcross([49], 49, l, 0, 640)).toBe(l.width - 640)
    expect(revealAcross([0], 0, l, 900, 640)).toBe(0)
  })
})

describe('labelOf', () => {
  const lineOf = (site: number) => [0, 8, 9, 13][site]
  const [EN, KO] = [t('en'), t('ko')]
  const step = (e: Partial<TraceEvent>, more: Partial<Step> = {}): Step => ({
    time: 0, event: { time: 0, kind: 'wake', goId: 1, ...e }, site: 2, bySite: 3, begins: false, forever: false, returned: false, ...more,
  })
  const wake: Mark = { step: 0, kind: 'wake', from: 0, via: 1, to: 2, woken: 2, category: 'channel' }
  const lone: Mark = { step: 0, kind: 'wake', to: 2, woken: 2, category: 'other' }

  it('has the lines the value went from and to', () => {
    expect(labelOf(step({ byOp: 'send' }), wake, false, lineOf, KO)).toBe('13행 → 9행')
    expect(labelOf(step({ byOp: 'receive' }), wake, false, lineOf, KO)).toBe('9행 → 13행')
    expect(labelOf(step({ byOp: 'send' }, { bySite: 0 }), wake, false, lineOf, EN)).toBe('L9')
  })
  it('has the call that ended the wait', () => {
    const say = (byOp: TraceEvent['byOp']) => labelOf(step({ byOp }), wake, false, lineOf, EN)
    expect([say('unlock'), say('close'), say('done'), say('cancel'), say('signal'), say('timer')]).toEqual(['Unlock', 'close', 'Done', 'cancel', 'Signal', 'time is up'])
    expect(labelOf(step({ byOp: 'done' }, { returned: true }), wake, false, lineOf, KO)).toBe('모두 끝남')
  })
  it('says what it knows about the others', () => {
    expect(labelOf(step({}), wake, false, lineOf, KO)).toBe('9행 풀림')
    expect(labelOf(step({}, { site: 0 }), wake, false, lineOf, KO)).toBe('')
    expect(labelOf(step({ reason: 'network' }), lone, false, lineOf, KO)).toBe('네트워크')
    expect(labelOf(step({ reason: 'something new' }), lone, false, lineOf, KO)).toBe('something new')
  })
  it('says more about the current step', () => {
    const wait: Mark = { ...wake, kind: 'wait', to: undefined, woken: undefined }
    const e = step({ kind: 'block', op: 'receive' })
    expect([false, true].map((now) => labelOf(e, wait, now, lineOf, KO))).toEqual(['', '9행에서 기다림'])
    expect(labelOf(e, { ...wait, via: undefined }, false, lineOf, KO)).toBe('받기 대기')
    const start: Mark = { ...wake, kind: 'start' }
    expect([false, true].map((now) => labelOf(step({ kind: 'create' }), start, now, lineOf, KO))).toEqual(['', 'go'])
  })
})

describe('headerLines', () => {
  const upTo = (n: number) => (text: string) => text.length <= n
  it('has the number below the name', () => {
    expect(headerLines('worker', '2', upTo(8))).toEqual(['worker', '2'])
    expect(headerLines('main', '', upTo(8))).toEqual(['main', ''])
  })
  it('breaks a long name where it makes sense', () => {
    expect(headerLines('TestPool:23', '', upTo(8))).toEqual(['TestPool', ':23'])
    expect(headerLines('pool.results', '#1', upTo(12))).toEqual(['pool.results', '#1'])
    expect(headerLines('pool.results', '#1', upTo(11))).toEqual(['pool', '.results #1'])
    expect(headerLines('TestFanOutFanIn', '', upTo(9))).toEqual(['TestFan', 'OutFanIn'])
    expect(headerLines('가비지 컬렉터', '', upTo(5))).toEqual(['가비지', '컬렉터'])
  })
  it('cuts what is still too long, but never the number', () => {
    expect(headerLines('api.ServeHTTP', '12', upTo(8))).toEqual(['api', '.Ser… 12'])
    expect(headerLines('verylongname', '3', upTo(8))).toEqual(['verylon…', '3'])
    const [first, second] = headerLines('SomethingQuiteLongIndeedHere', '7', upTo(10))
    expect([first, second]).toEqual(['Something', 'QuiteLo… 7'])
  })
  it('measures the two lines on their own', () => {
    expect(headerLines('pool.results', '', (s, line) => s.length <= (line ? 5 : 8))).toEqual(['pool', '.res…'])
  })
})

describe('with a trace of nothing', () => {
  it('has a sequence all the same', () => {
    const none: TraceSummary = { startTime: 0, endTime: 1, goroutines: [], edges: [] }
    const s = makeSequence(none, makeTrack(none))
    expect([s.list, s.marks, s.stuck]).toEqual([[], [null], []])
  })
})
