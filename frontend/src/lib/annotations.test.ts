import { describe, it, expect } from 'vitest'
import { annotate, logsAt, marksOf, packTasks, stretchAt, stripOf } from './annotations'
import { makeCritical } from './critical'
import { makeLanes } from './lanes'
import { makeSequence } from './sequence'
import { makeTrack } from './steps'
import { play } from './testTrace'
import type { Log, Region, Task } from './types'

const region = (start: number, end: number, name = 'r', depth = 0): Region => ({ start, end, name, depth })
const log = (time: number, goId: number): Log => ({ time, goId, category: '', message: `at ${time}` })
const task = (id: number, start: number, end: number, parent = 0): Task => ({ id, parent, name: `t${id}`, start, end })

describe('annotate', () => {
  // main starts 2, which starts 3, which wakes main. The path is 1: 10-30, 2: 30-60, 3: 60-90, 1: 90-110.
  const sum = play(3, '1 create', '1 run', '2 create 1', '1 block a receive', '2 run', '3 create 2', '2 block b receive', '3 run', '1 wake 3 send', '1 run', '1 end')
  sum.goroutines[0].regions = [region(20, 105, 'all'), region(30, 60, 'in', 1)]
  sum.goroutines[1].regions = [region(20, 25, 'early'), region(32, 40, 'first'), region(50, 70, 'second'), region(65, 70, 'late', 1)]
  sum.goroutines[2].regions = [region(55, 63, 'begun'), region(82, 100, 'work'), region(85, 87, 'deep', 1)]
  sum.goroutines[2].label = sum.goroutines[1].label = 'w'
  sum.logs = [log(25, 1), log(35, 2), log(55, 3), log(65, 2), log(85, 3), log(95, 3), log(1, 99)]
  const notes = (closed: string[] = []) => {
    const track = makeTrack(sum)
    const seq = makeSequence(sum, track, makeLanes(sum, track, new Set(closed)))
    const critical = makeCritical(sum, sum, sum, track, seq)
    const all = annotate(sum, track, seq, critical)
    const lane = (id: number) => seq.goroutine.get(id)!
    return { all, lane, holds: critical.holds }
  }
  const short = (rows?: Region[][]) => rows?.map((row) => row.map((r) => [r.name, r.start, r.end]))

  it('has the regions of a goroutine by how deep they are, and its logs', () => {
    const { all, lane } = notes()
    expect(short(all.regions.get(lane(1)))).toEqual([[['all', 20, 105]], [['in', 30, 60]]])
    expect(all.logs.get(lane(2))!.map((l) => l.time)).toEqual([35, 65])
    expect([...all.logs.values()].flat()).toHaveLength(6) // that of 99 is nowhere
  })

  it('only has what was up to a goroutine that shares its lane', () => {
    const { all, lane, holds } = notes(['w'])
    expect(lane(2)).toBe(lane(3))
    const time = (id: number) => holds.filter((h) => h.goId === id).map((h) => [h.from, h.to].map((k) => (k + 1) * 10))
    expect([time(2), time(3)]).toEqual([[[30, 60]], [[60, 90]]])
    expect(short(all.regions.get(lane(2)))).toEqual([
      [['first', 32, 40], ['second', 50, 60], ['begun', 60, 63], ['work', 82, 90]],
      [['deep', 85, 87]],
    ])
    expect(all.logs.get(lane(2))!.map((l) => l.time)).toEqual([35, 85])
  })

  it('has nothing when the program wrote nothing', () => {
    const track = makeTrack(play(1, '1 run', '1 end'))
    const plain = play(1, '1 run', '1 end')
    const seq = makeSequence(plain, track)
    const all = annotate(plain, track, seq, makeCritical(plain, plain, plain, track, seq))
    expect([all.regions.size, all.logs.size]).toEqual([0, 0])
  })
})

describe('packTasks', () => {
  const ids = (tasks: Task[], most = 4) => {
    const { rows, left } = packTasks(tasks, most)
    return [rows.map((row) => row.map((t) => t.id)), left]
  }

  it('puts tasks that follow each other into one row', () => {
    expect(ids([task(2, 50, 90), task(3, 0, 50), task(1, 90, 95)])).toEqual([[[3, 2, 1]], 0])
  })

  it('puts those at the same time below each other', () => {
    expect(ids([task(1, 0, 50), task(2, 10, 20), task(3, 15, 60), task(4, 25, 30)])).toEqual([[[1], [2, 4], [3]], 0])
  })

  it('has a task below the one it is a part of, even after that', () => {
    expect(ids([task(1, 0, 50), task(2, 0, 50, 1), task(3, 60, 70, 2), task(4, 60, 70, 77)])).toEqual([[[1, 4], [2], [3]], 0])
  })

  it('says how many there was no room for, and those in them', () => {
    expect(ids([task(1, 0, 50), task(2, 5, 50), task(3, 6, 50), task(4, 60, 70, 3), task(5, 60, 70)], 2)).toEqual([[[1, 5], [2]], 2])
    expect(ids([], 2)).toEqual([[], 0])
  })
})

describe('stripOf', () => {
  const strip = (row: Region[]) => stripOf(row, (time) => time / 10)

  it('names what is wide enough, and tells it from the one before', () => {
    const { pieces, begins, named } = strip([region(0, 400, 'a'), region(400, 1000, 'b'), region(1100, 1200, 'c'), region(1300, 1310, 'd'), region(1400, 2000, '')])
    expect(pieces).toEqual([[0, 100], [110, 120], [130, 131], [140, 200]])
    expect(begins).toEqual([0, 40, 110, 140])
    expect(named.map((n) => [n.item.name, n.x, n.room])).toEqual([['a', 0, 40], ['b', 40, 60]])
  })
})

describe('stretchAt', () => {
  const row = [region(0, 100, 'long'), region(100, 101, 'short'), region(140, 200, 'next')]
  const at = (time: number, slack = 3) => stretchAt(row, time, slack)?.name

  it('finds what is at a time', () => {
    expect([at(50), at(150), at(120)]).toEqual(['long', 'next', undefined])
  })

  it('also finds one that is too short to point at', () => {
    expect([at(100), at(103), at(98), at(137)]).toEqual(['short', 'short', 'long', 'next'])
  })
})

describe('logs', () => {
  const logs = [0, 10, 20, 90, 94, 200].map((time) => log(time, 1))

  it('has one mark for those that are close', () => {
    expect(marksOf(logs, (time) => time / 10)).toEqual([0, 9, 20])
    expect(marksOf(logs, (time) => time)).toEqual([0, 10, 20, 90, 200])
    expect(marksOf([], (time) => time)).toEqual([])
  })

  it('finds all of them', () => {
    expect(logsAt(logs, 92, 5).map((l) => l.time)).toEqual([90, 94])
    expect(logsAt(logs, 10, 10).map((l) => l.time)).toEqual([0, 10, 20])
    expect(logsAt(logs, 50, 5)).toEqual([])
  })
})
