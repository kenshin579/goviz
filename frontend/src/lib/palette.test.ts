import { describe, it, expect } from 'vitest'
import { makePalette, TINT } from './palette'

describe('makePalette', () => {
  it('standard dark palette matches the current app colors', () => {
    const p = makePalette('dark', false)
    expect(p.state).toEqual({ running: '#4caf50', runnable: '#9aa3b2', blocked: '#c25450' })
    expect(p.category).toEqual({ channel: '#5b8def', mutex: '#e0a030', other: '#a78bdb' })
    expect(p.dim).toBe('#2a2e38')
    expect(p.ring).toBe('#ffffff')
    expect(p.accent).toBe('#5b8def')
    expect(p.canvasBg).toBe('#0f1117')
    expect(p.ghost).toBe(0.15)
  })
  it('colorblind palette swaps running/blocked to blue/orange', () => {
    const p = makePalette('dark', true)
    expect(p.state.running).toBe('#0072b2')
    expect(p.state.blocked).toBe('#d55e00')
    expect(p.state.runnable).toBe('#9aa3b2')
  })
  it('light theme swaps dim/ring/background/text', () => {
    const p = makePalette('light', false)
    expect(p.dim).toBe('#d4d8e0')
    expect(p.ring).toBe('#12161f')
    expect(p.canvasBg).toBe('#f5f6f8')
    expect(p.text).toBe('#333a4a')
    expect(p.accent).toBe('#3e6fd9')
  })
  describe('contrast', () => {
    const light = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
    const both = (['dark', 'light'] as const).flatMap((theme) => [false, true].map((cb) => makePalette(theme, cb)))
    it('makes text readable for every category', () => {
      for (const p of both) for (const color of [...Object.values(p.categoryText), p.muted]) expect(contrast(color, p.canvasBg)).toBeGreaterThan(4.5)
    })
    it('makes every line of the metro map visible on every band', () => {
      const mix = (over: string, under: string) =>
        '#' + [1, 3, 5].map((i) => Math.round(TINT * parseInt(over.slice(i, i + 2), 16) + (1 - TINT) * parseInt(under.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('')
      for (const p of both) {
        const bands = [...Object.values(p.state), ...Object.values(p.category)].map((color) => mix(color, p.canvasBg))
        for (const color of [...p.lines, p.ring, p.muted]) for (const band of [p.canvasBg, ...bands]) expect(contrast(color, band)).toBeGreaterThanOrEqual(2.95)
      }
    })
  })
})
