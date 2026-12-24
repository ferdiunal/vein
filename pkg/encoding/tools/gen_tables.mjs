// Writes ../tables.blood and ../labels.blood, and refuses to when the two copies of the standard's
// data disagree anywhere but in the places listed here.
//
//   EXODUS=.../@exodus/bytes GOTEXT=.../golang.org/x/text@vX node gen_tables.mjs
import fs from 'node:fs'
import path from 'node:path'
import {
  indexes, gb18030Ranges, katakana, singleByte, singleByteIndexes, labels, second,
} from './sources.mjs'

const hex = (n) => n.toString(16)
const problems = []

// GB18030-2022 gave these 19 pairs of bytes a standard code point. Go's older copy leaves them, and
// the private use rows, out. ICU 78 and this copy agree on all of them.
const CHANGED_2022 = new Set([
  0xa6d9, 0xa6da, 0xa6db, 0xa6dc, 0xa6dd, 0xa6de, 0xa6df, 0xa6ec, 0xa6ed, 0xa6f3, 0xa8bc, 0xfe59,
  0xfe61, 0xfe66, 0xfe67, 0xfe6d, 0xfe7e, 0xfe90, 0xfea0,
])
const gbBytes = (p) => (((p / 190) | 0) + 0x81) * 256 + (p % 190) + (p % 190 < 63 ? 0x40 : 0x41)
const isPrivate = (c) => c >= 0xe000 && c <= 0xf8ff

for (const [name, index] of Object.entries(indexes)) {
  const other = second[name]
  const get = Array.isArray(other) ? (p) => other[p] : (p) => other.get(p) ?? 0
  index.forEach((code, p) => {
    if (code === get(p)) return
    if (name === 'gb18030' && get(p) === 0 && (isPrivate(code) || CHANGED_2022.has(gbBytes(p)))) return
    problems.push(`${name} ${p}: ${hex(code)} and ${hex(get(p))}`)
  })
}
const ranges = gb18030Ranges.slice(0, -1)
if (JSON.stringify(ranges) !== JSON.stringify(second.gb18030Ranges)) problems.push('gb18030 ranges')
if (gb18030Ranges.at(-1).join() !== '189000,65536') problems.push('the last gb18030 range')
for (const l of new Set([...labels.keys(), ...second.labels.keys()])) {
  if (labels.get(l) !== second.labels.get(l)) problems.push(`label ${l}`)
}
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}

// One row in packed form. `unpack_row` in index.blood reads it back and explains each code.
function pack(row) {
  const out = []
  let next = 0
  for (let i = 0; i < row.length; ) {
    let j = i
    if (row[i] === 0) {
      while (j < row.length && row[j] === 0) j++
      if (j === row.length) return [...out, 0x7d]
      for (let left = j - i; left > 0; left -= 13) out.push(0x6f + Math.min(left, 13))
      i = j
      continue
    }
    while (j < row.length && row[j] === next + j - i) j++
    if (j > i) {
      for (let left = j - i; left > 0; left -= 64) out.push(Math.min(left, 64) - 1)
      next += j - i
      i = j
      continue
    }
    const code = row[i++]
    const skipped = code - next
    const near = code - 0x4e00
    if (skipped > 0 && skipped <= 48) out.push(0x3f + skipped)
    else if (near >= 0 && near < 0x8000) out.push(0x80 | (near >> 8), near & 0xff)
    else if (code < 0x10000) out.push(0x7e, code >> 8, code & 0xff)
    else if (code >= 0x20000 && code < 0x30000) out.push(0x7f, (code >> 8) & 0xff, code & 0xff)
    else throw new Error(`no form for ${hex(code)}`)
    next = code + 1
  }
  return out
}

const packed = []
const starts = []
const consts = []
function add(name, cells, width) {
  const first = starts.length
  // An index can end in the middle of a row, and unpacking always fills one.
  while (cells.length % width !== 0) cells.push(0)
  for (let i = 0; i < cells.length; i += width) {
    starts.push(packed.length)
    packed.push(...pack(cells.slice(i, i + width)))
  }
  const rows = starts.length - first
  consts.push(`priv const ${name}: Index = Index { first: ${first}, rows: ${rows}, width: ${width} }`)
  const size = packed.length - starts[first]
  console.log(`${name}: ${rows} rows of ${width}, ${size} bytes, ${cells.length * 2} as u16`)
}
add('SINGLE_BYTE', singleByteIndexes.flat(), 128)
add('JIS0208', indexes.jis0208, 94)
add('JIS0212', indexes.jis0212, 94)
add('EUC_KR', indexes.euc_kr, 190)
add('GB18030', indexes.gb18030, 190)
add('BIG5', indexes.big5, 157)

const LINE = 32
const isPlain = (b) => b >= 0x20 && b < 0x7f && b !== 0x22 && b !== 0x5c
const byteLiteral = (bytes) =>
  `b"${bytes.map((b) => (isPlain(b) ? String.fromCharCode(b) : `\\x${hex(b).padStart(2, '0')}`)).join('')}"`
while (packed.length % LINE !== 0) packed.push(0)
const lines = []
for (let i = 0; i < packed.length; i += LINE) lines.push(`    ${byteLiteral(packed.slice(i, i + LINE))},`)

function list(items, perLine) {
  const out = []
  for (let i = 0; i < items.length; i += perLine) out.push(`    ${items.slice(i, i + perLine).join(', ')},`)
  return out.join('\n')
}

const here = import.meta.dirname
fs.writeFileSync(path.join(here, '../tables.blood'), `/// The indexes of the WHATWG Encoding Standard. Written by tools/gen_tables.mjs: do not edit.
namespace encoding

${consts.join('\n')}

/// Where each row of every index begins in [[PACKED]].
priv const ROW_STARTS: [u32; ${starts.length}] = [
${list(starts, 16)}
]

/// The pointer and the code point where each range of index gb18030 ranges begins. The range from
/// pointer 189000 and U+10000 on is not in it.
priv const GB18030_RANGES: [[u16; 2]; ${ranges.length}] = [
${list(ranges.map(([p, c]) => `[${p}, 0x${hex(c)}]`), 6)}
]

/// Index ISO-2022-JP katakana: the full-width characters that the encoder writes for U+FF61 to U+FF9F.
priv const KATAKANA: [u16; ${katakana.length}] = [
${list(katakana.map((c) => `0x${hex(c)}`), 12)}
]

/// Every row, packed as [[unpack_row]] describes.
priv const PACKED: [[u8; ${LINE}]; ${lines.length}] = [
${lines.join('\n')}
]
`)

// ISO-8859-2 becomes Iso8859_2, and x-user-defined becomes XUserDefined.
const variant = (name) =>
  name.toLowerCase().split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')
    .replace(/^Iso8859(\d+)/, 'Iso8859_$1')
    .replace('_j', 'J')
    .replace(/^Utf16([bl])/, (_, c) => `Utf16${c.toUpperCase()}`)
const byName = new Map()
for (const [label, name] of labels) byName.set(name, [...(byName.get(name) ?? []), label])
const arms = []
for (const [name, all] of [...byName].sort(([a], [b]) => (variant(a) < variant(b) ? -1 : 1))) {
  const patterns = all.sort().map((l) => `"${l}"`)
  let text = '       '
  let width = text.length
  const result = ` => .Some(.${variant(name)})`
  patterns.forEach((p, i) => {
    const piece = i === 0 ? ` ${p}` : ` | ${p}`
    const tail = i === patterns.length - 1 ? result.length : 0
    if (width + piece.length + tail > 110) {
      text += '\n           '
      width = 11
    }
    text += piece
    width += piece.length
  })
  arms.push(text + result)
}
fs.writeFileSync(path.join(here, '../labels.blood'), `/// The labels of the WHATWG Encoding Standard. Written by tools/gen_tables.mjs: do not edit.
namespace encoding

/// The encoding a label names. The label is in lower case, with no white space around it.
priv fn encoding_labelled(label: str) -> Option<Encoding> {
    match label {
${arms.join('\n')}
        _ => .None
    }
}
`)
console.log(`${labels.size} labels, ${starts.length} rows, ${packed.length} packed bytes`)
