import { describe, it, expect } from 'vitest'
import { bring, reveal } from './reveal'

const line = (top: number) => ({ top, bottom: top + 20 })
// Whether a line can be seen when scrolled to y in a panel 400 high, not under the file's name.
const seen = (y: number, l: { top: number; bottom: number }) => l.top >= y + 40 && l.bottom <= y + 400

describe('reveal', () => {
  it('stays where everything can be seen, or nothing is lit', () => {
    expect(reveal([line(100), line(300)], 0, 0, 400)).toBeNull()
    expect(reveal([], 0, 0, 400)).toBeNull()
  })

  it('goes to where all lines can be seen', () => {
    const lit = [line(700), line(900)]
    const y = reveal(lit, 0, 0, 400)!
    expect(lit.every((l) => seen(y, l))).toBe(true)
  })

  it('moves when only one of them can be seen', () => {
    const lit = [line(100), line(390)]
    const y = reveal(lit, 0, 0, 400)!
    expect(lit.every((l) => seen(y, l))).toBe(true)
  })

  it('goes to the main one when they are too far apart', () => {
    const lit = [line(100), line(2000)]
    expect(seen(reveal(lit, 1, 0, 400)!, lit[1])).toBe(true)
    expect(reveal(lit, 0, 0, 400)).toBeNull() // it can be seen already
  })

  it('takes a line under the name of the file for hidden', () => {
    const y = reveal([line(510)], 0, 500, 400)!
    expect(seen(y, line(510))).toBe(true)
  })

  it('does not scroll above the top, and shows the start of what is too long', () => {
    expect(reveal([line(10)], 0, 200, 400)).toBe(0)
    expect(reveal([{ top: 1000, bottom: 3000 }], 0, 0, 400)).toBe(960)
  })
})

describe('bring', () => {
  const stretch = (top: number, bottom: number) => ({ top, bottom })
  it('stays when all can be seen', () => {
    expect(bring(stretch(100, 300), stretch(100, 150), 100, 200, 1000)).toBeNull()
  })
  it('puts all in the middle, or the main one when they are too far apart', () => {
    expect(bring(stretch(500, 600), stretch(500, 510), 0, 200, 1000)).toBe(450)
    expect(bring(stretch(0, 600), stretch(500, 510), 0, 200, 1000)).toBe(405)
    expect(bring(stretch(0, 600), stretch(100, 110), 0, 200, 1000)).toBeNull()
  })
  it('does not leave the page', () => {
    expect(bring(stretch(0, 50), stretch(0, 50), 300, 200, 1000)).toBe(0)
    expect(bring(stretch(950, 1000), stretch(950, 1000), 300, 200, 1000)).toBe(800)
    expect(bring(stretch(0, 50), stretch(0, 50), 10, 200, 100)).toBe(0)
  })
})
