import { describe, it, expect } from 'vitest'
import { crowdTooltip, intervalTooltip, logTooltip, markTooltip, spanTooltip, stretchTooltip } from './tooltip'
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

describe('stretchTooltip', () => {
  it('says how long it took, and for which task', () => {
    expect(stretchTooltip('db-query', 1_539_000, 'region')).toBe('db-query\n1,539µs')
    expect(stretchTooltip('', 12_400_000, 'region', 'task request')).toBe('region\ntask request · 12.4ms')
  })
})

describe('logTooltip', () => {
  it('says what was logged, also without a category', () => {
    expect(logTooltip([{ category: 'cache', message: 'miss' }, { category: '', message: 'two\nlines' }])).toBe('cache: miss\ntwo lines')
  })
  it('does not get too long', () => {
    const lines = logTooltip(Array.from({ length: 1003 }, () => ({ category: 'c', message: 'x'.repeat(500) }))).split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0].length).toBeLessThan(90)
    expect(lines[3]).toBe('+1,000')
  })
})
