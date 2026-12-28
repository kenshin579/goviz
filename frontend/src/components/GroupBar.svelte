<script lang="ts">
  import { prefs } from '../stores/prefs'
  import { traceStore } from '../stores/trace'
  import { times } from '../lib/format'
  import { laneName } from '../lib/lanes'

  // The groups with so many goroutines that they are shown as one at first.
  const { sequence } = traceStore
  const { dict } = prefs
</script>

{#if $sequence?.groups.length}
  <div class="bar">
    {$dict.bundled}
    {#each $sequence.groups as g (g.key)}
      <button
        aria-expanded={!g.closed}
        disabled={g.fixed}
        title={g.fixed ? $dict.tooMany : (g.closed ? $dict.openBundle : $dict.closeBundle)(g.count)}
        on:click={() => traceStore.toggleGroup(g.key)}
      >
        {#if !g.fixed}<svg width="8" height="8" aria-hidden="true"><path d={g.closed ? 'M2 0.5L6.5 4L2 7.5z' : 'M0.5 2L4 6.5L7.5 2z'} fill="currentColor" /></svg>{/if}
        {laneName(g, $dict)} <b>{times(g.count)}</b>
      </button>
    {/each}
  </div>
{/if}

<style>
  .bar { flex: none; display: flex; align-items: center; gap: 6px; padding: 5px 14px; overflow-x: auto; border-bottom: 1px solid var(--border); font-size: 12px; color: var(--muted); white-space: nowrap; }
  button { flex: none; display: inline-flex; align-items: center; gap: 5px; font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; cursor: pointer; }
  button:first-of-type { margin-left: 4px; }
  button:hover:enabled { border-color: var(--muted); }
  button:disabled { cursor: default; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  b { font-weight: 600; color: var(--strong); font-variant-numeric: tabular-nums; }
</style>
