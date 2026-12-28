// What the pictures are drawn with.

import { IN_ORDER, type Counts, type Shares } from '../lib/crowd'
import type { Palette } from '../lib/palette'

export interface Pen {
  stroke(color: string, width: number, alpha: number, ...points: [x: number, y: number][]): void
  dot(x: number, y: number, radius: number, alpha: number, fill: string, ring?: string, width?: number): void
  cross(color: string, alpha: number, x: number, y: number): void
}

// sized makes a canvas as sharp as the screen and clears it.
export function sized(canvas: HTMLCanvasElement | undefined, width: number, height: number, background: string): CanvasRenderingContext2D | null {
  const ctx = canvas?.getContext('2d')
  if (!ctx || !width || !height) return null
  const dpr = window.devicePixelRatio || 1
  const [w, h] = [Math.round(width * dpr), Math.round(height * dpr)]
  if (canvas!.width !== w || canvas!.height !== h) [canvas!.width, canvas!.height] = [w, h]
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  ctx.textBaseline = 'middle'
  return ctx
}

export function penOf(ctx: CanvasRenderingContext2D): Pen {
  const stroke: Pen['stroke'] = (color, width, alpha, ...points) => {
    ctx.globalAlpha = alpha
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.stroke()
  }
  return {
    stroke,
    dot(x, y, radius, alpha, fill, ring, width = 0) {
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
      if (!ring) return
      ctx.strokeStyle = ring
      ctx.lineWidth = width
      ctx.stroke()
    },
    // For who never woke.
    cross(color, alpha, x, y) {
      for (const d of [-5, 5]) stroke(color, 2.4, alpha, [x - d, y - 5], [x + d, y + 5])
    },
  }
}

// RIVER is what a crowd that waits looks like: all of it, and in front those that wait for a
// processor.
export const RIVER = [{ part: 1, state: 'blocked', alpha: 0.2 }, { part: 0, state: 'runnable', alpha: 0.4 }] as const

// riverOn is the shape of a crowd that has its middle at x, a pixel high for each of its shares.
// The more of it wait, the wider.
export function riverOn(shares: Shares[], part: 0 | 1, x: number, top: number, half: number): Path2D {
  const shape = new Path2D()
  shape.moveTo(x, top)
  shares.forEach((s, i) => shape.lineTo(x + s[part] * half, top + i + 0.5))
  shape.lineTo(x, top + shares.length)
  for (let i = shares.length - 1; i >= 0; i--) shape.lineTo(x - shares[i][part] * half, top + i + 0.5)
  return shape
}

// writeCounts writes how many of a crowd are in which state, with the middle at x if that is
// between from and to.
export function writeCounts(ctx: CanvasRenderingContext2D, P: Palette, counts: Counts, x: number, y: number, alpha: number, from: number, to: number) {
  ctx.font = '600 11px ui-monospace, Menlo, monospace'
  ctx.textAlign = 'left'
  const parts = IN_ORDER.filter((s) => counts[s]).map((state) => ({ state, text: counts[state].toLocaleString('en-US') }))
  if (!parts.length) return
  const wide = parts.reduce((n, p) => n + 16 + ctx.measureText(p.text).width, -7)
  let at = Math.min(to - wide - 6, Math.max(from + 6, x - wide / 2))
  ctx.globalAlpha = 0.9 * alpha
  ctx.fillStyle = P.canvasBg
  ctx.fillRect(at - 5, y - 8, wide + 10, 16)
  ctx.globalAlpha = alpha
  for (const { state, text } of parts) {
    ctx.fillStyle = P.state[state]
    ctx.fillRect(at, y - 3, 6, 6)
    ctx.fillStyle = P.text
    ctx.fillText(text, at + 9, y + 0.5)
    at += 16 + ctx.measureText(text).width
  }
}
