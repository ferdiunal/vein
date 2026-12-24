// TEST ONLY. An HTTP/2 server for the tests, on Node's own implementation.
//
// node.mjs CERTIFICATE STREAMS, where STREAMS is how many requests it takes at once. It prints its port and
// its process id, and ends when its input closes, so it cannot outlive the test that started it.
import http2 from 'node:http2'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { brotliCompressSync, gzipSync } from 'node:zlib'

const pem = readFileSync(process.argv[2])
const big = Buffer.from('0123456789abcdef'.repeat(256 * 1024)) // 4 MB, four times the window
const text = Array.from({ length: 5000 }, (_, i) => `line ${i}\n`).join('')
let sessions = 0
const seen = new Map()
const count = (key) => { seen.set(key, (seen.get(key) ?? 0) + 1); return seen.get(key) }

const server = http2.createSecureServer({
  key: pem, cert: pem, settings: { maxConcurrentStreams: Number(process.argv[3]) }, maxHeaderListPairs: 1000,
  maxSendHeaderBlockLength: 400000, maxSessionMemory: 1000,
})
server.on('session', () => { sessions++ })
server.on('stream', (stream, headers, flags, raw) => {
  stream.on('error', () => {})
  const [path, query] = headers[':path'].split('?')
  const answer = (body, extra = {}) => { if (!stream.destroyed) { stream.respond({ ':status': 200, ...extra }); stream.end(body) } }
  const routes = {
    '/hello': () => answer('hello'),
    '/sessions': () => answer(String(sessions)),
    '/seen': () => answer(String(seen.get(query) ?? 0)),
    '/slow': () => setTimeout(() => answer('slow'), Number(query)),
    '/big': () => answer(big),
    '/packed': () => answer(brotliCompressSync(gzipSync(text)), { 'content-encoding': 'gzip, br' }),
    '/raw': () => {
      const hash = createHash('sha256'); let size = 0
      stream.on('data', (d) => { hash.update(d); size += d.length })
      stream.on('end', () => answer(JSON.stringify(raw) + ` ${size} ${hash.digest('hex')}`))
    },
    '/headers': () => {
      const many = { 'set-cookie': ['a=1', 'b=2'], 'x-long': 'v'.repeat(Number(query)) }
      for (let i = 0; i < 400; i++) many['x-' + i] = String(i)
      answer('', many)
    },
    '/trailers': () => {
      stream.respond({ ':status': 200 }, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'x-sum': '1' }))
      stream.end('body')
    },
    '/hints': () => { stream.additionalHeaders({ ':status': 103, link: '</a.css>' }); answer('after hints') },
    '/part': () => { stream.respond({ ':status': 200 }); stream.write('part') },
    '/gone': () => { stream.respond({ ':status': 200 }); stream.write('part', () => setTimeout(() => stream.destroy(new Error('gone')), 50)) },
    '/refuse': () => { if (count(query) === 1) stream.close(7); else answer('second time') },
    '/leave': () => {
      // Says goodbye without this request: only what came before it is still answered.
      if (count(query) > 1) return answer('on a new connection')
      stream.session.goaway(0, stream.id - 2)
      setTimeout(() => stream.session.destroy(), 200)
    },
    '/unread': () => { stream.pause() },
    '/early': () => { stream.respond({ ':status': 413 }); stream.end('too much'); stream.close(0) },
  }
  ;(routes[path] ?? (() => { stream.respond({ ':status': 404 }); stream.end() }))()
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port, process.pid))
process.stdin.on('end', () => process.exit(0)).resume()
