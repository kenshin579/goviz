// What scrolling over a picture does.

// stepper turns scrolling into steps of size pixels. What is left of one is kept until the
// next time.
export function stepper(): (e: WheelEvent, delta: number, size: number) => number {
  let left = 0
  return (e, delta, size) => {
    left += e.deltaMode === 1 ? delta * size : delta
    const steps = Math.trunc(left / size)
    left -= steps * size
    return steps
  }
}
