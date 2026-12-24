// Fetches real pages with the built `vein` command, once each, and looks for what a reader would see there.
// It needs the internet, so it is run by hand and not with the other tests.
//
//     node apps/vein/live.mjs out/vein
import { execFile } from 'node:child_process'

const program = process.argv[2]
const pages = [
  {
    url: 'https://en.wikipedia.org/wiki/Vein',
    text: [/^Vein$/m, /blood vessels/i],
  },
  {
    url: 'https://www.iana.org/domains/reserved',
    text: [/Reserved Domains/i, /example\.com/i],
  },
  {
    url: 'https://httpbin.org/html',
    options: ['--browser-headers', '--require', 'h1', '--select', 'h1'],
    text: [/^Herman Melville - Moby-Dick\n?$/],
  },
]

const run = (args) =>
  new Promise((done) => execFile(program, args, { timeout: 60000, maxBuffer: 1 << 28 }, (error, out, err) => done({ code: error ? error.code : 0, out, err })))

let wrong = 0
let turnedAway = 0
for (const page of pages) {
  const host = new URL(page.url).host
  const started = Date.now()
  const r = await run(['fetch', page.url, '--obey-robots', '--dump', 'text', ...(page.options ?? [])])
  const refused = /the server answered (401|403|429|503)/.exec(r.err)
  if (refused) {
    turnedAway++
    console.log(`REFUSED ${host}: the site answers ${refused[1]} to this client`)
    continue
  }
  const missing = page.text.filter((t) => !t.test(r.out))
  if (r.code !== 0 || missing.length) {
    wrong++
    console.log(`FAIL ${host}: status ${r.code}, without ${missing.join(' and ')} ${r.err.trim()}`)
    continue
  }
  console.log(`ok ${host}: ${r.out.length} characters of text in ${Date.now() - started} ms`)
}
// 3: every page that came was right, but some did not come.
process.exitCode = wrong ? 1 : turnedAway ? 3 : 0
