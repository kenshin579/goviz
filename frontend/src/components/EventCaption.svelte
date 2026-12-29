<script lang="ts">
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { caption } from '../lib/caption'
  import { labelsOf } from '../lib/format'

  const { summary, track, code, step, playing } = traceStore
  const { lang } = prefs

  $: labels = labelsOf($summary?.goroutines ?? [])
  $: nameOf = (id: number | undefined) => (id ? (labels.get(id) ?? `g${id}`) : '')
  $: now = $track?.steps[$step]
  $: words = now
    ? caption(
        {
          step: now,
          name: nameOf(now.event?.goId),
          by: nameOf(now.event?.by),
          object: now.event?.object ? ($summary?.objects?.[now.event.object] ?? null) : null,
          at: $code?.where(now.site) ?? null,
          from: $code?.where(now.bySite) ?? null,
        },
        $lang,
      )
    : null
</script>

{#if words}
  <div class="caption" aria-live={$playing ? 'off' : 'polite'}>
    <b>{words.title}</b>
    <p>{#each words.body as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</p>
  </div>
{/if}

<style>
  .caption { flex: none; border-top: 1px solid var(--border); background: var(--panel2); padding: 9px 14px 10px; }
  b { font-size: 14px; font-weight: 600; color: var(--strong); overflow-wrap: anywhere; }
  /* Room for two lines, so that the picture above does not change its size with the text. */
  p { margin: 2px 0 0; min-height: 38px; font-size: 12.5px; line-height: 1.55; color: var(--muted); word-break: keep-all; overflow-wrap: anywhere; }
  code { font: 11.5px ui-monospace, Menlo, monospace; color: var(--text); background: var(--panel); border-radius: 4px; padding: 1px 3px; }
</style>
