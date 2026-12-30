<script lang="ts">
  import { onMount } from 'svelte'
  import { OpenTraceDialog, LoadExample, PickSourceFolder, Version, CheckForUpdate, InstallUpdate } from '../wailsjs/go/main/App'
  import type { main } from '../wailsjs/go/models'
  import { BrowserOpenURL, EventsOn } from '../wailsjs/runtime/runtime'
  import { traceStore } from './stores/trace'
  import { prefs } from './stores/prefs'
  import type { OpenedTrace } from './lib/types'
  import SequenceCanvas from './components/SequenceCanvas.svelte'
  import MetroCanvas from './components/MetroCanvas.svelte'
  import CriticalCanvas from './components/CriticalCanvas.svelte'
  import RingCanvas from './components/RingCanvas.svelte'
  import ViewTabs from './components/ViewTabs.svelte'
  import CodePanel from './components/CodePanel.svelte'
  import EventCaption from './components/EventCaption.svelte'
  import Transport from './components/Transport.svelte'
  import GroupBar from './components/GroupBar.svelte'
  import Legend from './components/Legend.svelte'
  import EmptyState from './components/EmptyState.svelte'
  import SettingsPopup from './components/SettingsPopup.svelte'
  import GuideTour from './components/GuideTour.svelte'
  import CalloutChip from './components/CalloutChip.svelte'
  import VersionButton from './components/VersionButton.svelte'
  import { EXAMPLES } from './lib/examples'
  import { duration } from './lib/format'

  const { summary, path, example, runIndex, view, track, playing } = traceStore
  const { dict, theme, sys, guide, picture, onboarded, checked } = prefs
  let error = ''
  let loading = false
  let settingsOpen = false
  let tourOpen = false
  let calloutsOpen = false
  let folderTried = false
  // The first-run tour always auto-plays on finish; a ?-triggered replay
  // captures the pre-tour playing state and restores it (the tour itself
  // pauses playback on mount).
  let playOnTourDone = false

  const RELEASE = 'https://github.com/kenshin579/goviz/releases/latest'
  let version: string | null = null // null until it is known, '' for a local build
  let update: main.Update | null = null
  let asking = false
  let failed = false
  let updating = false
  let percent: number | null = null // of the new version that is downloaded
  let broken = false // it could not be installed, so only the page is left
  $: installs = !!update && update.installs && !broken
  $: check = { asking, failed, latest: update ? update.latest : '', checked: $checked }
  onMount(async () => {
    try {
      version = await Version()
    } catch {
      return // The demo of the web site has the pictures, but not this app.
    }
    if (version) lookForUpdate()
  })
  async function lookForUpdate() {
    if (asking) return
    asking = true
    try {
      update = await CheckForUpdate()
      failed = false
      checked.set(new Date().toISOString())
    } catch {
      failed = true // Offline, for example. Only the version says so: the app works without.
    }
    asking = false
  }
  async function getUpdate() {
    if (!installs) return BrowserOpenURL(RELEASE)
    error = ''
    updating = true
    percent = null
    const stop = EventsOn('update:progress', (p: number) => (percent = p))
    try {
      await InstallUpdate() // then the app quits
    } catch {
      error = $dict.updateFailed
      broken = true
      updating = false
    }
    stop()
  }

  // Reflect theme on <html> so the CSS variable sets switch app-wide.
  $: if (typeof document !== 'undefined') document.documentElement.dataset.theme = $theme
  // prefs.sys is the persisted source of truth; traceStore mirrors it.
  $: traceStore.setShowSystem($sys)

  $: runs = $summary?.runs ?? []
  $: note = (i: number) => {
    const { title, body } = $dict.tour($picture)[i]
    return { title: `${title}.`, body }
  }

  // Gets a trace from the Go side and hands it to take, unless the user cancelled.
  async function get(from: () => Promise<main.OpenedTrace>, take: (o: OpenedTrace) => void) {
    error = ''
    loading = true
    try {
      const o = (await from()) as unknown as OpenedTrace | null
      if (o) take(o)
    } catch (e) {
      error = String(e)
    } finally {
      loading = false
    }
  }
  function show(o: OpenedTrace) {
    folderTried = false
    traceStore.load(o)
    onLoaded()
  }
  const open = () => get(OpenTraceDialog, show)
  const openExample = (id: string) => get(() => LoadExample(id), show)
  async function pickExample(list: HTMLSelectElement) {
    await openExample(list.value)
    list.value = $example // still the one before when it could not be opened
  }
  const pickFolder = () =>
    get(
      () => PickSourceFolder($path),
      (o) => {
        folderTried = true
        traceStore.refresh(o)
      },
    )

  // First-run onboarding: shown once per install, in the configured guide style.
  // Inline hints render whenever the style is 'inline' (no flag involved).
  function onLoaded() {
    if ($onboarded) return
    onboarded.set(true)
    if ($guide === 'tour') {
      playOnTourDone = true
      tourOpen = true
    } else if ($guide === 'callouts') {
      calloutsOpen = true
    } else traceStore.play()
  }

  function finishTour() {
    tourOpen = false
    if (playOnTourDone) {
      playOnTourDone = false
      traceStore.play()
    }
  }
  function dismissCallouts() {
    calloutsOpen = false
    traceStore.play()
  }

  function onKeydown(e: KeyboardEvent) {
    if (tourOpen || settingsOpen || !$summary || e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as HTMLElement
    if (e.key === 'Escape') traceStore.select('')
    if (target.tagName === 'SELECT') return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      // Also on the slider, which would move by a tenth of the trace.
      e.preventDefault()
      traceStore.nudge(e.key === 'ArrowRight' ? 1 : -1)
      return
    }
    // If a button is focused, let its native Space activation handle it —
    // otherwise both fire and the toggle cancels out.
    if (e.code !== 'Space' || target.tagName === 'BUTTON') return
    e.preventDefault()
    traceStore.toggle()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<main>
  <header>
    <button class="open-btn" on:click={open} disabled={loading}>{$dict.openBtn}</button>
    {#if $summary}
      {#if $example}
        <label class="pick">
          {$dict.example}
          <select value={$example} disabled={loading} on:change={(e) => pickExample(e.currentTarget)}>
            {#each EXAMPLES as id}<option value={id}>{$dict.examples[id][0]}</option>{/each}
          </select>
        </label>
      {:else}
        <b class="file" title={$path}>{$path.split(/[\\/]/).pop()}</b>
      {/if}
      {#if runs.length > 1}
        <label class="pick">
          {$dict.pickTest}
          <select value={$runIndex} on:change={(e) => traceStore.setRun(Number(e.currentTarget.value))}>
            {#each runs as run, i}<option value={i}>{run.name || $dict.otherCode}</option>{/each}
          </select>
        </label>
      {/if}
      {#if $view && $track}
        <span class="info">{$dict.info($view.goroutines.length, $track.steps.length - 1, duration($view.endTime - $view.startTime))}</span>
      {/if}
    {/if}
    <div class="header-right">
      {#if update}
        <button class="update" title={$dict.updateTip(update.current, installs)} disabled={updating} on:click={getUpdate}>{updating ? $dict.updating(percent) : $dict.update(update.latest)}</button>
      {/if}
      {#if version !== null}
        <VersionButton {version} {check} disabled={updating} on:check={lookForUpdate} />
      {/if}
      <button class="round" title={$dict.settingsTip} on:click={() => (settingsOpen = !settingsOpen)}>⚙</button>
      <button class="round" title={$dict.helpTip} disabled={!$summary} on:click={() => { if ($summary) { playOnTourDone = $playing; tourOpen = true } }}>?</button>
    </div>
  </header>

  {#if settingsOpen}
    <SettingsPopup on:close={() => (settingsOpen = false)} />
  {/if}

  {#if error}
    <div class="error-banner" role="alert">
      <span class="error-text">{error}</span>
      <button class="dismiss" on:click={() => (error = '')} aria-label="Dismiss error">×</button>
    </div>
  {/if}

  {#if $summary}
    {#if calloutsOpen}
      <div class="banner">
        <span class="banner-first">{$dict.firstTime}</span>
        <span class="banner-desc">{$dict.bannerDesc}</span>
        <button class="banner-btn" on:click={dismissCallouts}>{$dict.gotIt}</button>
      </div>
    {/if}
    <div class="body">
      <div class="left">
        <ViewTabs view={$picture} />
        {#if $picture !== 'metro'}<GroupBar />{/if}
        <div class="picture" data-tour="picture">
          {#if $picture === 'sequence'}
            {#if $guide === 'inline'}
              <div class="strip"><b>{$dict.seqStripT}</b>&nbsp;·&nbsp;{$dict.seqStripD}</div>
            {/if}
            <div class="fill"><SequenceCanvas /></div>
          {:else if $picture === 'metro'}
            {#if $guide === 'inline'}
              <div class="strip"><b>{$dict.mtStripT}</b>&nbsp;·&nbsp;{$dict.mtStripD}</div>
            {/if}
            <div class="fill"><MetroCanvas /></div>
          {:else if $picture === 'critical'}
            {#if $guide === 'inline'}
              <div class="strip"><b>{$dict.crStripT}</b>&nbsp;·&nbsp;{$dict.crStripD}</div>
            {/if}
            <div class="fill"><CriticalCanvas /></div>
          {:else}
            {#if $guide === 'inline'}
              <div class="strip"><b>{$dict.rgStripT}</b>&nbsp;·&nbsp;{$dict.rgStripD}</div>
            {/if}
            <div class="fill"><RingCanvas /></div>
          {/if}
          {#if calloutsOpen}
            <CalloutChip n={1} {...note(0)} pos="top:10px; left:14px" />
            <CalloutChip n={2} {...note(1)} pos="top:38%; right:14px" />
            <CalloutChip n={4} {...note(3)} pos="bottom:12px; left:14px" />
          {/if}
        </div>
        <EventCaption />
      </div>
      <section class="side" data-tour="code">
        {#if $guide === 'inline'}
          <div class="strip"><b>{$dict.codeStripT}</b>&nbsp;·&nbsp;{$dict.codeStripD}</div>
        {/if}
        <div class="fill">
          <CodePanel tried={folderTried} on:folder={pickFolder} />
          {#if calloutsOpen}
            <CalloutChip n={3} {...note(2)} pos="bottom:12px; right:14px" />
          {/if}
        </div>
      </section>
    </div>
    {#if $guide === 'inline'}
      <div class="strip above"><b>{$dict.barStripT}</b>&nbsp;·&nbsp;{$dict.barStripD}</div>
    {/if}
    <Transport />
  {:else}
    <EmptyState {loading} on:example={(e) => openExample(e.detail)} on:open={open} />
  {/if}
  {#if $summary}<Legend view={$picture} />{/if}
  {#if tourOpen}
    <GuideTour view={$picture} on:done={finishTour} />
  {/if}
</main>

<style>
  main { font-family: system-ui, sans-serif; color: var(--text); background: var(--bg); height: 100vh; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
  .open-btn { background: var(--accent); color: white; border: 0; padding: 6px 12px; border-radius: 6px; white-space: nowrap; cursor: pointer; }
  .open-btn:disabled { opacity: 0.6; cursor: default; }
  .info { font-size: 13px; color: var(--muted); white-space: nowrap; }
  .error-banner {
    display: flex; align-items: center; gap: 10px;
    padding: 8px 14px; background: #3a2326; border-bottom: 1px solid #5e2f33;
    color: #f0b7b3; font-size: 13px;
  }
  .error-text { flex: 1; }
  .dismiss {
    background: transparent; border: 0; color: #f0b7b3; cursor: pointer;
    font-size: 18px; line-height: 1; padding: 0 4px;
  }
  .file { font: 600 12.5px ui-monospace, Menlo, monospace; color: var(--strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pick { display: inline-flex; align-items: center; gap: 7px; min-width: 0; font-size: 12.5px; color: var(--muted); white-space: nowrap; }
  .pick select { font: inherit; background: var(--panel); color: var(--text); border: 1px solid var(--border); border-radius: 6px; height: 28px; padding: 0 6px; min-width: 0; max-width: 280px; cursor: pointer; }
  .body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) clamp(330px, 34vw, 480px); }
  .left { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .side { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-left: 1px solid var(--border); }
  .fill { position: relative; flex: 1; min-height: 0; }
  .picture { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
  .header-right { margin-left: auto; display: flex; gap: 8px; align-items: center; }
  .update { background: var(--chipbg); color: var(--accent); border: 1px solid var(--chipbd); height: 26px; border-radius: 13px; padding: 0 12px; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer; }
  .update:disabled { cursor: default; }
  .round { background: transparent; color: var(--muted); border: 1px solid var(--border); width: 26px; height: 26px; border-radius: 50%; cursor: pointer; font-size: 13px; line-height: 1; }
  .banner { display: flex; align-items: center; gap: 10px; padding: 7px 14px; background: var(--bannerbg); border-bottom: 1px solid var(--bannerbd); font-size: 12.5px; }
  .banner-first { color: var(--accent); font-weight: 600; }
  .banner-desc { color: var(--muted); }
  .banner-btn { margin-left: auto; background: var(--accent); border: 0; color: #ffffff; border-radius: 6px; padding: 4px 12px; cursor: pointer; font-size: 12px; }
  .strip { padding: 4px 14px; background: var(--panel2); border-bottom: 1px solid var(--border); font-size: 10.5px; letter-spacing: 0.6px; color: var(--muted); }
  .strip b { color: var(--text); font-weight: 600; }
  .above { border-top: 1px solid var(--border); border-bottom: 0; }
  @media (max-width: 900px) {
    header { flex-wrap: wrap; }
    .body { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 2.4fr) minmax(0, 1fr); }
    .side { border-left: 0; border-top: 1px solid var(--border); }
  }
</style>
