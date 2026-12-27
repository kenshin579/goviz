// UI copy for en/ko, ported verbatim from the design mockup
// (docs/design/UI 사용성 개선 제안/GoViz Onboarding.dc.html, `copy` object).
// Pure: components read a derived dict store from stores/prefs.ts.
import type { IntervalState } from './format'
import type { EdgeCategory, ObjectKind } from './types'
import type { Lang } from './prefs'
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
  sampleBtn: string
  noTracePre: string
  noTracePost: string
  firstTime: string
  bannerDesc: string
  gotIt: string
  chip1T: string
  chip1B: string
  chip2T: string
  chip2B: string
  chip3T: string
  chip3B: string
  chip4T: string
  chip4B: string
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
  tour: TourStep[]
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
    'GoViz replays a standard Go execution trace one event at a time. A timeline and a live graph show who waited and who woke whom, and the same lines light up in your source code beside them.',
  card1Title: '① Timeline',
  card1Desc: 'One lane per goroutine — {run} running, gray runnable, {blk} blocked. Hover a bar to see why it blocked.',
  card2Title: '② Live graph',
  card2Desc: 'Circles are goroutines at the playhead; a line lights up when one unblocks another — blue channel, orange mutex.',
  card3Title: '③ Source code',
  card3Desc: 'The line that woke and the line that was waiting light up together, with a note on who waits where.',
  sampleBtn: '▶  Explore a sample trace',
  noTracePre: 'No trace yet? Create one with',
  noTracePost: 'and open it here.',
  firstTime: 'First time?',
  bannerDesc: 'The numbered notes below explain each area. You can hover anything for details, any time.',
  gotIt: 'Got it — play the trace',
  chip1T: 'Timeline.',
  chip1B: 'One lane per goroutine: {run} running, gray runnable, {blk} blocked. Hover a bar for the block reason.',
  chip2T: 'Live graph.',
  chip2B: 'Each circle is a goroutine, colored by its state right now. A line lights up when one unblocks another (inferred). Click a circle to focus on it.',
  chip3T: 'Source code.',
  chip3B: 'The lines of the current event light up. Labels on the right say who waits there. Click a line to go to its next event.',
  chip4T: 'Playback.',
  chip4B: 'Space plays, ← → step through the events. By event makes every step equally long; Real time shows how long each took.',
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
  tour: [
    {
      title: 'Timeline — one lane per goroutine',
      body: 'Each row is one goroutine over time: {run} means running, gray runnable (waiting for a CPU), {blk} blocked. Hover any bar to see why it blocked — e.g. “chan receive”.',
    },
    {
      title: 'Live graph',
      body: 'Every circle is a goroutine, colored by its state at the playhead. A line lights up when one goroutine unblocks another — blue for channels, orange for mutexes (inferred). Click a circle to focus on it in both views.',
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
    'GoViz는 표준 Go 실행 트레이스를 사건 하나씩 재생합니다. 타임라인과 라이브 그래프가 누가 기다리고 누가 깨웠는지 보여 주고, 옆의 소스 코드에서 같은 줄이 켜집니다.',
  card1Title: '① 타임라인',
  card1Desc: '고루틴마다 한 줄 — {run}은 실행 중, 회색은 실행 대기, {blk}은 차단됨. 막대에 마우스를 올리면 차단 이유가 보입니다.',
  card2Title: '② 라이브 그래프',
  card2Desc: '원은 플레이헤드 시점의 고루틴이며, 한 고루틴이 다른 고루틴을 깨우면 선이 켜집니다 — 파랑은 채널, 주황은 뮤텍스.',
  card3Title: '③ 소스 코드',
  card3Desc: '깨운 줄과 기다리던 줄이 함께 켜지고, 누가 어느 줄에서 기다리는지 옆에 표시됩니다.',
  sampleBtn: '▶  샘플 트레이스 살펴보기',
  noTracePre: '아직 트레이스가 없나요?',
  noTracePost: '명령으로 만든 뒤 여기서 열어보세요.',
  firstTime: '처음이신가요?',
  bannerDesc: '번호가 붙은 메모가 각 영역을 설명합니다. 언제든 요소에 마우스를 올려 자세히 볼 수 있어요.',
  gotIt: '확인했어요 — 재생 시작',
  chip1T: '타임라인.',
  chip1B: '고루틴마다 한 줄: {run} 실행 중, 회색 실행 대기, {blk} 차단됨. 막대에 호버하면 차단 이유가 보입니다.',
  chip2T: '라이브 그래프.',
  chip2B: '각 원은 고루틴이며 현재 상태 색으로 칠해집니다. 하나가 다른 하나를 깨우면 선이 켜집니다(추정). 원을 누르면 그것만 강조됩니다.',
  chip3T: '소스 코드.',
  chip3B: '지금 사건의 줄이 켜집니다. 오른쪽 이름은 그 줄에서 기다리는 고루틴입니다. 줄을 누르면 그 줄의 다음 사건으로 갑니다.',
  chip4T: '재생.',
  chip4B: 'Space로 재생하고 ← → 로 사건을 하나씩 넘깁니다. 사건 단위는 모든 사건을 같은 길이로, 실제 시간은 걸린 만큼 보여 줍니다.',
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
  tour: [
    {
      title: '타임라인 — 고루틴마다 한 줄',
      body: '각 줄은 시간에 따른 고루틴 하나입니다. {run}은 실행 중, 회색은 실행 대기(CPU 기다림), {blk}은 차단됨. 막대에 마우스를 올리면 차단 이유(예: “chan receive”)가 보입니다.',
    },
    {
      title: '라이브 그래프',
      body: '모든 원은 고루틴이며 플레이헤드 시점의 상태 색으로 칠해집니다. 한 고루틴이 다른 고루틴을 깨우면 선이 켜집니다 — 파랑은 채널, 주황은 뮤텍스(추정). 원을 누르면 두 뷰에서 그것만 강조됩니다.',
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
