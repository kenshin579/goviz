import { it, expect } from 'vitest'
import { EXAMPLES } from './examples'

it('has every example that comes with the app', () => {
  const recordings = Object.keys(import.meta.glob('../../../internal/sample/traces/*.trace'))
  expect(recordings.map((path) => path.replace(/^.*\/|\.trace$/g, '')).sort()).toEqual([...EXAMPLES].sort())
})
