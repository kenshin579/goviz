// Just enough of Go's syntax to color a file and to know where its functions are. The
// source may be anything, so nothing here may fail on code that does not compile.

export interface Token {
  text: string
  kind: '' | 'keyword' | 'string' | 'comment'
}

// A declaration at the top of a file, from its doc comment to its closing brace. Lines
// count from 1.
export interface Block {
  first: number
  last: number
  isFunc: boolean
}

export interface GoLines {
  lines: Token[][] // lines[0] is line 1
  blocks: Block[]
}

const KEYWORDS = new Set(
  'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'.split(' '),
)

// A comment or string, a word, a bracket, or anything else. The first kind may be cut off
// by the end of the file, and only comments and raw strings go on over a line end.
const TOKEN = /\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)|`[^`]*(?:`|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|[\p{L}_][\p{L}\p{N}_]*|[()[\]{}]|\n|[^\p{L}_()[\]{}\n"'`/]+|\//gu

export function goLines(text: string): GoLines {
  const lines: Token[][] = [[]]
  const blocks: Block[] = []
  let depth = 0
  let open: Block | null = null
  let doc = 0 // where the comment began that goes on until here, 0 for none
  let blank = true // nothing but space on this line so far
  const endLine = (end = false) => {
    if (open && (depth <= 0 || end)) {
      open.last = lines.length
      blocks.push(open)
      open = null
      depth = 0
    } else if (!open && blank) {
      doc = 0
    }
    lines.push([])
    blank = true
  }
  for (const [part] of text.replace(/\r\n/g, '\n').matchAll(TOKEN)) {
    if (part === '\n') {
      endLine()
      continue
    }
    const comment = part.startsWith('//') || part.startsWith('/*')
    const kind = comment ? 'comment' : /^["'`]/.test(part) ? 'string' : KEYWORDS.has(part) ? 'keyword' : ''
    if (!open && part.trim()) {
      if (comment) doc = doc || lines.length
      else open = { first: doc || lines.length, last: 0, isFunc: part === 'func' }
    }
    if (/^[([{]$/.test(part)) depth++
    if (/^[)\]}]$/.test(part)) depth--
    part.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]) // a comment or a raw string goes on, and so does the block
      if (piece.trim()) blank = false
      if (piece) lines[lines.length - 1].push({ text: piece, kind })
    })
  }
  endLine(true)
  lines.pop()
  if (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop() // after the last line end
  for (const b of blocks) b.last = Math.min(b.last, lines.length)
  return { lines, blocks }
}
