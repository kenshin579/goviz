import { times } from './format'
import { goLines, type GoLines, type Token } from './goLines'
import type { Step, Track } from './steps'
import type { Goroutine, SourceFile, TraceSummary } from './types'

// A spot is a line with events, by file and number. Several sites can be on one line.
export type Spot = string
const spotOf = (file: number, line: number): Spot => `${file}:${line}`

export type Row =
  | { kind: 'file'; key: string; name: string; path: string; missing: boolean; changed: boolean }
  | { kind: 'fold'; key: string; funcs: number; lines: number } // hidden for having no events
  | { kind: 'line'; key: Spot; no: number; tokens: Token[]; steps: number[] } // steps that are about it

export interface CodeModel {
  files: SourceFile[] // those of this run
  rows(open: Set<string>): Row[] // open are the keys of folds to show
  spot(site: number): Spot | null
  where(site: number): Where | null
}

// Where is a site in words.
export interface Where {
  line: number
  file: string // "" when there is only one
  code: string // the line itself, "" when it is not known
}

const SHORT_FILE = 60 // lines. All functions of such a file are shown
const SHORT_FOLD = 3 // lines. Fewer are not worth hiding

// codeModel lays out the source files a run was in, the ones with nothing in them left out.
export function codeModel(run: TraceSummary, track: Track): CodeModel {
  const sites = run.sites ?? []
  const steps = new Map<Spot, number[]>()
  const funcs = new Map<Spot, string>()
  const files: SourceFile[] = []
  const index = new Map<string, number>()
  const all = new Map((run.files ?? []).map((f) => [f.path, f]))
  const spot = (site: number): Spot | null => {
    const s = site ? sites[site] : undefined
    const file = s && index.get(s.file)
    return s && file !== undefined ? spotOf(file, s.line) : null
  }
  const add = (site: number, step?: number) => {
    const s = site ? sites[site] : undefined
    const file = s && all.get(s.file)
    if (!s || !file) return
    if (!index.has(s.file)) index.set(s.file, files.push(file) - 1)
    const key = spot(site)!
    if (!steps.has(key)) steps.set(key, [])
    if (!funcs.has(key)) funcs.set(key, s.func)
    const list = steps.get(key)!
    if (step !== undefined && list[list.length - 1] !== step) list.push(step)
  }
  for (const w of track.waits) if (w.from === 0) add(w.site)
  track.steps.forEach((s, k) => {
    add(s.bySite, k)
    if (s.event?.kind !== 'create') add(s.site, k) // where the new one begins is shown when it runs
  })

  const parsed: GoLines[] = files.map((f) => goLines(f.text))
  const names = shortNames(files.map((f) => f.path))
  const linesOf = (file: number) => [...steps.keys()].filter((s) => s.startsWith(`${file}:`)).map((s) => Number(s.split(':')[1])).sort((a, b) => a - b)

  const rows = (open: Set<string>): Row[] =>
    files.flatMap((f, i) => {
      const row = (no: number, tokens: Token[]): Row => ({ kind: 'line', key: spotOf(i, no), no, tokens, steps: steps.get(spotOf(i, no)) ?? [] })
      const head: Row = { kind: 'file', key: `file ${i}`, name: names[i], path: f.path, missing: !!f.missing, changed: !!f.changed }
      if (f.missing) {
        return [head, ...linesOf(i).map((no) => row(no, [{ text: `func ${shortFunc(funcs.get(spotOf(i, no))!)}`, kind: 'comment' }]))]
      }
      const { lines, blocks } = parsed[i]
      const busy = linesOf(i)
      const long = lines.length > SHORT_FILE
      const shown = blocks.filter((b) => busy.some((l) => b.first <= l && l <= b.last) || (!long && b.isFunc))
      const out: Row[] = [head]
      const hide = (first: number, last: number) => {
        while (first <= last && lines[first - 1].length === 0) first++ // no blank lines around a fold
        const key = `${i}:${first}-${last}`
        const n = last - first + 1
        if (n > SHORT_FOLD) out.push({ kind: 'fold', key, lines: n, funcs: blocks.filter((b) => b.isFunc && first <= b.first && b.last <= last).length })
        if (n <= SHORT_FOLD || open.has(key)) for (let l = first; l <= last; l++) out.push(row(l, lines[l - 1]))
      }
      let next = 1
      for (const b of shown) {
        let gap = b.first - 1
        while (gap >= next && lines[gap - 1].length === 0) gap--
        hide(next, gap)
        for (let l = out.length > 1 ? Math.max(gap + 1, next) : b.first; l <= b.last; l++) out.push(row(l, lines[l - 1]))
        next = b.last + 1
      }
      hide(next, lines.length)
      return out
    })

  const where = (site: number): Where | null => {
    const s = site ? sites[site] : undefined
    if (!s) return null
    const file = index.get(s.file)
    const tokens = file === undefined ? [] : (parsed[file].lines[s.line - 1] ?? [])
    return { line: s.line, file: file !== undefined && files.length > 1 ? names[file] : '', code: snippet(tokens) }
  }
  return { files, rows, spot, where }
}

const MAX_SNIPPET = 46

// snippet is a line of code for use in a sentence: without its comment and the brace of
// the block it opens.
function snippet(tokens: Token[]): string {
  const code = tokens.filter((t) => t.kind !== 'comment').map((t) => t.text).join('').replace(/\s*\{\s*$/, '').trim()
  return code.length > MAX_SNIPPET ? code.slice(0, MAX_SNIPPET - 1) + '…' : code
}

// shortFunc is a function without its package: Pool.Run for "example.com/app/pool.(*Pool).Run".
function shortFunc(fn: string): string {
  const name = fn.replace(/\[.*?\]/g, '').replace(/^.*\//, '')
  return name.slice(name.indexOf('.') + 1).replace(/\(\*(.+?)\)/, '$1')
}

// shortNames is every path as short as it can be told from the others.
export function shortNames(paths: string[]): string[] {
  const parts = paths.map((p) => p.split('/'))
  return parts.map((own, i) => {
    for (let n = 1; n < own.length; n++) {
      const name = own.slice(-n).join('/')
      if (!parts.some((other, j) => j !== i && other.slice(-n).join('/') === name)) return name
    }
    return paths[i]
  })
}

export type Mark = 'made' | 'begins' | 'goesOn' | 'stops' | 'waited' | 'woke' | 'gives'

// marksAt says what the lines of a step have to do with it. A line that woke and waited
// has both.
export function marksAt(model: CodeModel, step: Step): Map<Spot, Mark[]> {
  const marks = new Map<Spot, Mark[]>()
  const mark = (site: number, m: Mark) => {
    const key = model.spot(site)
    if (key) marks.set(key, [...(marks.get(key) ?? []), m])
  }
  switch (step.event?.kind) {
    case 'create':
      mark(step.bySite, 'made')
      break
    case 'run':
      mark(step.site, step.begins ? 'begins' : 'goesOn')
      break
    case 'block':
      mark(step.site, 'stops')
      break
    case 'wake':
      mark(step.bySite, 'woke')
      mark(step.site, 'waited')
      break
    case 'yield':
      mark(step.site, 'gives')
      break
  }
  return marks
}

// waitingAt lists by line which goroutines wait there after step k.
export function waitingAt(model: CodeModel, track: Track, k: number): Map<Spot, number[]> {
  const at = new Map<Spot, number[]>()
  for (const w of track.waits) {
    if (w.from > k || k >= w.to) continue
    const key = model.spot(w.site)
    if (!key) continue
    if (!at.has(key)) at.set(key, [])
    at.get(key)!.push(w.goId)
  }
  return at
}

// nextStep is where a click on a line leads: to the next step that is about it, and from
// the last one back to the first.
export function nextStep(steps: number[], now: number): number {
  return steps.find((k) => k > now) ?? steps[0]
}

const MAX_CHIP = 16

// chips names the goroutines that wait at a line: "main", "worker 2", or "worker ×3" for
// more than two of a kind.
export function chips(ids: number[], goroutines: Map<number, Goroutine>): string[] {
  const kinds = new Map<string, string[]>()
  for (const id of ids) {
    const g = goroutines.get(id)
    const kind = g?.label || g?.name || `g${id}`
    if (!kinds.has(kind)) kinds.set(kind, [])
    kinds.get(kind)!.push(g?.nth ? ` ${g.nth}` : '')
  }
  return [...kinds].flatMap(([kind, numbers]) => {
    const name = kind.length > MAX_CHIP ? kind.slice(0, MAX_CHIP - 1) + '…' : kind
    return numbers.length > 2 ? [`${name} ${times(numbers.length)}`] : numbers.map((n) => name + n)
  })
}
