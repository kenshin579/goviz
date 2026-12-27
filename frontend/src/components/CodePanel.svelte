<script lang="ts">
  import { afterUpdate, createEventDispatcher } from 'svelte'
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { reveal } from '../lib/reveal'
  import { chips, marksAt, nextStep, waitingAt, type CodeModel, type Mark, type Row, type Spot } from '../lib/code'

  export let tried = false // a source folder was picked for this trace

  const { summary, track, code, step, playing } = traceStore
  const { dict, pace } = prefs
  const dispatch = createEventDispatcher<{ folder: void }>()
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

  let box: HTMLDivElement
  let open = new Set<string>()
  let model: CodeModel | null = null
  $: if ($code !== model) {
    model = $code
    open = new Set()
  }
  $: rows = $code ? $code.rows(open) : ([] as Row[])
  $: byId = new Map(($summary?.goroutines ?? []).map((g) => [g.id, g]))
  $: now = $track?.steps[$step]
  $: marks = $code && now ? marksAt($code, now) : new Map<Spot, Mark[]>()
  $: waiting = $code && $track ? waitingAt($code, $track, $step) : new Map<Spot, number[]>()
  $: missing = $code?.files.find((f) => f.missing)

  // Green for the one that did it, blue for the one it happened to.
  const colorOf = (m: Mark[] | undefined) => (!m ? '' : m.some((x) => x !== 'woke' && x !== 'made') ? 'at' : 'by')

  function jump(row: Row) {
    if (row.kind === 'line' && row.steps.length) traceStore.seek(nextStep(row.steps, $step))
  }
  function unfold(key: string) {
    open = new Set(open).add(key)
  }

  // Bring the lines of the event into view when they are not.
  let shownModel: CodeModel | null = null
  let shownStep = -1
  afterUpdate(() => {
    if (!box || (shownModel === $code && shownStep === $step)) return
    const fresh = shownModel !== $code
    shownModel = $code
    shownStep = $step
    if (fresh) box.scrollTop = 0
    const lit = [...box.querySelectorAll<HTMLElement>('.at, .by')]
    const main = Math.max(0, lit.findIndex((el) => el.classList.contains('at')))
    const stretches = lit.map((el) => ({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight }))
    const top = reveal(stretches, main, box.scrollTop, box.clientHeight)
    if (top === null) return
    const quick = calm || fresh || ($playing && $pace === 'time')
    box.scrollTo({ top, behavior: quick ? 'auto' : 'smooth' })
  })
</script>

<div class="code" bind:this={box}>
  {#if missing}
    <div class="card">
      <b>{$dict.missingT}</b>
      <p>{$dict.missingB}</p>
      <span class="path">{missing.path}</span>
      {#if tried}<p class="tried" role="alert">{$dict.notInFolder}</p>{/if}
      <button on:click={() => dispatch('folder')}>{$dict.pickFolder}</button>
      <p class="note">{$dict.missingNote}</p>
    </div>
  {/if}
  {#if $code && !$code.files.length}<p class="none">{$dict.noCode}</p>{/if}
  {#each rows as row (row.key)}
    {#if row.kind === 'file'}
      <div class="file" title={row.path}>{row.name}{#if row.changed}<span class="changed">{$dict.changed}</span>{/if}</div>
    {:else if row.kind === 'fold'}
      {#if !open.has(row.key)}<button class="fold" on:click={() => unfold(row.key)}>⋯ {$dict.fold(row.funcs, row.lines)}</button>{/if}
    {:else}
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-tabindex -->
      <div
        class="row {colorOf(marks.get(row.key))}"
        class:has={row.steps.length}
        role={row.steps.length ? 'button' : undefined}
        tabindex={row.steps.length ? 0 : undefined}
        title={row.steps.length ? $dict.jump(row.steps.length) : undefined}
        on:click={() => jump(row)}
        on:keydown={(e) => e.key === 'Enter' && jump(row)}
      >
        <span class="no">{row.no}</span>
        <span class="src">{#each row.tokens as t}{#if t.kind}<span class={t.kind}>{t.text}</span>{:else}{t.text}{/if}{:else}&nbsp;{/each}</span>
        <span class="chips">
          {#if marks.has(row.key)}<span class="mark">{(marks.get(row.key) ?? []).map((m) => $dict.marks[m]).join(' · ')}</span>{/if}
          {#each chips(waiting.get(row.key) ?? [], byId) as name}<span class="chip">{name}</span>{/each}
        </span>
      </div>
    {/if}
  {/each}
</div>

<style>
  .code { position: absolute; inset: 0; overflow: auto; background: var(--panel2); font: 12px/1.6 ui-monospace, Menlo, monospace; tab-size: 2; padding-bottom: 16px; }
  /* A pixel above the edge, or a line behind it shows through where the edge is between two pixels. */
  .file { position: sticky; top: -1px; z-index: 2; background: var(--panel); border-bottom: 1px solid var(--border); padding: 9px 14px 8px; font: 600 12px/1.3 system-ui, sans-serif; color: var(--strong); margin-bottom: 6px; overflow-wrap: anywhere; }
  .row + .file, .fold + .file { margin-top: 12px; border-top: 1px solid var(--border); }
  .changed { display: block; margin-top: 3px; font-weight: 400; color: var(--muted); }
  .fold { display: block; width: 100%; text-align: left; background: transparent; border: 0; cursor: pointer; padding: 3px 14px 3px 50px; color: var(--muted); font: 11.5px/1.6 system-ui, sans-serif; }
  .fold:hover { background: var(--panel); color: var(--text); }
  .row { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto; gap: 10px; padding-right: 10px; border-left: 2px solid transparent; }
  .has { cursor: pointer; }
  .has:hover { background: var(--panel); }
  .has:focus-visible, .fold:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .no { text-align: right; color: var(--faint); user-select: none; -webkit-user-select: none; }
  .has .no { color: var(--muted); }
  .src { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
  .keyword { font-weight: 600; color: var(--strong); }
  .string { color: var(--muted); }
  .comment { color: var(--faint); }
  .at, .at:hover { background: var(--litat); border-left-color: var(--accent); }
  .by, .by:hover { background: var(--litby); border-left-color: #4caf50; }
  .at .src, .by .src, .at .no, .by .no { color: var(--strong); }
  .at .comment, .by .comment { color: var(--muted); }
  .chips { display: flex; flex-wrap: wrap; gap: 3px; justify-content: flex-end; align-items: center; max-width: 168px; font-family: system-ui, sans-serif; }
  .mark { font-size: 11px; font-weight: 600; color: var(--strong); }
  .chip { font-size: 11px; line-height: 16px; padding: 0 6px; border-radius: 8px; color: var(--text); background: var(--btn2); white-space: nowrap; }
  .none { margin: 0; padding: 14px; font: 12.5px/1.55 system-ui, sans-serif; color: var(--muted); }
  .card { padding: 14px; border-bottom: 1px solid var(--border); background: var(--bannerbg); font: 12.5px/1.55 system-ui, sans-serif; color: var(--text); word-break: keep-all; }
  .card b { color: var(--strong); font-size: 13.5px; }
  .card p { margin: 4px 0 8px; }
  .card .tried { color: var(--strong); font-weight: 600; }
  .card .note { margin: 10px 0 0; color: var(--muted); font-size: 12px; }
  .path { display: block; font: 11.5px/1.5 ui-monospace, Menlo, monospace; color: var(--muted); overflow-wrap: anywhere; margin-bottom: 10px; }
  .card button { background: var(--accent); color: #ffffff; border: 0; border-radius: 6px; padding: 6px 12px; font: 600 12.5px system-ui, sans-serif; cursor: pointer; }
</style>
