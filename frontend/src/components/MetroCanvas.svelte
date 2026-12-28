<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { calm, line } from '../stores/line'
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { axisOf, lineAt, positionOn, stepsWithin } from '../lib/axis'
  import { cutText, labelParts, labelsOf } from '../lib/format'
  import { paintOf } from '../lib/lineColor'
  import {
    NAME_ROW, crowds, dimmed, heightAt, lastStop, layoutMetro, leftAt, legsOf, lineUnder, placesOf, placeText, placeTooltip, pullUnder, stopAt,
    type Place,
  } from '../lib/metro'
  import { TINT } from '../lib/palette'
  import { bring } from '../lib/reveal'
  import { focusOn, touches } from '../lib/sequence'
  import { timeAt } from '../lib/steps'
  import { markTooltip, spanTooltip } from '../lib/tooltip'
  import { stepper } from '../lib/wheel'
  import { penOf, sized } from './pen'

  const { view, summary, track, sequence, metro, position, step, playing, selected } = traceStore
  const { dict, palette, pace } = prefs

  const SANS = 'system-ui, sans-serif'
  const MONO = 'ui-monospace, Menlo, monospace'
  const LATER = 0.22 // alpha of what has not happened yet
  const AREA = 0.55 // and of lines without room between them
  const SHADE = 28 // pixels, at an edge where there is more
  const BESIDE = 12 // pixels, from a dot to its name

  let box: HTMLDivElement
  let canvas: HTMLCanvasElement
  let width = 0
  let height = 0
  let top = 0 // how far it is scrolled down
  let tip: { text: string; x: number; y: number } | null = null
  let hovered: number | null = null // the goroutine whose line is under the pointer

  $: labels = labelsOf($summary?.goroutines ?? [])
  $: parts = new Map(($summary?.goroutines ?? []).map((g) => [g.id, labelParts(g)]))
  $: axis = $track ? axisOf($track, $pace) : (p: number) => p
  $: focus = $sequence ? focusOn($sequence, $selected) : null
  $: names = width ? namesWidth($metro?.places ?? [], width, $dict) : 0
  $: layout = $metro && layoutMetro($metro, { width, height }, names, $line)
  $: void [layout, axis, top, $position, $step, focus, hovered, $dict, $palette], draw()
  $: tall = layout?.height // of its own, because layout is another one in every frame
  $: follow($step, $metro, tall, height)
  $: void [$playing, $step, $metro], (tip = hovered = null)

  const measurer = document.createElement('canvas').getContext('2d')
  function measure(text: string, font: string): number {
    if (!measurer) return 0
    measurer.font = font
    return measurer.measureText(text).width
  }
  const NAME = `600 12.5px ${SANS}`
  const BELOW = `500 11px ${SANS}`
  function namesWidth(places: Place[], room: number, L: typeof $dict): number {
    const widths = places.map((p) => {
      const { name, number, below } = placeText(p, L)
      return Math.max(measure(name + (number && ` ${number}`), NAME), measure(below, BELOW))
    })
    return Math.round(Math.min(Math.max(...widths, 60) + 44, Math.max(100, room * 0.26)))
  }

  // follow scrolls down or up to the places of the current step, when they do not all fit.
  async function follow(k: number, m: typeof $metro, size: number | undefined, room: number) {
    const own = $track?.steps[k]?.event?.goId ?? $view?.goroutines[0]?.id
    if (!m || !own || !size || size <= room) return
    const places = placesOf(m, own, k)
    await tick() // the picture may be higher now
    if (!box || !layout || !places.length) return
    const bands = places.map(layout.band).map((b) => ({ top: Math.max(0, b.top - 10), bottom: Math.min(size, b.top + b.height + 10) }))
    const all = { top: Math.min(...bands.map((b) => b.top)), bottom: Math.max(...bands.map((b) => b.bottom)) }
    const to = bring(all, bands[0], box.scrollTop, room, size)
    if (to !== null) box.scrollTo({ top: to, behavior: calm || ($playing && $pace === 'time') ? 'auto' : 'smooth' })
  }

  function draw() {
    const seq = $sequence
    const m = $metro
    const t = $track
    const L = layout
    if (!seq || !m || !t || !L) return
    const P = $palette
    const ctx = sized(canvas, width, height, P.canvasBg)
    if (!ctx) return
    ctx.translate(0, -top)
    ctx.lineJoin = 'round'
    const { stroke, dot, cross } = penOf(ctx)

    const now = L.x($line)
    const sight = (y: number, more = 0) => y > top - L.row - more && y < top + height + L.row + more
    const bright = (goId: number) => (!focus || focus.bright.has(seq.goroutine.get(goId) ?? -1) ? 1 : P.ghost)
    const picked = focus && seq.list[focus.lane].goId
    const colorOf = (p: Place) => (p.what === 'cpu' ? P.state.running : p.what === 'queue' ? P.state.runnable : P.category[p.category])
    const lineColor = (goId: number) => paintOf(m.colors.of.get(goId), P)
    const thick = Math.min(3, L.row * 0.25 + 0.7)
    const within = (x0: number, x1: number, paint: () => void) => {
      if (x1 <= x0) return
      ctx.save()
      ctx.beginPath()
      ctx.rect(x0, top, x1 - x0, height)
      ctx.clip()
      paint()
      ctx.restore()
    }

    m.places.forEach((p, i) => {
      const b = L.band(i)
      ctx.globalAlpha = TINT * (dimmed(p, focus, seq) ? 0.4 : 1)
      ctx.fillStyle = colorOf(p)
      ctx.fillRect(names, b.top, width - names, b.height)
    })

    const last = L.x(m.end)
    within(names, width, () => {
      // The column of the current step.
      if ($step > 0 && $pace === 'event') {
        ctx.globalAlpha = 0.06
        ctx.fillStyle = P.ring
        ctx.fillRect(L.x($step), top, L.step, height)
      }

      // Who woke whom, below the lines.
      const [first, end] = stepsWithin(m.end, axis, L.from - 1, L.to + 1)
      const pull = (k: number, current: boolean) => {
        const p = m.pulls[k]
        const mark = seq.marks[k]
        if (!p || !mark) return
        const alpha = (!focus || touches(focus, mark) ? 1 : P.ghost) * (k <= $step ? 1 : LATER)
        const [x, y] = [L.x(axis(k)), L.y(p.at)]
        if (p.by) stroke(P.ring, current ? 2.4 : 1, alpha * (current ? 1 : 0.4), [x, L.y(p.by)], [x, y])
        dot(x, y, current ? 5 : Math.min(3, L.row / 4), alpha, P.ring, P.canvasBg, current ? 1.5 : 0.8)
      }

      // The lines, faint where they have not been yet.
      // Those that look the same are drawn at once, since there can be thousands.
      const lines = new Map<string, { color: string; alpha: number; wide: number; path: Path2D; dense: Path2D; ends: Path2D }>()
      for (const [goId, stops] of m.stops) {
        const stop = lastStop(m, goId)
        if (!stop || axis(stops[0].from) > L.to || axis(stop.to) < L.from) continue
        const [color, alpha, strong] = [lineColor(goId), bright(goId), picked === goId || hovered === goId]
        const look = `${color} ${alpha} ${strong}`
        if (!lines.has(look)) lines.set(look, { color, alpha, wide: strong ? Math.max(1.6, thick * 1.6) : thick, path: new Path2D(), dense: new Path2D(), ends: new Path2D() })
        const { path, dense, ends } = lines.get(look)!
        legsOf(m, L, goId, axis, $pace).forEach((leg, i) => {
          const third = (leg.there - leg.start) / 3
          if (!i) path.moveTo(leg.start, leg.from)
          if (third > 0) path.bezierCurveTo(leg.start + third, leg.from, leg.there - third, leg.y, leg.there, leg.y)
          else path.lineTo(leg.start, leg.y)
          if (leg.dense && !strong) {
            dense.moveTo(leg.there, leg.y)
            dense.lineTo(leg.end, leg.y)
            path.moveTo(leg.end, leg.y)
          } else path.lineTo(leg.end, leg.y)
        })
        if (stop.to >= m.end) continue
        const [x, y] = [L.x(axis(stop.to)), L.y(stop)]
        ends.moveTo(x, y - 5) // where the goroutine ended
        ends.lineTo(x, y + 5)
      }
      const inOrder = [...lines.values()].sort((a, b) => a.alpha - b.alpha || a.wide - b.wide)
      const run = (faint: number) => {
        for (const { color, alpha, wide, path, dense, ends } of inOrder) {
          ctx.strokeStyle = color
          ctx.lineWidth = wide
          ctx.globalAlpha = alpha * faint * AREA
          ctx.stroke(dense)
          ctx.globalAlpha = alpha * faint
          ctx.stroke(path)
          ctx.lineWidth = thick
          ctx.stroke(ends)
        }
      }
      for (let k = first; k < end; k++) if (k !== $step) pull(k, false)
      within(names, now, () => run(1))
      within(now, width, () => run(LATER))

      // Where the recording ends, and who still waits then.
      if (last < width) {
        ctx.setLineDash([3, 4])
        stroke(P.muted, 1, 0.5, [last, top], [last, top + height])
        ctx.setLineDash([])
      }
      // Where many are close together one cross is for several.
      const stuck = t.stuck.flatMap((goId) => (lastStop(m, goId) ? [{ goId, y: L.y(lastStop(m, goId)!) }] : [])).sort((a, b) => a.y - b.y)
      let free = -Infinity
      for (const { goId, y } of last + 10 < width ? stuck : []) {
        if (y < free || !sight(y)) continue
        free = L.row < NAME_ROW ? y + 12 : y
        cross(P.state.blocked, bright(goId) * ($step < m.end - 1 ? LATER * 2 : 1), last + 10, y)
      }

      stroke(P.accent, 1.4, 0.9, [now, top], [now, top + height])
      pull($step, true)
    })

    // Where everyone is now.
    const size = Math.min(12, Math.max(10, L.row))
    const own = t.steps[$step].event?.goId
    const here = [...m.stops.keys()].flatMap((goId) => {
      const at = $pace === 'event' ? heightAt(m, L, goId, $line, axis, $pace) : heightAt(m, L, goId, $position, (p) => p, $pace)
      // One that ends in this step is still shown where it was.
      const gone = at === null && goId === own ? leftAt(m, goId, $step) : undefined
      const y = gone ? L.y(gone) : at
      const named = L.row >= NAME_ROW || [own, hovered, picked].includes(goId)
      return y === null || (L.row < 1 && !named) ? [] : [{ goId, y, gone: !!gone, named }]
    })
    // Those with a name on top.
    here.sort((a, b) => Number(a.named) - Number(b.named) || Number(a.goId === own) - Number(b.goId === own))
    const font = (own: boolean) => `${own ? 700 : 600} ${size}px ${SANS}`
    const room = (width - names) * 0.4
    const texts = here.map(({ goId, named }) => {
      const [name, number] = (named && parts.get(goId)) || ['', '']
      return cutText(name, number && ` ${number}`, (s) => measure(s, font(true)) <= room)
    })
    const longest = Math.max(0, ...texts.map((s) => measure(s, font(true))))
    const side = now + BESIDE + longest + 6 > width ? -1 : 1
    ctx.textAlign = side > 0 ? 'left' : 'right'
    here.forEach(({ goId, y, gone }, i) => {
      if (!sight(y)) return
      const current = goId === own
      if (gone) dot(now, y, 4, bright(goId), P.canvasBg, lineColor(goId), 2)
      else dot(now, y, current ? Math.max(4, Math.min(6.5, L.row / 2)) : Math.min(5, L.row / 2), bright(goId), lineColor(goId), current ? P.ring : P.canvasBg, L.row < NAME_ROW && !current ? 0.3 : 1.8)
      if (!texts[i]) return
      ctx.font = font(current)
      const wide = ctx.measureText(texts[i]).width
      ctx.globalAlpha = 0.85 * bright(goId)
      ctx.fillStyle = P.canvasBg
      ctx.fillRect(side > 0 ? now + BESIDE - 4 : now - BESIDE - wide - 4, y - size * 0.7, wide + 8, size * 1.4)
      ctx.globalAlpha = bright(goId)
      ctx.fillStyle = P.ring
      ctx.fillText(texts[i], now + side * BESIDE, y)
    })

    // What the places are called, and how many are there now.
    ctx.globalAlpha = 1
    ctx.fillStyle = P.canvasBg
    ctx.fillRect(0, top, names, height)
    // By event the line is a bit after the step, and goroutines of the runtime can move in between.
    const counts = crowds(m, $pace === 'event' ? lineAt(t, $position, $pace) : $position)
    m.places.forEach((p, i) => {
      const b = L.band(i)
      if (b.top + b.height < top || b.top > top + height) return
      const faint = dimmed(p, focus, seq) ? 0.4 : 1
      ctx.globalAlpha = TINT * faint
      ctx.fillStyle = colorOf(p)
      ctx.fillRect(0, b.top, names, b.height)
      ctx.globalAlpha = faint
      ctx.fillRect(names - 2, b.top, 2, b.height)
      const y = b.top + b.height / 2
      const two = b.height >= 30
      const free = names - 10 - 32
      const { name, number, below } = placeText(p, $dict)
      const fits = (f: string) => (s: string) => measure(s, f) <= free
      const text = cutText(name, number && ` ${number}`, fits(NAME))
      ctx.textAlign = 'left'
      ctx.fillStyle = P.ring
      ctx.font = NAME
      ctx.fillText(text, 10, two && below ? y - 8 : y)
      ctx.fillStyle = P.muted
      if (two) {
        ctx.font = BELOW
        ctx.fillText(cutText(below, '', fits(BELOW)), 10, y + 8)
      } else if (below && measure(text, NAME) + 7 + measure(below, BELOW) <= free) {
        ctx.font = BELOW
        ctx.fillText(below, 10 + measure(text, NAME) + 7, y)
      }
      if (!counts[i]) return
      ctx.textAlign = 'right'
      ctx.fillStyle = P.ring
      ctx.font = `600 13px ${MONO}`
      ctx.fillText(counts[i].toLocaleString('en-US'), names - 10, y)
    })
    ctx.globalAlpha = 1
  }

  const pointOf = (e: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top + top]
  }

  function onClick(e: MouseEvent) {
    if (!$metro || !$sequence || !$track || !layout) return
    const [x, y] = pointOf(e)
    if (x < names) {
      const key = $metro.places[layout.placeAt(y)]?.object?.key
      const known = key && $sequence.list.some((l) => l.key === key)
      return traceStore.select(known && key !== $selected ? key : '')
    }
    const k = pullUnder($metro, layout, axis, x, y)
    if (k !== null) return traceStore.seek(k)
    const goId = lineUnder($metro, layout, axis, $pace, x, y)
    if (goId === null) return traceStore.seek(positionOn($track, $pace, layout.along(x)))
    traceStore.toggleSelected(goId)
  }

  function onMove(e: PointerEvent) {
    if (!$metro || !layout || $playing) return
    const [x, y] = pointOf(e)
    const text = describe(x, y)
    tip = text ? { text, x: Math.min(x + 14, width - 220), y: y - top + 16 > height - 50 ? y - top - 46 : y - top + 16 } : null
    hovered = x < names || pullUnder($metro, layout, axis, x, y) !== null ? null : lineUnder($metro, layout, axis, $pace, x, y)
  }

  function describe(x: number, y: number): string {
    const m = $metro!
    const L = layout!
    const objectOf = (o: number | undefined) => (o ? ($view!.objects?.[o] ?? null) : null)
    if (x < names) {
      const p = m.places[L.placeAt(y)]
      return p ? placeTooltip(p, $dict) : ''
    }
    const k = pullUnder(m, L, axis, x, y)
    if (k !== null) {
      const e = $track!.steps[k].event!
      return markTooltip(e, $sequence!.marks[k]!, objectOf(e.object), (id) => labels.get(id) ?? `g${id}`, $dict)
    }
    const goId = lineUnder(m, L, axis, $pace, x, y)
    const stop = goId === null ? null : stopAt(m, goId, L.along(x), axis)
    if (goId === null || !stop) return ''
    return spanTooltip(labels.get(goId) ?? '', stop, objectOf(stop.event?.object), timeAt($track!, stop.to) - timeAt($track!, stop.from), $dict)
  }

  // Scrolling goes from step to step. A picture that is higher than the window scrolls down
  // and up as usual, and then only sideways goes along the steps.
  const stepsOf = stepper()
  function onWheel(e: WheelEvent) {
    if (!layout || e.ctrlKey) return
    const sideways = Math.abs(e.deltaX) >= Math.abs(e.deltaY)
    if (!sideways && layout.height > height) return
    e.preventDefault()
    const steps = stepsOf(e, sideways ? e.deltaX : e.deltaY, Math.max(16, layout.step))
    if (steps) traceStore.nudge(steps)
  }

  onMount(() => {
    const measureBox = () => {
      width = box.clientWidth
      height = box.clientHeight
    }
    measureBox()
    const ro = new ResizeObserver(measureBox)
    ro.observe(box)
    return () => ro.disconnect()
  })
</script>

<div class="wrap">
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
  <div class="box" bind:this={box} on:scroll={() => (top = box.scrollTop)} on:wheel|nonpassive={onWheel}>
    <div style="height:{layout?.height ?? 0}px">
      <canvas
        bind:this={canvas}
        style="width:{width}px; height:{height}px; cursor:{tip ? 'pointer' : 'default'}"
        aria-label={$dict.metroHow}
        on:click={onClick}
        on:pointermove={onMove}
        on:pointerleave={() => (tip = hovered = null)}
      ></canvas>
    </div>
  </div>
  {#if layout && layout.from > 0.01}<i class="edge l" style="width:{SHADE}px; left:{names}px"></i>{/if}
  {#if layout && $metro && layout.to < $metro.end - 0.01}<i class="edge r" style="width:{SHADE}px"></i>{/if}
  {#if tip}<div class="tip" style="left:{tip.x}px; top:{tip.y}px">{tip.text}</div>{/if}
</div>

<style>
  .wrap { position: absolute; inset: 0; }
  .box { width: 100%; height: 100%; overflow-x: hidden; overflow-y: auto; }
  canvas { position: sticky; top: 0; display: block; }
  .edge { position: absolute; top: 0; bottom: 0; pointer-events: none; }
  .l { background: linear-gradient(to right, var(--bg), transparent); }
  .r { right: 0; background: linear-gradient(to left, var(--bg), transparent); }
  .tip {
    position: absolute; pointer-events: none; white-space: pre; z-index: 10;
    background: var(--panel); color: var(--text); border: 1px solid var(--border);
    border-radius: 4px; padding: 4px 8px; font-size: 12px; line-height: 1.35;
  }
</style>
