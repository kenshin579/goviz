// A small trace for tests: main starts send, waits for its value and gets it.
import type { Goroutine, TraceEvent, TraceSummary } from './types'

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
