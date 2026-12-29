import { describe, it, expect } from 'vitest'
import { get, type Readable } from 'svelte/store'
import { createTraceStore, type TraceStore } from './trace'
import { MAX_LANES } from '../lib/lanes'
import { EVENT_MS, TIME_MS, type Pace } from '../lib/playback'
import { timeAt } from '../lib/steps'
import { goroutine, handoff, MAIN_GO } from '../lib/testTrace'
import type { TraceSummary } from '../lib/types'

const opened = (summary = handoff()) => ({ path: '/tmp/trace.out', example: '', summary })

function loaded(how?: { loop?: boolean; pace?: Pace }) {
  const s = createTraceStore({ loop: () => how?.loop ?? false, pace: () => how?.pace ?? 'event' })
  s.load(opened())
  return s
}

// Two runs, the second one with a goroutine of the runtime next to it.
function twoRuns() {
  const sum = handoff()
  sum.goroutines.push(goroutine(3, { label: 'TestB', intervals: [{ start: 150, end: 190, state: 'running' }] }))
  sum.goroutines.push(goroutine(4, { name: 'runtime.bgsweep', intervals: [{ start: 150, end: 190, state: 'blocked' }] }))
  sum.events!.push({ time: 185, kind: 'run', goId: 3, state: 'running', proc: 0 }, { time: 186, kind: 'block', goId: 4, state: 'blocked' })
  sum.runs = [
    { name: 'TestA', goroutines: [1, 2], start: 100, end: 180 },
    { name: 'TestB', goroutines: [3], start: 180, end: 200 },
  ]
  return sum
}

describe('loading', () => {
  it('starts empty, and nothing can be done then', () => {
    const s = createTraceStore()
    s.seek(2)
    s.nudge(1)
    s.play()
    s.advance(100)
    expect(get(s.summary)).toBeNull()
    expect(get(s.view)).toBeNull()
    expect(get(s.position)).toBe(0)
    expect(get(s.step)).toBe(0)
    expect(get(s.playing)).toBe(false)
  })

  it('shows the first run from its start', () => {
    const s = loaded()
    expect(get(s.path)).toBe('/tmp/trace.out')
    expect(get(s.view)?.goroutines).toHaveLength(2)
    expect(get(s.position)).toBe(0)
    expect(get(s.step)).toBe(0)
  })

  it('says which example it is, until there is a file', () => {
    const s = createTraceStore()
    s.load({ path: '', example: 'pool', summary: handoff() })
    expect([get(s.example), get(s.path)]).toEqual(['pool', ''])
    s.load(opened())
    expect([get(s.example), get(s.path)]).toEqual(['', '/tmp/trace.out'])
  })

  it('starts over with the next trace', () => {
    const s = createTraceStore()
    s.load(opened(twoRuns()))
    s.setRun(1)
    s.seek(1)
    s.select('g3')
    s.play()
    s.load(opened())
    expect(get(s.runIndex)).toBe(0)
    expect(get(s.step)).toBe(0)
    expect(get(s.selected)).toBe('')
    expect(get(s.playing)).toBe(false)
  })

  it('never looks at a new trace with the old run', () => {
    const s = createTraceStore()
    s.load(opened(twoRuns()))
    s.setRun(1)
    const seen: string[] = []
    s.view.subscribe((v) => seen.push(`${v?.startTime}-${v?.endTime}`))
    s.load(opened(twoRuns()))
    expect(new Set(seen)).toEqual(new Set(['180-200', '100-180']))
  })

  it('keeps everything where it is when the same trace comes with its source', () => {
    const s = createTraceStore()
    const without = twoRuns()
    without.files = [{ path: '/app/main.go', text: '', missing: true }]
    s.load(opened(without))
    s.seek(4)
    s.select('g2')
    s.refresh(opened(twoRuns()))
    expect(get(s.code)?.files[0].text).toBe(MAIN_GO)
    expect([get(s.step), get(s.selected), get(s.runIndex)]).toEqual([4, 'g2', 0])
  })
})

describe('runs', () => {
  it('shows one at a time, from its start', () => {
    const s = createTraceStore()
    s.load(opened(twoRuns()))
    s.seek(3)
    s.select('g2')
    s.play()
    s.setRun(1)
    expect(get(s.view)?.goroutines.map((g) => g.id)).toEqual([3])
    expect(get(s.position)).toBe(0)
    expect(get(s.track)?.steps[0].time).toBe(180)
    expect(get(s.selected)).toBe('')
    expect(get(s.playing)).toBe(false)
  })

  it('has goroutines of the runtime on request, without new steps', () => {
    const s = createTraceStore()
    s.load(opened(twoRuns()))
    s.setRun(1)
    const steps = get(s.track)?.steps.length
    s.setShowSystem(true)
    expect(get(s.view)?.goroutines.map((g) => g.id)).toEqual([3, 4])
    expect(get(s.track)?.steps.length).toBe(steps)
  })
})

describe('moving', () => {
  it('goes from event to event and stops at both ends', () => {
    const s = loaded()
    const steps = [1, 1, -1, -1, -1].map((n) => (s.nudge(n), get(s.step)))
    expect(steps).toEqual([1, 2, 1, 0, 0])
    s.seek(8)
    s.nudge(1)
    expect(get(s.position)).toBe(8) // the last event, not the end
  })

  it('comes to the event it is at from halfway to the next', () => {
    const s = loaded()
    s.seek(3.5)
    s.nudge(-1)
    expect(get(s.position)).toBe(2)
    s.seek(3.5)
    s.nudge(1)
    expect(get(s.position)).toBe(4)
  })

  it('stays inside of the run', () => {
    const s = loaded()
    s.seek(99)
    expect(get(s.position)).toBe(9)
    s.seek(-4)
    expect(get(s.position)).toBe(0)
  })

  it('stops playback when someone steps or seeks', () => {
    const s = loaded()
    s.play()
    s.nudge(1)
    expect(get(s.playing)).toBe(false)
  })
})

describe('playback', () => {
  it('goes by events or by time', () => {
    const byEvent = loaded()
    byEvent.advance(EVENT_MS * 3)
    expect(get(byEvent.step)).toBe(3)
    byEvent.setSpeed(2)
    byEvent.advance(EVENT_MS)
    expect(get(byEvent.step)).toBe(5)

    const byTime = loaded({ pace: 'time' })
    byTime.advance(TIME_MS / 4)
    expect(timeAt(get(byTime.track)!, get(byTime.position))).toBeCloseTo(125)
  })

  it('stops at the end, and starts from the beginning after that', () => {
    const s = loaded()
    s.play()
    s.advance(EVENT_MS * 100)
    expect(get(s.position)).toBe(9)
    expect(get(s.playing)).toBe(false)
    s.toggle()
    expect(get(s.position)).toBe(0)
    expect(get(s.playing)).toBe(true)
    s.toggle()
    expect(get(s.playing)).toBe(false)
  })

  it('goes on from the last event, which is not the end', () => {
    const s = loaded()
    s.seek(8)
    s.play()
    expect(get(s.position)).toBe(8)
  })

  it('starts over by itself with loop', () => {
    const s = loaded({ loop: true })
    s.play()
    s.advance(EVENT_MS * 100)
    expect(get(s.position)).toBe(0)
    expect(get(s.playing)).toBe(true)
  })

  it('play() is idempotent: calling it while already playing schedules one frame', () => {
    const g = globalThis as unknown as {
      requestAnimationFrame?: (cb: FrameRequestCallback) => number
      cancelAnimationFrame?: (id: number) => void
    }
    const savedReq = g.requestAnimationFrame
    const savedCancel = g.cancelAnimationFrame
    let scheduled = 0
    g.requestAnimationFrame = () => ++scheduled // do not invoke cb -> no real loop
    g.cancelAnimationFrame = () => {}
    try {
      const s = loaded()
      s.play()
      s.play() // second call must be ignored (already playing)
      expect(scheduled).toBe(1)
      expect(get(s.playing)).toBe(true)
    } finally {
      g.requestAnimationFrame = savedReq
      g.cancelAnimationFrame = savedCancel
    }
  })
})

describe('selection', () => {
  it('toggles the same id off and switches to a new one', () => {
    const s = createTraceStore()
    s.toggleSelected(7)
    expect(get(s.selected)).toBe('g7')
    s.toggleSelected(7) // same -> clear
    expect(get(s.selected)).toBe('')
    s.toggleSelected(7)
    s.toggleSelected(9) // different -> switch
    expect(get(s.selected)).toBe('g9')
  })
})

// crowd is a trace with so many more goroutines, which do nothing.
function crowd(n: number, label?: string): TraceSummary {
  const sum = handoff()
  sum.goroutines.push(...Array.from({ length: n }, (_, i) => goroutine(10 + i, { label })))
  sum.runs![0].goroutines = sum.goroutines.map((g) => g.id)
  return sum
}

// closed is which big groups share a lane.
const closed = (s: TraceStore) => get(s.sequence)!.groups.filter((g) => g.closed).map((g) => g.name)

// In the app something listens to everything at once.
describe('while it is listened to', () => {
  // listened says what came from every store, one thing after another.
  function listened() {
    const s = createTraceStore()
    const heard: string[] = []
    for (const name of ['view', 'track', 'code', 'sequence', 'metro', 'critical'] as const) {
      (s[name] as Readable<unknown>).subscribe(() => heard.push(name))
    }
    const since = (what: () => void) => {
      heard.length = 0
      what()
      return [...heard].sort()
    }
    return { s, since }
  }
  const EVERYTHING = ['code', 'critical', 'metro', 'sequence', 'track', 'view']

  it('makes everything of another trace exactly once, and never from parts of two', () => {
    const { s, since } = listened()
    expect(since(() => s.load(opened(crowd(60, 'many'))))).toEqual(EVERYTHING)
    expect(since(() => s.load(opened()))).toEqual(EVERYTHING)
    expect(since(() => s.load(opened(crowd(3000))))).toEqual(EVERYTHING)
    expect(get(s.sequence)!.list).toHaveLength(MAX_LANES)
  })

  it('stays as it is when only the selection changes', () => {
    const { s, since } = listened()
    s.load(opened(crowd(60, 'many')))
    expect(since(() => s.select('g1'))).toEqual([])
    expect(since(() => s.select('channel ch'))).toEqual([])
    expect(since(() => s.select('g15'))).toEqual(['critical', 'metro', 'sequence']) // it gets its own lane
    expect(since(() => s.toggleGroup('many'))).toEqual(['critical', 'metro', 'sequence'])
    expect(since(() => s.select('g16'))).toEqual([])
    expect(since(() => s.seek(3))).toEqual([])
  })

  it('makes everything once when the same trace is read again', () => {
    const { s, since } = listened()
    s.load(opened(crowd(60, 'many')))
    s.toggleGroup('many')
    expect(since(() => s.refresh(opened(crowd(60, 'many'))))).toEqual(EVERYTHING)
    expect(closed(s)).toEqual([]) // it is still open
  })

  it('keeps a goroutine of the runtime that is hidden', () => {
    const { s } = listened()
    s.load(opened(twoRuns()))
    s.setRun(1)
    s.setShowSystem(true)
    s.select('g4')
    s.setShowSystem(false)
    s.toggleGroup('any')
    expect(get(s.selected)).toBe('g4')
  })

  it('keeps the steps when goroutines of the runtime are shown', () => {
    const { s, since } = listened()
    s.load(opened(twoRuns()))
    expect(since(() => s.setShowSystem(true))).not.toContain('track')
  })
})

describe('the metro map', () => {
  it('is there with every trace, and has a line for every goroutine', () => {
    const s = createTraceStore()
    expect(get(s.metro)).toBeNull()
    s.load(opened())
    expect([...get(s.metro)!.stops.keys()]).toEqual([1, 2])
    s.load(opened(twoRuns()))
    s.setRun(1)
    s.setShowSystem(true)
    expect([...get(s.metro)!.colors.of.keys()]).toEqual([3]) // 4 is of the runtime
    s.load(opened(crowd(MAX_LANES)))
    expect(get(s.metro)!.stops.size).toBe(MAX_LANES + 2)
  })
})

describe('the critical path', () => {
  it('is there with every trace, and stays the same with goroutines of the runtime', () => {
    const s = createTraceStore()
    expect(get(s.critical)).toBeNull()
    s.load(opened())
    expect(get(s.critical)).toMatchObject({ total: 80, onPath: 2 })
    const woken = twoRuns() // by 4, which is of the runtime
    woken.events!.push({ time: 188, kind: 'block', goId: 3, state: 'blocked' }, { time: 194, kind: 'wake', goId: 3, state: 'runnable', by: 4 }, { time: 195, kind: 'run', goId: 3, state: 'running' })
    s.load(opened(woken))
    s.setRun(1)
    const alone = get(s.critical)!
    expect(alone).toMatchObject({ onPath: 1, shares: [{ why: 'running' }, { why: 'runnable' }, { why: 'outside', ns: 6 }] })
    expect(alone.rows).toHaveLength(1)
    s.setShowSystem(true)
    expect(get(s.critical)!.rows).toHaveLength(2)
    expect(get(s.critical)).toMatchObject({ onPath: 1, total: alone.total, shares: alone.shares })
    s.load(opened(crowd(MAX_LANES)))
    expect(get(s.critical)).toMatchObject({ total: 80, onPath: 2 })
  })
})

describe('the sequence', () => {
  it('is there with every trace, but never with too many lanes', () => {
    const s = createTraceStore()
    expect(get(s.sequence)).toBeNull()
    s.load(opened())
    expect(get(s.sequence)?.list.map((l) => l.name)).toEqual(['send', 'ch', 'main'])
    for (const n of [MAX_LANES - 3, MAX_LANES, 3000]) {
      s.load(opened(crowd(n)))
      expect(get(s.sequence)?.list).toHaveLength(MAX_LANES)
    }
    s.select('g2')
    s.refresh(opened(crowd(3000)))
    expect(get(s.selected)).toBe('g2')
  })

  it('has a goroutine that is picked in a lane of its own', () => {
    const s = createTraceStore()
    s.load(opened(crowd(60, 'many')))
    const lanes = () => get(s.sequence)!.list.map((l) => l.name + l.number)
    expect(lanes().sort()).toEqual(['ch', 'main', 'many×60', 'send'])
    s.select('g12')
    expect(lanes().sort()).toEqual(['ch', 'main', 'many', 'many×59', 'send'])
    s.toggleGroup('many')
    expect(lanes()).toHaveLength(63)
    expect(get(s.selected)).toBe('g12')
    s.toggleGroup('many')
    s.select('')
    expect(lanes()).toHaveLength(4)
  })

  it('forgets a picked group when it is opened', () => {
    const s = createTraceStore()
    s.load(opened(crowd(60, 'many')))
    s.select('× many')
    s.toggleGroup('many')
    expect(get(s.selected)).toBe('')
  })

  it('has lanes for goroutines of the runtime on request', () => {
    const s = createTraceStore()
    s.load(opened(twoRuns()))
    s.setRun(1)
    expect(get(s.sequence)?.list.map((l) => l.goId)).toEqual([3])
    s.setShowSystem(true)
    expect(get(s.sequence)?.list.map((l) => l.goId)).toEqual([3, 4])
  })

  it('has channels to select next to goroutines', () => {
    const s = loaded()
    s.select('channel ch')
    expect(get(s.selected)).toBe('channel ch')
    s.toggleSelected(2)
    expect(get(s.selected)).toBe('g2')
    s.select('')
    expect(get(s.selected)).toBe('')
  })

  it('keeps the selected channel with new source, unless it has another name then', () => {
    const s = loaded()
    s.select('channel ch')
    s.refresh(opened())
    expect(get(s.selected)).toBe('channel ch')
    const named = handoff()
    named.objects![1].name = 'values'
    s.refresh(opened(named))
    expect(get(s.selected)).toBe('')
  })
})

describe('groups', () => {
  it('has only the big ones closed at first', () => {
    const s = createTraceStore()
    s.toggleGroup('many')
    s.load(opened(crowd(60, 'many')))
    expect(closed(s)).toEqual(['many'])
    s.toggleGroup('many')
    expect(closed(s)).toEqual([])
    s.toggleGroup('many')
    expect(closed(s)).toEqual(['many'])
  })

  it('leaves a big one closed when the source gives it another name', () => {
    const s = createTraceStore()
    s.load(opened(crowd(60, 'run:14')))
    s.refresh(opened(crowd(60, 'worker')))
    expect(closed(s)).toEqual(['worker'])
    s.toggleGroup('worker')
    s.refresh(opened(crowd(60, 'worker')))
    expect(closed(s)).toEqual([]) // opened by hand since
  })
})
