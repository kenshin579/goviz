<script lang="ts">
  import { prefs } from '../stores/prefs'
  import { traceStore } from '../stores/trace'
  import { paintOf } from '../lib/lineColor'
  import type { ViewKind } from '../lib/prefs'
  import { times, type IntervalState } from '../lib/format'
  import type { EdgeCategory } from '../lib/types'

  export let view: ViewKind

  const { dict, palette, guide } = prefs
  const { view: run, sequence, metro } = traceStore

  const STATE_KEYS: IntervalState[] = ['running', 'runnable', 'blocked']
  const EDGE_KEYS: EdgeCategory[] = ['channel', 'mutex', 'other']
  // What the program wrote into its trace. Tasks are named beside the picture.
  $: written = [$run?.goroutines.some((g) => g.regions?.length) && 'region', $run?.logs?.length && 'log'].filter(Boolean) as ('region' | 'log')[]
  // Only of those that there are.
  $: edges = EDGE_KEYS.filter((k) => $sequence?.marks.some((m) => m?.kind === 'wake' && m.category === k))
</script>

<div class="legend" data-tour="legend">
  {#if view === 'metro'}
    {#each $metro?.colors.legend ?? [] as l}
      <span class="item">
        <svg width="16" height="10" aria-hidden="true"><path d="M1.5 5h13" stroke={paintOf(l.color, $palette)} stroke-width="3" stroke-linecap="round" /></svg>
        {l.name || $dict.others}{l.count > 1 ? ` ${times(l.count)}` : ''}
      </span>
    {/each}
    <span class="item"><svg width="10" height="14" aria-hidden="true"><path d="M5 13V5" stroke={$palette.ring} /><circle cx="5" cy="4" r="3" fill={$palette.ring} /></svg>{$dict.wokenUp} ({$dict.inferred})</span>
  {:else}
    {#if $guide === 'inline'}
      <span class="group">{$dict.legStateGroup}</span>
    {/if}
    {#each STATE_KEYS as s}
      <span class="item">
        {#if s === 'blocked'}<span class={view === 'sequence' ? 'dots' : 'line'} style="border-color:{$palette.state[s]}"></span>{:else}<span class="swatch" style="background:{$palette.state[s]}"></span>{/if}{$dict.states[s]}
      </span>
    {/each}
    {#if $guide === 'inline'}
      <span class="group gap">{$dict.legEdgeGroup}</span>
    {/if}
    {#each edges as e}
      <span class="item">
        <svg width="20" height="10" aria-hidden="true"><path d="M0 5h13" stroke={$palette.category[e]} stroke-width="2" /><path d="M20 5l-8-4v8z" fill={$palette.category[e]} /></svg>{$dict.cats[e]} ({$dict.inferred})
      </span>
    {/each}
  {/if}
  {#if view === 'critical'}
    <span class="item"><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill={$palette.ring} /></svg>{$dict.walkFrom}</span>
    {#each written as what}
      <span class="item">
        {#if what === 'log'}
          <svg width="10" height="10" aria-hidden="true"><path d="M5 1L9 5L5 9L1 5z" fill={$palette.text} /></svg>
        {:else}
          <svg width="16" height="12" aria-hidden="true"><path d="M0 0h16v12H0z" fill={$palette.muted} opacity="0.2" /><path d="M0 0h1.5v12H0z" fill={$palette.muted} /></svg>
        {/if}{$dict.annotations[what]}
      </span>
    {/each}
  {/if}
  {#if view === 'sequence'}
    <span class="item"><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill={$palette.muted} /></svg>{$dict.wokenUp}</span>
    <span class="item"><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3.8" fill="none" stroke={$palette.muted} stroke-width="1.4" /></svg>{$dict.startsToWait}</span>
  {/if}
  {#if (view === 'sequence' || view === 'ring') && $sequence?.crowds.size}
    <span class="item"><svg width="16" height="14" aria-hidden="true"><path d="M8 0C8 4 0 4 0 7s8 3 8 7c0-4 8-4 8-7S8 4 8 0" fill={$palette.state.blocked} opacity="0.4" /></svg>{$dict.howMany}</span>
  {/if}
  {#if $sequence?.stuck.size}
    <span class="item"><svg width="10" height="10" aria-hidden="true"><path d="M1 1l8 8M9 1l-8 8" stroke={$palette.state.blocked} stroke-width="2" /></svg>{$dict.neverWoke}</span>
  {/if}
  <span class="hint">{{ sequence: $dict.seqHow, metro: $dict.metroHow, critical: $dict.criticalHow, ring: $dict.ringHow }[view]}</span>
</div>

<style>
  .legend { display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 6px 14px; border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); align-items: center; }
  .item { display: flex; align-items: center; gap: 6px; }
  .swatch { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
  .dots { width: 14px; height: 0; border-top: 2px dotted; }
  .line { width: 14px; height: 0; border-top: 3px solid; }
  .group { font-size: 10px; letter-spacing: 0.6px; color: var(--faint); font-weight: 600; }
  .gap { margin-left: 8px; }
  .hint { margin-left: auto; color: var(--faint); }
</style>
