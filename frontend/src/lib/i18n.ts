// UI copy for en/ko, ported verbatim from the design mockup
// (docs/design/UI 사용성 개선 제안/GoViz Onboarding.dc.html, `copy` object).
// Pure: components read a derived dict store from stores/prefs.ts.
import type { IntervalState } from './format'
import type { EdgeCategory, ObjectKind } from './types'
import type { Lang, ViewKind } from './prefs'
import type { Mark } from './code'

export interface TourStep {
  title: string
  body: string
}

export interface Dict {
  openBtn: string
  openBtn2: string
  speed: string
  sys: string
  helpTip: string
  settingsTip: string
  lang: string
  theme: string
  dark: string
  light: string
  guide: string
  guideTour: string
  guideCall: string
  guideHints: string
  loopL: string
  labelsL: string
  cbL: string
  cwStd: { run: string; blk: string }
  cwCb: { run: string; blk: string }
  info: (goroutines: number, events: number, time: string) => string
  sample: string
  pickTest: string
  otherCode: string // a run that is no test
  prevEvent: string
  nextEvent: string
  play: string
  pause: string
  atStart: string
  eventOf: (k: number, n: number) => string
  byEvent: string
  byTime: string
  seek: string
  marks: Record<Mark, string>
  views: Record<ViewKind, [name: string, use: string]>
  crowded: string
  focus: string
  everyone: string
  goroutines: string
  channels: string
  waits: Record<string, string> // by lib/objects.ts waitKind
  waitsAt: (line: number) => string
  lineNo: (line: number) => string
  freedAt: (line: number) => string
  timeUp: string
  lastEnded: string
  atEnd: string
  started: string
  inside: string // under the name of a library function
  collector: string
  wokenUp: string
  startsToWait: string
  neverWoke: string
  seqHow: string
  cpu: string
  atOnce: (n: number) => string // under the name of a place
  forCore: string
  unnamed: string
  others: string // goroutines without a color of their own
  metroHow: string
  fold: (funcs: number, lines: number) => string
  jump: (n: number) => string
  missingT: string
  missingB: string
  missingNote: string
  notInFolder: string
  pickFolder: string
  changed: string
  noCode: string
  emptyTitle: string
  emptyDesc: string
  card1Title: string
  card1Desc: string
  card2Title: string
  card2Desc: string
  card3Title: string
  card3Desc: string
  card4Title: string
  card4Desc: string
  sampleBtn: string
  noTracePre: string
  noTracePost: string
  firstTime: string
  bannerDesc: string
  gotIt: string
  seqStripT: string
  seqStripD: string
  mtStripT: string
  mtStripD: string
  tlStripT: string
  tlStripD: string
  grStripT: string
  grStripD: string
  codeStripT: string
  codeStripD: string
  barStripT: string
  barStripD: string
  legStateGroup: string
  legEdgeGroup: string
  states: Record<IntervalState, string>
  notAlive: string
  cats: Record<EdgeCategory, string>
  inferred: string
  objects: Record<ObjectKind, (name: string) => string>
  legFocusHint: string
  stepLabel: string
  skip: string
  back: string
  next: string
  done: string
  tour: (view: ViewKind) => TourStep[]
}

const en: Dict = {
  openBtn: 'Open trace…',
  openBtn2: 'Open trace… (.out)',
  speed: 'Speed',
  sys: 'Show runtime and library goroutines',
  helpTip: 'How to read this view',
  settingsTip: 'Settings',
  lang: 'Language',
  theme: 'Theme',
  dark: 'Dark',
  light: 'Light',
  guide: 'Guide style',
  guideTour: 'Tour',
  guideCall: 'Callouts',
  guideHints: 'Hints',
  loopL: 'Loop playback',
  labelsL: 'Show names in large graphs too',
  cbL: 'Colorblind-friendly colors',
  cwStd: { run: 'green', blk: 'red' },
  cwCb: { run: 'blue', blk: 'orange' },
  info: (g, e, time) => `${g.toLocaleString('en-US')} goroutine${g === 1 ? '' : 's'} · ${e.toLocaleString('en-US')} event${e === 1 ? '' : 's'} · ${time}`,
  sample: 'Sample',
  pickTest: 'Test',
  otherCode: 'Outside the tests',
  prevEvent: 'Back',
  nextEvent: 'Next',
  play: 'Play',
  pause: 'Pause',
  atStart: 'Start',
  eventOf: (k, n) => `Event ${k.toLocaleString('en-US')} / ${n.toLocaleString('en-US')}`,
  byEvent: 'By event',
  byTime: 'Real time',
  seek: 'Position',
  marks: {
    made: 'started it',
    begins: 'begins here',
    goesOn: 'goes on here',
    stops: 'blocks here',
    waited: 'was waiting',
    woke: 'woke it',
    gives: 'interrupted',
  },
  views: { sequence: ['Sequence', 'Who woke whom'], metro: ['Metro map', 'Where they queue'], timeline: ['Timeline & graph', 'One row per goroutine'] },
  crowded: 'There are too many goroutines here for a sequence or a metro map.',
  focus: 'Focus',
  everyone: 'Everything',
  goroutines: 'Goroutines',
  channels: 'Channels and locks',
  waits: {
    send: 'to send', receive: 'to receive', select: 'select', lock: 'to lock', wait: 'for the others', signal: 'for a signal', sleep: 'sleep',
    network: 'network', syscall: 'system call', gc: 'GC', preempted: 'paused',
  },
  waitsAt: (n) => `waits at line ${n}`,
  lineNo: (n) => `L${n}`,
  freedAt: (n) => `L${n} goes on`,
  timeUp: 'time is up',
  lastEnded: 'last one ended',
  atEnd: 'End',
  started: 'starts it',
  inside: 'inside',
  collector: 'garbage collector',
  wokenUp: 'woken up',
  startsToWait: 'starts to wait',
  neverWoke: 'never woke',
  seqHow: 'Time runs down. An arrow points the way a value or a signal went.',
  cpu: 'CPU',
  atOnce: (n) => (n === 1 ? 'one at a time' : `up to ${n} at once`),
  forCore: 'waiting for a core',
  unnamed: 'name unknown',
  others: 'others',
  metroHow: 'Every line is a goroutine and time runs to the right. The band it is in tells whether it ran and what it waited for.',
  fold: (funcs, lines) => (funcs ? `${funcs} function${funcs === 1 ? '' : 's'} without events` : `${lines} lines`),
  jump: (n) => `Go to the next event of this line (${n} in all)`,
  missingT: 'Source not found',
  missingB: 'The path in this trace is not on this computer. Choose the folder with the source to see the code and the names of channels.',
  missingNote: 'For now there are only line numbers.',
  notInFolder: 'That folder does not have this file, or only another version of it.',
  pickFolder: 'Choose source folder…',
  changed: 'This file has changed since the trace was recorded. Lines may be off.',
  noCode: 'Nothing in this run happened in the code of the program itself.',
  emptyTitle: "See your Go program's concurrency",
  emptyDesc:
    'GoViz replays a standard Go execution trace one event at a time. A picture shows who waited and who woke whom, and the same lines light up in your source code beside it.',
  card1Title: '① Sequence',
  card1Desc: 'Goroutines and channels are vertical lines and time runs down. Follow the arrows to see where a value or a signal went.',
  card2Title: '② Metro map',
  card2Desc: 'Every goroutine is a line that moves between the CPU and what it waits for. Lines that pile up in a band show where they get stuck.',
  card3Title: '③ Timeline & graph',
  card3Desc: 'One lane per goroutine — {run} running, gray runnable, {blk} blocked. In the graph below a line lights up when one wakes another.',
  card4Title: '④ Source code',
  card4Desc: 'The line that woke and the line that was waiting light up together, with a note on who waits where.',
  sampleBtn: '▶  Explore a sample trace',
  noTracePre: 'No trace yet? Create one with',
  noTracePost: 'and open it here.',
  firstTime: 'First time?',
  bannerDesc: 'The numbered notes below explain each area. You can hover anything for details, any time.',
  gotIt: 'Got it — play the trace',
  seqStripT: 'SEQUENCE',
  seqStripD: 'time runs down · click an arrow to go to that event · click a name to focus on it · scroll to step',
  mtStripT: 'METRO MAP',
  mtStripD: 'time runs to the right · click a line or the name of a band to focus on it · click anywhere else to go to that moment · scroll to step',
  tlStripT: 'TIMELINE',
  tlStripD: 'one lane per goroutine · hover a bar to see why it blocked · drag to scrub',
  grStripT: 'LIVE GRAPH',
  grStripD: 'circles = goroutines at the playhead · edges light up when one wakes another · click a circle to focus its chain',
  codeStripT: 'SOURCE CODE',
  codeStripD: 'the lines of the current event light up · click a line to go to its next event',
  barStripT: 'PLAYBACK',
  barStripD: 'Space plays · ← → step through the events · real time shows how long each took',
  legStateGroup: 'GOROUTINE STATE',
  legEdgeGroup: 'WAKE-UP EDGES',
  states: { running: 'running', runnable: 'runnable', blocked: 'blocked' },
  notAlive: 'not alive',
  cats: { channel: 'channel', mutex: 'mutex', other: 'other' },
  inferred: 'inferred',
  objects: {
    channel: (name) => `channel ${name}`,
    mutex: (name) => `mutex ${name}`,
    waitgroup: (name) => `WaitGroup ${name}`,
    cond: (name) => `Cond ${name}`,
    library: (name) => `inside ${name}`,
  },
  legFocusHint: 'click a goroutine to focus its causal chain',
  stepLabel: 'STEP {n} OF {total}',
  skip: 'Skip',
  back: 'Back',
  next: 'Next',
  done: 'Done — play',
  tour: (view) => [
    {
      title: 'Choose a picture',
      body: 'The same trace in three ways. Sequence is for following who woke whom, step by step. The metro map is for finding what goroutines queue for. Timeline & graph is for seeing at a glance when each goroutine worked and waited.',
    },
    view === 'sequence'
      ? {
          title: 'Read the picture',
          body: 'Every vertical line is a goroutine or a channel, and time runs down. An arrow points the way a value or a signal went (inferred). Click a name to focus on it, or an arrow to go to that event.',
        }
      : view === 'metro'
        ? {
            title: 'Read the picture',
            body: 'Every line is a goroutine, and time runs to the right. A band is a place where it can be: on the CPU, in the queue for one, or waiting for a channel or a lock. Many lines in one band mean a queue there. A dot marks who was woken (inferred). Click a line or the name of a band to focus on it.',
          }
        : {
            title: 'Read the picture',
            body: 'Each row on top is one goroutine over time: {run} running, gray runnable (waiting for a CPU), {blk} blocked. Below, every circle is a goroutine right now, and a line lights up when one wakes another (inferred). Click a circle to focus on it.',
          },
    {
      title: 'The code at that moment',
      body: 'The line that woke and the line that was waiting light up together. Labels on the right say who waits there now. Click a line to go to its next event.',
    },
    {
      title: 'Playback',
      body: 'Press Space to play, and ← → to step through the events one by one. By event makes every step equally long, so nothing goes by too fast; Real time shows how long each took.',
    },
  ],
}

const ko: Dict = {
  openBtn: '트레이스 열기…',
  openBtn2: '트레이스 열기… (.out)',
  speed: '속도',
  sys: '런타임·라이브러리 고루틴 표시',
  helpTip: '이 화면 읽는 법',
  settingsTip: '설정',
  lang: '언어',
  theme: '테마',
  dark: '다크',
  light: '라이트',
  guide: '안내 방식',
  guideTour: '투어',
  guideCall: '콜아웃',
  guideHints: '힌트',
  loopL: '반복 재생',
  labelsL: '노드가 많아도 이름 표시',
  cbL: '색약 친화 색상',
  cwStd: { run: '초록', blk: '빨강' },
  cwCb: { run: '파랑', blk: '주황' },
  info: (g, e, time) => `고루틴 ${g.toLocaleString('en-US')} · 사건 ${e.toLocaleString('en-US')} · ${time}`,
  sample: '샘플',
  pickTest: '테스트',
  otherCode: '테스트 밖',
  prevEvent: '이전',
  nextEvent: '다음',
  play: '재생',
  pause: '멈춤',
  atStart: '시작',
  eventOf: (k, n) => `사건 ${k.toLocaleString('en-US')} / ${n.toLocaleString('en-US')}`,
  byEvent: '사건 단위',
  byTime: '실제 시간',
  seek: '재생 위치',
  marks: {
    made: '만든 줄',
    begins: '실행 시작',
    goesOn: '이어서 실행',
    stops: '멈춘 줄',
    waited: '기다리던 줄',
    woke: '깨운 줄',
    gives: '끊긴 줄',
  },
  views: { sequence: ['시퀀스', '누가 누구를 깨웠나'], metro: ['노선도', '어디에 줄이 서나'], timeline: ['타임라인·그래프', '고루틴마다 한 줄'] },
  crowded: '고루틴이 너무 많아 시퀀스와 노선도로는 그리지 못합니다.',
  focus: '강조',
  everyone: '전체',
  goroutines: '고루틴',
  channels: '채널·락',
  waits: {
    send: '보내기 대기', receive: '받기 대기', select: 'select', lock: '잠금 대기', wait: '끝나기 대기', signal: '신호 대기', sleep: '잠듦',
    network: '네트워크', syscall: '시스템 호출', gc: 'GC', preempted: '잠시 멈춤',
  },
  waitsAt: (n) => `${n}행에서 기다림`,
  lineNo: (n) => `${n}행`,
  freedAt: (n) => `${n}행 풀림`,
  timeUp: '시간 됨',
  lastEnded: '모두 끝남',
  atEnd: '끝',
  started: '만듦',
  inside: '내부',
  collector: '가비지 컬렉터',
  wokenUp: '깨어남',
  startsToWait: '기다리기 시작',
  neverWoke: '끝까지 못 깨어남',
  seqHow: '아래로 갈수록 나중입니다. 화살표는 값이나 신호가 간 방향입니다.',
  cpu: 'CPU',
  atOnce: (n) => (n === 1 ? '한 번에 하나' : `한 번에 최대 ${n}개`),
  forCore: '코어를 기다림',
  unnamed: '이름 모름',
  others: '그 밖',
  metroHow: '선 하나가 고루틴이고 오른쪽으로 갈수록 나중입니다. 선이 지나는 띠가 그때 실행 중이었는지, 무엇을 기다렸는지 보여 줍니다.',
  fold: (funcs, lines) => (funcs ? `사건이 없는 함수 ${funcs}개` : `${lines}줄`),
  jump: (n) => `이 줄의 다음 사건으로 (모두 ${n}번)`,
  missingT: '소스를 찾지 못했습니다',
  missingB: '트레이스에 적힌 경로가 이 컴퓨터에 없습니다. 소스가 있는 폴더를 고르면 코드와 채널 이름이 나옵니다.',
  missingNote: '지금은 줄 번호만 보여 줍니다.',
  notInFolder: '고른 폴더에 이 파일이 없거나, 있어도 다른 버전입니다.',
  pickFolder: '소스 폴더 고르기…',
  changed: '기록한 뒤에 바뀐 파일입니다. 줄이 어긋날 수 있습니다.',
  noCode: '이 실행에는 프로그램 자신의 코드에서 일어난 사건이 없습니다.',
  emptyTitle: 'Go 프로그램의 동시성을 눈으로 확인하세요',
  emptyDesc:
    'GoViz는 표준 Go 실행 트레이스를 사건 하나씩 재생합니다. 누가 기다리고 누가 깨웠는지 그림으로 보여 주고, 옆의 소스 코드에서 같은 줄이 켜집니다.',
  card1Title: '① 시퀀스',
  card1Desc: '고루틴과 채널이 세로줄이고 아래로 갈수록 나중입니다. 값이나 신호가 어디로 갔는지 화살표로 따라갑니다.',
  card2Title: '② 노선도',
  card2Desc: '고루틴이 선 하나이고, CPU와 기다리는 곳 사이를 오갑니다. 한 띠에 선이 쌓이면 그곳에서 막힌 것입니다.',
  card3Title: '③ 타임라인·그래프',
  card3Desc: '고루틴마다 한 줄 — {run}은 실행 중, 회색은 실행 대기, {blk}은 차단됨. 아래 그래프에서는 하나가 다른 하나를 깨울 때 선이 켜집니다.',
  card4Title: '④ 소스 코드',
  card4Desc: '깨운 줄과 기다리던 줄이 함께 켜지고, 누가 어느 줄에서 기다리는지 옆에 표시됩니다.',
  sampleBtn: '▶  샘플 트레이스 살펴보기',
  noTracePre: '아직 트레이스가 없나요?',
  noTracePost: '명령으로 만든 뒤 여기서 열어보세요.',
  firstTime: '처음이신가요?',
  bannerDesc: '번호가 붙은 메모가 각 영역을 설명합니다. 언제든 요소에 마우스를 올려 자세히 볼 수 있어요.',
  gotIt: '확인했어요 — 재생 시작',
  seqStripT: '시퀀스',
  seqStripD: '아래로 갈수록 나중 · 화살표를 클릭하면 그 사건으로 · 이름을 클릭하면 그것만 강조 · 스크롤하면 사건 이동',
  mtStripT: '노선도',
  mtStripD: '오른쪽으로 갈수록 나중 · 선이나 띠 이름을 클릭하면 그것만 강조 · 다른 곳을 클릭하면 그 순간으로 · 스크롤하면 사건 이동',
  tlStripT: '타임라인',
  tlStripD: '고루틴마다 한 줄 · 막대에 호버하면 차단 이유 · 드래그로 탐색',
  grStripT: '라이브 그래프',
  grStripD: '원 = 플레이헤드 시점의 고루틴 · 하나가 다른 하나를 깨우면 선이 켜짐 · 원을 클릭하면 체인 포커스',
  codeStripT: '소스 코드',
  codeStripD: '지금 사건의 줄이 켜짐 · 줄을 클릭하면 그 줄의 다음 사건으로',
  barStripT: '재생',
  barStripD: 'Space로 재생 · ← → 로 사건 하나씩 · 실제 시간은 걸린 만큼 보여 줌',
  legStateGroup: '고루틴 상태',
  legEdgeGroup: '웨이크업 엣지',
  states: { running: '실행 중', runnable: '실행 대기', blocked: '차단됨' },
  notAlive: '종료·미생성',
  cats: { channel: '채널', mutex: '뮤텍스', other: '기타' },
  inferred: '추정',
  objects: {
    channel: (name) => `채널 ${name}`,
    mutex: (name) => `뮤텍스 ${name}`,
    waitgroup: (name) => `WaitGroup ${name}`,
    cond: (name) => `Cond ${name}`,
    library: (name) => `${name} 내부`,
  },
  legFocusHint: '고루틴을 클릭하면 인과 체인이 강조됩니다',
  stepLabel: '단계 {n} / {total}',
  skip: '건너뛰기',
  back: '이전',
  next: '다음',
  done: '완료 — 재생',
  tour: (view) => [
    {
      title: '그림 고르기',
      body: '같은 기록을 세 가지로 봅니다. 누가 누구를 깨웠는지 순서대로 따라갈 때는 시퀀스, 어디에 줄이 서는지 찾을 때는 노선도, 고루틴마다 언제 일하고 기다렸는지 한눈에 볼 때는 타임라인·그래프입니다.',
    },
    view === 'sequence'
      ? {
          title: '그림 읽기',
          body: '세로줄 하나가 고루틴이나 채널이고, 아래로 갈수록 나중입니다. 화살표는 값이나 신호가 간 방향입니다(추정). 이름을 누르면 그것만 강조되고, 화살표를 누르면 그 사건으로 갑니다.',
        }
      : view === 'metro'
        ? {
            title: '그림 읽기',
            body: '선 하나가 고루틴이고 오른쪽으로 갈수록 나중입니다. 띠는 고루틴이 있는 곳입니다. CPU에서 실행 중이거나, 코어를 기다리거나, 채널이나 락을 기다립니다. 한 띠에 선이 많으면 그곳에 줄이 선 것입니다. 점은 깨어난 고루틴입니다(추정). 선이나 띠 이름을 누르면 그것만 강조됩니다.',
          }
        : {
            title: '그림 읽기',
            body: '위쪽 한 줄이 고루틴 하나입니다. {run}은 실행 중, 회색은 실행 대기(CPU 기다림), {blk}은 차단됨. 아래 원은 지금 시점의 고루틴이고, 하나가 다른 하나를 깨우면 선이 켜집니다(추정). 원을 누르면 그것만 강조됩니다.',
          },
    {
      title: '같은 순간의 코드',
      body: '깨운 줄과 기다리던 줄이 함께 켜집니다. 오른쪽 이름은 지금 그 줄에서 기다리는 고루틴입니다. 줄을 누르면 그 줄의 다음 사건으로 갑니다.',
    },
    {
      title: '재생',
      body: 'Space로 재생하고 ← → 로 사건을 하나씩 넘깁니다. 사건 단위는 모든 사건을 같은 길이로 보여 주어 짧은 일도 놓치지 않고, 실제 시간은 걸린 만큼 보여 줍니다.',
    },
  ],
}

const DICTS: Record<Lang, Dict> = { en, ko }

export function t(lang: Lang): Dict {
  return DICTS[lang] ?? en
}

// Replaces the {run}/{blk} placeholders with human color words that match the
// active palette (standard vs colorblind).
export function withColorWords(s: string, dict: Dict, colorblind: boolean): string {
  const cw = colorblind ? dict.cwCb : dict.cwStd
  return s.split('{run}').join(cw.run).split('{blk}').join(cw.blk)
}
