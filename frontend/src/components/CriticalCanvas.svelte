<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { calm } from '../stores/line'
  import { traceStore } from '../stores/trace'
  import { prefs } from '../stores/prefs'
  import { annotate, logsAt, marksOf, packTasks, stretchAt, stripOf, type Annotations } from '../lib/annotations'
  import { alongAt, axisOf, positionOn, type Axis } from '../lib/axis'
  import {
    arrowsOf, downTo, FOOT, HEAD, holdAt, joined, lasts, layoutCritical, linkUnder, mostOf, partOf, roundTimes, shaftEnd, stateOf, TASK, totalText, towardsWoken, WORDS,
    type Critical, type CriticalLayout,
  } from '../lib/critical'
  import { cutText, duration, labelsOf, type IntervalState } from '../lib/format'
  import { countsAt } from '../lib/crowd'
  import { laneName } from '../lib/lanes'
  import { bring } from '../lib/reveal'
  import { focusOn, linkName, spanAt, touches, type Focus, type Mark, type Sequence, type Span } from '../lib/sequence'
  import { crowdTooltip, logTooltip, markTooltip, spanTooltip, stretchTooltip } from '../lib/tooltip'
  import type { EdgeCategory, Region, Task } from '../lib/types'
  import { stepper } from '../lib/wheel'
  import { penOf, sized } from './pen'

  const { view, summary, track, sequence, critical, position, step, playing, selected } = traceStore
  const { dict, palette, pace } = prefs

  const SANS = 'system-ui, sans-serif'
  const MONO = 'ui-monospace, Menlo, monospace'
  const LATER = 0.45 // alpha of what has not happened yet on the path
  const BESIDE = { running: 0.26, runnable: 0.26, blocked: 0.5 } // and of what is not on it
  const WRITTEN = 0.2 // alpha of tasks and regions
  const TASKS = 4 // rows of tasks at most, they always stay in sight
  const STATES: IntervalState[] = ['blocked', 'runnable', 'running'] // from the bottom to the top

  let box: HTMLDivElement
  let canvas: HTMLCanvasElement
  let width = 0
  let height = 0
  let top = 0 // how far it is scrolled down
  let tip: { text: string; x: number; y: number } | null = null
  let points = false // at something to click
  let dragging = false

  $: labels = labelsOf($summary?.goroutines ?? [])
  $: axis = ($track ? axisOf($track, 'time') : (p) => p) as Axis
  $: focus = $sequence ? focusOn($sequence, $selected) : null
  $: names = width ? namesWidth($critical, $sequence, width, $dict) : 0
  $: tasks = packTasks($view?.tasks ?? [], Math.max(1, Math.min(TASKS, Math.floor(height / 100))))
  $: written = $view && $track && $sequence && $critical && annotate($view, $track, $sequence, $critical)
  $: layout = $critical && $track && layoutCritical($critical, $track.steps.length, { width, height }, names, { tasks: tasks.rows.length, regions: written?.regions ?? new Map() })
  $: bars = $critical && $sequence && layout ? barsOf($critical, $sequence, layout, axis, focus) : []
  $: arrows = $critical && layout ? shapesOf($critical, layout, axis, focus) : []
  $: notes = $critical && layout ? notesOf($critical, layout, axis, focus, $dict) : []
  $: [bands, marks] = $critical && layout && written ? writtenOf($critical, layout, written, focus) : [[], []]
  $: void [layout, bars, arrows, notes, bands, marks, top, $position, $step, focus, $dict, $palette], draw()
  $: follow($step, layout)
  $: void [$playing, $step, $critical], (tip = null)

  // nameOf is what to call a lane, and whoOf one goroutine.
  function nameOf(lane: number): string {
    const { goId, number } = $sequence!.list[lane]
    return goId ? whoOf(goId) : `${laneName($sequence!.list[lane], $dict)} ${number}`
  }
  const whoOf = (goId: number) => labels.get(goId) ?? `g${goId}`

  const measurer = document.createElement('canvas').getContext('2d')
  function measure(text: string, font: string): number {
    if (!measurer) return 0
    measurer.font = font
    return measurer.measureText(text).width
  }
  const NAME = `600 12.5px ${SANS}`
  const TIME = `500 11px ${MONO}`
  const NOTE = `600 11.5px ${SANS}`
  const SMALL = `500 11px ${SANS}`
  const TINY = `500 10.5px ${SANS}`
  function namesWidth(c: Critical | null, seq: Sequence | null, room: number, D: typeof $dict): number {
    const widths = (c?.rows ?? []).map((lane) => {
      const { number } = seq!.list[lane]
      const name = laneName(seq!.list[lane], D)
      const held = c!.held.get(lane)
      return measure(name + (number && ` ${number}`), NAME) + (held === undefined ? 0 : measure(duration(held), TIME) + 14)
    })
    return Math.round(Math.min(Math.max(...widths, 60) + 24, Math.max(110, room * 0.3)))
  }

  // What does not change while it plays is made once: a shape of all bars that look the same,
  // one of all arrows, and the words.
  interface Bars {
    state: IntervalState
    onPath: boolean
    bright: boolean
    shape: Path2D
  }
  function barsOf(c: Critical, seq: Sequence, L: CriticalLayout, along: Axis, f: Focus | null): Bars[] {
    const on = new Map<number, Span[]>(c.rows.map((lane) => [lane, []]))
    for (const h of c.holds) for (const p of h.parts) on.get(h.lane)!.push(p) // there may be too many for push(...)
    return [false, true].flatMap((onPath) =>
      STATES.flatMap((state) =>
        [false, true].map((bright) => {
          const shape = new Path2D()
          const high = state === 'blocked' ? (onPath ? 3.6 : 1.6) : L.bar
          for (const lane of c.rows) {
            if ((!f || f.bright.has(lane)) !== bright) continue
            const spans: Span[] = (onPath ? on : seq.spans).get(lane) ?? []
            const pieces = spans.filter((s) => s.state === state).map((s): [number, number] => [L.x(along(s.from)), L.x(along(s.to))])
            for (const [from, to] of joined(pieces)) shape.rect(from, L.y(lane) - high / 2, to - from, high)
          }
          return { state, onPath, bright, shape }
        }),
      ),
    )
  }

  interface Shape {
    color: 'timer' | 'start' | EdgeCategory
    bright: boolean
    shape: Path2D
  }
  function shapesOf(c: Critical, L: CriticalLayout, along: Axis, f: Focus | null): Shape[] {
    const colorOf = (m: Mark) => (m.from === undefined ? 'timer' : m.kind === 'start' ? 'start' : m.category)
    const all = arrowsOf(c, L, along, (m) => `${colorOf(m)} ${!f || touches(f, m)}`)
    return [...all].map(([look, { lines, heads }]) => {
      const [color, bright] = look.split(' ') as [Shape['color'], string]
      const shape = new Path2D()
      for (const { x, ys } of lines) shape.rect(x - 1.1, ys[0], 2.2, ys[1] - ys[0])
      for (const { x, lane, down } of heads) head(shape, L, x, lane, down)
      return { color, bright: bright === 'true', shape }
    })
  }
  function head(shape: Path2D | CanvasRenderingContext2D, L: CriticalLayout, x: number, lane: number, down: number) {
    const end = L.y(lane) - (down * L.bar) / 2
    const long = Math.min(9, L.row * 0.36)
    shape.moveTo(x, end)
    shape.lineTo(x - down * long * 0.6, end - down * long) // clockwise, like the lines, or there are holes
    shape.lineTo(x + down * long * 0.6, end - down * long)
    shape.closePath()
  }

  // The words are what a hold mostly went by with, above it, and what an arrow went through,
  // beside it: between two rows and where no other words are.
  interface Note {
    text: string
    x: number
    y: number
    align: CanvasTextAlign
    link: Mark | null
    from: number
    bright: boolean
  }
  function notesOf(c: Critical, L: CriticalLayout, along: Axis, f: Focus | null, D: typeof $dict): Note[] {
    if (L.row < WORDS) return []
    const notes: Note[] = []
    let before = 0 // room beside the words of the hold before
    c.holds.forEach((h, i) => {
      const x = L.x(along(h.from))
      const room = L.x(along(h.to)) - x
      let free = room / 2
      if (room > 24) {
        const { why, ns } = mostOf(h, $track!)
        const text = [`${D.whys[why]} ${duration(ns)}`, duration(ns)].find((s) => measure(s, NOTE) + 12 <= room) // beside an arrowhead at either end
        if (text) notes.push({ text, x: x + room / 2, y: L.y(h.lane) - L.bar / 2 - 8, align: 'center', link: null, from: h.from, bright: !f || f.bright.has(h.lane) })
        if (text) free -= measure(text, NOTE) / 2
      }
      const { link } = h
      if (i && link && link.from !== undefined && Math.max(free, before) > 24) {
        const text = linkName($sequence!, link, D)
        const wide = measure(text, NOTE) + 12
        const side = !text ? 0 : free >= wide ? 1 : before >= wide ? -1 : 0
        const y = downTo(L, c.holds[i - 1].lane, h.lane) > 0 ? L.y(h.lane) - L.row / 2 : L.end(h.lane)
        if (side) notes.push({ text, x: x + side * 7, y, align: side > 0 ? 'left' : 'right', link, from: h.from, bright: !f || touches(f, link) })
      }
      before = free
    })
    return notes
  }

  // What the program wrote into its trace: tasks above the rows, regions below the bar of
  // their goroutine, and a mark on it for logs.
  interface Band {
    y: number
    high: number
    bright: boolean
    task: boolean
    fill: Path2D
    edges: Path2D
    names: { text: string; x: number }[]
  }
  interface Marks {
    bright: boolean
    shape: Path2D
  }
  const xAt = (time: number) => layout!.x(alongAt($track!, time))
  function bandOf(row: (Task | Region)[], y: number, high: number, bright: boolean, task: boolean): Band {
    const { pieces, begins, named } = stripOf(row, xAt)
    const [fill, edges] = [new Path2D(), new Path2D()]
    for (const [from, to] of pieces) fill.rect(from, y, to - from, high)
    for (const x of begins) edges.rect(x, y, 1.5, high)
    const names = high < 10 ? [] : named.map(({ item, x, room }) => ({ text: cutText(item.name, '', (s) => measure(s, TINY) <= room - 9), x: x + 5 }))
    return { y, high, bright, task, fill, edges, names }
  }
  function writtenOf(c: Critical, L: CriticalLayout, all: Annotations, f: Focus | null): [Band[], Marks[]] {
    const bands = tasks.rows.map((row, i) => bandOf(row, 5 + i * TASK, TASK - 3, true, true))
    const size = Math.min(3.6, L.bar * 0.28) // of the mark of a log
    const [bright, faint]: Marks[] = [true, false].map((b) => ({ bright: b, shape: new Path2D() }))
    for (const lane of c.rows) {
      const lit = !f || f.bright.has(lane)
      all.regions.get(lane)?.forEach((row, i) => bands.push(bandOf(row, regionTop(L, lane, i), L.region - 1.5, lit, false)))
      const y = L.y(lane) - L.bar / 2
      for (const x of marksOf(all.logs.get(lane) ?? [], xAt)) {
        const { shape } = lit ? bright : faint
        shape.moveTo(x, y - size)
        for (const [dx, dy] of [[size, 0], [0, size], [-size, 0]]) shape.lineTo(x + dx, y + dy)
        shape.closePath()
      }
    }
    return [bands, [faint, bright]]
  }
  const regionTop = (L: CriticalLayout, lane: number, row: number) => L.y(lane) + L.bar / 2 + 3 + row * L.region

  // follow scrolls to the goroutines of the current step, when they do not all fit.
  async function follow(k: number, L: typeof layout) {
    const [seq, c] = [$sequence, $critical]
    const own = seq?.goroutine.get($track?.steps[k]?.event?.goId ?? $view?.goroutines[0]?.id ?? 0)
    if (!seq || !c || !L || own === undefined || L.height <= height || dragging) return
    const mark = seq.marks[k]
    const ends = [own, mark?.from, mark?.to].flatMap((lane) => (lane === undefined || seq.list[lane].kind ? [] : L.y(lane)))
    const around = (ys: number[]) => ({ top: Math.min(...ys) - L.row - L.head, bottom: Math.max(...ys) + L.row - L.head })
    await tick() // the picture may be higher now
    // What is behind the names of the times and above the rows can not be seen.
    const to = box && bring(around(ends), around([L.y(own)]), box.scrollTop, height - L.head - FOOT, L.height - L.head - FOOT)
    if (typeof to === 'number') box.scrollTo({ top: to, behavior: calm || ($playing && $pace === 'time') ? 'auto' : 'smooth' })
  }

  function draw() {
    const [c, seq, t, L] = [$critical, $sequence, $track, layout]
    if (!c || !seq || !t || !L) return
    const P = $palette
    const ctx = sized(canvas, width, height, P.canvasBg)
    if (!ctx) return
    ctx.translate(0, -top)
    const { stroke, dot, cross } = penOf(ctx)
    const xOf = (p: number) => L.x(axis(p))
    const last = L.x(t.steps.length)
    const now = xOf($position)
    const foot = Math.min(L.bottom + 4, top + height - FOOT)
    const holding = holdAt(c, $position)
    const hold = c.holds[holding]
    const bright = (lane: number) => (!focus || focus.bright.has(lane) ? 1 : P.ghost)
    const write = (text: string, x: number, y: number, font: string, color: string, alpha = 1, align: CanvasTextAlign = 'center') => {
      ctx.font = font
      ctx.textAlign = align
      ctx.globalAlpha = alpha
      ctx.fillStyle = color
      ctx.fillText(text, x, y)
    }

    // The row of who it is up to now, and round times.
    if (hold) {
      ctx.globalAlpha = 0.07
      ctx.fillStyle = P.ring
      ctx.fillRect(0, L.y(hold.lane) - L.row / 2, width, L.end(hold.lane) - L.y(hold.lane) + L.row / 2)
    }
    const span = t.end - t.steps[0].time
    const times = roundTimes(span, (last - names) / 90).map((v) => ({ ...v, x: L.x(span ? (v.ns / span) * t.steps.length : 0) }))
    for (const { x } of times) stroke(P.muted, 1, 0.18, [x, L.top - 2], [x, foot])
    if (L.split !== null) stroke(P.muted, 1, 0.25, [names, L.split], [width, L.split])

    const paint = (b: Band) => {
      const alpha = b.bright ? 1 : P.ghost
      ctx.fillStyle = P.muted
      ctx.globalAlpha = alpha * WRITTEN
      ctx.fill(b.fill)
      ctx.globalAlpha = alpha
      ctx.fill(b.edges)
      for (const { text, x } of b.names) write(text, x, b.y + b.high / 2 + 0.5, TINY, P.text, alpha, 'left')
    }
    for (const b of bands) if (!b.task) paint(b)

    // Everything, and then the path, faint where it has not been yet.
    const fill = (b: Bars, alpha: number) => {
      ctx.globalAlpha = alpha * (b.bright ? 1 : b.onPath ? 0.4 : P.ghost)
      ctx.fillStyle = P.state[b.state]
      ctx.fill(b.shape)
    }
    const within = (from: number, to: number, paint: () => void) => {
      if (to <= from) return
      ctx.save()
      ctx.beginPath()
      ctx.rect(from, top, to - from, height)
      ctx.clip()
      paint()
      ctx.restore()
    }
    for (const b of bars) if (!b.onPath) fill(b, BESIDE[b.state])
    const colorOf = (color: Shape['color']) => (color === 'timer' ? P.muted : color === 'start' ? P.ring : P.category[color])
    const path = (alpha: number) => {
      for (const { color, bright, shape } of arrows) {
        ctx.globalAlpha = alpha * L.strong * (bright ? 1 : P.ghost)
        ctx.fillStyle = colorOf(color)
        ctx.fill(shape)
      }
      for (const b of bars) if (b.onPath) fill(b, alpha)
    }
    within(0, now, () => path(1))
    within(now, width, () => path(LATER))
    for (const { text, x, y, align, link, from, bright } of notes) {
      const color = !link ? P.text : link.kind === 'start' ? P.ring : P.categoryText[link.category]
      write(text, x, y, NOTE, color, (from <= $step ? 1 : link ? LATER : 0.65) * (bright ? 1 : P.ghost), align)
    }

    for (const { bright, shape } of marks) {
      ctx.globalAlpha = bright ? 1 : P.ghost
      ctx.fillStyle = P.text
      ctx.strokeStyle = P.canvasBg
      ctx.lineWidth = L.region < 10 ? 1 : 2
      ctx.stroke(shape)
      ctx.fill(shape)
    }

    for (const lane of seq.stuck.keys()) cross(P.state.blocked, bright(lane) * ($step < t.steps.length - 1 ? 0.45 : 1), last + 10, L.y(lane))
    const goal = c.holds[c.holds.length - 1]
    if (goal) dot(xOf(goal.to), L.y(goal.lane), Math.min(5.5, L.row / 3), 1, P.ring, P.canvasBg, 1.8)

    // The current event, also when it is not on the path.
    const mark = seq.marks[$step]
    const own = seq.goroutine.get(t.steps[$step].event?.goId ?? 0)
    const at = xOf($step)
    if (mark && mark.kind !== 'wait') {
      const m = towardsWoken(mark)
      if (m.from !== undefined && m.to !== undefined) {
        const down = downTo(L, m.from, m.to)
        const color = colorOf(m.kind === 'start' ? 'start' : m.category)
        const alpha = !focus || touches(focus, m) ? 1 : P.ghost
        if (m.from !== m.to) stroke(color, c.holds[holdAt(c, $step)]?.from === $step ? 3.4 : 1.6, alpha, [at, L.y(m.from)], [at, shaftEnd(L, m.to, down)])
        ctx.globalAlpha = alpha
        ctx.fillStyle = color
        ctx.beginPath()
        head(ctx, L, at, m.to, down)
        ctx.fill()
      }
    }
    stroke(P.accent, 1.5, 1, [now, L.top - 4], [now, foot])
    if (own !== undefined) dot(at, L.y(own), Math.min(4.5, L.row / 3.4), 1, P.canvasBg, P.accent, 2)

    // What stays when it scrolls.
    ctx.globalAlpha = 1
    ctx.fillStyle = P.canvasBg
    if (L.height > height) {
      ctx.fillRect(0, top, width, L.head)
      ctx.fillRect(0, foot, width, top + height - foot)
    }
    for (const { x, text } of times) write(text, x, foot + 11, SMALL, P.muted)
    if (hold) {
      const text = $dict.upTo(whoOf(hold.goId), $dict.whys[partOf(hold, $position).why])
      const half = measure(text, NAME) / 2 + 8
      write(text, Math.max(half, Math.min(width - half, now)), Math.max(L.top, top + L.head) - HEAD / 2, NAME, P.ring)
    }
    if (tasks.rows.length) {
      const last = tasks.rows.length * TASK + 5
      ctx.save()
      ctx.translate(0, top + L.top - L.head)
      for (const b of bands) if (b.task) paint(b)
      stroke(P.accent, 1.5, 1, [now, 2], [now, last])
      const more = tasks.left ? `+${tasks.left.toLocaleString('en-US')}` : ''
      const room = names - 20 - (more && measure(more, TIME) + 10)
      write(cutText($dict.annotations.task, '', (s) => measure(s, SMALL) <= room), 10, 5 + TASK / 2, SMALL, P.muted, 1, 'left')
      if (more) write(more, names - 10, 5 + TASK / 2, TIME, P.muted, 1, 'right')
      ctx.restore()
    }

    within(0, names, () => {
      ctx.beginPath()
      ctx.rect(0, Math.max(L.top - 4, top + L.head), names, foot - Math.max(L.top - 4, top + L.head))
      ctx.clip()
      for (const lane of c.rows) {
        const y = L.y(lane)
        if (L.end(lane) < top || y > top + height + L.row) continue
        const held = c.held.get(lane)
        const time = held === undefined ? '' : duration(held)
        const { number } = seq.list[lane]
        const name = laneName(seq.list[lane], $dict)
        const room = names - 20 - (time && measure(time, TIME) + 10)
        write(cutText(name, number && ` ${number}`, (s) => measure(s, NAME) <= room), 10, y, NAME, hold?.lane === lane ? P.ring : time ? P.text : P.muted, bright(lane), 'left')
        if (time) write(time, names - 10, y, TIME, P.muted, bright(lane), 'right')
      }
      if (L.split !== null) write($dict.offPath(c.rows.length - c.onPath), 10, L.split, SMALL, P.muted, 1, 'left')
    })
    ctx.globalAlpha = 1
  }

  const pointOf = (e: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top + top]
  }
  const scrub = (x: number) => $track && layout && traceStore.seek(positionOn($track, 'time', layout.along(x)))

  function onDown(e: PointerEvent) {
    if (!$critical || !$sequence || !layout || e.button) return
    const [x, y] = pointOf(e)
    if (x < names) {
      const key = y < top + layout.top ? '' : $sequence.list[layout.laneAt(y)]?.key
      return key && traceStore.select(key === $selected ? '' : key)
    }
    const link = y < top + layout.top ? -1 : linkUnder($critical, layout, axis, x, y)
    if (link >= 0) return traceStore.seek($critical.holds[link].from)
    dragging = true
    canvas.setPointerCapture(e.pointerId)
    scrub(x)
  }

  function onMove(e: PointerEvent) {
    if (!layout) return
    const [x, y] = pointOf(e)
    if (dragging) return scrub(x)
    if ($playing) return
    const text = describe(x, y)
    points = y >= top + layout.top && (x < names ? !!text : linkUnder($critical!, layout, axis, x, y) >= 0)
    const down = y - top + 16
    tip = text ? { text, x: Math.min(x + 14, width - 220), y: down > height - 60 ? down - 78 : down } : null
  }

  // timeUnder is the time at a place, and how long a pixel is.
  function timeUnder(x: number): [number, number] {
    const [start, span] = [$track!.steps[0].time, $track!.end - $track!.steps[0].time]
    const pixel = span / (layout!.x($track!.steps.length) - names)
    return [start + (x - names) * pixel, pixel]
  }

  function describeTask(x: number, y: number): string {
    const row = tasks.rows[Math.floor((y - 5) / TASK)]
    if (!row) return ''
    if (x < names) return tasks.left ? $dict.moreTasks(tasks.left) : ''
    const task = stretchAt(row, timeUnder(x)[0], timeUnder(x)[1] * 2)
    return task ? stretchTooltip(task.name, task.end - task.start, $dict.annotations.task) : ''
  }

  function describe(x: number, y: number): string {
    const [c, seq, L] = [$critical!, $sequence!, layout!]
    if (y < top + L.top) return describeTask(x, y - top - L.top + L.head)
    if (y > top + height - FOOT) return ''
    const objectOf = (o: number | undefined) => (o ? ($view!.objects?.[o] ?? null) : null)
    const lane = L.laneAt(y)
    if (x < names) {
      if (lane < 0 || !c.held.has(lane)) return lane < 0 ? '' : nameOf(lane)
      const some = seq.crowds.has(lane) ? $dict.passes(c.passed.get(lane)!) : $dict.onPath
      return `${nameOf(lane)}\n${some} · ${duration(c.held.get(lane)!)}`
    }
    const { link, from } = c.holds[linkUnder(c, L, axis, x, y)] ?? {}
    if (link && from) {
      const e = $track!.steps[from].event!
      return markTooltip(e, link, objectOf(e.object), whoOf, $dict)
    }
    const along = L.along(x)
    const [time, slack] = timeUnder(x)
    const logs = logsAt(written?.logs.get(lane) ?? [], time, slack * 5)
    if (logs.length && Math.abs(y - L.y(lane) + L.bar / 2) < 6) return logTooltip(logs)
    const region = stretchAt(written?.regions.get(lane)?.[Math.floor((y - regionTop(L, lane, 0)) / L.region)] ?? [], time, slack * 2)
    if (region) {
      const task = $view!.tasks?.find((t) => t.id === region.task)?.name
      return stretchTooltip(region.name, region.end - region.start, $dict.annotations.region, task && `${$dict.annotations.task} ${task}`)
    }
    const at = positionOn($track!, 'time', along)
    const hold = c.holds[holdAt(c, at)]
    const crowd = seq.crowds.get(lane)
    if (crowd && hold?.lane !== lane) return crowdTooltip(nameOf(lane), countsAt(crowd, along, axis), $dict)
    const s = lane < 0 ? null : spanAt(crowd ? seq.of.get(hold.goId) : seq.spans.get(lane), axis, along)
    if (!s) return ''
    const text = spanTooltip(crowd ? whoOf(hold.goId) : nameOf(lane), s, objectOf(s.event?.object), lasts($track!, s), $dict)
    if (hold?.lane !== lane) return text
    const { state, why } = partOf(hold, at)
    return `${text}\n${$dict.onPath}` + (state === 'blocked' ? ` · ${$dict.whys[why]}` : '')
  }

  // Scrolling goes from step to step. A picture that is higher than the window scrolls down
  // and up as usual, and then only sideways goes along the steps.
  const stepsOf = stepper()
  function onWheel(e: WheelEvent) {
    if (!layout || e.ctrlKey) return
    const sideways = Math.abs(e.deltaX) >= Math.abs(e.deltaY)
    if (!sideways && layout.height > height) return
    e.preventDefault()
    const steps = stepsOf(e, sideways ? e.deltaX : e.deltaY, 28)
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
  {#if $critical}
    <div class="sum">
      {#if $critical.holds.length}
        <b>{totalText($critical, whoOf($critical.holds[$critical.holds.length - 1].goId), $dict)}</b>
        {#each $critical.shares as { why, ns }, i}
          <span style="border-left-color:{$palette.state[stateOf(why)]}" title={why === 'outside' ? $dict.outsideHow : undefined}>{i ? '+ ' : ''}{$dict.whys[why]} {duration(ns)}</span>
        {/each}
        {#if $critical.ending === 'last'}<p>{$dict.lastNote}</p>{/if}
      {:else}
        <b>{$dict.noPath}</b>
      {/if}
    </div>
  {/if}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <div class="box" bind:this={box} on:scroll={() => (top = box.scrollTop)} on:wheel|nonpassive={onWheel}>
    <div style="height:{layout?.height ?? 0}px">
      <canvas
        bind:this={canvas}
        style="width:{width}px; height:{height}px; cursor:{points && !dragging ? 'pointer' : 'default'}"
        aria-label={$dict.criticalHow}
        on:pointerdown={onDown}
        on:pointermove={onMove}
        on:pointerup={() => (dragging = false)}
        on:pointercancel={() => (dragging = false)}
        on:pointerleave={() => (tip = null)}
      ></canvas>
    </div>
  </div>
  {#if tip}<div class="tip" style="left:{tip.x}px; top:{tip.y + box.offsetTop}px">{tip.text}</div>{/if}
</div>

<style>
  .wrap { position: absolute; inset: 0; display: flex; flex-direction: column; }
  .sum { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 8px 14px; border-bottom: 1px solid var(--border); font-size: 12.5px; color: var(--text); }
  .sum b { font-size: 13.5px; font-weight: 600; color: var(--strong); }
  .sum span { padding: 2px 9px; border-left: 3px solid; border-radius: 4px; background: var(--panel); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .sum p { margin: 0; flex-basis: 100%; font-size: 12px; color: var(--muted); word-break: keep-all; }
  .box { flex: 1; min-height: 0; width: 100%; overflow-x: hidden; overflow-y: auto; }
  canvas { position: sticky; top: 0; display: block; touch-action: pan-y; }
  .tip {
    position: absolute; pointer-events: none; white-space: pre-wrap; overflow-wrap: anywhere; max-width: 420px; z-index: 10;
    background: var(--panel); color: var(--text); border: 1px solid var(--border);
    border-radius: 4px; padding: 4px 8px; font-size: 12px; line-height: 1.35;
  }
</style>
