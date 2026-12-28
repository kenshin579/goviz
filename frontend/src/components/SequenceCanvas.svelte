<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { calm, line } from '../stores/line'
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { axisOf, stepsWithin } from '../lib/axis'
  import { countsAt, riverOf } from '../lib/crowd'
  import { labelParts, labelsOf, times } from '../lib/format'
  import { laneKey, laneName, type Lane } from '../lib/lanes'
  import {
    HEAD, ROW, focusOn, headerLines, labelOf, layoutOf, markAt, membersAt, pathOf, revealAcross, spanAt, touches,
    type Mark, type Span,
  } from '../lib/sequence'
  import { timeAt } from '../lib/steps'
  import { crowdTooltip, markTooltip, spanTooltip } from '../lib/tooltip'
  import { stepper } from '../lib/wheel'
  import { penOf, RIVER, riverOn, sized, writeCounts } from './pen'

  const { view, summary, track, sequence, step, playing, selected } = traceStore
  const { dict, palette, pace } = prefs

  const SANS = 'system-ui, sans-serif'
  const MONO = 'ui-monospace, Menlo, monospace'
  const LATER = 0.24 // alpha of what has not happened yet
  const SHADE = 28 // pixels, at an edge where there is more
  const TIP = 6 // pixels, between the tip of an arrow and the middle of its lane
  const STUB = 20 // pixels, for an arrow or a line that does not reach another lane
  const WIDE = 60 // pixels, half of how wide the picture of a crowd gets

  let box: HTMLDivElement
  let canvas: HTMLCanvasElement
  let width = 0
  let height = 0
  let left = 0 // how far it is scrolled sideways
  let tip: { text: string; x: number; y: number } | null = null
  let tags: { goId: number; from: number; to: number; y: number }[] = [] // the numbers of goroutines that share a lane

  $: labels = labelsOf($summary?.goroutines ?? [])
  $: numbers = new Map(($summary?.goroutines ?? []).map((g) => [g.id, labelParts(g)[1]]))
  $: axis = $track ? axisOf($track, $pace) : (p: number) => p
  $: focus = $sequence ? focusOn($sequence, $selected) : null
  $: layout = layoutOf($sequence?.list.length ?? 0, { width, height }, $line)
  // Also axis: at the end the line stays where it is when the pace changes.
  $: void [layout, axis, left, $sequence, $step, focus, $dict, $palette], draw()
  $: follow($step, $sequence, width)
  $: if (focus && width) show([focus.lane], focus.lane)
  $: void [$playing, $step, $sequence], (tip = null)

  // follow scrolls sideways to the lanes of the current step, at the start to the goroutine
  // everything began with.
  let before: typeof $sequence = null
  function follow(k: number, seq: typeof $sequence, room: number) {
    const other = seq !== before
    before = seq
    if (other && focus) return // in another picture what was picked goes first
    const own = seq?.goroutine.get($track?.steps[k]?.event?.goId ?? $view?.goroutines[0]?.id ?? 0)
    if (!seq || own === undefined || !room) return
    const mark = seq.marks[k]
    show([own, ...(mark ? pathOf(mark) : [])], own)
  }
  async function show(lanes: number[], main: number) {
    await tick() // a new picture may be wider, and before that there is no place to scroll to
    const to = box && revealAcross(lanes, main, layout, box.scrollLeft, width)
    if (typeof to === 'number') box.scrollTo({ left: to, behavior: calm || ($playing && $pace === 'time') ? 'auto' : 'smooth' })
  }

  const nameOf = (lane: Lane) => laneName(lane, $dict)
  // fullName is what the lane is called where there is room.
  function fullName(lane: Lane): string {
    if (lane.goId !== undefined) return labels.get(lane.goId) ?? ''
    if (lane.count) return `${nameOf(lane)} ${lane.number}`
    return $dict.objects[lane.kind ?? 'channel'](nameOf(lane)) + (lane.number && ` ${lane.number}`)
  }

  function draw() {
    const seq = $sequence
    const t = $track
    if (!seq || !t) return
    const P = $palette
    const ctx = sized(canvas, width, height, P.canvasBg)
    if (!ctx) return
    ctx.translate(-left, 0)
    const { stroke, dot, cross } = penOf(ctx)

    const L = layout
    const count = t.steps.length
    const rowY = (at: number) => L.y(axis(at))
    const now = L.y($line)
    const top = Math.max(HEAD, rowY(0))
    const bottom = Math.min(height, rowY(count))
    const lineOf = (site: number) => $view?.sites?.[site]?.line ?? 0
    const inSight = (lane: number) => L.x(lane) > left - L.lane && L.x(lane) < left + width + L.lane

    const arrow = (color: string, lineWidth: number, alpha: number, x0: number, x1: number, y: number) => {
      const head = 6 + lineWidth
      const toward = Math.sign(x1 - x0)
      x1 -= toward * TIP // in front of the dot or the bar
      const back = x1 - toward * head
      stroke(color, lineWidth, alpha, [x0, y], [back, y])
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(x1, y)
      ctx.lineTo(back, y - head * 0.6)
      ctx.lineTo(back, y + head * 0.6)
      ctx.fill()
    }
    const label = (text: string, x: number, y: number, align: CanvasTextAlign, strong: boolean, alpha: number) => {
      ctx.font = `${strong ? 700 : 500} 11.5px ${SANS}`
      ctx.textAlign = align
      const wide = ctx.measureText(text).width
      if (align === 'center') {
        // Not under the shades at the edges.
        const [from, to] = [left + (left > 4 ? SHADE : 0), left + width - (left + width < L.width - 4 ? SHADE : 0)]
        x = Math.min(to - wide / 2 - 5, Math.max(from + wide / 2 + 5, x))
      }
      ctx.globalAlpha = 0.85 * (strong ? 1 : alpha)
      ctx.fillStyle = P.canvasBg
      ctx.fillRect(x - 4 - (align === 'center' ? wide / 2 : align === 'right' ? wide : 0), y - 8, wide + 8, 16)
      ctx.globalAlpha = alpha
      ctx.fillStyle = strong ? P.ring : P.muted
      ctx.fillText(text, x, y)
    }

    // The row of the current step.
    if ($step > 0) {
      ctx.globalAlpha = 0.06
      ctx.fillStyle = P.ring
      ctx.fillRect(left, rowY($step) - ROW / 2, width, ROW)
    }

    // Objects are bands from top to bottom.
    seq.list.forEach((lane, i) => {
      if (!lane.kind || !inSight(i) || bottom <= top) return
      const thick = lane.kind === 'channel' ? 14 : 8
      ctx.globalAlpha = focus && focus.lane !== i && seq.list[focus.lane].kind ? 0.08 : 0.2
      ctx.fillStyle = P.category[lane.kind === 'channel' || lane.kind === 'mutex' ? lane.kind : 'other']
      ctx.fillRect(L.x(i) - thick / 2, top, thick, bottom - top)
    })

    // How many of those that share a lane wait. The more, the wider.
    const river = (i: number, crowd: Parameters<typeof riverOf>[0]) => {
      const n = Math.ceil(bottom - top)
      if (n <= 0) return
      const half = Math.min(WIDE, L.lane * 0.4)
      const parts = riverOf(crowd, axis, L.row(top), L.row(top + n), n)
      const alpha = !focus || focus.bright.has(i) ? 1 : P.ghost
      for (const { part, state, alpha: strong } of RIVER) {
        const shape = riverOn(parts, part, L.x(i), top, half)
        ctx.fillStyle = P.state[state]
        for (const [from, to, later] of [[top, now, 1], [now, bottom, LATER]] as const) {
          if (to <= from) continue
          ctx.save()
          ctx.beginPath()
          ctx.rect(left, from, width, to - from)
          ctx.clip()
          ctx.globalAlpha = strong * alpha * later
          ctx.fill(shape)
          ctx.restore()
        }
      }
    }
    for (const [i, crowd] of seq.crowds) if (inSight(i)) river(i, crowd)

    // What every goroutine does.
    const bar = (x: number, span: Span, from: number, to: number, alpha: number) => {
      const y0 = Math.max(top, from)
      const y1 = Math.min(bottom, to)
      if (y1 <= y0) return
      if (span.state === 'blocked') {
        ctx.setLineDash([2, 5])
        ctx.lineDashOffset = (y0 - from) % 7
        stroke(P.state.blocked, 2, alpha, [x, y0], [x, y1])
        ctx.setLineDash([])
        return
      }
      const thick = span.state === 'running' ? 11 : 6
      ctx.globalAlpha = alpha
      ctx.fillStyle = P.state[span.state]
      ctx.fillRect(x - thick / 2, y0, thick, y1 - y0)
    }
    for (const [i, spans] of seq.spans) {
      if (!inSight(i)) continue
      const alpha = !focus || focus.bright.has(i) ? 1 : P.ghost
      for (const span of spans) {
        const [y0, y1] = [rowY(span.from), rowY(span.to)]
        if (y1 < HEAD) continue
        if (y0 > height) break
        bar(L.x(i), span, y0, Math.min(y1, now), alpha)
        bar(L.x(i), span, Math.max(y0, now), y1, alpha * LATER)
      }
    }

    // Where the recording begins and ends, and who still waits then.
    const last = rowY(count)
    for (const [i, many] of seq.stuck) {
      if (!inSight(i) || last < HEAD || last > height + 5) continue
      const alpha = (!focus || focus.bright.has(i) ? 1 : P.ghost) * ($step < count - 1 ? LATER : 1)
      cross(P.state.blocked, alpha, L.x(i), last)
      // At the end the counts below the line say it.
      if (seq.crowds.has(i) && $line < count) label(times(many), L.x(i) + 12, last, 'left', false, alpha)
    }
    ctx.font = `500 11px ${SANS}`
    for (const [y, text, off] of [[rowY(0), $dict.atStart, -9], [last, $dict.atEnd, 14]] as const) {
      if (y < HEAD || y > height) continue
      ctx.setLineDash([3, 4])
      stroke(P.muted, 1, 0.5, [left, y], [left + width, y])
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      ctx.textAlign = 'left'
      ctx.fillStyle = P.muted
      ctx.fillText(text, left + 8, y + off)
    }

    const drawMark = (m: Mark, current: boolean) => {
      const y = rowY(m.step)
      const alpha = (!focus || touches(focus, m) ? 1 : P.ghost) * (m.step <= $step ? 1 : LATER)
      const s = t.steps[m.step]
      const path = pathOf(m)
      const xs = path.map(L.x)
      if (Math.max(...xs) < left - L.lane || Math.min(...xs) > left + width + L.lane) return
      let text = $pace === 'time' && !current ? '' : labelOf(s, m, current, lineOf, $dict)
      // The label is at the object. When that is out of sight it says which one it is.
      if (text && m.via !== undefined && Math.abs(L.x(m.via) - left - width / 2) > width / 2) text = `${nameOf(seq.list[m.via])} · ${text}`
      // The other end of what does not reach another lane. In the last lane that is to its left.
      const lone = xs[0]
      const side = lone + STUB + 90 > L.width ? -1 : 1
      const beside = () => text && label(text, lone + side * (STUB + 6), y, side > 0 ? 'left' : 'right', current, alpha)

      if (m.kind === 'wait') {
        const color = current ? P.ring : s.forever ? P.state.blocked : P.muted
        const end = m.via === undefined ? lone + side * (STUB - 4) : xs[1]
        const toward = Math.sign(end - lone)
        stroke(color, current ? 2.2 : 1, alpha * (current ? 1 : 0.6), [lone, y], [end - toward * 4.5, y])
        dot(end, y, 4.5, alpha, P.canvasBg, color, current ? 2.2 : 1.3)
        if (m.via === undefined) beside()
        else if (text) label(text, (lone + end) / 2, y - 12, 'center', current, alpha)
        return
      }

      const color = m.kind === 'start' ? (current ? P.ring : P.muted) : P.category[m.category]
      const thick = m.kind === 'start' ? (current ? 2.2 : 1.3) : current ? 3.6 : 1.8
      if (m.kind === 'start') ctx.setLineDash([5, 4])
      if (xs.length === 1) arrow(color, thick, alpha, lone + side * STUB, lone, y)
      else if (xs.length === 2) arrow(color, thick, alpha, xs[0], xs[1], y)
      else {
        // It turns back at the object.
        stroke(color, thick, alpha, [xs[0], y - 3], [xs[1], y - 3], [xs[1], y + 4])
        arrow(color, thick, alpha, xs[1], xs[2], y + 4)
      }
      ctx.setLineDash([])
      if (m.woken !== undefined) dot(L.x(m.woken), y + (xs.length === 3 ? (m.woken === path[0] ? -3 : 4) : 0), current ? 5 : 3.5, alpha, color, P.canvasBg, 1.5)
      if (xs.length === 1) beside()
      else if (text) label(text, m.via === undefined ? (xs[0] + xs[1]) / 2 : L.x(m.via), y - (xs.length === 3 ? 14 : 12), 'center', current, alpha)
    }
    // Who of those that share a lane a step is about.
    tags = []
    const who = (goId: number, lane: number) => (seq.list[lane].name && numbers.get(goId)) || labels.get(goId) || ''
    const drawMembers = (k: number, m: Mark | null, current: boolean) => {
      for (const { lane, ids } of membersAt(seq, t.steps[k].event)) {
        const x = L.x(lane)
        // Where the arrow is not.
        const others = m ? pathOf(m).filter((other) => other !== lane) : []
        const side = others.length ? (others[0] > lane ? -1 : 1) : m ? (x + STUB + 90 > L.width ? 1 : -1) : 1
        ctx.font = `${current ? 700 : 500} 11px ${MONO}`
        ctx.textAlign = 'left'
        const texts = ids.map((id) => who(id, lane))
        const wide = ctx.measureText(texts.join(' → ')).width
        let at = side > 0 ? x + 9 : x - 9 - wide
        const alpha = (!focus || focus.bright.has(lane) ? 1 : P.ghost) * (k <= $step ? 1 : LATER)
        ctx.globalAlpha = 0.7 * alpha
        ctx.fillStyle = P.canvasBg
        ctx.fillRect(at - 2, rowY(k) - 7, wide + 4, 14)
        ctx.globalAlpha = alpha
        ctx.fillStyle = current ? P.ring : P.muted
        ctx.fillText(texts.join(' → '), at, rowY(k) + 0.5)
        texts.forEach((text, i) => {
          const to = at + ctx.measureText(text).width
          tags.push({ goId: ids[i], from: at - 3, to: to + 3, y: rowY(k) })
          at = to + ctx.measureText(' → ').width
        })
      }
    }
    const [first, end] = stepsWithin(count, axis, L.row(HEAD) - 1, L.row(height) + 1)
    for (let k = first; k < end; k++) {
      const m = seq.marks[k]
      if (m && k !== $step) drawMark(m, false)
      if ($pace === 'event' && k !== $step && k !== $step + 1) drawMembers(k, m, false) // below the line the counts take the room
      const e = t.steps[k].event
      const lane = e?.kind === 'end' ? seq.goroutine.get(e.goId) : undefined
      if (lane === undefined) continue
      const alpha = (!focus || focus.bright.has(lane) ? 1 : P.ghost) * (k <= $step ? 1 : LATER)
      stroke(P.muted, 2, alpha, [L.x(lane) - 8, rowY(k)], [L.x(lane) + 8, rowY(k)])
    }

    stroke(P.accent, 1.2, 0.9, [left, now], [left + width, now])
    const current = seq.marks[$step]
    if (current) drawMark(current, true)
    drawMembers($step, current, true)
    // How many of those that share a lane are in which state now.
    for (const [i, crowd] of seq.crowds) {
      if (inSight(i)) writeCounts(ctx, P, countsAt(crowd, $line, axis, count), L.x(i), now + 12, !focus || focus.bright.has(i) ? 1 : P.ghost, 0, L.width)
    }

    // The names stay on top.
    ctx.globalAlpha = 1
    ctx.fillStyle = P.canvasBg
    ctx.fillRect(left, 0, width, HEAD)
    stroke(P.dim, 1, 1, [left, HEAD - 0.5], [left + width, HEAD - 0.5])
    ctx.textAlign = 'center'
    const fonts = [`600 12.5px ${SANS}`, `500 11px ${MONO}`]
    const fits = (text: string, i: 0 | 1) => {
      ctx.font = fonts[i]
      return ctx.measureText(text).width <= L.lane - 8
    }
    seq.list.forEach((lane, i) => {
      if (!inSight(i)) return
      const name = nameOf(lane)
      const [first, second] = headerLines(name, lane.number, fits)
      const below = second || (lane.kind === 'library' && name !== $dict.collector ? $dict.inside : '')
      ctx.globalAlpha = !focus || focus.lane === i ? 1 : 0.45
      ctx.fillStyle = lane.kind ? P.categoryText[lane.kind === 'channel' || lane.kind === 'mutex' ? lane.kind : 'other'] : P.ring
      ctx.font = fonts[0]
      ctx.fillText(first, L.x(i), below ? 16 : 23)
      if (!below) return
      if (!lane.kind) ctx.fillStyle = P.muted
      ctx.font = fonts[1]
      ctx.fillText(below, L.x(i), 32)
    })
    ctx.globalAlpha = 1
  }

  const pointOf = (e: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect()
    return [e.clientX - r.left + left, e.clientY - r.top]
  }
  const tagOn = (x: number, y: number) => tags.find((t) => x >= t.from && x <= t.to && Math.abs(t.y - y) <= 8)
  const stepOn = (x: number, y: number) => ($sequence && y > HEAD ? markAt($sequence, layout, axis, x, y) : null)

  function onClick(e: MouseEvent) {
    if (!$sequence) return
    const [x, y] = pointOf(e)
    const tag = y > HEAD ? tagOn(x, y) : null
    if (tag) return traceStore.select(laneKey(tag.goId))
    const k = stepOn(x, y)
    if (k !== null) return traceStore.seek(k)
    const lane = $sequence.list[layout.laneAt(x)]
    traceStore.select(!lane || lane.key === $selected ? '' : lane.key)
  }

  function onMove(e: PointerEvent) {
    if (!$sequence || !$track || !$view || $playing) return
    const [x, y] = pointOf(e)
    const text = describe(x, y)
    tip = text ? { text, x: Math.min(x - left + 14, width - 220), y: y + 16 > height - 50 ? y - 46 : y + 16 } : null
  }

  function describe(x: number, y: number): string {
    const seq = $sequence!
    const objects = $view!.objects ?? []
    const objectOf = (o: number | undefined) => (o ? (objects[o] ?? null) : null)
    const tag = y > HEAD ? tagOn(x, y) : null
    if (tag) return `${labels.get(tag.goId)}\n${$dict.takeOut}`
    const k = stepOn(x, y)
    if (k !== null) {
      const e = $track!.steps[k].event!
      return markTooltip(e, seq.marks[k]!, objectOf(e.object), (id) => labels.get(id) ?? `g${id}`, $dict)
    }
    const i = layout.laneAt(x)
    const lane = seq.list[i]
    if (!lane) return ''
    const crowd = seq.crowds.get(i)
    if (y > HEAD && crowd) return crowdTooltip(fullName(lane), countsAt(crowd, layout.row(y), axis), $dict)
    const span = y > HEAD && !lane.kind ? spanAt(seq.spans.get(i), axis, layout.row(y)) : null
    if (!span) return fullName(lane)
    return spanTooltip(fullName(lane), span, objectOf(span.event?.object), timeAt($track!, span.to) - timeAt($track!, span.from), $dict)
  }

  // Scrolling goes from step to step, as far as the picture moves.
  const stepsOf = stepper()
  function onWheel(e: WheelEvent) {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.ctrlKey) return
    e.preventDefault()
    const steps = stepsOf(e, e.deltaY, ROW)
    if (steps) traceStore.nudge(steps)
  }

  onMount(() => {
    const measure = () => {
      width = box.clientWidth
      height = box.clientHeight
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => ro.disconnect()
  })
</script>

<div class="wrap">
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
  <div class="box" bind:this={box} on:scroll={() => (left = box.scrollLeft)} on:wheel|nonpassive={onWheel}>
    <div class="wide" style="width:{layout.width}px">
      <canvas
        bind:this={canvas}
        style="width:{width}px; height:{height}px"
        aria-label={$dict.seqHow}
        on:click={onClick}
        on:pointermove={onMove}
        on:pointerleave={() => (tip = null)}
      ></canvas>
    </div>
  </div>
  {#if left > 4}<i class="edge l" style="width:{SHADE}px"></i>{/if}
  {#if left + width < layout.width - 4}<i class="edge r" style="width:{SHADE}px"></i>{/if}
  {#if tip}<div class="tip" style="left:{tip.x}px; top:{tip.y}px">{tip.text}</div>{/if}
</div>

<style>
  .wrap { position: absolute; inset: 0; }
  .box { width: 100%; height: 100%; overflow-x: auto; overflow-y: hidden; }
  .wide { height: 100%; }
  canvas { position: sticky; left: 0; display: block; cursor: pointer; }
  .edge { position: absolute; top: 0; bottom: 0; pointer-events: none; }
  .l { left: 0; background: linear-gradient(to right, var(--bg), transparent); }
  .r { right: 0; background: linear-gradient(to left, var(--bg), transparent); }
  .tip {
    position: absolute; pointer-events: none; white-space: pre; z-index: 10;
    background: var(--panel); color: var(--text); border: 1px solid var(--border);
    border-radius: 4px; padding: 4px 8px; font-size: 12px; line-height: 1.35;
  }
</style>
