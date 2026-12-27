<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { prefs } from '../stores/prefs'
  import { withColorWords } from '../lib/i18n'
  import logo from '../assets/images/logo.svg'

  const { dict, palette, cb } = prefs
  const dispatch = createEventDispatcher<{ sample: void; open: void }>()

  // Disables both CTAs while App is already loading a trace.
  export let loading = false

  // Static preview of the sequence: three lanes, with states from top to bottom in pixels.
  const SEQ: { x: number; spans: [from: number, to: number, state: 'running' | 'runnable' | 'blocked'][] }[] = [
    { x: 36, spans: [[14, 58, 'running'], [58, 88, 'blocked']] },
    { x: 184, spans: [[14, 38, 'blocked'], [38, 50, 'runnable'], [50, 88, 'running']] },
  ]

  // Static preview of the metro map: two workers pile up at a lock while the third has it.
  const LINES = ['M50 74H78C82 74 82 32 86 32H214', 'M50 85H96C100 85 100 21 104 21H168C172 21 172 53 176 53H188C192 53 192 74 196 74H214', 'M50 53H104C108 53 108 85 112 85H214']

  // Static preview-lane segments (percent widths), copied from the mockup.
  const LANES: { label: string; segs: { w: number; s: 'running' | 'runnable' | 'blocked' }[] }[] = [
    { label: 'main', segs: [{ w: 12, s: 'running' }, { w: 55, s: 'blocked' }, { w: 33, s: 'running' }] },
    { label: 'producer', segs: [{ w: 10, s: 'runnable' }, { w: 42, s: 'running' }, { w: 18, s: 'blocked' }, { w: 30, s: 'running' }] },
    { label: 'worker-1', segs: [{ w: 18, s: 'runnable' }, { w: 26, s: 'blocked' }, { w: 56, s: 'running' }] },
  ]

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
        <div class="mini-tl">
          {#each LANES as lane}
            <div class="mini-lane">
              <span class="mini-label">{lane.label}</span>
              <div class="mini-bar">
                {#each lane.segs as seg}
                  <div style="width:{seg.w}%;background:{$palette.state[seg.s]}"></div>
                {/each}
              </div>
            </div>
          {/each}
        </div>
        <div class="card-title">{$dict.card3Title}</div>
        <div class="card-desc">{withColorWords($dict.card3Desc, $dict, $cb)}</div>
      </div>
      <div class="card">
        <div class="mini-code" aria-hidden="true">
          {#each CODE as line}
            <div class="mini-row {line.lit ?? ''}"><i>{line.no}</i><span>{line.text}</span>{#if line.who}<b>{line.who}</b>{/if}</div>
          {/each}
        </div>
        <div class="card-title">{$dict.card4Title}</div>
        <div class="card-desc">{$dict.card4Desc}</div>
      </div>
    </div>
    <div class="actions">
      <button class="primary" disabled={loading} on:click={() => dispatch('sample')}>{$dict.sampleBtn}</button>
      <button class="secondary" disabled={loading} on:click={() => dispatch('open')}>{$dict.openBtn2}</button>
    </div>
    <div class="hint">
      {$dict.noTracePre}
      <code>go test -trace trace.out .</code>
      {$dict.noTracePost}
    </div>
  </div>
</div>

<style>
  .empty-rich { flex: 1; display: flex; word-break: keep-all; padding: 24px; overflow: auto; }
  /* margin:auto centers like align-items:center, but keeps the top reachable in a short window */
  .col { margin: auto; max-width: 1000px; display: flex; flex-direction: column; gap: 22px; text-align: left; }
  .logo { display: block; margin-bottom: 16px; }
  .title { font-size: 22px; font-weight: 600; color: var(--strong); }
  .desc { font-size: 13.5px; color: var(--muted); margin-top: 6px; line-height: 1.55; text-wrap: pretty; }
  .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
  .card { min-width: 0; background: var(--panel2); border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
  .mini-tl { height: 96px; display: flex; flex-direction: column; justify-content: center; gap: 9px; }
  .mini-lane { display: flex; align-items: center; gap: 6px; }
  .mini-label { flex: none; width: 52px; font-size: 10px; color: var(--muted); }
  .mini-bar { flex: 1; display: flex; height: 10px; border-radius: 2px; overflow: hidden; }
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
  .actions { display: flex; gap: 10px; align-items: center; }
  .primary { background: var(--accent); color: #ffffff; border: 0; padding: 9px 18px; border-radius: 6px; cursor: pointer; font-size: 13.5px; font-weight: 600; }
  .secondary { background: transparent; color: var(--text); border: 1px solid var(--border); padding: 9px 16px; border-radius: 6px; cursor: pointer; font-size: 13.5px; }
  .hint { font-size: 12px; color: var(--faint); }
  code { background: var(--panel); border: 1px solid var(--border); border-radius: 4px; padding: 2px 6px; color: var(--muted); font-family: ui-monospace, Menlo, monospace; font-size: 11px; }
  @media (max-width: 960px) {
    /* below the buttons, which would be out of sight in a small window */
    .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); order: 1; }
  }
</style>
