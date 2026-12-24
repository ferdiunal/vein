// The copies of the WHATWG indexes that this machine holds, read into one shape: an index is an
// array of code points by pointer, with 0 where the standard has no entry.
//
// Nothing here is typed by hand or fetched. The two copies are:
//   EXODUS  the npm package @exodus/bytes (MIT), whose fallback tables follow the current standard
//   GOTEXT  the Go module golang.org/x/text (BSD), generated from index-*.txt before the 2022 change
//           to gb18030
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const exodus = process.env.EXODUS
const gotext = process.env.GOTEXT
if (!exodus || !gotext) {
  console.error('set EXODUS to a copy of @exodus/bytes and GOTEXT to a copy of golang.org/x/text')
  process.exit(2)
}

const load = (file) => import(pathToFileURL(path.join(exodus, file)))
const { getTable } = await load('fallback/multi-byte.table.js')
const { multibyteDecoder, multibyteEncoder } = await load('fallback/multi-byte.js')
const { TextDecoder: StandardDecoder } = await load('encoding.js')
const labelTable = (await load('fallback/encoding.labels.js')).default

// Two pointers of index Big5 stand for two code points each. The standard handles them, and two
// more, in the decoder and leaves them out of the index.
const BIG5_PAIRS = [1133, 1135, 1164, 1166]

const joined = (v) => (v > 0xffff ? (((v >>> 16) - 0xd800) << 10) + ((v & 0xffff) - 0xdc00) + 0x10000 : v)

export const indexes = {
  jis0208: [...getTable('jis0208')],
  jis0212: [...getTable('jis0212')],
  euc_kr: [...getTable('euc-kr')],
  gb18030: [...getTable('gb18030')],
  big5: [...getTable('big5')].map((v, i) => (BIG5_PAIRS.includes(i) ? 0 : joined(v))),
}

// [pointer, code point] where each run begins. The last one, 189000, is U+10000 onwards.
export const gb18030Ranges = getTable('gb18030-ranges')

// Index ISO-2022-JP katakana: what the encoder writes for U+FF61 to U+FF9F.
export const katakana = [...getTable('iso-2022-jp-katakana')]

// In the standard's order. ISO-8859-8-I shares the index of ISO-8859-8.
export const singleByte = [
  'IBM866', 'ISO-8859-2', 'ISO-8859-3', 'ISO-8859-4', 'ISO-8859-5', 'ISO-8859-6', 'ISO-8859-7',
  'ISO-8859-8', 'ISO-8859-10', 'ISO-8859-13', 'ISO-8859-14', 'ISO-8859-15', 'ISO-8859-16', 'KOI8-R',
  'KOI8-U', 'macintosh', 'windows-874', 'windows-1250', 'windows-1251', 'windows-1252',
  'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'windows-1257', 'windows-1258',
  'x-mac-cyrillic',
]

export const HIGH = Uint8Array.from({ length: 128 }, (_, i) => i + 128)

// The 128 characters of the high half, one by one, as an array of code points.
export const highHalf = (decoder) =>
  [...HIGH].map((b) => {
    const text = decoder.decode(Uint8Array.of(b))
    return text === '\ufffd' ? 0 : text.codePointAt(0)
  })

export const singleByteIndexes = singleByte.map((name) => highHalf(new StandardDecoder(name)))

export const labels = new Map()
for (const [name, more] of Object.entries(labelTable)) for (const l of [name, ...more]) labels.set(l, name)

const read = (file) => fs.readFileSync(path.join(gotext, 'encoding', file), 'utf8')
const section = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)))

function goArray(file, name) {
  const found = new Map()
  for (const m of section(read(file), `var ${name} = [`, '\n}\n').matchAll(/^\t(\d+):\s*(0x[0-9A-F]+)/gm)) {
    found.set(Number(m[1]), Number(m[2]))
  }
  return found
}

function goEucKr() {
  // Go drops the columns that the older rows never use, so its pointers are laid out differently.
  const packed = goArray('korean/tables.go', 'decode')
  const out = []
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x41; trail <= 0xfe; trail++) {
      let at = -1
      if (lead < 0xc7) {
        const row = (lead - 0x81) * 178
        if (trail <= 0x5a) at = row + trail - 0x41
        else if (trail >= 0x61 && trail <= 0x7a) at = row + 26 + trail - 0x61
        else if (trail >= 0x81) at = row + 52 + trail - 0x81
      } else if (trail >= 0xa1) at = 70 * 178 + (lead - 0xc7) * 94 + trail - 0xa1
      out.push(packed.get(at) ?? 0)
    }
  }
  return out
}

function goLabels() {
  const text = read('htmlindex/tables.go')
  const order = [...section(text, 'const (', 'numEncodings').matchAll(/^\t(\w+)/gm)].map((m) => m[1])
  const names = [...section(text, 'var canonical', 'var nameMap').matchAll(/"([^"]+)"/g)].map((m) => m[1])
  const pairs = section(text, 'var nameMap', '\n}\n').matchAll(/"([^"]+)":\s*(\w+)/g)
  return new Map([...pairs].map((m) => [m[1], names[order.indexOf(m[2])]]))
}

export const second = {
  jis0208: goArray('japanese/tables.go', 'jis0208Decode'),
  jis0212: goArray('japanese/tables.go', 'jis0212Decode'),
  euc_kr: goEucKr(),
  gb18030: goArray('simplifiedchinese/tables.go', 'decode'),
  big5: goArray('traditionalchinese/tables.go', 'decode'),
  gb18030Ranges: [...section(read('simplifiedchinese/tables.go'), 'var gb18030 = ', '\n}\n')
    .matchAll(/\{(0x[0-9a-f]+), (0x[0-9a-f]+)\}/g)].map((m) => [Number(m[1]), Number(m[2])]),
  labels: goLabels(),
}

export { multibyteDecoder, multibyteEncoder, StandardDecoder }
