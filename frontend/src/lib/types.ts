// Frontend mirror of the Go model.TraceSummary JSON contract (internal/model).
// Kept hand-written and minimal so lib/ has no dependency on generated wailsjs.
import type { IntervalState } from './format'

export interface Interval {
  start: number
  end: number
  state: IntervalState
  blockReason?: string
}

export interface Region {
  start: number
  end: number
  name: string
  depth: number
  task?: number
}

export interface Log {
  time: number
  goId: number
  category: string
  message: string
  task?: number
}

export interface Task {
  id: number
  parent: number
  name: string
  start: number
  end: number
}

export interface Goroutine {
  id: number
  name: string
  createdAt: number
  endedAt: number
  intervals: Interval[]
  regions?: Region[]
}

export type EdgeCategory = 'channel' | 'mutex' | 'other'

export interface CausalEdge {
  from: number
  to: number
  time: number
  category: EdgeCategory
}

export type EventKind = 'existing' | 'create' | 'block' | 'wake' | 'run' | 'yield' | 'end'

// One change of one goroutine's state, in time order (only the fields used so far).
export interface TraceEvent {
  time: number
  kind: EventKind
  goId: number
  by?: number // the goroutine that woke goId
  object?: number // index in TraceSummary.objects, absent when unknown
}

export type ObjectKind = 'channel' | 'mutex' | 'waitgroup' | 'cond' | 'library'

// Something goroutines wait for, by the name the traced program has for it.
export interface TraceObject {
  kind: ObjectKind
  name: string
}

export interface TraceSummary {
  startTime: number
  endTime: number
  goroutines: Goroutine[]
  edges: CausalEdge[]
  logs?: Log[]
  tasks?: Task[]
  events?: TraceEvent[]
  objects?: TraceObject[] // objects[0] is empty
}
