<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { ClipboardSetText } from '../../wailsjs/runtime/runtime'
  import { EXAMPLES, type ExampleId } from '../lib/examples'
  import { prefs } from '../stores/prefs'
  import logo from '../assets/images/logo.svg'

  const { dict, palette } = prefs
  const dispatch = createEventDispatcher<{ example: ExampleId; open: void }>()

  // Disables the buttons while App is already loading a trace.
  export let loading = false

  // How to record a trace of one's own.
  const COMMANDS = { ownTest: 'go test -trace trace.out .', ownServer: 'curl -o trace.out localhost:6060/debug/pprof/trace' } as const
  let copied = ''
  let copiedFor: ReturnType<typeof setTimeout>
  async function copy(command: string) {
    if (!(await ClipboardSetText(command))) return
    copied = command
    clearTimeout(copiedFor)
    copiedFor = setTimeout(() => (copied = ''), 1500)
  }

  // Static preview of the sequence: three lanes, with states from top to bottom in pixels.
  const SEQ: { x: number; spans: [from: number, to: number, state: 'running' | 'runnable' | 'blocked'][] }[] = [
    { x: 36, spans: [[14, 58, 'running'], [58, 88, 'blocked']] },
    { x: 184, spans: [[14, 38, 'blocked'], [38, 50, 'runnable'], [50, 88, 'running']] },
  ]

  // Static preview of the metro map: two workers pile up at a lock while the third has it.
  const LINES = ['M50 74H78C82 74 82 32 86 32H214', 'M50 85H96C100 85 100 21 104 21H168C172 21 172 53 176 53H188C192 53 192 74 196 74H214', 'M50 53H104C108 53 108 85 112 85H214']

  // Static preview of the critical path: what is on it, by row, and the wake-ups in between.
  const PATH: { y: number; spans: [from: number, to: number, state: 'running' | 'runnable' | 'blocked', onPath?: boolean][] }[] = [
    { y: 16, spans: [[50, 74, 'running', true], [74, 176, 'blocked'], [176, 212, 'running', true]] },
    { y: 41, spans: [[62, 74, 'blocked'], [74, 82, 'runnable', true], [82, 118, 'running', true], [118, 150, 'blocked']] },
    { y: 66, spans: [[62, 118, 'blocked'], [118, 126, 'runnable', true], [126, 176, 'running', true]] },
    { y: 88, spans: [[62, 80, 'runnable'], [80, 104, 'running'], [104, 176, 'blocked']] },
  ]
  const HANDED = ['M74 16V34M71 29l3 6 3-6', 'M118 41V59M115 54l3 6 3-6', 'M176 66V24M173 29l3-6 3 6']

  // Static preview of the 3D view: five pillars with states from top to bottom in pixels, those
  // in front last, and the wake-ups between them.
  const RING: { x: number; y: number; wide: number; spans: [from: number, to: number, state: 'running' | 'runnable' | 'blocked'][] }[] = [
    { x: 91, y: 9, wide: 3, spans: [[0, 10, 'running'], [10, 31, 'blocked'], [31, 44, 'running'], [44, 52, 'blocked']] },
    { x: 147, y: 11, wide: 3, spans: [[3, 16, 'blocked'], [16, 22, 'runnable'], [22, 36, 'running'], [36, 50, 'blocked']] },
    { x: 48, y: 21, wide: 4, spans: [[3, 22, 'blocked'], [22, 40, 'running'], [40, 52, 'runnable']] },
    { x: 171, y: 25, wide: 4, spans: [[4, 24, 'running'], [24, 40, 'blocked'], [40, 52, 'running']] },
    { x: 104, y: 33, wide: 5, spans: [[4, 12, 'runnable'], [12, 30, 'running'], [30, 42, 'blocked'], [42, 52, 'running']] },
  ]
  const CROSSING = ['M171 34L149 28', 'M171 47L94 40', 'M104 47L51 43']

  // Static preview of the code panel.
  const CODE: { no: number; text: string; lit?: 'by' | 'at'; who?: string }[] = [
    { no: 11, text: 'for i := range 9 {' },
    { no: 12, text: '  jobs <- i', lit: 'by' },
    { no: 13, text: '}' },
    { no: 20, text: 'for j := range jobs {', lit: 'at' },
    { no: 21, text: '  mu.Lock()', who: 'worker 2' },
  ]
</script>

<div class="empty-rich">
  <div class="col">
    <div>
      <img class="logo" src={logo} alt="GoViz" width="64" height="64" />
      <div class="title">{$dict.emptyTitle}</div>
      <div class="desc">{$dict.emptyDesc}</div>
    </div>
    <div class="cards">
      <div class="card">
        <svg viewBox="0 0 220 96" class="mini-seq" aria-hidden="true">
          <text x="36" y="8">produce</text><text x="110" y="8" style="fill:{$palette.categoryText.channel}">jobs</text><text x="184" y="8">worker</text>
          <rect x="104" y="14" width="12" height="74" style="fill:{$palette.category.channel};opacity:0.2" />
          {#each SEQ as lane}
            {#each lane.spans as [from, to, state]}
              {#if state === 'blocked'}
                <line x1={lane.x} x2={lane.x} y1={from} y2={to} stroke-dasharray="2 4" style="stroke:{$palette.state.blocked};stroke-width:2" />
              {:else}
                <rect x={lane.x - (state === 'running' ? 4.5 : 2.5)} y={from} width={state === 'running' ? 9 : 5} height={to - from} style="fill:{$palette.state[state]}" />
              {/if}
            {/each}
          {/each}
          <path d="M36 38H174" style="stroke:{$palette.category.channel};stroke-width:2.4" />
          <path d="M184 38l-10-5v10z" style="fill:{$palette.category.channel}" />
          <path d="M36 58H106" style="stroke:{$palette.muted};stroke-width:1.2" />
          <circle cx="110" cy="58" r="4" style="fill:var(--panel2);stroke:{$palette.muted};stroke-width:1.4" />
        </svg>
        <div class="card-title">{$dict.card1Title}</div>
        <div class="card-desc">{$dict.card1Desc}</div>
      </div>
      <div class="card">
        <svg viewBox="0 0 220 96" class="mini-map" aria-hidden="true">
          {#each [[12, 28, $palette.category.mutex, 'mu'], [44, 18, $palette.state.runnable, $dict.states.runnable], [66, 28, $palette.state.running, $dict.cpu]] as [y, high, color, name]}
            <rect x="0" {y} width="220" height={high} style="fill:{color};opacity:0.16" />
            <text x="5" y={Number(y) + Number(high) / 2 + 3}>{name}</text>
          {/each}
          {#each LINES as d, i}<path {d} style="stroke:{$palette.lines[i]}" />{/each}
        </svg>
        <div class="card-title">{$dict.card2Title}</div>
        <div class="card-desc">{$dict.card2Desc}</div>
      </div>
      <div class="card">
        <svg viewBox="0 0 220 96" class="mini-map" aria-hidden="true">
          {#each PATH as row, i}
            <text x="4" y={row.y + 3}>{i ? `worker ${i}` : 'main'}</text>
            {#each row.spans as [from, to, state, onPath]}
              {@const high = state !== 'blocked' ? 9 : 1.6}
              <rect x={from} y={row.y - high / 2} width={to - from} height={high} style="fill:{$palette.state[state]};opacity:{onPath ? 1 : 0.35}" />
            {/each}
          {/each}
          {#each HANDED as d}<path {d} style="stroke:{$palette.category.channel};stroke-width:2" />{/each}
        </svg>
        <div class="card-title">{$dict.card3Title}</div>
        <div class="card-desc">{$dict.card3Desc}</div>
      </div>
      <div class="card">
        <svg viewBox="0 0 220 96" class="mini-map" aria-hidden="true">
          {#each [72, 21] as y}<ellipse cx="110" cy={y} rx="62" ry="14" style="fill:none;stroke:{$palette.muted};opacity:0.45" />{/each}
          {#each RING as { x, y, wide, spans }, i}
            {#if i === 3}{#each CROSSING as d}<path {d} style="stroke:{$palette.category.channel};stroke-width:1.8" />{/each}{/if}
            {#each spans as [from, to, state]}
              {@const w = state === 'blocked' ? 1.4 : wide}
              <rect x={x - w / 2} y={y + from} width={w} height={to - from} style="fill:{$palette.state[state]}" />
            {/each}
          {/each}
        </svg>
        <div class="card-title">{$dict.card4Title}</div>
        <div class="card-desc">{$dict.card4Desc}</div>
      </div>
      <div class="card">
        <div class="mini-code" aria-hidden="true">
          {#each CODE as line}
            <div class="mini-row {line.lit ?? ''}"><i>{line.no}</i><span>{line.text}</span>{#if line.who}<b>{line.who}</b>{/if}</div>
          {/each}
        </div>
        <div class="card-title">{$dict.card5Title}</div>
        <div class="card-desc">{$dict.card5Desc}</div>
      </div>
    </div>
    <div class="ways">
      <section>
        <h2>{$dict.tryIt}</h2>
        <div class="examples">
          {#each EXAMPLES as id}
            <button disabled={loading} on:click={() => dispatch('example', id)}><b>{$dict.examples[id][0]}</b>{$dict.examples[id][1]}</button>
          {/each}
        </div>
      </section>
      <section>
        <h2>{$dict.own}</h2>
        {#each ['ownTest', 'ownServer'] as how}
          <div class="how">{$dict[how]}</div>
          <div class="command">
            <code>{COMMANDS[how]}</code>
            <button on:click={() => copy(COMMANDS[how])}>{copied === COMMANDS[how] ? $dict.copied : $dict.copy}</button>
          </div>
        {/each}
        <button class="primary" disabled={loading} on:click={() => dispatch('open')}>{$dict.openBtn}</button>
      </section>
    </div>
  </div>
</div>

<style>
  .empty-rich { flex: 1; display: flex; word-break: keep-all; padding: 24px; overflow: auto; }
  /* margin:auto centers like align-items:center, but keeps the top reachable in a short window */
  .col { margin: auto; max-width: 1180px; display: flex; flex-direction: column; gap: 22px; text-align: left; }
  .logo { display: block; margin-bottom: 16px; }
  .title { font-size: 22px; font-weight: 600; color: var(--strong); }
  .desc { font-size: 13.5px; color: var(--muted); margin-top: 6px; line-height: 1.55; text-wrap: pretty; }
  .cards { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; }
  .card { min-width: 0; background: var(--panel2); border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
  .mini-seq { width: 100%; height: 96px; display: block; }
  .mini-seq text { font: 600 9px system-ui, sans-serif; text-anchor: middle; fill: var(--text); }
  .mini-map { width: 100%; height: 96px; display: block; }
  .mini-map text { font: 600 9px system-ui, sans-serif; fill: var(--text); }
  .mini-map path { fill: none; stroke-width: 2.4; stroke-linecap: round; }
  .mini-code { height: 96px; display: flex; flex-direction: column; justify-content: center; font: 10px/17px ui-monospace, Menlo, monospace; color: var(--text); }
  .mini-row { display: flex; gap: 7px; padding: 0 5px; border-left: 2px solid transparent; white-space: pre; overflow: hidden; }
  .mini-row i { font-style: normal; color: var(--faint); }
  .mini-row b { margin-left: auto; font: 9px/14px system-ui, sans-serif; align-self: center; padding: 0 5px; border-radius: 7px; background: var(--btn2); }
  .mini-row.by { background: var(--litby); border-left-color: #4caf50; }
  .mini-row.at { background: var(--litat); border-left-color: var(--accent); }
  .card-title { margin-top: 12px; font-size: 12px; font-weight: 600; color: var(--text); }
  .card-desc { margin-top: 3px; font-size: 11.5px; color: var(--muted); line-height: 1.5; }
  .ways { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 14px 32px; }
  h2 { margin: 0 0 10px; font-size: 13.5px; font-weight: 600; color: var(--strong); }
  button { font: inherit; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: default; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .examples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .examples button { text-align: left; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 11px 12px; font-size: 12px; line-height: 1.5; color: var(--muted); }
  .examples button:hover:enabled { border-color: var(--accent); }
  .examples b { display: block; font-size: 13px; font-weight: 600; color: var(--text); }
  .how { font-size: 12px; color: var(--muted); }
  .command { display: flex; margin: 4px 0 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel2); }
  .command button { flex: none; background: transparent; border: 0; border-left: 1px solid var(--border); border-radius: 0 6px 6px 0; padding: 0 12px; font-size: 12px; color: var(--muted); }
  .command button:hover { color: var(--text); }
  code { flex: 1; min-width: 0; padding: 6px 10px; font: 11.5px/1.5 ui-monospace, Menlo, monospace; color: var(--text); overflow-wrap: anywhere; }
  .primary { background: var(--accent); color: #ffffff; border: 0; padding: 8px 18px; border-radius: 6px; font-size: 13px; font-weight: 600; }
  @media (max-width: 960px) {
    /* below the buttons, which would be out of sight in a small window */
    .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); order: 1; }
    .ways { grid-template-columns: minmax(0, 1fr); }
  }
</style>
