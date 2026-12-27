import type { Where } from './code'
import type { Lang } from './prefs'
import type { Step } from './steps'
import type { Op, TraceObject } from './types'

// Part is a piece of a sentence. Code is set in another typeface.
export interface Part {
  text: string
  code?: boolean
}

export interface Caption {
  title: string
  body: Part[]
}

// Scene is what a caption is about.
export interface Scene {
  step: Step
  name: string // of the goroutine it happened to
  by: string // who created or woke it, "" for nobody
  object: TraceObject | null // null when unknown
  at: Where | null // Step.site
  from: Where | null // Step.bySite
}

// In the texts {g} is the goroutine, {b} the other one and {o} the object. {at} and {from}
// are lines of code. Without the one it is about, a sentence is left out.
interface Text {
  start: [string, string]
  created: string
  appeared: string
  createdBody: string
  createdByLibrary: string
  run: string
  runFirst: string
  runAgain: string
  runOn: string
  yield: string
  yieldBody: string
  end: string
  endBody: string
  block: string
  blockOn: string
  blockAt: string
  blockWhy: Partial<Record<Op | 'library' | 'network' | 'syscall' | 'gc' | 'preempted', string>>
  reason: string // when all there is is the runtime's word for it
  oneOfSeveral: string
  forever: string
  wake: string // when nothing more is known
  wakeBy: string
  wakeUp: Partial<Record<Op | 'returned' | 'library' | 'gc', [string, string]>> // by what ended the wait
  wakeAt: string
  wakeUnknown: string
  over: Partial<Record<'network' | 'syscall' | 'preempted', string>>
  inside: string
  collector: string
  line: string
  lineIn: string
}

const ko: Text = {
  start: ['시작', '→ 키를 누르면 사건을 하나씩 넘기고, Space 키를 누르면 이어서 재생합니다.'],
  created: '{b} → {g} 만듦',
  appeared: '{g} 생김',
  createdBody: '{from}. 새 고루틴은 먼저 코어를 기다리는 줄에 섭니다.',
  createdByLibrary: '라이브러리가 만들었습니다. 새 고루틴은 먼저 코어를 기다리는 줄에 섭니다.',
  run: '{g} 실행 · P{p}',
  runFirst: '코어를 얻어 처음 실행됩니다.',
  runAgain: '코어를 얻었습니다.',
  runOn: '코어를 얻었습니다. {at}에서 이어서 실행합니다.',
  yield: '{g} 코어를 내줌',
  yieldBody: '할 일이 남았지만 코어를 기다리는 줄로 돌아갔습니다.',
  end: '{g} 끝',
  endBody: '함수가 끝나 고루틴이 사라졌습니다.',
  block: '{g} 멈춤',
  blockOn: '{g} 멈춤 · {o}',
  blockAt: '{at}. ',
  blockWhy: {
    send: '받을 상대가 오기를 기다립니다.',
    receive: '보낼 상대가 오기를 기다립니다.',
    select: 'select의 여러 갈래를 함께 기다립니다.',
    lock: '잠금이 풀리기를 기다립니다.',
    wait: '모두 끝나기를 기다립니다.',
    signal: '신호를 기다립니다.',
    sleep: '정해진 시간만큼 잠듭니다.',
    library: '부른 함수 안에서 기다립니다.',
    network: '네트워크를 기다립니다.',
    syscall: '시스템 호출이 끝나기를 기다립니다.',
    gc: '가비지 컬렉터가 일하는 동안 기다립니다.',
    preempted: '런타임이 이 고루틴을 잠시 세웠습니다.',
  },
  reason: '런타임이 적은 이유는 “{reason}”입니다.',
  oneOfSeveral: ' select가 여러 갈래를 함께 기다리는 중이고, 나중에 풀린 갈래가 {o}입니다.',
  forever: ' 기록이 끝날 때까지 깨어나지 못했습니다.',
  wake: '{g} 깨어남',
  wakeBy: '{b} → {g} 깨어남',
  wakeUp: {
    send: ['{b} → {o} → {g}', '{from}에서 보낸 값이 {at}에서 기다리던 쪽을 깨웠습니다.'],
    receive: ['{g} → {o} → {b}', '받는 쪽이 {from}에 오자, {at}에서 보내려고 기다리던 쪽이 풀렸습니다.'],
    close: ['{b}: {o} 닫음 → {g} 깨어남', '{from}. {at}에서 받으려고 기다리던 쪽이 풀렸습니다.'],
    cancel: ['{b}: 취소 → {g} 깨어남', '{from}. {at}에서 취소를 기다리던 쪽이 풀렸습니다.'],
    unlock: ['{b}: {o} 풂 → {g} 깨어남', '{from}. {at}에서 잠그려고 기다리던 쪽이 풀렸습니다.'],
    done: ['{b}: 마지막 Done → {g} 깨어남', '{from}. {at}에서 기다리던 쪽이 풀렸습니다.'],
    returned: ['{b}: 마지막으로 끝남 → {g} 깨어남', '{from}에서 시작한 함수가 모두 끝나 {at}에서 기다리던 쪽이 풀렸습니다.'],
    signal: ['{b}: {o} 신호 → {g} 깨어남', '{from}. {at}에서 신호를 기다리던 쪽이 풀렸습니다.'],
    timer: ['시간이 됨 → {g} 깨어남', '{at}. 정해 둔 시간이 지났습니다.'],
    library: ['{o} → {g} 깨어남', '{at}. 부른 함수 안에서 기다리던 일이 끝났습니다.'],
    gc: ['{o} → {g} 깨어남', '{at}. 가비지 컬렉터를 더 기다리지 않아도 됩니다.'],
  },
  wakeAt: '{at}에서 기다리던 쪽이 풀렸습니다.',
  wakeUnknown: '어디서 기다렸는지는 트레이스에 없습니다.',
  over: { network: '네트워크에서 기다리던 것이 왔습니다.', syscall: '시스템 호출이 끝났습니다.', preempted: '런타임이 다시 이어서 실행하게 했습니다.' },
  inside: '{o} 내부',
  collector: '가비지 컬렉터',
  line: '{n}행',
  lineIn: '{file} {n}행',
}

const en: Text = {
  start: ['Start', 'Press → to step through the events one by one, or Space to play them.'],
  created: '{b} → starts {g}',
  appeared: '{g} appears',
  createdBody: '{from}. A new goroutine queues for a core first.',
  createdByLibrary: 'Started by a library. A new goroutine queues for a core first.',
  run: '{g} runs · P{p}',
  runFirst: 'It got a core and runs for the first time.',
  runAgain: 'It got a core.',
  runOn: 'It got a core and goes on from {at}.',
  yield: '{g} gives up its core',
  yieldBody: 'It still has work to do but went back to the queue for a core.',
  end: '{g} ends',
  endBody: 'Its function returned and the goroutine is gone.',
  block: '{g} blocks',
  blockOn: '{g} blocks · {o}',
  blockAt: '{at}. ',
  blockWhy: {
    send: 'Waiting for a receiver.',
    receive: 'Waiting for a sender.',
    select: 'Waiting on several cases of a select.',
    lock: 'Waiting for the lock.',
    wait: 'Waiting for all of them to finish.',
    signal: 'Waiting for a signal.',
    sleep: 'Sleeping for a set time.',
    library: 'Waiting inside the function it called.',
    network: 'Waiting for the network.',
    syscall: 'Waiting for a system call to finish.',
    gc: 'Waiting while the garbage collector works.',
    preempted: 'The runtime paused this goroutine for a moment.',
  },
  reason: 'The runtime calls it “{reason}”.',
  oneOfSeveral: ' The select waits on several cases. The one that ends the wait later is {o}.',
  forever: ' It never woke before the recording ended.',
  wake: '{g} wakes',
  wakeBy: '{b} → {g} wakes',
  wakeUp: {
    send: ['{b} → {o} → {g}', 'The value sent at {from} woke the side waiting at {at}.'],
    receive: ['{g} → {o} → {b}', 'The receiver reached {from}, which released the sender waiting at {at}.'],
    close: ['{b}: closes {o} → {g} wakes', '{from}. The receiver waiting at {at} was released.'],
    cancel: ['{b}: cancels → {g} wakes', '{from}. The side waiting for that at {at} was released.'],
    unlock: ['{b}: unlocks {o} → {g} wakes', '{from}. The side waiting to lock at {at} was released.'],
    done: ['{b}: last Done → {g} wakes', '{from}. The side waiting at {at} was released.'],
    returned: ['{b}: last one ends → {g} wakes', 'All functions started by {from} have ended, which released the side waiting at {at}.'],
    signal: ['{b}: signals {o} → {g} wakes', '{from}. The side waiting at {at} was released.'],
    timer: ['Time is up → {g} wakes', '{at}. The set time has passed.'],
    library: ['{o} → {g} wakes', '{at}. What it was waiting for inside that call is done.'],
    gc: ['{o} → {g} wakes', '{at}. It no longer has to wait for the garbage collector.'],
  },
  wakeAt: 'The side waiting at {at} was released.',
  wakeUnknown: 'The trace does not say where it was waiting.',
  over: { network: 'What it was waiting for on the network has arrived.', syscall: 'The system call has finished.', preempted: 'The runtime lets it go on.' },
  inside: 'inside {o}',
  collector: 'garbage collector',
  line: 'line {n}',
  lineIn: '{file} line {n}',
}

// COLLECTOR is what the Go side calls the garbage collector (internal/naming/stack.go).
const COLLECTOR = 'garbage collector'

const TEXTS: Record<Lang, Text> = { ko, en }

// caption tells in words what happens in a step.
export function caption(s: Scene, lang: Lang): Caption {
  const T = TEXTS[lang] ?? en
  const e = s.step.event
  if (!e) return { title: T.start[0], body: [{ text: T.start[1] }] }

  const reason = e.reason ?? ''
  // inside is set for a wait that is not about an object of the program itself.
  // One the runtime paused was not waiting for the function it happened to be in.
  const about = reason === 'preempted' ? null : s.object
  const inside = about?.kind !== 'library' ? undefined : about.name === COLLECTOR ? 'gc' : 'library'
  const name = about?.name ?? ''
  const object = inside === 'gc' ? T.collector : inside ? T.inside.replace('{o}', () => name) : name
  const words: Record<string, string> = { g: s.name, b: s.by, o: object, p: String(e.proc ?? ''), reason }
  // Names come from the traced program and may have anything in them, so nothing is put in
  // twice.
  const plain = (text: string) => text.replace(/\{(\w+)\}/g, (_, key: string) => words[key] ?? '')
  const parts = (text: string): Part[] =>
    text.split(/(\{(?:at|from)\})/).flatMap((piece) => {
      const where = piece === '{at}' ? s.at : piece === '{from}' ? s.from : undefined
      if (where === undefined) return piece ? [{ text: plain(piece) }] : []
      if (!where) return []
      const line = (where.file ? T.lineIn : T.line).replace(/\{(\w+)\}/g, (_, key: string) => (key === 'n' ? String(where.line) : where.file))
      return where.code ? [{ text: line + ' ' }, { text: where.code, code: true }] : [{ text: line }]
    })
  // complete is whether everything a text needs is known.
  const complete = (text: string) =>
    (!text.includes('{at}') || !!s.at) && (!text.includes('{from}') || !!s.from) && (!text.includes('{b}') || !!s.by) && (!text.includes('{o}') || !!object)
  const say = (title: string, ...body: string[]): Caption => ({ title: plain(title), body: body.filter((t) => complete(t)).flatMap(parts) })

  switch (e.kind) {
    case 'create':
      return say(s.by ? T.created : T.appeared, s.from ? T.createdBody : T.createdByLibrary)
    case 'run':
      return say(T.run, s.step.begins ? T.runFirst : s.at ? T.runOn : T.runAgain)
    case 'yield':
      return say(T.yield, T.blockAt, T.yieldBody)
    case 'end':
      return say(T.end, T.endBody)
    case 'block': {
      const known = T.blockWhy[e.op === 'wait' && reason.includes('Cond') ? 'signal' : e.op ?? inside ?? kindOf(reason)]
      const why = known ?? (reason ? T.reason : '')
      const several = reason === 'select' && !inside ? T.oneOfSeveral : ''
      return say(object ? T.blockOn : T.block, T.blockAt, why, several, s.step.forever ? T.forever : '')
    }
    default: {
      const what = s.step.returned ? 'returned' : inside ?? e.byOp
      const known = what && T.wakeUp[what]
      const title = known && complete(known[0]) ? known[0] : s.by ? T.wakeBy : T.wake
      const over = T.over[reason as 'network' | 'syscall' | 'preempted']
      if (known && complete(known[1])) return say(title, known[1])
      return say(title, ...(over ? [T.blockAt, over] : [s.at ? T.wakeAt : T.wakeUnknown]))
    }
  }
}

// kindOf sorts the runtime's reasons for a wait that is not about an object.
function kindOf(reason: string): keyof Text['blockWhy'] {
  return reason.startsWith('GC') ? 'gc' : (reason as keyof Text['blockWhy'])
}
