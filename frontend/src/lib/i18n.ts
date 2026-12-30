// Everything the app says, in both languages. Pure: components read a derived dict store from
// stores/prefs.ts.
import { clock, type IntervalState } from './format'
import type { EdgeCategory, ObjectKind } from './types'
import type { Lang, ViewKind } from './prefs'
import type { Mark } from './code'
import type { Why } from './critical'
import type { ExampleId } from './examples'

export interface TourStep {
  title: string
  body: string
}

export interface Dict {
  openBtn: string
  speed: string
  sys: string
  helpTip: string
  settingsTip: string
  update: (latest: string) => string
  updateTip: (current: string, installs: boolean) => string
  updating: (percent: number | null) => string // null before the first bytes
  updateFailed: string
  version: (version: string) => string
  localBuild: string
  localBuildTip: string
  upToDate: string
  notChecked: string
  checking: string
  checked: (when: string) => string
  lastChecked: (when: string) => string
  checkAgain: string
  when: (then: Date, daysAgo: number) => string
  lang: string
  theme: string
  dark: string
  light: string
  guide: string
  guideTour: string
  guideCall: string
  guideHints: string
  loopL: string
  cbL: string
  info: (goroutines: number, events: number, time: string) => string
  example: string
  examples: Record<ExampleId, [name: string, what: string]>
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
  bundled: string // before the groups that can be opened and closed
  openBundle: (n: number) => string
  closeBundle: (n: number) => string
  tooMany: string
  takeOut: string
  howMany: string
  seqHow: string
  cpu: string
  atOnce: (n: number) => string // under the name of a place
  forCore: string
  unnamed: string
  others: string // goroutines without a color of their own
  metroHow: string
  whys: Record<Why, string>
  outsideHow: string
  total: (time: string) => string
  untilReturned: (name: string, time: string) => string
  untilLast: (name: string, time: string) => string
  lastNote: string
  noPath: string
  upTo: (name: string, why: string) => string
  onPath: string
  passes: (n: number) => string // of a group
  offPath: (n: number) => string
  walkFrom: string
  criticalHow: string
  annotations: Record<'task' | 'region' | 'log', string> // what a program writes into its own trace
  moreTasks: (n: number) => string
  ringHow: string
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
  card5Title: string
  card5Desc: string
  tryIt: string
  own: string // to look at one's own program
  ownTest: string
  ownServer: string
  copy: string
  copied: string
  firstTime: string
  bannerDesc: string
  gotIt: string
  seqStripT: string
  seqStripD: string
  mtStripT: string
  mtStripD: string
  crStripT: string
  crStripD: string
  rgStripT: string
  rgStripD: string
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
  stepLabel: string
  skip: string
  back: string
  next: string
  done: string
  tour: (view: ViewKind) => TourStep[]
}

const en: Dict = {
  openBtn: 'Open trace…',
  speed: 'Speed',
  sys: 'Show runtime and library goroutines',
  helpTip: 'How to read this view',
  settingsTip: 'Settings',
  update: (latest) => `New version ${latest}`,
  updateTip: (current, installs) => `You have ${current}. Click to ${installs ? 'install the new one and restart GoViz' : 'open the download page'}.`,
  updating: (percent) => (percent === null ? 'Updating…' : `Updating… ${percent}%`),
  updateFailed: 'The update did not work, and this version is still installed. Click the button again to open the download page.',
  version: (version) => `Version ${version}`,
  localBuild: 'Dev build',
  localBuildTip: 'This app was not built for a release, so it does not look for new versions.',
  upToDate: 'Up to date',
  notChecked: 'Could not check',
  checking: 'Checking…',
  checked: (when) => `checked ${when}`,
  lastChecked: (when) => `last checked ${when}`,
  checkAgain: 'Click to check again',
  when: (then, days) => {
    const day = days === 0 ? 'today' : days === 1 ? 'yesterday' : `on ${then.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`
    return `${day} at ${clock(then)}`
  },
  lang: 'Language',
  theme: 'Theme',
  dark: 'Dark',
  light: 'Light',
  guide: 'Guide style',
  guideTour: 'Tour',
  guideCall: 'Callouts',
  guideHints: 'Hints',
  loopL: 'Loop playback',
  cbL: 'Colorblind-friendly colors',
  info: (g, e, time) => `${g.toLocaleString('en-US')} goroutine${g === 1 ? '' : 's'} · ${e.toLocaleString('en-US')} event${e === 1 ? '' : 's'} · ${time}`,
  example: 'Example',
  examples: {
    pool: ['Worker pool', 'three share the work'], pipeline: ['Pipeline', 'the slow stage stalls the rest'], sieve: ['Prime sieve', 'goroutines keep growing'],
    mutex: ['Lock contention', 'they end up in single file'], leak: ['Goroutine leak', 'six never finish'], cancel: ['Context cancel', 'select is released'],
  },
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
  views: {
    sequence: ['Sequence', 'Who woke whom'], metro: ['Metro map', 'Where they queue'], critical: ['Critical path', 'Why it took this long'],
    ring: ['3D', 'The whole shape'],
  },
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
  bundled: 'Grouped',
  openBundle: (n) => `Show each of these ${n.toLocaleString('en-US')} on its own`,
  closeBundle: (n) => `Show these ${n.toLocaleString('en-US')} as one`,
  tooMany: 'There are too many to show each on its own. In the sequence, click a number to follow that one.',
  takeOut: 'click to follow only this one',
  howMany: 'how many of a group wait',
  seqHow: 'Time runs down. An arrow points the way a value or a signal went.',
  cpu: 'CPU',
  atOnce: (n) => (n === 1 ? 'one at a time' : `up to ${n} at once`),
  forCore: 'waiting for a core',
  unnamed: 'name unknown',
  others: 'others',
  metroHow: 'Every line is a goroutine and time runs to the right. The band it is in tells whether it ran and what it waited for.',
  whys: {
    running: 'running', runnable: 'waiting for a core', sleep: 'asleep', timer: 'waiting for a timer', network: 'waiting for the network', syscall: 'in a system call',
    gc: 'waiting for the GC', preempted: 'paused', outside: 'waiting for something outside',
  },
  outsideHow: 'Waits that a library or the runtime ended, not a goroutine of this run',
  total: (time) => `${time} in all =`,
  untilReturned: (name, time) => `${time} until ${name} returned =`,
  untilLast: (name, time) => `${time} until ${name}, the last to run =`,
  lastNote: 'The first goroutine still waits at the end, so this walks back from the one that ran last.',
  noPath: 'Nothing ran here, so there is no path.',
  upTo: (name, why) => `Now it is up to ${name} · ${why}`,
  onPath: 'on the path',
  passes: (n) => `${n.toLocaleString('en-US')} of them on the path`,
  offPath: (n) => `${n} not on the path`,
  walkFrom: 'end of the path',
  criticalHow: 'The solid path is what took the time. To be faster, it has to get shorter.',
  annotations: { task: 'task', region: 'region', log: 'log' },
  moreTasks: (n) => `There is no room for ${n.toLocaleString('en-US')} more at the same time`,
  ringHow: 'Every pillar is a goroutine and time runs down. The disc is now. Drag to turn it.',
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
  card3Title: '③ Critical path',
  card3Desc: 'From the end back to the start, always to the goroutine that woke the next one. This path is as long as everything took.',
  card4Title: '④ 3D',
  card4Desc: 'Every goroutine is a pillar and time runs down. Turn it to see the shape of the whole program, or to show it to someone.',
  card5Title: '⑤ Source code',
  card5Desc: 'The line that woke and the line that was waiting light up together, with a note on who waits where.',
  tryIt: 'Start with an example',
  own: 'Record your own program',
  ownTest: 'Tests, one package at a time',
  ownServer: 'A running server, for one second (needs net/http/pprof)',
  copy: 'Copy',
  copied: 'Copied',
  firstTime: 'First time?',
  bannerDesc: 'The numbered notes below explain each area. You can hover anything for details, any time.',
  gotIt: 'Got it — play the trace',
  seqStripT: 'SEQUENCE',
  seqStripD: 'time runs down · click an arrow to go to that event · click a name to focus on it · scroll to step',
  mtStripT: 'METRO MAP',
  mtStripD: 'time runs to the right · click a line or the name of a band to focus on it · click anywhere else to go to that moment · scroll to step',
  crStripT: 'CRITICAL PATH',
  crStripD: 'always in real time · arrows go from who woke to who was woken · click one to go to that event · click a name to focus on it · drag to scrub · scroll to step',
  rgStripT: '3D',
  rgStripD: 'time runs down · the disc is now · drag to turn it · click a pillar to focus on it · click an arrow to go to that event · scroll to step',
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
  stepLabel: 'STEP {n} OF {total}',
  skip: 'Skip',
  back: 'Back',
  next: 'Next',
  done: 'Done — play',
  tour: (view) => [
    {
      title: 'Choose a picture',
      body: 'The same trace in four ways. Sequence is for following who woke whom, step by step. The metro map is for finding what goroutines queue for. The critical path is for finding out what to make faster. 3D is for seeing the shape of the whole, and for showing it to someone.',
    },
    {
      title: 'Read the picture',
      body: {
        sequence: 'Every vertical line is a goroutine or a channel, and time runs down. An arrow points the way a value or a signal went (inferred). Click a name to focus on it, or an arrow to go to that event.',
        metro: 'Every line is a goroutine, and time runs to the right. A band is a place where it can be: on the CPU, in the queue for one, or waiting for a channel or a lock. Many lines in one band mean a queue there. A dot marks who was woken (inferred). Click a line or the name of a band to focus on it.',
        critical: 'The solid path leads through whatever took the time: from the end back to the start, always to the goroutine that woke the next one (inferred). An arrow goes from who woke to who was woken. What is faint was not on the path. The line above the picture says what the time on the path went by with. Click an arrow to go to that event, or a name to focus on it.',
        ring: 'Every pillar is a goroutine, and time runs down. The disc is now: what is above it has happened, what is below it has not. An arrow points the way a value or a signal went (inferred). Drag to turn the picture; while it plays it goes around slowly. Click a pillar to focus on it, or an arrow to go to that event. For the exact order and times, the other pictures are better.',
      }[view],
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
  speed: '속도',
  sys: '런타임·라이브러리 고루틴 표시',
  helpTip: '이 화면 읽는 법',
  settingsTip: '설정',
  update: (latest) => `새 버전 ${latest}`,
  updateTip: (current, installs) => `지금 버전은 ${current}입니다. 누르면 ${installs ? '새 버전으로 바꾸고 GoViz를 다시 켭니다' : '내려받는 페이지가 열립니다'}.`,
  updating: (percent) => (percent === null ? '업데이트하는 중…' : `업데이트하는 중… ${percent}%`),
  updateFailed: '업데이트하지 못했습니다. 지금 버전은 그대로 있습니다. 버튼을 다시 누르면 내려받는 페이지가 열립니다.',
  version: (version) => `버전 ${version}`,
  localBuild: '개발 빌드',
  localBuildTip: '릴리스로 만든 앱이 아니어서 새 버전을 확인하지 않습니다.',
  upToDate: '최신입니다',
  notChecked: '확인하지 못했습니다',
  checking: '확인하는 중…',
  checked: (when) => `${when} 확인`,
  lastChecked: (when) => `마지막 확인 ${when}`,
  checkAgain: '누르면 다시 확인합니다',
  when: (then, days) => {
    const day = days === 0 ? '오늘' : days === 1 ? '어제' : then.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })
    return `${day} ${clock(then)}`
  },
  lang: '언어',
  theme: '테마',
  dark: '다크',
  light: '라이트',
  guide: '안내 방식',
  guideTour: '투어',
  guideCall: '콜아웃',
  guideHints: '힌트',
  loopL: '반복 재생',
  cbL: '색약 친화 색상',
  info: (g, e, time) => `고루틴 ${g.toLocaleString('en-US')} · 사건 ${e.toLocaleString('en-US')} · ${time}`,
  example: '예제',
  examples: {
    pool: ['워커 풀', '일을 나눠 받는 셋'], pipeline: ['파이프라인', '앞뒤를 세우는 느린 단계'], sieve: ['소수 체', '계속 늘어나는 고루틴'],
    mutex: ['락 경쟁', '한 줄로 서게 되는 넷'], leak: ['고루틴 누수', '끝나지 않는 여섯 개'], cancel: ['context 취소', '취소로 풀려나는 select'],
  },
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
  views: {
    sequence: ['시퀀스', '누가 누구를 깨웠나'], metro: ['노선도', '어디에 줄이 서나'], critical: ['되짚기', '왜 이만큼 걸렸나'],
    ring: ['3D', '전체 모양'],
  },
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
  bundled: '묶음',
  openBundle: (n) => `${n.toLocaleString('en-US')}개를 하나씩 따로 보기`,
  closeBundle: (n) => `${n.toLocaleString('en-US')}개를 하나로 묶기`,
  tooMany: '너무 많아 하나씩 따로 볼 수 없습니다. 시퀀스에서 번호를 누르면 그 하나만 따라갑니다.',
  takeOut: '누르면 이 하나만 따라갑니다',
  howMany: '묶음에서 기다리는 수',
  seqHow: '아래로 갈수록 나중입니다. 화살표는 값이나 신호가 간 방향입니다.',
  cpu: 'CPU',
  atOnce: (n) => (n === 1 ? '한 번에 하나' : `한 번에 최대 ${n}개`),
  forCore: '코어를 기다림',
  unnamed: '이름 모름',
  others: '그 밖',
  metroHow: '선 하나가 고루틴이고 오른쪽으로 갈수록 나중입니다. 선이 지나는 띠가 그때 실행 중이었는지, 무엇을 기다렸는지 보여 줍니다.',
  whys: {
    running: '실행', runnable: '코어 기다림', sleep: '잠듦', timer: '타이머 기다림', network: '네트워크 기다림', syscall: '시스템 호출',
    gc: 'GC 기다림', preempted: '잠시 멈춤', outside: '바깥일 기다림',
  },
  outsideHow: '이 실행의 고루틴이 아니라 라이브러리나 런타임이 풀어 준 기다림',
  total: (time) => `전체 ${time} =`,
  untilReturned: (name, time) => `${name} 끝날 때까지 ${time} =`,
  untilLast: (name, time) => `마지막에 실행된 ${name}까지 ${time} =`,
  lastNote: '처음 고루틴이 끝까지 기다리고 있어, 마지막에 실행된 고루틴에서 되짚었습니다.',
  noPath: '실행된 고루틴이 없어 되짚을 길이 없습니다.',
  upTo: (name, why) => `지금 시간을 정하는 쪽: ${name} · ${why}`,
  onPath: '길 위',
  passes: (n) => `그중 ${n.toLocaleString('en-US')}개가 길 위`,
  offPath: (n) => `길 밖 ${n}개`,
  walkFrom: '되짚기 시작한 곳',
  criticalHow: '진하게 이어진 길이 걸린 시간을 정했습니다. 빨라지려면 이 길이 짧아져야 합니다.',
  annotations: { task: '작업(task)', region: '구간(region)', log: '로그(log)' },
  moreTasks: (n) => `같은 때의 작업 ${n.toLocaleString('en-US')}개는 자리가 없어 빠졌습니다`,
  ringHow: '기둥 하나가 고루틴이고 아래로 갈수록 나중입니다. 원판이 지금입니다. 끌면 돌아갑니다.',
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
  card3Title: '③ 되짚기',
  card3Desc: '끝에서 처음으로, 깨워 준 고루틴을 따라 거슬러 갑니다. 이 길의 길이가 전체 시간입니다.',
  card4Title: '④ 3D',
  card4Desc: '고루틴이 기둥 하나이고 아래로 갈수록 나중입니다. 돌려 보며 전체 모양을 보거나 남에게 보여 줍니다.',
  card5Title: '⑤ 소스 코드',
  card5Desc: '깨운 줄과 기다리던 줄이 함께 켜지고, 누가 어느 줄에서 기다리는지 옆에 표시됩니다.',
  tryIt: '예제로 먼저 보기',
  own: '내 프로그램 기록하기',
  ownTest: '테스트는 패키지 하나씩',
  ownServer: '돌고 있는 서버는 1초만 (net/http/pprof 필요)',
  copy: '복사',
  copied: '복사됨',
  firstTime: '처음이신가요?',
  bannerDesc: '번호가 붙은 메모가 각 영역을 설명합니다. 언제든 요소에 마우스를 올려 자세히 볼 수 있어요.',
  gotIt: '확인했어요 — 재생 시작',
  seqStripT: '시퀀스',
  seqStripD: '아래로 갈수록 나중 · 화살표를 클릭하면 그 사건으로 · 이름을 클릭하면 그것만 강조 · 스크롤하면 사건 이동',
  mtStripT: '노선도',
  mtStripD: '오른쪽으로 갈수록 나중 · 선이나 띠 이름을 클릭하면 그것만 강조 · 다른 곳을 클릭하면 그 순간으로 · 스크롤하면 사건 이동',
  crStripT: '되짚기',
  crStripD: '늘 실제 시간 · 화살표는 깨운 쪽에서 깨어난 쪽으로 · 클릭하면 그 사건으로 · 이름을 클릭하면 그것만 강조 · 드래그로 탐색 · 스크롤하면 사건 이동',
  rgStripT: '3D',
  rgStripD: '아래로 갈수록 나중 · 원판이 지금 · 끌면 돌아감 · 기둥을 클릭하면 그것만 강조 · 화살표를 클릭하면 그 사건으로 · 스크롤하면 사건 이동',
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
  stepLabel: '단계 {n} / {total}',
  skip: '건너뛰기',
  back: '이전',
  next: '다음',
  done: '완료 — 재생',
  tour: (view) => [
    {
      title: '그림 고르기',
      body: '같은 기록을 네 가지로 봅니다. 누가 누구를 깨웠는지 순서대로 따라갈 때는 시퀀스, 어디에 줄이 서는지 찾을 때는 노선도, 어디를 줄여야 빨라지는지 찾을 때는 되짚기, 전체 모양을 보거나 보여 줄 때는 3D입니다.',
    },
    {
      title: '그림 읽기',
      body: {
        sequence: '세로줄 하나가 고루틴이나 채널이고, 아래로 갈수록 나중입니다. 화살표는 값이나 신호가 간 방향입니다(추정). 이름을 누르면 그것만 강조되고, 화살표를 누르면 그 사건으로 갑니다.',
        metro: '선 하나가 고루틴이고 오른쪽으로 갈수록 나중입니다. 띠는 고루틴이 있는 곳입니다. CPU에서 실행 중이거나, 코어를 기다리거나, 채널이나 락을 기다립니다. 한 띠에 선이 많으면 그곳에 줄이 선 것입니다. 점은 깨어난 고루틴입니다(추정). 선이나 띠 이름을 누르면 그것만 강조됩니다.',
        critical: '진하게 이어진 길이 걸린 시간을 정했습니다. 끝에서부터 깨워 준 쪽으로 거슬러 간 길입니다(추정). 화살표는 깨운 쪽에서 깨어난 쪽으로 갑니다. 흐린 것은 길 밖의 일입니다. 그림 위의 줄은 길 위의 시간이 어디에 쓰였는지 나눈 것입니다. 화살표를 누르면 그 사건으로 가고, 이름을 누르면 그것만 강조됩니다.',
        ring: '기둥 하나가 고루틴이고 아래로 갈수록 나중입니다. 원판이 지금입니다. 그 위는 이미 일어난 일이고 아래는 아직 일어나지 않은 일입니다. 화살표는 값이나 신호가 간 방향입니다(추정). 끌면 돌아가고, 재생하는 동안에는 천천히 돕니다. 기둥을 누르면 그것만 강조되고, 화살표를 누르면 그 사건으로 갑니다. 정확한 순서와 시간은 다른 그림에서 읽는 편이 낫습니다.',
      }[view],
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
