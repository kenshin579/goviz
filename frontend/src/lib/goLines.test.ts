import { describe, it, expect } from 'vitest'
import { goLines } from './goLines'
import { MAIN_GO } from './testTrace'

const text = (src: string) => goLines(src).lines.map((l) => l.map((t) => t.text).join('')).join('\n')
const kinds = (src: string, line = 1) => goLines(src).lines[line - 1].filter((t) => t.kind).map((t) => `${t.kind}: ${t.text}`)

describe('goLines', () => {
  it('finds keywords, strings and comments', () => {
    expect(kinds('for i := range 9 { // loop')).toEqual(['keyword: for', 'keyword: range', 'comment: // loop'])
    expect(kinds('x := "for // no" + `raw` + string(\'"\') /* c */ + 1')).toEqual(['string: "for // no"', 'string: `raw`', "string: '\"'", 'comment: /* c */'])
    expect(kinds('forward := s.func1 / 2')).toEqual([])
    expect(kinds('a := "\\"for" + b')).toEqual(['string: "\\"for"'])
  })

  it('goes on over lines in raw strings and block comments only', () => {
    expect(kinds('a := `one\nfor two`\nfor', 2)).toEqual(['string: for two`'])
    expect(kinds('/* one\nfor two */ for', 2)).toEqual(['comment: for two */', 'keyword: for'])
    expect(kinds('a := "cut off\nfor {', 2)).toEqual(['keyword: for'])
  })

  it('knows where declarations are, with the comment before them', () => {
    expect(goLines(MAIN_GO).blocks).toEqual([
      { first: 1, last: 1, isFunc: false },
      { first: 3, last: 3, isFunc: false },
      { first: 5, last: 10, isFunc: true },
      { first: 12, last: 14, isFunc: true },
      { first: 16, last: 18, isFunc: true },
    ])
  })

  it('begins with the first line of a longer comment', () => {
    expect(goLines('// a does\n// things\nfunc a() {}').blocks).toEqual([{ first: 1, last: 3, isFunc: true }])
  })

  it('has a function that is cut off by the end of the file', () => {
    expect(goLines('func a() {\n\tb()').blocks).toEqual([{ first: 1, last: 2, isFunc: true }])
    expect(goLines('func a() {\n').blocks).toEqual([{ first: 1, last: 1, isFunc: true }])
  })

  it('does not take a comment that stands alone for part of a declaration', () => {
    expect(goLines('// alone\n\nfunc a() {}').blocks).toEqual([{ first: 3, last: 3, isFunc: true }])
    expect(goLines('/* two\n\nlines */\nfunc a() {}').blocks).toEqual([{ first: 1, last: 4, isFunc: true }])
  })

  it('does not count brackets in strings and comments', () => {
    const src = 'func a() {\n\tx := "}" + `}` // }\n\ty := \'}\'\n}\nvar b = 1'
    expect(goLines(src).blocks).toEqual([
      { first: 1, last: 4, isFunc: true },
      { first: 5, last: 5, isFunc: false },
    ])
  })

  it('takes several lines of parameters or a group as one', () => {
    expect(goLines('func a(\n\tb int,\n) {\n}\nvar (\n\n\tc = 1\n)').blocks).toEqual([
      { first: 1, last: 4, isFunc: true },
      { first: 5, last: 8, isFunc: false },
    ])
  })

  it('keeps every character of any text and always ends', () => {
    const odd = ['', '\n', '\n\n', '"', "'", '`', '/*', '/', '//', '\\', '}}}\nfunc a() {}', 'func a() {', '한글 := "값" // 주석', '🙂 #!', 'a := `x\n\ny', '\t', '"\\', "'\\'"]
    for (const src of odd) {
      expect(text(src)).toBe(src.replace(/\n$/, ''))
      const { lines, blocks } = goLines(src)
      for (const b of blocks) expect(b.first >= 1 && b.first <= b.last && b.last <= lines.length).toBe(true)
    }
    expect(text(MAIN_GO)).toBe(MAIN_GO.trimEnd())
  })

  it('takes Windows line ends', () => {
    expect(goLines('func a() {\r\n}\r\n').lines).toHaveLength(2)
    expect(text('a\r\nb')).toBe('a\nb')
  })

  it('goes on after code with a bracket too many', () => {
    expect(goLines('func a() {\n}}\nfunc b() {\n}').blocks).toEqual([
      { first: 1, last: 2, isFunc: true },
      { first: 3, last: 4, isFunc: true },
    ])
  })
})
