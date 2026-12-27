// Coachmark-tour geometry, ported from the design mockup's measure() logic.
// Pure: GuideTour.svelte feeds it getBoundingClientRect + viewport numbers.

export const TOUR_TARGETS = ['timeline', 'graph', 'code', 'transport'] as const
export const POP_W = 330
export const POP_H = 210
const SPOT_PAD = 4
const GAP = 14
const MARGIN = 12

export interface TargetRect {
  left: number
  top: number
  width: number
  height: number
  bottom: number
}

export interface TourPlacement {
  spot: { x: number; y: number; w: number; h: number }
  pop: { x: number; y: number }
}

// placeTour puts the spotlight around the target and the popover below it, above it when
// there is no room, then to its left, and in the end over it.
export function placeTour(r: TargetRect, vw: number, vh: number): TourPlacement {
  const spot = { x: r.left - SPOT_PAD, y: r.top - SPOT_PAD, w: r.width + SPOT_PAD * 2, h: r.height + SPOT_PAD * 2 }
  let px = Math.min(Math.max(r.left + 24, MARGIN), vw - POP_W - 24)
  let py = r.bottom + GAP
  if (py + POP_H > vh) {
    py = r.top - POP_H - GAP
    if (py < MARGIN) {
      py = Math.min(Math.max(MARGIN, r.top + GAP), vh - POP_H)
      const beside = r.left - POP_W - GAP
      if (beside >= MARGIN) px = beside
    }
  }
  return { spot, pop: { x: px, y: py } }
}
