import { describe, it, expect } from 'vitest'
import { crowdTooltip, intervalTooltip, markTooltip, nodeTooltip, edgeTooltip, spanTooltip } from './tooltip'
import { t } from './i18n'
const EN = t('en')
const KO = t('ko')

describe('intervalTooltip', () => {
  it('shows label + localized state, appending the block reason when present', () => {
    expect(intervalTooltip('worker', 'blocked', 'chan receive', null, EN)).toBe('worker\nblocked · chan receive')
    expect(intervalTooltip('worker', 'running', '', null, EN)).toBe('worker\nrunning')
    expect(intervalTooltip('worker', 'blocked', 'chan receive', null, KO)).toBe('worker\n차단됨 · chan receive')
  })
  it('names what a blocked goroutine waits for', () => {
    const jobs = { kind: 'channel', name: 'jobs' } as const
    expect(intervalTooltip('worker', 'blocked', 'chan receive', jobs, EN)).toBe('worker\nblocked · chan receive · channel jobs')
    expect(intervalTooltip('worker', 'blocked', '', { kind: 'mutex', name: 's.mu' }, KO)).toBe('worker\n차단됨 · 뮤텍스 s.mu')
    expect(intervalTooltip('worker', 'blocked', 'sync', { kind: 'library', name: 'http.(*Client).Do' }, KO)).toBe(
      'worker\n차단됨 · sync · http.(*Client).Do 내부',
    )
    expect(intervalTooltip('worker', 'running', '', jobs, EN)).toBe('worker\nrunning')
  })
})

describe('spanTooltip', () => {
  const event = { time: 0, kind: 'run', goId: 1 } as const
  it('says how long, and on which processor', () => {
    expect(spanTooltip('worker', { state: 'running', event: { ...event, proc: 0 } }, null, 1500, EN)).toBe('worker\nrunning (P0) · 1.5µs')
    expect(spanTooltip('worker', { state: 'runnable', event: { ...event, proc: 3 } }, null, 1500, EN)).toBe('worker\nrunnable · 1.5µs')
    expect(spanTooltip('worker', { state: 'running', event: { ...event, proc: -1 } }, null, 1500, KO)).toBe('worker\n실행 중 · 1.5µs')
  })
  it('says what it waited for', () => {
    const blocked = { state: 'blocked', event: { ...event, kind: 'block', reason: 'sync' } } as const
    expect(spanTooltip('worker', blocked, { kind: 'mutex', name: 'mu' }, 2_000_000, KO)).toMatch(/^worker\n차단됨 · sync · 뮤텍스 mu · /)
    expect(spanTooltip('worker', { state: 'blocked' }, null, 1500, EN)).toBe('worker\nblocked · 1.5µs')
  })
})

describe('crowdTooltip', () => {
  it('says how many are in which state, the busiest first', () => {
    expect(crowdTooltip('worker ×1,500', { blocked: 1200, runnable: 0, running: 4 }, EN)).toBe('worker ×1,500\nrunning 4 · blocked 1,200')
  })

  it('says when none is there', () => {
    expect(crowdTooltip('w ×30', { blocked: 0, runnable: 0, running: 0 }, KO)).toBe(`w ×30\n${KO.notAlive}`)
  })
})

describe('markTooltip', () => {
  const nameOf = (id: number) => `g${id}`
  const jobs = { kind: 'channel', name: 'jobs' } as const
  const event = { time: 0, kind: 'wake', goId: 1, by: 2 } as const
  const mark = { step: 0, category: 'channel' } as const
  it('says who sent and who got it, whoever woke up', () => {
    expect(markTooltip(event, { ...mark, kind: 'wake', from: 5, to: 6, woken: 6 }, jobs, nameOf, EN)).toBe('g2 → g1\nchannel jobs (inferred)')
    expect(markTooltip(event, { ...mark, kind: 'wake', from: 6, to: 5, woken: 6 }, jobs, nameOf, EN)).toBe('g1 → g2\nchannel jobs (inferred)')
  })
  it('says who was woken when nobody did it', () => {
    expect(markTooltip({ ...event, by: undefined }, { ...mark, kind: 'wake', to: 6, woken: 6, category: 'other' }, null, nameOf, EN)).toBe('→ g1\nother (inferred)')
  })
  it('says who waits for what, and who started whom', () => {
    expect(markTooltip({ ...event, kind: 'block', reason: 'chan receive' }, { ...mark, kind: 'wait', from: 6 }, jobs, nameOf, EN)).toBe('g1\nblocked · chan receive · channel jobs')
    expect(markTooltip({ ...event, kind: 'create' }, { ...mark, kind: 'start', from: 5, to: 6 }, null, nameOf, KO)).toBe('g2 → g1\n만듦')
    expect(markTooltip({ ...event, kind: 'create', by: undefined }, { ...mark, kind: 'start', to: 6 }, null, nameOf, KO)).toBe('g1')
  })
})

describe('nodeTooltip', () => {
  it('falls back to the localized not-alive text', () => {
    expect(nodeTooltip('g7', null, EN)).toBe('g7\nnot alive')
    expect(nodeTooltip('g7', 'running', KO)).toBe('g7\n실행 중')
  })
})

describe('edgeTooltip', () => {
  it('labels the category and marks it inferred, localized', () => {
    expect(edgeTooltip('channel', [], 'producer', 'consumer', EN)).toBe('producer → consumer\nchannel (inferred)')
    expect(edgeTooltip('mutex', [], 'a', 'b', KO)).toBe('a → b\n뮤텍스 (추정)')
  })
  it('names the objects instead when they are known, and not too many', () => {
    const ch = (name: string) => ({ kind: 'channel', name }) as const
    expect(edgeTooltip('mutex', [ch('jobs'), { kind: 'waitgroup', name: 'wg' }], 'a', 'b', EN)).toBe(
      'a → b\nchannel jobs, WaitGroup wg (inferred)',
    )
    expect(edgeTooltip('channel', ['a', 'b', 'c', 'd'].map(ch), 'x', 'y', KO)).toBe('x → y\n채널 a, 채널 b, 채널 c, … (추정)')
  })
})

import { regionTooltip, logTooltip, taskTooltip } from './tooltip'

describe('regionTooltip', () => {
  it('shows the region name and its duration in ms', () => {
    expect(regionTooltip('db-query', 1_000_000, 4_000_000)).toBe('db-query\n3.000 ms')
  })
})

describe('logTooltip', () => {
  it('shows category then message', () => {
    expect(logTooltip('cache', 'miss')).toBe('cache\nmiss')
  })
})

describe('taskTooltip', () => {
  it('shows the task name and duration in ms', () => {
    expect(taskTooltip('request', 0, 2_000_000)).toBe('request\n2.000 ms')
  })
})
