<script context="module" lang="ts">
  import { START } from '../lib/ring'

  let camera = START // the same when one comes back from another picture
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { calm, line } from '../stores/line'
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { axisOf, type Axis } from '../lib/axis'
  import { lasts } from '../lib/critical'
  import { countsAt, riverOf } from '../lib/crowd'
  import { cutText, labelParts, labelsOf, times, type IntervalState } from '../lib/format'
  import { laneName } from '../lib/lanes'
  import {
    apart, arrowsOf, arrowUnder, dragged, drifted, endsOf, pillarsOf, pillarUnder, piecesOf, sceneOf, strengthOf, tallOf, thinned,
    type Arrow, type Camera, type Pillar, type Scene,
  } from '../lib/ring'
  import { focusOn, linkName, membersAt, spanAt, touches, type Focus, type Sequence } from '../lib/sequence'
  import { crowdTooltip, markTooltip, spanTooltip } from '../lib/tooltip'
  import type { EdgeCategory } from '../lib/types'
  import { stepper } from '../lib/wheel'
  import { penOf, RIVER, riverOn, sized, writeCounts } from './pen'

  const { view, summary, track, sequence, step, playing, selected } = traceStore
  const { dict, palette, pace } = prefs

  const SANS = 'system-ui, sans-serif'
  const WORD = `700 13.5px ${SANS}`
  const SMALL = `500 11.5px ${SANS}`
  const STATES: { state: IntervalState; wide: number }[] = [{ state: 'blocked', wide: 1.8 }, { state: 'runnable', wide: 5 }, { state: 'running', wide: 7.5 }]
  const LATER = 0.2 // alpha of what has not happened yet
  const LATELY = 40 // steps
  const LEFT = 48 // pixels, for the words that say which way time runs
  const WIDE = 24 // pixels, half of how wide the picture of a crowd gets
  const DRAG = 4 // pixels. A click may move less than that

  let box: HTMLDivElement
  let canvas: HTMLCanvasElement
  let width = 0
  let height = 0
  let tip: { text: string; x: number; y: number } | null = null
  let hovered = -1 // the place of the pillar under the pointer
  let points = false // at something to click
  let held: { x: number; y: number; camera: Camera; turned: boolean } | null = null
  let scene: Scene | null = null
  let names: { place: number; text: string; x: number; y: number; wide: number }[] = [] // that are there

  $: labels = labelsOf($summary?.goroutines ?? [])
  $: axis = ($track ? axisOf($track, $pace) : (p) => p) as Axis
  $: count = $track?.steps.length ?? 1
  $: share = ((p) => axis(p) / count) as Axis
  $: focus = $sequence ? focusOn($sequence, $selected) : null
  $: pillars = $sequence ? pillarsOf($sequence, share) : []
  $: tall = tallOf({ width, height })
  $: shapes = $sequence ? shapesOf($sequence, pillars, share, tall) : []
  $: rivers = $sequence ? riversOf($sequence, pillars, tall) : new Map<number, Path2D[]>()
  $: arrows = $sequence ? thinned(arrowsOf($sequence, pillars, share), tall) : []
  $: groups = groupsOf(arrows, focus)
  // Of what happened just now no arrow is left out.
  $: first = $step - LATELY
  $: lately = $sequence ? arrowsOf($sequence, pillars, share, Math.max(0, first), $step + 1) : []
  $: turning = $playing && !calm
  $: turn(turning)
  $: void [$playing, $step, $sequence], forget() // before it draws, or the pillar would stay lit
  $: void [width, height, shapes, rivers, groups, lately, $line, $step, hovered, $dict, $palette], turning || draw()

  const nameOf = (goId: number) => labels.get(goId) ?? `g${goId}`
  const numberOf = (goId: number) => labelParts($summary!.goroutines.find((g) => g.id === goId)!)[1] || nameOf(goId)
  // partsOf is the name of a lane and what tells it from others.
  function partsOf(lane: number): [name: string, number: string] {
    const { number } = $sequence!.list[lane]
    return [laneName($sequence!.list[lane], $dict), number && ` ${number}`]
  }
  function forget() {
    tip = null
    hovered = -1
    points = false
  }

  // A pillar only moves when the picture turns, so its shape is made once: a pixel wide, and
  // tall pixels high.
  function shapesOf(seq: Sequence, all: Pillar[], at: Axis, high: number): Path2D[][] {
    return all.map(({ lane }) =>
      STATES.map(({ state }) => {
        const shape = new Path2D()
        for (const [from, to] of piecesOf(seq, lane, state, at, high)) shape.rect(-0.5, from, 1, to - from)
        return shape
      }),
    )
  }

  // And so is what shows how many of those that share a pillar wait, by lane.
  function riversOf(seq: Sequence, all: Pillar[], high: number): Map<number, Path2D[]> {
    const n = Math.ceil(high)
    return new Map(
      all.flatMap(({ lane }) => {
        const crowd = seq.crowds.get(lane)
        const shares = crowd ? riverOf(crowd, axis, 0, count, n) : []
        return crowd ? [[lane, RIVER.map(({ part }) => riverOn(shares, part, 0, 0, WIDE))]] : []
      }),
    )
  }

  // Arrows that look the same are drawn at once.
  interface Group {
    color: 'start' | EdgeCategory
    bright: boolean
    arrows: Arrow[]
  }
  function groupsOf(all: Arrow[], f: Focus | null): Group[] {
    const groups = new Map<string, Group>()
    for (const a of all) {
      const color = a.mark.kind === 'start' ? 'start' : a.mark.category
      const bright = !f || touches(f, a.mark)
      const look = `${color} ${bright}`
      if (!groups.has(look)) groups.set(look, { color, bright, arrows: [] })
      groups.get(look)!.arrows.push(a)
    }
    return [...groups.values()]
  }

  // While it plays, the picture slowly goes around, which shows how deep it is.
  let raf = 0
  let before = 0
  function turn(on: boolean) {
    if (raf) cancelAnimationFrame(raf)
    before = 0
    raf = on ? requestAnimationFrame(frame) : 0
  }
  function frame(now: number) {
    if (!held) camera = drifted(camera, before ? Math.min(100, now - before) : 16)
    before = now
    draw()
    raf = requestAnimationFrame(frame)
  }
  onDestroy(() => turn(false))

  function draw() {
    const [seq, t] = [$sequence, $track]
    if (!seq || !t) return
    const P = $palette
    const ctx = sized(canvas, width, height, P.canvasBg)
    if (!ctx) return
    const S = (scene = sceneOf(pillars.length, { width, height }, camera))
    const { stroke, dot, cross } = penOf(ctx)
    const now = $line / count
    const dotOf = (i: number) => (4 + 5 * S.near(i)) * Math.min(1, Math.max(0.6, tall / 180))
    const bright = (lane: number) => (!focus || focus.bright.has(lane) ? 1 : P.ghost)
    const wideOf = (text: string, font: string) => {
      ctx.font = font
      return ctx.measureText(text).width + 8
    }
    const write = (text: string, x: number, y: number, font: string, color: string, alpha = 1) => {
      const wide = wideOf(text, font)
      ctx.textAlign = 'center'
      ctx.globalAlpha = 0.85 * alpha
      ctx.fillStyle = P.canvasBg
      ctx.fillRect(x - wide / 2, y - 9, wide, 18)
      ctx.globalAlpha = alpha
      ctx.fillStyle = color
      ctx.fillText(text, x, y)
    }
    const disc = (at: number, line: number, fill = 0) => {
      ctx.beginPath()
      ctx.ellipse(...S.middle(at), S.wide, S.flat, 0, 0, Math.PI * 2)
      ctx.globalAlpha = fill
      ctx.fillStyle = P.headerBand
      if (fill) ctx.fill()
      ctx.globalAlpha = line
      ctx.strokeStyle = P.muted
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
    // What is below the disc of now can be seen through it.
    const pillar = (i: number, later: boolean) => {
      const near = S.near(i)
      const [x, top] = S.at(i, 0)
      const cut = S.at(i, now)[1]
      ctx.save()
      ctx.beginPath()
      if (later) ctx.rect(x - WIDE * 1.2, cut, WIDE * 2.4, height)
      else ctx.rect(x - WIDE * 1.2, 0, WIDE * 2.4, cut)
      ctx.clip()
      ctx.translate(x, top)
      const alpha = (later ? LATER : 0.55 + 0.45 * near) * bright(pillars[i].lane)
      const stretch = S.tall / tall
      rivers.get(pillars[i].lane)?.forEach((shape, j) => {
        ctx.save()
        ctx.scale(0.65 + 0.5 * near, stretch)
        ctx.globalAlpha = alpha * RIVER[j].alpha
        ctx.fillStyle = P.state[RIVER[j].state]
        ctx.fill(shape)
        ctx.restore()
      })
      ctx.globalAlpha = alpha
      STATES.forEach(({ state, wide }, j) => {
        const w = wide * (0.65 + 0.5 * near) * (hovered === i ? 1.5 : 1)
        ctx.scale(w, stretch)
        ctx.fillStyle = P.state[state]
        ctx.fill(shapes[i][j])
        ctx.scale(1 / w, 1 / stretch)
      })
      ctx.restore()
    }
    const arrow = (lines: Path2D, heads: Path2D, a: { from: number; to: number; height: number }, wide: number, gap = 2) => {
      const [[ax, ay], [bx, by]] = endsOf(a, S)
      const long = Math.hypot(bx - ax, by - ay) || 1
      const [ux, uy] = [(bx - ax) / long, (by - ay) / long]
      const head = Math.min(6 + wide, long / 2)
      const [x, y] = [bx - ux * gap, by - uy * gap]
      const [ex, ey] = [x - ux * head, y - uy * head]
      lines.moveTo(ax, ay)
      lines.lineTo(ex, ey)
      heads.moveTo(x, y)
      heads.lineTo(ex - uy * head * 0.6, ey + ux * head * 0.6)
      heads.lineTo(ex + uy * head * 0.6, ey - ux * head * 0.6)
      heads.closePath()
    }
    const paint = (lines: Path2D, heads: Path2D, color: string, wide: number, alpha: number, dashed: boolean) => {
      ctx.globalAlpha = alpha
      ctx.strokeStyle = ctx.fillStyle = color
      ctx.lineWidth = wide
      if (dashed) ctx.setLineDash([5, 4])
      ctx.stroke(lines)
      ctx.setLineDash([])
      ctx.fill(heads)
    }
    const mark = seq.marks[$step]
    const strength = strengthOf(arrows.length)
    const between = (of: Group[], alpha: number, some: (step: number) => boolean) => {
      for (const { color, bright, arrows } of of) {
        const [lines, heads] = [new Path2D(), new Path2D()]
        for (const a of arrows) if (some(a.mark.step) && a.mark !== mark) arrow(lines, heads, a, 1.4)
        paint(lines, heads, color === 'start' ? P.muted : P.category[color], 1.4, alpha * (bright ? 1 : P.ghost), color === 'start' && strength === 1) // many dashes in a row look like stripes
      }
    }

    // All arrows are inside the circle: in front of the pillars in the back, and behind the
    // others.
    const order = pillars.map((_, i) => i).sort((a, b) => S.near(a) - S.near(b))
    const [back, front] = [order.filter((i) => S.near(i) < 0.5), order.filter((i) => S.near(i) >= 0.5)]
    const everything = (later: boolean) => {
      for (const i of back) pillar(i, later)
      if (later) between(groups, 0.12 * strength, (k) => k > $step)
      else {
        between(groups, 0.7 * strength, (k) => k < first)
        between(groupsOf(lately, focus), 0.7, () => true)
      }
      for (const i of front) pillar(i, later)
    }
    disc(1, 0.3)
    everything(true)
    disc(now, 0.8, 0.5)
    everything(false)
    disc(0, 0.5)

    // The current event.
    const place = (lane: number | undefined) => pillars.findIndex((p) => p.lane === lane)
    const own = place(seq.goroutine.get(t.steps[$step].event?.goId ?? 0))
    const [from, to] = [place(mark?.from), place(mark?.to)]
    const word = mark ? linkName(seq, mark, $dict) : ''
    const wide = wideOf(word, WORD)
    let spots: { x: number; y: number }[] = [] // where the word can be, the best one first
    const lit = mark && (!focus || touches(focus, mark)) ? 1 : P.ghost
    if (mark && mark.kind !== 'wait' && from >= 0 && to >= 0) {
      const [lines, heads] = [new Path2D(), new Path2D()]
      const a = { from, to, height: share($step) }
      arrow(lines, heads, a, 4, dotOf(to))
      paint(lines, heads, mark.kind === 'start' ? P.ring : P.category[mark.category], mark.kind === 'start' ? 2.4 : 4, lit, mark.kind === 'start')
      const [start, end] = endsOf(a, S)
      spots = [-16, 16].map((beside) => ({ x: (start[0] + end[0]) / 2, y: (start[1] + end[1]) / 2 + beside }))
    }
    for (const [lane, many] of seq.stuck) {
      const i = place(lane)
      const [x, y] = S.at(i, pillars[i].to)
      const alpha = bright(lane) * ($step < count - 1 ? 0.4 : 1)
      cross(P.state.blocked, alpha, x, y + 8)
      if (seq.crowds.has(lane) && $line < count) write(times(many), x + 26, y + 8, SMALL, P.text, alpha)
    }

    // Where everyone is now.
    for (const i of order) {
      const { lane } = pillars[i]
      const [x, y] = S.at(i, now)
      const span = spanAt(seq.spans.get(lane), axis, $line, count)
      const r = dotOf(i)
      if (span && $line >= count && seq.stuck.has(lane)) continue // there is a cross
      if (span) dot(x, y, i === own ? r + 1.5 : r, bright(lane), P.state[span.state], i === own ? P.ring : P.canvasBg, 2)
      else if (i === own) dot(x, y, r, bright(lane), P.canvasBg, P.muted, 2) // it just ended
    }
    for (const i of order) {
      const crowd = seq.crowds.get(pillars[i].lane)
      const [x, y] = S.at(i, now)
      if (crowd) writeCounts(ctx, P, countsAt(crowd, $line, axis, count), x, y + dotOf(i) + 11, bright(pillars[i].lane), LEFT, width)
    }
    for (const { lane, ids } of membersAt(seq, t.steps[$step].event)) {
      const i = place(lane)
      const [x, y] = S.at(i, now)
      const text = ids.map(numberOf).join(' → ')
      write(text, x - dotOf(i) - 6 - wideOf(text, SMALL) / 2, y, SMALL, P.ring, bright(lane))
    }
    if (mark?.kind === 'wait' && own >= 0) {
      const [x, y] = S.at(own, now)
      spots = (x > width * 0.7 ? [-1, 1] : [1, -1]).map((side) => ({ x: x + side * (14 + wide / 2), y }))
    }

    // The names, first of those that matter now and of those in front. The word is where it takes
    // no room from them, if it can.
    const matter = [own, from, to, hovered, place(focus?.lane)]
    const fontOf = (i: number) => `${S.near(i) > 0.5 ? 700 : 600} ${12 + 1.5 * S.near(i)}px ${SANS}`
    const all = [...order]
      .reverse()
      .sort((a, b) => Number(matter.includes(b)) - Number(matter.includes(a)))
      .map((i) => {
        const text = cutText(...partsOf(pillars[i].lane), (s) => wideOf(s, fontOf(i)) <= Math.max(90, width * 0.2))
        const [x, y] = S.at(i, pillars[i].from)
        const wide = wideOf(text, fontOf(i))
        return { place: i, text, x: Math.min(width - wide / 2, Math.max(LEFT + wide / 2, x)), y: y - 20, wide }
      })
    const shown = (first: typeof spots) => {
      const free = apart([...first.map((w) => ({ ...w, wide })), ...all], 17)
      return all.filter((_, i) => free[i + first.length])
    }
    const most = shown([]).length
    const spot = word ? (spots.find((w) => shown([w]).length === most) ?? spots[0]) : undefined
    names = shown(spot ? [spot] : [])
    for (const { place: i, text, x, y } of [...names].reverse()) {
      write(text, x, y, fontOf(i), P.ring, bright(pillars[i].lane) * (pillars[i].from > now ? 0.45 : pillars[i].to < now && i !== own ? 0.65 : 1))
    }
    if (spot) write(word, spot.x, spot.y, WORD, !mark || mark.kind === 'start' ? P.ring : P.categoryText[mark.category], lit)

    // Which way time runs.
    const [top, end] = [S.middle(0)[1], S.middle(1)[1]]
    const at = top + 14 + (end - top - 28) * now
    write($dict.atStart, 28, top, SMALL, P.muted)
    write($dict.atEnd, 28, end, SMALL, P.muted)
    stroke(P.muted, 1.5, 0.35, [28, top + 14], [28, end - 14])
    stroke(P.accent, 2, 1, [28, top + 14], [28, at])
    dot(28, at, 3.5, 1, P.accent)
    ctx.globalAlpha = 1
  }

  const pointOf = (e: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  // under is the pillar or the arrow at a point.
  function under(x: number, y: number): { place: number; arrow: Arrow | null; name: boolean } {
    const name = names.find((n) => Math.abs(n.x - x) <= n.wide / 2 && Math.abs(n.y - y) <= 9)
    if (name) return { place: name.place, arrow: null, name: true }
    if (!scene) return { place: -1, arrow: null, name: false }
    const place = pillarUnder(pillars, scene, x, y)
    const arrow = arrowUnder([...lately, ...arrows], scene, $step, x, y)
    const on = place >= 0 && Math.abs(scene.at(place, 0)[0] - x) <= 4
    return arrow && !on ? { place: -1, arrow, name: false } : { place, arrow: null, name: false }
  }

  function onDown(e: PointerEvent) {
    if (e.button) return
    const [x, y] = pointOf(e)
    held = { x, y, camera, turned: false }
    canvas.setPointerCapture(e.pointerId)
  }

  function onMove(e: PointerEvent) {
    const [x, y] = pointOf(e)
    if (held) {
      const [dx, dy] = [x - held.x, y - held.y]
      if (!held.turned && Math.hypot(dx, dy) < DRAG) return
      if (!held.turned) forget()
      held.turned = true
      camera = dragged(held.camera, dx, dy)
      if (!turning) draw()
      return
    }
    if ($playing) return
    const { place, arrow, name } = under(x, y)
    hovered = place
    points = place >= 0 || !!arrow
    const text = describe(place, arrow, name, y)
    const down = y + 16
    tip = text ? { text, x: Math.min(x + 14, width - 220), y: down > height - 50 ? down - 62 : down } : null
  }

  function onUp(e: PointerEvent) {
    const click = held && !held.turned
    held = null
    if (!click || !$sequence) return
    const { place, arrow } = under(...pointOf(e))
    if (arrow) return traceStore.seek(arrow.mark.step)
    if (place < 0) return
    const { key } = $sequence.list[pillars[place].lane]
    traceStore.select(key === $selected ? '' : key)
  }

  function describe(place: number, arrow: Arrow | null, name: boolean, y: number): string {
    const objectOf = (o: number | undefined) => (o ? ($view!.objects?.[o] ?? null) : null)
    if (arrow) {
      const e = $track!.steps[arrow.mark.step].event!
      return markTooltip(e, arrow.mark, objectOf(e.object), nameOf, $dict)
    }
    if (place < 0) return ''
    const { lane } = pillars[place]
    const label = partsOf(lane).join('')
    const at = (y - scene!.at(place, 0)[1]) / scene!.tall
    const crowd = $sequence!.crowds.get(lane)
    if (crowd && !name) return crowdTooltip(label, countsAt(crowd, at * count, axis), $dict)
    const span = name ? null : spanAt($sequence!.spans.get(lane), axis, at * count)
    return span ? spanTooltip(label, span, objectOf(span.event?.object), lasts($track!, span), $dict) : label
  }

  const stepsOf = stepper()
  function onWheel(e: WheelEvent) {
    if (e.ctrlKey) return
    e.preventDefault()
    const steps = stepsOf(e, Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY, 28)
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

<div class="wrap" bind:this={box} on:wheel|nonpassive={onWheel}>
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <canvas
    bind:this={canvas}
    style="width:{width}px; height:{height}px; cursor:{held?.turned ? 'grabbing' : points ? 'pointer' : 'grab'}"
    aria-label={$dict.ringHow}
    on:pointerdown={onDown}
    on:pointermove={onMove}
    on:pointerup={onUp}
    on:pointercancel={() => (held = null)}
    on:pointerleave={forget}
  ></canvas>
  {#if tip}<div class="tip" style="left:{tip.x}px; top:{tip.y}px">{tip.text}</div>{/if}
</div>

<style>
  .wrap { position: absolute; inset: 0; overflow: hidden; }
  canvas { display: block; touch-action: none; }
  .tip {
    position: absolute; pointer-events: none; white-space: pre; z-index: 10;
    background: var(--panel); color: var(--text); border: 1px solid var(--border);
    border-radius: 4px; padding: 4px 8px; font-size: 12px; line-height: 1.35;
  }
</style>
