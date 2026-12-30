<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { prefs } from '../stores/prefs'
  import { verdict, type Check } from '../lib/version'

  export let version: string // '' for a local build, which has none and does not look for others
  export let check: Check
  export let disabled = false

  const { dict } = prefs
  const dispatch = createEventDispatcher<{ check: void }>()
  // The app can be open for days, and then "today" is not any more.
  let now: Date
  const look = () => (now = new Date())
  $: void check, look()
</script>

<span class="version">
  <button disabled={disabled || !version} aria-describedby="version-tip" on:mouseenter={look} on:focus={look} on:click={() => dispatch('check')}>{version || $dict.localBuild}</button>
  <span class="tip" id="version-tip" role="tooltip">
    {#if version}
      <b>{$dict.version(version)}</b>
      <span>{verdict($dict, check, now)}</span>
      <span class="hint">{$dict.checkAgain}</span>
    {:else}
      <span>{$dict.localBuildTip}</span>
    {/if}
  </span>
</span>

<style>
  .version { position: relative; display: inline-flex; }
  button { background: transparent; color: var(--muted); border: 1px solid var(--border); height: 26px; border-radius: 13px; padding: 0 10px; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer; }
  button:disabled { cursor: default; }
  .tip {
    position: absolute; z-index: 30; top: calc(100% + 8px); right: 0; display: none; flex-direction: column; gap: 3px;
    width: max-content; max-width: 320px; pointer-events: none;
    background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 8px 11px;
    font-size: 12px; line-height: 1.4; color: var(--text); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
  }
  .version:hover .tip, button:focus-visible + .tip { display: flex; }
  b { color: var(--strong); }
  .hint { color: var(--muted); }
</style>
