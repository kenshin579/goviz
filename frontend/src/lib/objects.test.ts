import { describe, it, expect } from 'vitest'
import { categoryOf, waitKind } from './objects'
import type { TraceEvent, TraceObject } from './types'

const objects: TraceObject[] = [
  { kind: 'channel', name: '' },
  { kind: 'channel', name: 'jobs' },
  { kind: 'mutex', name: 'mu' },
  { kind: 'waitgroup', name: 'wg' },
]

describe('categoryOf', () => {
  const of = (e: Partial<TraceEvent>) => categoryOf({ time: 0, kind: 'wake', goId: 1, ...e }, objects)
  it('goes by the object, whatever was done', () => {
    expect([of({ object: 1 }), of({ object: 2 }), of({ object: 3, byOp: 'send' })]).toEqual(['channel', 'mutex', 'other'])
  })
  it('goes by what was done when there is no object', () => {
    expect([of({ op: 'lock' }), of({ op: 'receive' }), of({ op: 'select', byOp: 'close' }), of({ byOp: 'send' })]).toEqual(['mutex', 'channel', 'channel', 'channel'])
    expect([of({}), of({ op: 'select' }), of({ op: 'wait', byOp: 'done' }), of({ op: 'sleep', byOp: 'timer' })]).toEqual(['other', 'other', 'other', 'other'])
  })
})

describe('waitKind', () => {
  const of = (e: Partial<TraceEvent>) => waitKind({ time: 0, kind: 'block', goId: 1, ...e })
  it('tells a Cond from a WaitGroup', () => {
    expect(of({ op: 'wait', reason: 'sync.(*Cond).Wait' })).toBe('signal')
    expect(of({ op: 'wait', reason: 'sync.WaitGroup.Wait' })).toBe('wait')
  })
  it('takes the word of the runtime for waits that no code asked for', () => {
    expect([of({ op: 'send', reason: 'chan send' }), of({ reason: 'network' }), of({ reason: 'GC mark assist wait for work' }), of({})]).toEqual(['send', 'network', 'gc', ''])
  })
})
