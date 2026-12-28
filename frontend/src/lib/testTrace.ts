// A small trace for tests: main starts send, waits for its value and gets it.
import type { Goroutine, Op, TraceEvent, TraceSummary } from './types'

export const MAIN_GO = `package main

import "fmt"

// main starts the other side.
func main() {
	ch := make(chan int)
	go send(ch)
	fmt.Println(<-ch)
}

func send(ch chan int) {
	ch <- 1 // wakes main
}

func unused() {
	println("no")
}
`

export const goroutine = (id: number, more: Partial<Goroutine> = {}): Goroutine => ({ id, name: '', createdAt: 0, endedAt: 0, intervals: [], ...more })

export function handoff(): TraceSummary {
  const events: TraceEvent[] = [
    { time: 100, kind: 'create', goId: 1, state: 'runnable' },
    { time: 100, kind: 'run', goId: 1, state: 'running', proc: 0 },
    { time: 110, kind: 'create', goId: 2, state: 'runnable', by: 1, bySite: 1 },
    { time: 120, kind: 'block', goId: 1, state: 'blocked', reason: 'chan receive', site: 2, object: 1, op: 'receive' },
    { time: 130, kind: 'run', goId: 2, state: 'running', proc: 1 },
    { time: 140, kind: 'wake', goId: 1, state: 'runnable', by: 2, reason: 'chan receive', site: 2, bySite: 3, object: 1, op: 'receive', byOp: 'send' },
    { time: 150, kind: 'end', goId: 2 },
    { time: 160, kind: 'run', goId: 1, state: 'running', proc: 0 },
    { time: 180, kind: 'end', goId: 1 },
  ]
  return {
    startTime: 100,
    endTime: 200,
    goroutines: [
      goroutine(1, { name: 'main.main', label: 'main', createdAt: 100, endedAt: 180 }),
      goroutine(2, { name: 'main.send', label: 'send', createdAt: 110, endedAt: 150 }),
    ],
    edges: [{ from: 2, to: 1, time: 140, category: 'channel' }],
    events,
    objects: [
      { kind: 'channel', name: '' },
      { kind: 'channel', name: 'ch' },
    ],
    sites: [
      { func: '', file: '', line: 0 },
      { func: 'main.main', file: '/app/main.go', line: 8 },
      { func: 'main.main', file: '/app/main.go', line: 9 },
      { func: 'main.send', file: '/app/main.go', line: 13 },
    ],
    files: [{ path: '/app/main.go', text: MAIN_GO }],
    runs: [{ name: '', goroutines: [1, 2], start: 100, end: 200 }],
  }
}

const OPS: Op[] = ['send', 'receive', 'select', 'lock', 'wait', 'sleep']

// Goroutines 1 to n do what script says, one event after another. "2 block jobs receive"
// blocks goroutine 2, "2 wake 1" is woken by goroutine 1. From one event to the next it takes
// 10 ns, or as many as it says in front: "+50 1 run".
export function play(n: number, ...script: string[]): TraceSummary {
  const objects: TraceSummary['objects'] = [{ kind: 'channel', name: '' }]
  const waits = new Map<number, Partial<TraceEvent>>()
  let time = 0
  const events = script.map((line): TraceEvent => {
    const [, ns, id, kind, a, b] = /^(?:\+(\d+) )?(\d+) (\w+)(?: (\S+))?(?: (\w+))?$/.exec(line)!
    const goId = Number(id)
    const e = { time: (time += Number(ns ?? 10)), kind: kind as TraceEvent['kind'], goId }
    if (kind === 'run') return { ...e, state: 'running', proc: 0 }
    if (kind === 'create') return { ...e, state: 'runnable', by: Number(a) || undefined }
    if (kind === 'end') return e
    if (kind === 'wake') return { ...e, ...waits.get(goId), state: 'runnable', by: Number(a) || undefined, byOp: b as TraceEvent['byOp'] }
    let object = objects.findIndex((o) => o.name === a)
    if (a && a !== '?' && object < 0) object = objects.push({ kind: a.startsWith('mu') ? 'mutex' : a.startsWith('lib') ? 'library' : 'channel', name: a }) - 1
    waits.set(goId, { object: a === '?' ? undefined : object, op: OPS.find((op) => op === b), reason: b })
    return { ...e, state: 'blocked', ...waits.get(goId) }
  })
  const goroutines = Array.from({ length: n }, (_, i) => goroutine(i + 1, { label: i ? 'w' : 'main', nth: i }))
  return { startTime: 0, endTime: time + 10, goroutines, edges: [], events, objects, runs: [] }
}
