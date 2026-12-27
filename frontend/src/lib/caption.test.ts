import { describe, it, expect } from 'vitest'
import { caption, type Scene } from './caption'
import type { Step } from './steps'
import type { EventKind, Op, TraceEvent, TraceObject } from './types'

const step = (event?: Partial<TraceEvent>, more: Partial<Step> = {}): Step => ({
  time: 0,
  event: event && { time: 0, kind: 'wake', goId: 1, ...event },
  site: 0,
  bySite: 0,
  begins: false,
  forever: false,
  returned: false,
  ...more,
})
const scene = (s: Step, more: Partial<Scene> = {}): Scene => ({ step: s, name: 'worker 1', by: '', object: null, at: null, from: null, ...more })
const at = { line: 34, file: '', code: 'v := <-jobs' }
const from = { line: 28, file: '', code: 'jobs <- i' }
const jobs: TraceObject = { kind: 'channel', name: 'jobs' }

const say = (s: Scene, lang: 'ko' | 'en' = 'en') => {
  const c = caption(s, lang)
  return [c.title, c.body.map((p) => (p.code ? '`' + p.text + '`' : p.text)).join('')]
}

describe('caption', () => {
  it('tells who woke whom through what, and where both were', () => {
    const s = scene(step({ op: 'receive', byOp: 'send', reason: 'chan receive' }), { by: 'produce', object: jobs, at, from })
    expect(say(s)).toEqual(['produce → jobs → worker 1', 'The value sent at line 28 `jobs <- i` woke the side waiting at line 34 `v := <-jobs`.'])
    expect(say(s, 'ko')).toEqual(['produce → jobs → worker 1', '28행 `jobs <- i`에서 보낸 값이 34행 `v := <-jobs`에서 기다리던 쪽을 깨웠습니다.'])
  })

  it('lets the value go from the sender to the receiver, whoever was waiting', () => {
    const s = scene(step({ op: 'send', byOp: 'receive' }), { by: 'consume', object: jobs, at, from })
    expect(say(s)[0]).toBe('worker 1 → jobs → consume')
  })

  it('says no more than is known', () => {
    const woken = step({ op: 'receive', byOp: 'send', reason: 'chan receive' })
    expect(say(scene(woken, { by: 'produce', at, from }))[0]).toBe('produce → worker 1 wakes')
    expect(say(scene(woken, { by: 'produce', object: jobs, from }))[1]).toBe('The trace does not say where it was waiting.')
    expect(say(scene(woken, { by: 'produce', object: jobs, at }))[1]).toBe('The side waiting at line 34 `v := <-jobs` was released.')
    expect(say(scene(step({ kind: 'block', op: 'receive' })))).toEqual(['worker 1 blocks', 'Waiting for a sender.'])
    expect(say(scene(step({ kind: 'create' })))[0]).toBe('worker 1 appears')
    expect(say(scene(step({})))[0]).toBe('worker 1 wakes')
  })

  it('names the file when it is given', () => {
    expect(say(scene(step({ kind: 'block', op: 'send' }), { at: { ...at, file: 'pool.go' } }), 'ko')[1]).toMatch(/^pool\.go 34행 /)
  })

  it('explains what a goroutine waits for', () => {
    const why = (e: Partial<TraceEvent>, more: Partial<Scene> = {}, s: Partial<Step> = {}) => say(scene(step({ kind: 'block', ...e }, s), more))[1]
    expect(why({ op: 'lock' })).toBe('Waiting for the lock.')
    expect(why({ op: 'wait', reason: 'sync.WaitGroup.Wait' })).toContain('all of them')
    expect(why({ op: 'wait', reason: 'sync.(*Cond).Wait' })).toContain('signal')
    expect(why({ op: 'select', reason: 'select' })).toBe('Waiting on several cases of a select.')
    expect(why({ op: 'receive', reason: 'select' }, { object: jobs })).toContain('The one that ends the wait later is jobs.')
    expect(why({ op: 'receive', reason: 'chan receive' }, { object: jobs })).toBe('Waiting for a sender.')
    expect(why({ reason: 'network' })).toContain('network')
    expect(why({ reason: 'syscall' })).toContain('system call')
    expect(why({ reason: 'GC assist wait' })).toContain('garbage collector')
    expect(why({ reason: 'something new' })).toContain('“something new”')
    expect(why({})).toBe('')
    expect(why({ op: 'send' }, {}, { forever: true })).toContain('never woke')
  })

  it('tells a wait inside a library from one of the program', () => {
    const http: TraceObject = { kind: 'library', name: 'http.Get' }
    const s = scene(step({ kind: 'block', reason: 'select' }), { object: http, at })
    expect(say(s)).toEqual(['worker 1 blocks · inside http.Get', 'line 34 `v := <-jobs`. Waiting inside the function it called.'])
    expect(say(scene(step({ reason: 'select' }), { object: http, at, by: 'http.loop' }))[0]).toBe('inside http.Get → worker 1 wakes')
  })

  it('has its own words for the garbage collector and for a pause', () => {
    const gc: TraceObject = { kind: 'library', name: 'garbage collector' }
    expect(say(scene(step({ kind: 'block', reason: 'sync' }), { object: gc }), 'ko')).toEqual(['worker 1 멈춤 · 가비지 컬렉터', '가비지 컬렉터가 일하는 동안 기다립니다.'])
    const paused = { object: { kind: 'library', name: 'fmt.Sprintf' } as TraceObject }
    expect(say(scene(step({ kind: 'block', reason: 'preempted' }), paused))).toEqual(['worker 1 blocks', 'The runtime paused this goroutine for a moment.'])
    expect(say(scene(step({ reason: 'preempted' }), { ...paused, by: 'g7' }))).toEqual(['g7 → worker 1 wakes', 'The runtime lets it go on.'])
  })

  it('tells the last function of a WaitGroup from a Done', () => {
    const wg = { by: 'worker 2', object: { kind: 'waitgroup', name: 'wg' } as TraceObject, at, from }
    expect(say(scene(step({ op: 'wait', byOp: 'done' }), wg))[0]).toBe('worker 2: last Done → worker 1 wakes')
    expect(say(scene(step({ op: 'wait', byOp: 'done' }, { returned: true }), wg))[0]).toBe('worker 2: last one ends → worker 1 wakes')
  })

  it('tells the first run from going on', () => {
    expect(say(scene(step({ kind: 'run', proc: 0 }, { begins: true }), { at }))).toEqual(['worker 1 runs · P0', 'It got a core and runs for the first time.'])
    expect(say(scene(step({ kind: 'run', proc: 3 }), { at }))[1]).toBe('It got a core and goes on from line 34 `v := <-jobs`.')
    expect(say(scene(step({ kind: 'run', proc: 3 })))[1]).toBe('It got a core.')
  })

  it('takes names as they are', () => {
    const odd = scene(step({ op: 'receive', byOp: 'send' }), { name: '{b}$&', by: '{o}', object: { kind: 'channel', name: '{g}$1' }, at: { ...at, code: '{from}' }, from })
    expect(say(odd)).toEqual(['{o} → {g}$1 → {b}$&', 'The value sent at line 28 `jobs <- i` woke the side waiting at line 34 `{from}`.'])
    const library = scene(step({ kind: 'block' }), { object: { kind: 'library', name: 'a$&{b}' } })
    expect(say(library)[0]).toBe('worker 1 blocks · inside a$&{b}')
  })

  it('has a full sentence for everything that can happen, in both languages', () => {
    const kinds: EventKind[] = ['create', 'block', 'wake', 'run', 'yield', 'end']
    const ops: (Op | undefined)[] = [undefined, 'send', 'receive', 'select', 'lock', 'wait', 'sleep', 'close', 'cancel', 'unlock', 'done', 'signal', 'timer']
    for (const lang of ['ko', 'en'] as const) {
      expect(say(scene(step()), lang)).not.toContain('')
      for (const kind of kinds) {
        for (const op of ops) {
          for (const known of [{}, { by: 'main' }, { object: jobs, at }, { by: 'main', object: jobs, at, from }]) {
            const [title, body] = say(scene(step({ kind, op, byOp: op, reason: 'some reason', proc: 1 }), known), lang)
            expect(title).toContain('worker 1')
            expect(body).not.toBe('')
            expect(title + body).not.toMatch(/[{}]|undefined|null/)
          }
        }
      }
    }
  })
})
