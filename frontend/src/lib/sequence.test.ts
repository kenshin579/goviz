import { describe, it, expect } from 'vitest'
import { axisOf } from './axis'
import { t } from './i18n'
import { makeLanes, takeOut } from './lanes'
import { HEAD, ROW, focusOn, headerLines, labelOf, layoutOf, linkName, makeSequence, markAt, membersAt, pathOf, revealAcross, spanAt, touches, type Mark } from './sequence'
import { makeTrack, type Step } from './steps'
import { goroutine, handoff, play } from './testTrace'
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
    expect(seq.stuck.size).toBe(0)
    const sum = handoff()
    sum.events = sum.events!.filter((e) => e.time < 140)
    const s = makeSequence(sum, makeTrack(sum))
    expect([...s.stuck]).toEqual([[s.goroutine.get(1), 1]])
  })

  it('does not say that of goroutines of the runtime, which only wait for work', () => {
    const idle = goroutine(9, { intervals: [{ start: 100, end: 200, state: 'blocked' }] })
    const events: TraceEvent[] = [{ time: 100, kind: 'existing', goId: 9, state: 'blocked' }, ...trace.events!]
    expect(makeSequence({ ...trace, goroutines: [...trace.goroutines, idle], events }, track).stuck.size).toBe(0)
  })
})

// main starts 2 and 3, which wait for each other and then for good. Both share a lane.
const pair = play(
  4, '1 run', '2 create 1', '3 create 1', '4 create 1', '2 run', '2 block ch receive', '3 run', '2 wake 3 send', '3 block ch receive', '2 run', '2 block ch receive', '4 run', '3 wake 4 send', '4 end', '3 run', '3 block ch receive', '1 end',
)
pair.goroutines[3].label = 'x'
const pairTrack = makeTrack(pair)
const shared = makeSequence(pair, pairTrack, makeLanes(pair, pairTrack, new Set(['w'])))
const [BOTH, X] = [shared.goroutine.get(2)!, shared.goroutine.get(4)!]
const stepOf = (kind: string, goId: number) => pairTrack.steps.findIndex((s) => s.event?.kind === kind && s.event.goId === goId)

describe('goroutines that share a lane', () => {
  it('are one lane that is as busy as the busiest', () => {
    expect(shared.list[BOTH]).toMatchObject({ name: 'w', number: '×2', count: 2 })
    expect(shared.goroutine.get(3)).toBe(BOTH)
    expect([...shared.crowds.keys()]).toEqual([BOTH])
    expect([...shared.of.keys()]).toEqual([1, 2, 3, 4])
    const [first, last] = [shared.spans.get(BOTH)![0], shared.spans.get(BOTH)!.slice(-1)[0]]
    expect([first.state, last.state]).toEqual(['runnable', 'blocked'])
    // While 2 waits 3 runs, so the lane does.
    expect(spanAt(shared.spans.get(BOTH), byEvent, stepOf('run', 3) + 0.5)?.state).toBe('running')
    expect(spanAt(shared.of.get(2), byEvent, stepOf('run', 3) + 0.5)?.state).toBe('blocked')
  })

  it('have arrows that begin and end in it, through the object or not', () => {
    const wake = shared.marks[stepOf('wake', 2)]!
    expect(wake).toMatchObject({ from: BOTH, to: BOTH, woken: BOTH })
    expect(pathOf(wake)).toEqual([BOTH, wake.via, BOTH])
    expect(pathOf({ ...wake, via: undefined })).toEqual([BOTH])
  })

  it('are still counted when only one is left', () => {
    const lanes = takeOut(makeLanes(pair, pairTrack, new Set(['w'])), pair.goroutines[1])
    const s = makeSequence(pair, pairTrack, lanes)
    expect(s.goroutine.get(2)).toBe(s.goroutine.get(3)! + 1)
    expect([...s.crowds].map(([lane, c]) => [s.list[lane].number, c.most])).toEqual([['×1', 1]])
    expect(s.spans.get(s.goroutine.get(3)!)).toEqual(s.of.get(3)!.map(({ from, to, state }) => ({ from, to, state })))
  })

  it('are counted when they never woke', () => {
    expect([...shared.stuck]).toEqual([[BOTH, 2]])
  })

  it('are named where a step is about them, in the direction of the arrow', () => {
    const at = (k: number) => membersAt(shared, pairTrack.steps[k]?.event)
    expect(at(stepOf('wake', 2))).toEqual([{ lane: BOTH, ids: [3, 2] }])
    expect(at(stepOf('wake', 3))).toEqual([{ lane: BOTH, ids: [3] }]) // 4 has its own lane
    expect(at(stepOf('create', 2))).toEqual([{ lane: BOTH, ids: [2] }])
    expect(at(stepOf('create', 4))).toEqual([])
    expect(membersAt(shared, undefined)).toEqual([])
    const back = { ...pairTrack.steps[stepOf('wake', 2)].event!, byOp: 'receive' as const }
    expect(membersAt(shared, back)[0].ids).toEqual([2, 3])
    expect(membersAt(seq, track.steps[5].event)).toEqual([])
  })

  it('are picked together', () => {
    expect(focusOn(shared, '× w')).toMatchObject({ lane: BOTH, bright: new Set([BOTH]) })
    expect(focusOn(shared, 'channel ch')!.bright).toEqual(new Set([shared.object.get(1), BOTH, X]))
    expect(focusOn(shared, 'g2')).toBeNull()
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
    expect(spanAt(seq.spans.get(MAIN), byEvent, 3.2)?.state).toBe('blocked')
    expect(spanAt(seq.spans.get(MAIN), byEvent, 5)?.state).toBe('runnable')
    expect(spanAt(seq.spans.get(SEND), byEvent, 1)).toBeNull()
    expect(spanAt(seq.spans.get(CH), byEvent, 3)).toBeNull()
  })

  it('still has who was there until the end of the recording', () => {
    const stays = [{ from: 0, to: 9, state: 'blocked' }] as const
    expect(spanAt([...stays], byEvent, 9)).toBeNull()
    expect(spanAt([...stays], byEvent, 9, 9)).toBe(stays[0])
    expect(spanAt([...stays], byEvent, 9, 10)).toBeNull()
  })

  it('finds the same as going through all of them, also when several began at once', () => {
    const sum = play(2, '1 run', '2 create 1', '1 block a receive', '+0 2 run', '+0 1 wake 2 send', '+0 1 run', '2 end', '1 block b receive', '1 wake', '1 run', '1 end')
    const t = makeTrack(sum)
    const s = makeSequence(sum, t)
    for (const pace of ['event', 'time'] as const) {
      const axis = axisOf(t, pace)
      for (const spans of s.spans.values()) {
        for (let row = -0.5; row < t.steps.length + 1; row += 0.25) {
          const all = spans.filter((span) => axis(span.from) <= row && row < axis(span.to))
          expect(spanAt(spans, axis, row)).toBe(all[0] ?? null)
        }
      }
    }
  })
})

describe('linkName', () => {
  const L = { collector: 'GC', others: 'others' }
  it('is what the goroutines have to do with each other', () => {
    expect([2, 3, 5].map((k) => linkName(seq, seq.marks[k]!, L))).toEqual(['go', 'ch', 'ch'])
    expect(linkName(seq, { ...seq.marks[5]!, via: undefined }, L)).toBe('')
  })

  it('has the number of a channel, and the word for the garbage collector', () => {
    const list = [{ key: 'a', kind: 'channel', name: 'ch', number: '#2' }, { key: 'b', kind: 'library', name: 'garbage collector', number: '' }] as const
    const of = (via: number) => linkName({ ...seq, list: [...list] }, { step: 1, kind: 'wait', from: 0, via, category: 'other' }, L)
    expect([of(0), of(1)]).toEqual(['ch #2', 'GC'])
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
    expect([s.list, s.marks, s.stuck.size]).toEqual([[], [null], 0])
  })
})
