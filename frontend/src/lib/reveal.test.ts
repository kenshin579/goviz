import { describe, it, expect } from 'vitest'
import { reveal } from './reveal'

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
