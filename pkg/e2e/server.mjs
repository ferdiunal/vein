// The site that pkg/e2e visits. It listens on 127.0.0.1 only and answers from memory.
//
//     node pkg/e2e/server.mjs FILE
//
// FILE gets the port and the process id. `node` can be a wrapper that leaves the server running when it is
// stopped, so stop the process with that id.
import http2 from 'node:http2'
import { writeFileSync } from 'node:fs'
import { brotliCompressSync, gzipSync } from 'node:zlib'

export const PAGES = 240
const TEXT = 'Şehir ışıkları, çığ, ağ ve İstanbul'
// Bytes of TEXT where a page is not UTF-8. Node cannot encode these itself.
const TURKISH = { Ş: 0xde, ş: 0xfe, ı: 0xfd, ğ: 0xf0, İ: 0xdd, Ğ: 0xd0 }
const windows1254 = (s) => Buffer.from([...s].map((c) => TURKISH[c] ?? c.charCodeAt(0)))

function page(n) {
  const turkish = n % 3 === 1
  const items = (n % 60) + 5
  let s = `<!doctype html><html><head><meta charset="${turkish ? 'windows-1254' : 'utf-8'}"><title>Sayfa ${n}</title>`
  s += `<style>.item > a:hover { color: red }</style><script>if (1 < 2) document.write("<li class=item>")</script></head><body>`
  s += `<h1 id=baslik>${TEXT} &amp; ${n}</h1><ul>`
  for (let i = 0; i < items; i++) s += `<li class="item ${i % 2 ? 'odd' : 'even'}" data-n=${i}><a href="/page/${(n + i) % PAGES}?a|b=%zz">link ${i}</a><b>x<i>y</b>z</i>`
  s += '</ul><table><tr><td>1<td>2<tr><td>3</table>'
  // Every sixth page is large, so that flow control has work to do.
  if (n % 6 === 0) s += `<div class=long>${'<p>Uzun bir metin parçası. <em>Vurgulu</em> kelimeler.'.repeat(1500)}</div>`
  const plain = turkish ? windows1254(s) : Buffer.from(s)
  const coding = ['identity', 'br', 'gzip', 'br'][n % 4]
  const body = coding === 'br' ? brotliCompressSync(plain) : coding === 'gzip' ? gzipSync(plain) : plain
  return { body, coding, type: n % 2 ? 'text/html' : `text/html; charset=${turkish ? 'windows-1254' : 'utf-8'}` }
}

const pages = Array.from({ length: PAGES }, (_, n) => page(n))
const server = http2.createServer({ settings: { maxConcurrentStreams: 200 } })
server.on('session', (s) => s.on('error', () => {}))
server.on('stream', (stream, headers) => {
  stream.on('error', () => {})
  const path = headers[':path']
  if (path === '/robots.txt') {
    stream.respond({ ':status': 200, 'content-type': 'text/plain' })
    return stream.end('User-agent: *\nDisallow: /\n\nUser-agent: Vein\nDisallow: /private\nAllow: /private/open\n')
  }
  if (path === '/cookies') {
    stream.respond({ ':status': 200, 'content-type': 'text/plain' })
    return stream.end(headers.cookie ?? '')
  }
  const n = Number(/^\/page\/(\d+)/.exec(path)?.[1] ?? NaN)
  const found = pages[n]
  if (!found) {
    stream.respond({ ':status': 404 })
    return stream.end()
  }
  stream.respond({
    ':status': 200,
    'content-type': found.type,
    ...(found.coding === 'identity' ? {} : { 'content-encoding': found.coding }),
    'set-cookie': [`last=${n}; Path=/; HttpOnly`, `seen${n % 4}=1; Path=/page`, 'evil=1; Domain=example.com'],
  })
  stream.end(found.body)
})
server.listen(0, '127.0.0.1', () => writeFileSync(process.argv[2], `${server.address().port} ${process.pid}`))

process.on('SIGTERM', () => process.exit(0))
