// Fetches real pages with the built `vein` command, once each, and looks for what a reader would see there.
// It needs the internet, so it is run by hand and not with the other tests.
//
//     node apps/vein/live.mjs out/vein
import { execFile } from 'node:child_process'

const program = process.argv[2]
const pages = [
  {
    url: 'https://en.wikipedia.org/wiki/Wikipedia_talk:Signs_of_AI_writing',
    text: [/^Wikipedia talk:Signs of AI writing$/m],
  },
  {
    url: 'https://www.trendyol.com/nutriful/ibn-i-sina-sirkengebin-prebiyotik-macunu-p-746559802',
    text: [/^Nutriful Ibn-i Sina Sirkengebin Prebiyotik Macunu$/m, /\d[\d.,]* TL/, /Ürün Özellikleri/],
  },
  {
    url: 'https://www.hepsiburada.com/solo-ultra-tuvalet-kagidi-40-li-p-HBCV000042S2CH',
    text: [/Solo Ultra/i],
  },
]

const run = (args) =>
  new Promise((done) => execFile(program, args, { timeout: 60000, maxBuffer: 1 << 28 }, (error, out, err) => done({ code: error ? error.code : 0, out, err })))

let wrong = 0
let turnedAway = 0
for (const page of pages) {
  const host = new URL(page.url).host
  const started = Date.now()
  const r = await run(['fetch', page.url, '--obey-robots', '--dump', 'text'])
  const refused = /the server answered (401|403|429|503)/.exec(r.err)
  if (refused) {
    turnedAway++
    // The site's own decision. Vein says who it is and does not pretend to be another browser.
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
