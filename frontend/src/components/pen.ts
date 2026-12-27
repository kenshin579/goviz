// What the pictures are drawn with.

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
