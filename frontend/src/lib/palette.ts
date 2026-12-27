// Theme/colorblind-aware color palette for both canvases, the legend, and the
// empty-state preview cards. Pure: components subscribe to a derived store that
// calls makePalette (stores/prefs.ts).
import type { IntervalState } from './format'
import type { EdgeCategory } from './types'
import type { Theme } from './prefs'

// TINT is the alpha of a band of the metro map. Lines have to be seen on it.
export const TINT = 0.14

export interface Palette {
  state: Record<IntervalState, string>
  category: Record<EdgeCategory, string>
  categoryText: Record<EdgeCategory, string> // the same as readable text
  lines: string[] // of goroutines on the metro map, see lineColor.ts. Any two can be told apart, also by the color-blind
  dim: string // node not alive / inactive edge
  ring: string // selection ring / super-node outline
  ghost: number // focus-mode alpha for non-chain elements
  accent: string // playhead / primary buttons
  canvasBg: string
  text: string // lane & node labels
  muted: string // less important text and thin lines
  headerBand: string // timeline group-header background
}

export function makePalette(theme: Theme, colorblind: boolean): Palette {
  const light = theme === 'light'
  return {
    state: colorblind
      ? { running: '#0072b2', runnable: '#9aa3b2', blocked: '#d55e00' }
      : { running: '#4caf50', runnable: '#9aa3b2', blocked: '#c25450' },
    category: { channel: '#5b8def', mutex: '#e0a030', other: '#a78bdb' },
    categoryText: light
      ? { channel: '#3464cc', mutex: '#96610a', other: '#7252b8' }
      : { channel: '#5b8def', mutex: '#e0a030', other: '#a78bdb' },
    lines: light
      ? ['#0e5e8a', '#852b09', '#028f75', '#541fb4', '#cc47b9', '#99741b']
      : ['#2071f3', '#ff8516', '#02e6aa', '#c7a3fc', '#ca3194', '#757313'],
    dim: light ? '#d4d8e0' : '#2a2e38',
    ring: light ? '#12161f' : '#ffffff',
    ghost: 0.15,
    accent: light ? '#3e6fd9' : '#5b8def',
    canvasBg: light ? '#f5f6f8' : '#0f1117',
    text: light ? '#333a4a' : '#cdd3df',
    muted: light ? '#5f6675' : '#8a93a3',
    headerBand: light ? '#e3e6ec' : '#1b2130',
  }
}
