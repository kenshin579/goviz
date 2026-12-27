// Stretch is a piece of a scrolled page, from its top to its bottom.
export interface Stretch {
  top: number
  bottom: number
}

const TOP = 40 // the name of the file stays there
const BOTTOM = 16

// reveal says where to scroll to so that the lit lines can be seen, or null to stay. main
// is the one that matters most when they do not all fit.
export function reveal(lit: Stretch[], main: number, scrollTop: number, height: number): number | null {
  if (!lit.length) return null
  const all = { top: Math.min(...lit.map((l) => l.top)), bottom: Math.max(...lit.map((l) => l.bottom)) }
  const room = height - TOP - BOTTOM
  const want = all.bottom - all.top <= room ? all : lit[main]
  if (want.top >= scrollTop + TOP && want.bottom <= scrollTop + height - BOTTOM) return null
  return Math.max(0, want.top - TOP - Math.max(0, room - (want.bottom - want.top)) / 2)
}
