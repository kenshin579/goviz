<script lang="ts">
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { fractionOf, positionOf, ticks, type Tick } from '../lib/ticks'

  const { view, track, position, step, playing, speed } = traceStore
  const { dict, palette, pace } = prefs
  const SPEEDS = [0.25, 0.5, 1, 2, 4]
  const KINDS: Tick[] = ['rest', 'channel', 'mutex', 'other'] // later ones are drawn on top

  $: marks = $track ? ticks($track, $view?.objects ?? [], $pace) : null
  $: paths = KINDS.map((kind) => ({
    kind,
    d: (marks?.[kind] ?? []).map((x) => `M${x * 1000} ${kind === 'rest' ? 13 : 4}V20`).join(''),
  }))
  $: at = $track ? fractionOf($track, $position, $pace) : 0
  $: label = $step === 0 ? $dict.atStart : $dict.eventOf($step, ($track?.steps.length ?? 1) - 1)

  function onSeek(e: Event) {
    if ($track) traceStore.seek(positionOf($track, Number((e.currentTarget as HTMLInputElement).value), $pace))
  }
</script>

<div class="bar" data-tour="transport">
  <div class="group">
    <button on:click={() => traceStore.nudge(-1)} title="←">← {$dict.prevEvent}</button>
    <button class="play" on:click={() => traceStore.toggle()} aria-label={$playing ? $dict.pause : $dict.play} title="{$playing ? $dict.pause : $dict.play} (Space)">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path fill="currentColor" d={$playing ? 'M3 2h4v12H3zM9 2h4v12H9z' : 'M4 1.5v13l10-6.5z'} />
      </svg>
    </button>
    <button on:click={() => traceStore.nudge(1)} title="→">{$dict.nextEvent} →</button>
    <span class="count">{label}</span>
  </div>
  <div class="track">
    <svg viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
      {#each paths as p}
        <path
          d={p.d}
          stroke={p.kind === 'rest' ? 'var(--muted)' : $palette.category[p.kind]}
          stroke-width={p.kind === 'rest' ? 1 : 2}
          opacity={p.kind === 'rest' ? 0.55 : 1}
          vector-effect="non-scaling-stroke"
        />
      {/each}
    </svg>
    <i class="rail"></i>
    <i class="done" style="width:calc((100% - 12px) * {at})"></i>
    <input type="range" min="0" max="1" step="any" value={at} on:input={onSeek} aria-label={$dict.seek} aria-valuetext={label} />
  </div>
  <div class="group">
    <span class="seg" role="group">
      <button aria-pressed={$pace === 'event'} on:click={() => pace.set('event')}>{$dict.byEvent}</button>
      <button aria-pressed={$pace === 'time'} on:click={() => pace.set('time')}>{$dict.byTime}</button>
    </span>
    <select aria-label={$dict.speed} title={$dict.speed} value={$speed} on:change={(e) => traceStore.setSpeed(Number(e.currentTarget.value))}>
      {#each SPEEDS as s}<option value={s}>{s}×</option>{/each}
    </select>
  </div>
</div>

<style>
  .bar { display: flex; align-items: center; gap: 16px; padding: 9px 14px; border-top: 1px solid var(--border); background: var(--panel); }
  .group { display: flex; align-items: center; gap: 6px; flex: none; }
  button, select { font: inherit; font-size: 12.5px; color: var(--text); background: var(--btn2); border: 0; border-radius: 6px; height: 30px; padding: 0 11px; cursor: pointer; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .play { background: var(--accent); color: #ffffff; width: 38px; padding: 0; display: grid; place-items: center; }
  .count { font-size: 12.5px; color: var(--muted); font-variant-numeric: tabular-nums; min-width: 96px; text-align: center; white-space: nowrap; }
  .track { position: relative; flex: 1; min-width: 120px; height: 30px; }
  .track svg { position: absolute; left: 6px; top: 0; width: calc(100% - 12px); height: 21px; overflow: visible; }
  .rail, .done { position: absolute; left: 6px; bottom: 5px; height: 3px; border-radius: 2px; background: var(--border); }
  .rail { right: 6px; }
  .done { background: var(--accent); }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; background: none; appearance: none; -webkit-appearance: none; cursor: pointer; }
  input::-webkit-slider-runnable-track { height: 30px; }
  /* A line through the ticks with a dot on the rail. */
  input::-webkit-slider-thumb {
    -webkit-appearance: none; width: 12px; height: 30px;
    background:
      linear-gradient(var(--accent), var(--accent)) center / 2px 100% no-repeat,
      radial-gradient(circle at 6px 23.5px, var(--strong) 5px, transparent 5.6px);
  }
  .seg { display: inline-flex; }
  .seg button { background: var(--panel2); border: 1px solid var(--border); color: var(--muted); border-radius: 6px 0 0 6px; }
  .seg button + button { border-radius: 0 6px 6px 0; border-left: 0; }
  .seg button[aria-pressed='true'] { background: var(--btn2); color: var(--strong); font-weight: 600; }
  @media (max-width: 900px) {
    .bar { flex-wrap: wrap; gap: 8px 12px; }
    .track { order: -1; flex-basis: 100%; }
  }
</style>
