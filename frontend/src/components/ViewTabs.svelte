<script lang="ts">
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { laneName } from '../lib/lanes'
  import { VIEWS, type ViewKind } from '../lib/prefs'

  export let view: ViewKind // the one that is shown

  const { sequence, selected } = traceStore
  const { dict, picture } = prefs

  // In alphabetical order, or no one finds anything in a long list.
  $: lanes = [...($sequence?.list ?? [])]
    .map((l) => ({ key: l.key, goroutine: l.goId !== undefined, text: laneName(l, $dict.collector) + (l.number && ` ${l.number}`) }))
    .sort((a, b) => a.text.localeCompare(b.text, 'en', { numeric: true }))
</script>

<div class="tabs" data-tour="views">
  {#each VIEWS as v}
    <button aria-pressed={view === v} disabled={v !== 'timeline' && !$sequence} title={v !== 'timeline' && !$sequence ? $dict.crowded : $dict.views[v][1]} on:click={() => picture.set(v)}>
      <b>{$dict.views[v][0]}</b><span>{$dict.views[v][1]}</span>
    </button>
  {/each}
  {#if view !== 'timeline'}
    <label>
      {$dict.focus}
      <select value={$selected} on:change={(e) => traceStore.select(e.currentTarget.value)}>
        <option value="">{$dict.everyone}</option>
        <optgroup label={$dict.goroutines}>
          {#each lanes.filter((l) => l.goroutine) as l (l.key)}<option value={l.key}>{l.text}</option>{/each}
        </optgroup>
        {#if lanes.some((l) => !l.goroutine)}
          <optgroup label={$dict.channels}>
            {#each lanes.filter((l) => !l.goroutine) as l (l.key)}<option value={l.key}>{l.text}</option>{/each}
          </optgroup>
        {/if}
      </select>
    </label>
  {:else if !$sequence}
    <p>{$dict.crowded}</p>
  {/if}
</div>

<style>
  .tabs { display: flex; align-items: stretch; flex: none; border-bottom: 1px solid var(--border); background: var(--panel2); }
  button { flex: 1 1 auto; max-width: 170px; min-width: 0; text-align: left; font: inherit; background: transparent; border: 0; border-right: 1px solid var(--border); padding: 7px 13px 6px; cursor: pointer; color: var(--muted); font-size: 11.5px; line-height: 1.35; }
  b, span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  b { font-size: 13.5px; font-weight: 600; color: var(--text); }
  button:hover:enabled { background: var(--panel); }
  button:disabled { cursor: default; opacity: 0.5; }
  button[aria-pressed='true'] { background: var(--bg); box-shadow: inset 0 -2px 0 var(--accent); }
  button[aria-pressed='true'] b { color: var(--strong); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  label { display: inline-flex; align-items: center; gap: 7px; margin-left: auto; padding: 0 12px; flex: none; font-size: 12.5px; color: var(--muted); white-space: nowrap; }
  select { font: inherit; background: var(--panel); color: var(--text); border: 1px solid var(--border); border-radius: 6px; height: 28px; padding: 0 6px; width: 128px; cursor: pointer; }
  p { flex: none; width: 190px; margin: auto 12px auto auto; font-size: 12px; line-height: 1.4; color: var(--muted); text-align: right; }
  @media (max-width: 1320px) {
    button { padding-left: 9px; padding-right: 9px; }
    label { gap: 5px; padding: 0 8px; }
    select { width: 104px; }
  }
  /* There is no room for them, and below 900px the picture and the code need the height. */
  @media (max-width: 1170px) {
    span { display: none; }
  }
</style>
