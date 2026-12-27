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
  name: string // the function it began with, "" if unknown
  label?: string // what to call it, see goroutineLabel
  nth?: number // number among those with the same label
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

export type Op =
  | 'send' | 'receive' | 'select' | 'lock' | 'wait' | 'sleep' // what a goroutine waits to do
  | 'close' | 'cancel' | 'unlock' | 'done' | 'signal' | 'timer' // what else can end that

// One change of one goroutine's state, in time order. Numbers that are absent are unknown.
export interface TraceEvent {
  time: number
  kind: EventKind
  goId: number
  state?: IntervalState // from here on
  proc?: number // the processor, -1 if none was involved
  by?: number // the goroutine that created or woke goId
  reason?: string // the runtime's word for a wait
  site?: number // index in TraceSummary.sites: the line goId is at
  bySite?: number // the line that created or woke it
  object?: number // index in TraceSummary.objects: what goId waits for
  op?: Op // what goId wants to do with it
  byOp?: Op // what ended the wait
}

// A line of the traced program.
export interface Frame {
  func: string
  file: string
  line: number
}

export interface SourceFile {
  path: string // as in Frame.file
  text: string
  missing?: boolean // not found on this computer
  changed?: boolean // not what the program was built from
}

// A part of the trace to look at on its own: one test, or the whole program.
export interface Run {
  name: string // "" when the trace does not show main
  goroutines: number[] // the one it began with comes first
  start: number
  end: number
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
  sites?: Frame[] // sites[0] is empty
  files?: SourceFile[]
  runs?: Run[]
}

// A loaded trace and the file it is from, "" for the sample.
export interface OpenedTrace {
  path: string
  summary: TraceSummary
}
