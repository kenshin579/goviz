import { describe, it, expect } from 'vitest'
import { stepper } from './wheel'

const pixels = { deltaMode: 0 } as WheelEvent
const lines = { deltaMode: 1 } as WheelEvent

describe('stepper', () => {
  it('keeps what is not a whole step for the next time', () => {
    const steps = stepper()
    expect([10, 10, 10, 60, -5].map((d) => steps(pixels, d, 28))).toEqual([0, 0, 1, 2, 0])
    expect(steps(pixels, -30, 28)).toBe(-1)
  })

  it('takes a line for a step', () => {
    expect(stepper()(lines, 3, 28)).toBe(3)
  })

  it('is one of its own for every picture', () => {
    const [a, b] = [stepper(), stepper()]
    a(pixels, 20, 28)
    expect(b(pixels, 20, 28)).toBe(0)
  })
})
