import { describe, it, expect } from 'vitest'
import { chips, codeModel, marksAt, nextStep, shortNames, waitingAt, type Row } from './code'
import { makeTrack } from './steps'
import { goroutine, handoff, MAIN_GO } from './testTrace'
import type { TraceSummary } from './types'

const model = (sum: TraceSummary) => codeModel(sum, makeTrack(sum))
const show = (rows: Row[]) => rows.map((r) => (r.kind === 'line' ? r.no : r.kind === 'file' ? r.name : `fold ${r.funcs} ${r.lines}`))
const line = (rows: Row[], no: number) => rows.find((r) => r.kind === 'line' && r.no === no) as Extract<Row, { kind: 'line' }>

describe('codeModel rows', () => {
  it('shows all functions of a short file', () => {
    const rows = model(handoff()).rows(new Set())
    expect(show(rows)).toEqual(['main.go', 1, 2, 3, ...Array.from({ length: 15 }, (_, i) => i + 4)])
  })

  it('folds what comes before the first function when it is long', () => {
    const sum = handoff()
    sum.files![0].text = MAIN_GO.replace('import "fmt"', 'import (\n\t"fmt"\n)')
    sum.sites!.forEach((s) => (s.line += 2))
    expect(show(model(sum).rows(new Set())).slice(0, 4)).toEqual(['main.go', 'fold 0 5', 6, 7])
  })

  // main.go with more functions after it, so that it is a long one.
  const long = () => {
    const sum = handoff()
    sum.files![0].text += '\n' + Array.from({ length: 20 }, (_, i) => `func f${i}() {\n\tprintln()\n}\n`).join('\n')
    return sum
  }

  it('folds functions without events in a long file', () => {
    const rows = model(long()).rows(new Set())
    expect(show(rows)).toEqual(['main.go', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 'fold 21 83'])
  })

  it('unfolds what is open, with nothing twice or missing', () => {
    const m = model(long())
    const fold = m.rows(new Set()).find((r) => r.kind === 'fold')!
    const numbers = m.rows(new Set([fold.key])).flatMap((r) => (r.kind === 'line' ? [r.no] : []))
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
    expect(new Set(numbers).size).toBe(numbers.length)
    expect(numbers[numbers.length - 1]).toBe(98)
    const keys = m.rows(new Set([fold.key])).map((r) => r.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('knows which steps are about a line', () => {
    const rows = model(handoff()).rows(new Set())
    expect(line(rows, 8).steps).toEqual([2]) // go send(ch)
    expect(line(rows, 9).steps).toEqual([3, 5, 7]) // waits, is woken, goes on
    expect(line(rows, 13).steps).toEqual([5]) // ch <- 1
    expect(line(rows, 7).steps).toEqual([])
  })

  it('counts a step once for a line it is about twice', () => {
    const sum = handoff()
    sum.sites![3].line = 9
    expect(line(model(sum).rows(new Set()), 9).steps).toEqual([3, 5, 7])
  })

  it('has line numbers and functions when the source is missing', () => {
    const sum = handoff()
    sum.files = [{ path: '/app/main.go', text: '', missing: true }]
    sum.sites![3].func = 'example.com/app.(*Pool[go.shape.int]).send.func1'
    const rows = model(sum).rows(new Set())
    expect(rows[0]).toMatchObject({ kind: 'file', missing: true })
    expect(rows.slice(1).map((r) => r.kind === 'line' && [r.no, r.tokens[0].text])).toEqual([
      [8, 'func main'],
      [9, 'func main'],
      [13, 'func Pool.send.func1'],
    ])
  })

  it('leaves out files this run was not in, and takes sites without a file', () => {
    const sum = handoff()
    sum.files!.push({ path: '/app/other.go', text: 'package main' })
    sum.sites!.push({ func: 'lib.F', file: '/lib/lib.go', line: 1 })
    sum.events![3].site = 4
    const m = model(sum)
    expect(m.files.map((f) => f.path)).toEqual(['/app/main.go'])
    expect(m.spot(4)).toBeNull()
    expect(m.where(4)).toEqual({ line: 1, file: '', code: '' })
  })

  it('shows lines past the end of a file that got shorter without failing', () => {
    const sum = handoff()
    sum.files![0].text = 'package main\n'
    const m = model(sum)
    expect(show(m.rows(new Set()))).toEqual(['main.go', 1])
    expect(m.where(3)).toEqual({ line: 13, file: '', code: '' })
  })

  it('shows a file someone already waits in at the start', () => {
    const sum = handoff()
    sum.events = [{ time: 100, kind: 'existing', goId: 1, state: 'blocked', site: 2 }]
    const m = model(sum)
    expect(m.files).toHaveLength(1)
    expect(line(m.rows(new Set()), 9).steps).toEqual([])
  })
})

describe('where', () => {
  it('quotes the line without its comment and brace', () => {
    const m = model(handoff())
    expect(m.where(3)).toEqual({ line: 13, file: '', code: 'ch <- 1' })
    expect(m.where(0)).toBeNull()
    const sum = handoff()
    sum.files![0].text = MAIN_GO.replace('ch <- 1 // wakes main', 'for range ch {')
    expect(model(sum).where(3)?.code).toBe('for range ch')
    sum.files![0].text = MAIN_GO.replace('ch <- 1', 'ch <- ' + '1 + '.repeat(30))
    expect(model(sum).where(3)?.code).toMatch(/^ch <- 1.*…$/)
  })

  it('names the file when there are several', () => {
    const sum = handoff()
    sum.sites![3].file = '/app/sub/main.go'
    sum.files!.push({ path: '/app/sub/main.go', text: MAIN_GO })
    expect(model(sum).where(3)?.file).toBe('sub/main.go')
    expect(model(sum).where(1)?.file).toBe('app/main.go')
  })
})

describe('shortNames', () => {
  it('has as much of a path as it takes', () => {
    expect(shortNames(['/a/b/x.go', '/a/c/x.go', '/a/c/y.go'])).toEqual(['b/x.go', 'c/x.go', 'y.go'])
    expect(shortNames(['x.go', '/a/x.go'])).toEqual(['x.go', 'a/x.go'])
    expect(shortNames(['x.go'])).toEqual(['x.go'])
  })
})

describe('marksAt', () => {
  const sum = handoff()
  const track = makeTrack(sum)
  const m = codeModel(sum, track)
  const marks = (k: number) => Object.fromEntries(marksAt(m, track.steps[k]))

  it('says what each line has to do with a step', () => {
    expect(marks(0)).toEqual({})
    expect(marks(1)).toEqual({}) // main begins, and where is not known
    expect(marks(2)).toEqual({ '0:8': ['made'] })
    expect(marks(3)).toEqual({ '0:9': ['stops'] })
    expect(marks(5)).toEqual({ '0:13': ['woke'], '0:9': ['waited'] })
    expect(marks(7)).toEqual({ '0:9': ['goesOn'] })
    expect(marks(8)).toEqual({})
  })

  it('shows where a goroutine begins when it runs, not when it is made', () => {
    const sum = handoff()
    sum.sites!.push({ func: 'main.send', file: '/app/main.go', line: 12 })
    sum.events![2].site = 4
    const track = makeTrack(sum)
    const m = codeModel(sum, track)
    expect(line(m.rows(new Set()), 12).steps).toEqual([4])
    expect(Object.fromEntries(marksAt(m, track.steps[2]))).toEqual({ '0:8': ['made'] })
    expect(Object.fromEntries(marksAt(m, track.steps[4]))).toEqual({ '0:12': ['begins'] })
  })

  it('has both on a line that woke and waited', () => {
    const step = { ...track.steps[5], bySite: 2 }
    expect(Object.fromEntries(marksAt(m, step))).toEqual({ '0:9': ['woke', 'waited'] })
  })
})

describe('waitingAt', () => {
  it('has a goroutine at its line from when it waits until it is woken', () => {
    const sum = handoff()
    const track = makeTrack(sum)
    const m = codeModel(sum, track)
    const at = (k: number) => Object.fromEntries(waitingAt(m, track, k))
    expect(at(2)).toEqual({})
    expect(at(3)).toEqual({ '0:9': [1] })
    expect(at(4)).toEqual({ '0:9': [1] })
    expect(at(5)).toEqual({})
    const both = { ...track, waits: track.waits.flatMap((w) => [w, { ...w, goId: 2 }]) }
    expect(Object.fromEntries(waitingAt(m, both, 3))).toEqual({ '0:9': [1, 2] })
  })
})

describe('nextStep', () => {
  it('goes to the next one and from the last to the first', () => {
    expect(nextStep([3, 5, 7], 0)).toBe(3)
    expect(nextStep([3, 5, 7], 3)).toBe(5)
    expect(nextStep([3, 5, 7], 7)).toBe(3)
  })
})

describe('chips', () => {
  const byId = new Map(
    [
      goroutine(1, { name: 'main.main', label: 'main' }),
      ...[2, 3, 4].map((id) => goroutine(id, { label: 'worker', nth: id - 1 })),
      goroutine(5, { name: 'lib.F' }),
      goroutine(6, { label: 'aVeryLongFunctionName' }),
    ].map((g) => [g.id, g]),
  )
  it('names up to two of a kind and counts more', () => {
    expect(chips([1, 2, 3], byId)).toEqual(['main', 'worker 1', 'worker 2'])
    expect(chips([2, 1, 3, 4], byId)).toEqual(['worker ×3', 'main'])
  })
  it('has a name for everyone', () => {
    expect(chips([5, 6, 77], byId)).toEqual(['lib.F', 'aVeryLongFuncti…', 'g77'])
  })
})
