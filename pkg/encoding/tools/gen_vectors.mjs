// Writes ../oracle_data_tests.blood: hashes of what other decoders make of the same bytes, for
// oracle_tests.blood to compare with. Run it with the same EXODUS and GOTEXT as gen_tables.mjs, on a
// Node with full ICU.
//
// Two oracles take part. "node" is this Node's own TextDecoder, which is ICU for the multi-byte
// encodings. "standard" is @exodus/bytes. Node leaves the standard in known places, which DIFFERENCES
// lists with their causes. The script stops when Node and the standard differ anywhere else, and when
// an entry of the list has no difference in it.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  gb18030Ranges, singleByte, singleByteIndexes, second, multibyteDecoder, multibyteEncoder,
  StandardDecoder,
} from './sources.mjs'

const hex = (n) => n.toString(16).padStart(2, '0')
const digest = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
const nodeDecoder = (label) => {
  const d = new TextDecoder(label, { ignoreBOM: true })
  return (bytes) => d.decode(bytes)
}
const standardDecoder = (label) => {
  const d = multibyteDecoder(label, true)
  return (bytes) => d(bytes)
}

const LEADS_WITHOUT_ICU = '0x80 to 0x9F are C1 controls in ICU and errors in the standard'
// Each entry is [first lead, last lead, first trail, last trail, why].
const contexts = [
  { name: 'gb18030', label: 'gb18030', prefix: [], differences: [] },
  { name: 'gbk', label: 'gbk', prefix: [], differences: [] },
  {
    name: 'big5', label: 'big5', prefix: [], differences: [
      [0x00, 0xff, 0x80, 0x80, 'a lone 0x80 is U+0080 in ICU and an error in the standard'],
      [0x80, 0x80, 0x00, 0xff, 'the same, first'],
      [0x00, 0xff, 0xff, 0xff, 'a lone 0xFF is U+F8F8 in ICU and an error in the standard'],
      [0xff, 0xff, 0x00, 0xff, 'the same, first'],
      [0x81, 0xa0, 0x40, 0xfe, 'private use in ICU, Hong Kong characters or errors in the standard'],
      [0xc6, 0xc6, 0xa1, 0xfe, 'the same'],
      [0xc7, 0xc8, 0x40, 0xfe, 'the same'],
      [0xfa, 0xfe, 0x40, 0xfe, 'the same'],
      [0xa3, 0xa3, 0xc0, 0xe0, 'the control pictures, which ICU does not have'],
      [0xf9, 0xf9, 0xfe, 0xfe, 'U+2593 in the standard, private use in ICU'],
    ],
  },
  {
    name: 'euc_jp', label: 'euc-jp', prefix: [], differences: [
      [0x00, 0xff, 0x80, 0x9f, LEADS_WITHOUT_ICU],
      [0x80, 0x8d, 0x00, 0xff, 'the same, first'],
      [0x90, 0x9f, 0x00, 0xff, 'the same, first'],
      [0x8e, 0x8e, 0xe0, 0xfe, 'past the half-width katakana, one error in the standard'],
    ],
  },
  {
    name: 'euc_jp_jis0212', label: 'euc-jp', prefix: [0x8f], differences: [
      [0x00, 0xff, 0x80, 0x9f, LEADS_WITHOUT_ICU],
      [0x80, 0x9f, 0x00, 0xff, 'the same, first, and 0x8E and 0x8F after a broken character'],
      [0xa1, 0xfe, 0x00, 0x7f, 'ICU drops an ASCII byte or the count of errors in a broken character'],
      [0xa1, 0xfe, 0xa0, 0xa0, 'the same'],
      [0xa1, 0xfe, 0xff, 0xff, 'the same'],
      [0xf3, 0xf3, 0xa1, 0xb4, 'Roman numerals that only ICU has here'],
      [0xf3, 0xf3, 0xb7, 0xb7, 'U+3231, which only ICU has here'],
    ],
  },
  {
    name: 'shift_jis', label: 'shift_jis', prefix: [], differences: [
      [0x00, 0xff, 0x1a, 0x1a, 'ICU turns the controls 0x1A, 0x1C and 0x7F into one another'],
      [0x00, 0xff, 0x1c, 0x1c, 'the same'],
      [0x00, 0xff, 0x7f, 0x7f, 'the same'],
      [0x1a, 0x1a, 0x00, 0xff, 'the same, first'],
      [0x1c, 0x1c, 0x00, 0xff, 'the same, first'],
      [0x7f, 0x7f, 0x00, 0xff, 'the same, first'],
      [0x00, 0xff, 0x80, 0x80, 'a lone 0x80 is an error in ICU and U+0080 in the standard'],
      [0x80, 0x80, 0x00, 0xff, 'the same, first'],
      [0x81, 0x9f, 0xfd, 0xff, 'two errors in ICU and one in the standard'],
      [0xe0, 0xfc, 0xfd, 0xff, 'the same'],
      [0x82, 0x82, 0x40, 0x4e, 'no character: ICU drops the ASCII byte and the standard keeps it'],
      [0x82, 0x82, 0x59, 0x5f, 'the same'],
      [0x82, 0x82, 0x7a, 0x7e, 'the same'],
      [0x84, 0x84, 0x61, 0x6f, 'the same'],
      [0x85, 0x86, 0x40, 0x7e, 'the same'],
      [0x87, 0x87, 0x5e, 0x5e, 'the same'],
      [0x87, 0x87, 0x76, 0x7d, 'the same'],
      [0x88, 0x88, 0x40, 0x7e, 'the same'],
      [0x98, 0x98, 0x73, 0x7e, 'the same'],
      [0xeb, 0xec, 0x40, 0x7e, 'the same'],
      [0xef, 0xef, 0x40, 0x7e, 'the same'],
      [0xfc, 0xfc, 0x4c, 0x7e, 'the same'],
    ],
  },
  {
    name: 'euc_kr', label: 'euc-kr', prefix: [], differences: [
      [0x00, 0xff, 0x80, 0x9f, LEADS_WITHOUT_ICU],
      [0x80, 0x9f, 0x00, 0xff, 'the same, first, and the windows-949 characters that ICU does not have'],
      [0xa0, 0xa0, 0x41, 0xff, 'windows-949 characters that ICU does not have here'],
      [0xa1, 0xc6, 0x41, 0xa0, 'the same'],
      [0xa2, 0xa2, 0xe6, 0xe7, 'the euro and registered signs, which ICU does not have here'],
      [0xc9, 0xc9, 0xa1, 0xfe, 'private use in ICU and errors in the standard'],
      [0xfe, 0xfe, 0xa1, 0xfe, 'the same'],
    ],
  },
  {
    name: 'iso_2022_jp', label: 'iso-2022-jp', prefix: [], differences: [
      [0x1b, 0x1b, 0x24, 0x28, 'a cut escape sequence: ICU drops the bytes that the standard reads again'],
      [0x1b, 0x1b, 0x2e, 0x2e, 'the same'],
      [0x1b, 0x1b, 0x4f, 0x4f, 'the same'],
    ],
  },
  {
    name: 'iso_2022_jp_roman', label: 'iso-2022-jp', prefix: [0x1b, 0x28, 0x4a], differences: [
      [0x1b, 0x1b, 0x24, 0x28, 'a cut escape sequence, as above'],
      [0x1b, 0x1b, 0x2e, 0x2e, 'the same'],
      [0x1b, 0x1b, 0x4f, 0x4f, 'the same'],
    ],
  },
  {
    name: 'iso_2022_jp_katakana', label: 'iso-2022-jp', prefix: [0x1b, 0x28, 0x49], differences: [
      [0x00, 0xff, 0x0a, 0x0a, 'a line end takes ICU back to ASCII, and is an error in the standard'],
      [0x00, 0xff, 0x0d, 0x0d, 'the same'],
      [0x0a, 0x0a, 0x00, 0xff, 'the same, first'],
      [0x0d, 0x0d, 0x00, 0xff, 'the same, first'],
      [0x1b, 0x1b, 0x24, 0x28, 'a cut escape sequence, as above'],
      [0x1b, 0x1b, 0x2e, 0x2e, 'the same'],
      [0x1b, 0x1b, 0x4f, 0x4f, 'the same'],
    ],
  },
  {
    name: 'iso_2022_jp_jis0208', label: 'iso-2022-jp', prefix: [0x1b, 0x24, 0x42], differences: [
      [0x00, 0x20, 0x00, 0xff, 'ICU makes one error of two bytes that cannot be in a character'],
      [0x7f, 0xff, 0x00, 0xff, 'the same'],
      [0x21, 0x7e, 0x0e, 0x0f, 'the same'],
    ],
  },
  {
    name: 'iso_2022_jp_escape', label: 'iso-2022-jp', prefix: [0x1b], differences: [
      [0x1b, 0x1b, 0x24, 0x28, 'a cut escape sequence, as above'],
      [0x1b, 0x1b, 0x2e, 0x2e, 'the same'],
      [0x1b, 0x1b, 0x4f, 0x4f, 'the same'],
      [0x24, 0x28, 0x00, 0xff, 'the bytes of an unknown escape sequence, or a set that only ICU has'],
      [0x2e, 0x2e, 0x00, 0xff, 'the same'],
      [0x4f, 0x4f, 0x00, 0xff, 'the same'],
    ],
  },
]

const inside = (d, a, b) => a >= d[0] && a <= d[1] && b >= d[2] && b <= d[3]
const failures = []
const out = []
const line = (text = '') => out.push(text)

line('/// What other decoders make of the inputs in oracle_tests.blood. Written by tools/gen_vectors.mjs: do')
line('/// not edit.')
line('namespace encoding')
line()
line('/// Every pair of bytes after `prefix`. `node` leaves out the pairs in `differences`, where Node is not')
line('/// the standard, and `standard` has them all. A row of `differences` is the first and last lead byte')
line('/// and the first and last trail byte.')
line('priv struct PairOracle {')
line('    label: str')
line('    prefix: Vec<u8>')
line('    differences: Vec<[u8; 4]>')
line('    node: str')
line('    standard: str')
line('}')

const report = []
for (const c of contexts) {
  const node = nodeDecoder(c.label)
  const standard = standardDecoder(c.label)
  const used = new Set()
  let nodeText = ''
  let standardText = ''
  let differ = 0
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      const bytes = Uint8Array.from([...c.prefix, a, b])
      const n = node(bytes)
      const s = standard(bytes)
      standardText += `${s}\n`
      const listed = c.differences.filter((d) => inside(d, a, b))
      if (listed.length === 0) nodeText += `${n}\n`
      if (n === s) continue
      differ++
      listed.forEach((d) => used.add(d))
      if (listed.length === 0) failures.push(`${c.name} ${hex(a)}${hex(b)}: node differs and is not listed`)
    }
  }
  for (const d of c.differences) if (!used.has(d)) failures.push(`${c.name}: no difference in ${d.slice(0, 4).map(hex)}`)
  const bytes = c.prefix.map((b) => `0x${hex(b)}`).join(', ')
  line()
  line(`priv fn ${c.name}_pairs() -> PairOracle {`)
  line('    PairOracle {')
  line(`        label: "${c.label}"`)
  line(`        prefix: [${bytes}]`)
  line(c.differences.length === 0 ? '        differences: []' : '        differences: [')
  for (const [a, b, x, y, why] of c.differences) line(`            [0x${hex(a)}, 0x${hex(b)}, 0x${hex(x)}, 0x${hex(y)}], // ${why}`)
  if (c.differences.length > 0) line('        ]')
  line(`        node: "${digest(nodeText)}"`)
  line(`        standard: "${digest(standardText)}"`)
  line('    }')
  line('}')
  report.push(`${c.name}: Node differs in ${differ} of 65536 pairs, ${c.differences.length} entries`)
}

// The upper half of every single-byte encoding, from Node.
line()
line('/// The upper 128 characters of each single-byte encoding, decoded by Node.')
line('priv const SINGLE_BYTE_ORACLE: [(str, str); 29] = [')
const HIGH = Uint8Array.from({ length: 128 }, (_, i) => i + 128)
for (const name of [...singleByte, 'ISO-8859-8-I', 'x-user-defined']) {
  const text = nodeDecoder(name)(HIGH)
  if (text !== new StandardDecoder(name).decode(HIGH)) failures.push(`${name}: Node and the standard differ`)
  line(`    ("${name}", "${digest(text)}"),`)
}
line(']')

// Four-byte sequences of gb18030: every pointer of the BMP, the edges, and a sample of the rest.
const fourBytes = (p) => Uint8Array.of(
  0x81 + Math.floor(p / 12600), 0x30 + (Math.floor(p / 1260) % 10), 0x81 + (Math.floor(p / 10) % 126), 0x30 + (p % 10))
const pointers = []
for (let p = 0; p < 39500; p++) pointers.push(p)
for (let p = 188900; p < 189100; p++) pointers.push(p)
for (let p = 189100; p < 1237500; p += 97) pointers.push(p)
for (let p = 1237500; p < 1237700; p++) pointers.push(p)
for (let p = 1587500; p < 1587600; p++) pointers.push(p)
{
  const node = nodeDecoder('gb18030')
  const standard = standardDecoder('gb18030')
  let text = ''
  const four = []
  for (const p of pointers) {
    const s = standard(fourBytes(p))
    if (node(fourBytes(p)) !== s) four.push(p)
    text += `${s}\n`
  }
  report.push(`gb18030 four bytes: Node differs at ${four.length} of ${pointers.length} pointers ${four.slice(0, 40)}`)
  line()
  line('/// The four-byte sequences of gb18030 at the pointers that oracle_tests.blood goes through.')
  line(`priv const FOUR_BYTE_ORACLE: str = "${digest(text)}"`)
}

// Random inputs made of pieces that mean something in one encoding or another, so that every mode and
// every kind of error comes up often. oracle_tests.blood makes the same bytes from the same numbers.
const UTF8_LEADS = [0xc1, 0xc2, 0xdf, 0xe0, 0xe4, 0xed, 0xef, 0xf0, 0xf1, 0xf4, 0xf5]
const SPECIAL = [0x00, 0x0a, 0x0e, 0x1b, 0x24, 0x28, 0x40, 0x5c, 0x7e, 0x7f, 0x80, 0x8e, 0x8f, 0xa0, 0xff]
let seed = 1
const next = (n) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
  return (seed >>> 16) % n
}
function randomPiece(out) {
  const kind = next(8)
  if (kind === 0) out.push(0x81 + next(0x7e), 0x81 + next(0x7e))
  else if (kind === 1) out.push(0x81 + next(0x7e), 0x21 + next(0x5e))
  else if (kind === 2) out.push(0x81 + next(0x7e), 0x30 + next(10), 0x81 + next(0x7e), 0x30 + next(10))
  else if (kind === 3) out.push(0x1b, [0x24, 0x28][next(2)], [0x40, 0x42, 0x49, 0x4a][next(4)])
  else if (kind === 4) {
    out.push(UTF8_LEADS[next(11)])
    for (let more = next(4); more > 0; more--) out.push(0x80 + next(0x40))
  } else if (kind === 5) out.push(0xd8 + next(8), next(256))
  else if (kind === 6) out.push(0x21 + next(0x5e), 0x21 + next(0x5e))
  else out.push(SPECIAL[next(15)])
}
function randomInput() {
  const out = []
  for (let pieces = next(8); pieces > 0; pieces--) randomPiece(out)
  return Uint8Array.from(out)
}
line()
line('/// What 3000 inputs of random bytes decode to. An input that has an error adds a `!`.')
line('priv const FUZZ_ORACLE: [(str, str); 13] = [')
for (const label of ['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'gbk', 'big5', 'euc-jp', 'iso-2022-jp', 'shift_jis',
  'euc-kr', 'windows-1252', 'windows-874', 'iso-8859-7']) {
  const multi = /^(g|b|euc|iso-2022|shift)/.test(label)
  const standard = multi ? standardDecoder(label)
    : (bytes) => new StandardDecoder(label, { ignoreBOM: true }).decode(bytes)
  const fatal = (bytes) => {
    try {
      if (multi) multibyteDecoder(label, false)(bytes)
      else new StandardDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes)
      return ''
    } catch {
      return '!'
    }
  }
  seed = 1
  let text = ''
  let differ = 0
  for (let n = 0; n < 3000; n++) {
    const bytes = randomInput()
    const s = standard(bytes)
    text += `${s}${fatal(bytes)}\n`
    if (nodeDecoder(label)(bytes) !== s) differ++
  }
  report.push(`random ${label}: Node differs in ${differ} of 3000`)
  line(`    ("${label}", "${digest(text)}"),`)
}
line(']')

// Random broken pages and headers, against a second implementation.
// It works on strings, where sniff.blood and response.blood work on bytes.
const WHITE = '\\t-\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const trimStart = (t) => t.replace(new RegExp(`^[${WHITE}]+`), '')
const trim = (t) => trimStart(t).replace(new RegExp(`[${WHITE}]+$`), '')
const trimQuotes = (t) => t.replace(/^["']+/, '').replace(/["']+$/, '')
const lower = (t) => t.replace(/[A-Z]/g, (c) => c.toLowerCase())
const strip = (t, prefix) => (t.startsWith(prefix) ? t.slice(prefix.length) : undefined)
const search = (t, pattern) => (t.search(pattern) < 0 ? t.length : t.search(pattern))
const encodingFor = (label) => second.labels.get(lower(label.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')))

function charsetFromContentType(header) {
  for (const part of header.split(';')) {
    const trimmed = trim(part)
    let rest = strip(trimmed, 'charset=') ?? strip(trimmed, 'Charset=')
    if (rest !== undefined) {
      const value = trim(trimQuotes(rest))
      if (value) return lower(value)
    }
    rest = strip(lower(trimmed), 'charset')
    if (rest === undefined) continue
    rest = strip(trimStart(rest), '=')
    if (rest === undefined) continue
    const value = trimQuotes(trim(rest))
    if (value) return value
  }
  return undefined
}

function metaAttribute(tag, target) {
  let rest = strip(tag, '<meta')
  if (/^[^\t\n\f\r >/]/.test(rest)) return undefined
  while (rest) {
    rest = rest.replace(/^[\t\n\f\r /]+/, '')
    if (!rest || rest.startsWith('>')) break
    const nameEnd = search(rest, /[\t\n\f\r =>/]/)
    if (nameEnd === 0) {
      rest = rest.slice(1)
      continue
    }
    const name = rest.slice(0, nameEnd)
    rest = trimStart(rest.slice(nameEnd))
    let value = ''
    if (rest.startsWith('=')) {
      const after = trimStart(rest.slice(1))
      if (after[0] === '"' || after[0] === "'") {
        const end = after.indexOf(after[0], 1)
        value = end < 0 ? after.slice(1) : after.slice(1, end)
        rest = end < 0 ? '' : after.slice(end + 1)
      } else {
        const end = search(after, /[\t\n\f\r >/]/)
        value = after.slice(0, end)
        rest = after.slice(end)
      }
    }
    if (name === target) return value
  }
  return undefined
}

function sniffMetaCharset(bytes) {
  const s = lower(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, 1024)))
  let pos = 0
  let rawText
  while (s.indexOf('<', pos) >= 0) {
    const start = s.indexOf('<', pos)
    const rest = s.slice(start)
    if (rawText) {
      const tail = strip(strip(rest, '</') ?? '', rawText)
      if (tail === undefined || !/^[\t\n\f\r />]/.test(tail)) {
        pos = start + 1
        continue
      }
      rawText = undefined
    }
    if (rest.startsWith('<!--')) {
      pos = rest.indexOf('-->') < 0 ? s.length : start + rest.indexOf('-->') + 3
      continue
    }
    const closing = rest.startsWith('</')
    const nameStart = start + (closing ? 2 : 1)
    const tail = s.slice(nameStart)
    if (!/^[A-Za-z!?]/.test(tail)) {
      pos = start + 1
      continue
    }
    const nameEnd = nameStart + search(tail, /[\t\n\f\r />]/)
    const name = s.slice(nameStart, nameEnd)
    let quote
    let beforeValue = false
    let unquoted = false
    let end = s.length
    for (let i = nameEnd; i < s.length; i++) {
      const c = s[i]
      if (/^[!?]/.test(name) || (!quote && c === '>')) {
        if (c !== '>') continue
        end = i
        break
      }
      if (quote) {
        if (c === quote) quote = undefined
      } else if (/[\t\n\f\r ]/.test(c)) unquoted = false
      else if (beforeValue) {
        beforeValue = false
        if (c === "'" || c === '"') quote = c
        else unquoted = true
      } else if (!unquoted && c === '=') beforeValue = true
    }
    if (end === s.length && bytes.length <= 1024) break
    const tag = s.slice(start, end)
    pos = Math.min(end + 1, s.length)
    if (closing) continue
    if (name === 'plaintext') break
    if (['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes'].includes(name)) rawText = name
    if (name !== 'meta') continue
    const direct = encodingFor(metaAttribute(tag, 'charset') || '-')
    if (direct) return direct
    if (metaAttribute(tag, 'http-equiv') !== 'content-type') continue
    const legacy = encodingFor(charsetFromContentType(metaAttribute(tag, 'content') ?? '') ?? '-')
    if (legacy) return legacy
  }
  return undefined
}

// The part of `decode_devtools_response_body` that picks an encoding.
function devtoolsEncoding(bytes, header) {
  let quoted = false
  let escaped = false
  const parts = ['']
  for (const c of header) {
    if (c === ';' && !quoted && !escaped) {
      parts.push('')
      continue
    }
    parts[parts.length - 1] += c
    if (escaped) escaped = false
    else if (quoted && c === '\\') escaped = true
    else if (c === '"') quoted = !quoted
  }
  const mime = lower(trim(parts[0]))
  for (const part of parts.slice(1)) {
    const start = trimStart(part)
    const at = start.indexOf('=')
    if (at < 0 || lower(start.slice(0, at)) !== 'charset') continue
    const value = trim(start.slice(at + 1))
    let label = value
    if (value.startsWith('"')) {
      label = ''
      const chars = [...value.slice(1)]
      while (chars.length > 0) {
        const c = chars.shift()
        if (c === '"') break
        label += c === '\\' ? chars.shift() ?? '' : c
      }
    }
    if (!label) break
    return encodingFor(label) ?? 'windows-1252'
  }
  if (mime === 'text/html') return sniffMetaCharset(bytes) ?? 'utf-8'
  if (mime === 'text/xml' || mime === 'application/json' || mime.endsWith('+json')) return 'utf-8'
  if (/^[^]*\/[^]*\+xml$/.test(mime)) return 'utf-8'
  if (mime.startsWith('text/') && mime !== 'text/xsl') return 'windows-1252'
  return undefined
}

const PAGE = ['<', '<meta', '<META ', ' charset', 'charset=', '=', '"', "'", '>', '/', ' ', '<!--', '-->', '<script', '</script',
  '</ScRiPt>', '<title>', '</title', '<plaintext', '<!', '<?', ' http-equiv=', 'content-type', ' content=', ';', 'gbk',
  'Big5', 'euc-kr', 'nonsense', '\u00a0', 'é', '\u000b', '\u3000', '\n', '<div title=', '<meta charset=gbk>',
  '<meta http-equiv="Content-Type" content="text/html; charset=big5">']
const HEADER = ['text/html', 'text/plain', 'image/svg+xml', 'application/json', 'text/xsl', ';', '; ', 'charset', 'Charset=',
  'CHARSET=', 'charset=', '=', '"', "'", ' ', '\\', 'gbk', 'Big5', 'nonsense', '\u00a0', '\u3000', '\t', 'é', '; charset=gbk',
  ';charset="big5"', "; Charset='gbk'", '; CHARSET = Big5', '; charset=', '; charset="', 'gbk;', 'big5"']
const quoted = (t) => `"${t.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t')
  .replace(/[\u000b\u00a0\u3000]/g, (c) => `\\u{${c.codePointAt(0).toString(16)}}`)}"`
const strings = (name, items) => {
  line()
  line(`priv const ${name}: [str; ${items.length}] = [`)
  for (let i = 0; i < items.length; i += 6) line(`    ${items.slice(i, i + 6).map(quoted).join(', ')},`)
  line(']')
}
strings('PAGE_PIECES', PAGE)
strings('HEADER_PIECES', HEADER)
{
  seed = 1
  const utf8 = new TextEncoder()
  const names = new Map()
  const devtools = new Map()
  let text = ''
  for (let n = 0; n < 6000; n++) {
    let header = ''
    for (let k = next(10); k > 0; k--) header += HEADER[next(HEADER.length)]
    let page = ''
    // Every eighth page is long enough for the limit of 1024 bytes to cut it.
    if (n % 8 === 0) page = ' '.repeat(960 + next(64))
    for (let k = next(24); k > 0; k--) page += PAGE[next(PAGE.length)]
    const bytes = utf8.encode(page)
    const fromHeader = encodingFor(charsetFromContentType(header) ?? '-')
    const sniffed = sniffMetaCharset(bytes)
    const shown = bytes.length === 0 ? 'utf-8' : devtoolsEncoding(bytes, header)
    let body = 'none'
    if (shown) {
      try {
        body = new StandardDecoder(shown, { fatal: true }).decode(bytes)
      } catch {
        body = 'none'
      }
    }
    const found = `${fromHeader ?? '-'} ${sniffed ?? '-'}`
    names.set(found, (names.get(found) ?? 0) + 1)
    devtools.set(shown, (devtools.get(shown) ?? 0) + 1)
    text += `${found} ${body}\n`
  }
  report.push(`detection: ${[...names].map(([k, v]) => `${k}: ${v}`).join(', ')}`)
  report.push(`devtools: ${[...devtools].map(([k, v]) => `${k}: ${v}`).join(', ')}`)
  line()
  line('/// What 6000 random headers and pages declare, and the text that DevTools shows.')
  line(`priv const DETECTION_ORACLE: str = "${digest(text)}"`)
}

// Every character above ASCII in planes 0 to 2, as one URL query.
line()
line('/// U+0080 to U+2FFFF as a URL query in each encoding.')
const encodings = ['gb18030', 'gbk', 'big5', 'euc-jp', 'iso-2022-jp', 'shift_jis', 'euc-kr', 'x-user-defined',
  ...singleByte.map((n) => n.toLowerCase())]
line(`priv const QUERY_ORACLE: [(str, str); ${encodings.length}] = [`)
const percent = (bytes, from, to) => {
  let text = ''
  for (let i = from; i < to; i++) text += `%${hex(bytes[i]).toUpperCase()}`
  return text
}
const all = []
for (let c = 0x80; c < 0x30000; c++) if (c < 0xd800 || c > 0xdfff) all.push(c)
for (const label of encodings) {
  let text = ''
  const single = singleByte.findIndex((n) => n.toLowerCase() === label)
  if (single >= 0 || label === 'x-user-defined') {
    const index = single >= 0 ? singleByteIndexes[single] : [...HIGH].map((b) => 0xf780 + b - 0x80)
    for (const c of all) {
      const at = index.indexOf(c)
      text += at < 0 ? `%26%23${c}%3B` : `%${hex(at + 128).toUpperCase()}`
    }
  } else {
    let last = 0
    const encode = multibyteEncoder(label, (c, bytes, i) => {
      text += `${percent(bytes, last, i)}%26%23${c}%3B`
      last = i
      return 0
    })
    const bytes = encode(String.fromCodePoint(...all.slice(0, 1000)) +
      Array.from({ length: Math.ceil((all.length - 1000) / 1000) }, (_, k) =>
        String.fromCodePoint(...all.slice(1000 + k * 1000, 2000 + k * 1000))).join(''))
    text += percent(bytes, last, bytes.length)
  }
  line(`    ("${label}", "${digest(text)}"),`)
}
line(']')

// Every label, from the other copy of the standard's list.
line()
line('/// Every label and the name of its encoding, from the copy that labels.blood was not made from.')
line(`priv const LABEL_ORACLE: [(str, str); ${second.labels.size}] = [`)
for (const [label, name] of [...second.labels].sort()) line(`    ("${label}", "${name}"),`)
line(']')

console.log(report.join('\n'))
console.log(`Node ${process.version}, ICU ${process.versions.icu}, ${gb18030Ranges.length} ranges`)
if (failures.length > 0) {
  console.error(`${failures.length} failures\n${failures.slice(0, 20).join('\n')}`)
  process.exit(1)
}
fs.writeFileSync(path.join(import.meta.dirname, '../oracle_data_tests.blood'), `${out.join('\n')}\n`)
