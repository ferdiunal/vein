// Runs the built `vein` command against a small site on 127.0.0.1 and compares what it prints.
//
//     node apps/vein/check.mjs out/vein
import http from 'node:http'
import { execFile } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const program = process.argv[2]
const html = (s, headers = {}) => [200, { 'content-type': 'text/html; charset=utf-8', ...headers }, s]
const to = (location, status = 302, headers = {}) => [status, { location, ...headers }, 'moved']
const articleData = '{"article":{"title":"Güneş  & <Ay>","year":2026}}'
const heading = 'h1[data-section=astronomy]'
const interstitial = '<h1>Güvenlik</h1><iframe src="/check"></iframe>'
const saved = '<h1 data-section="astronomy">Güneş Sistemi</h1><p class="author">Işık</p><a href="notes">Notlar</a>'
let hits = []
let robotsWithBrowserHeaders = false

function hasBrowserHeaders(h) {
  const major = /Chrome\/(\d+)\./.exec(h['user-agent'])?.[1]
  return major && h['sec-ch-ua']?.includes(`"Google Chrome";v="${major}"`)
    && /^"(Linux|macOS|Windows)"$/.test(h['sec-ch-ua-platform']) && h['sec-ch-ua-mobile'] === '?0'
    && h['upgrade-insecure-requests'] === '1' && h.accept?.includes('image/avif')
    && h['sec-fetch-site'] === 'none' && h['sec-fetch-mode'] === 'navigate'
    && h['sec-fetch-user'] === '?1' && h['sec-fetch-dest'] === 'document'
}

function article({ headers }) {
  if (!hasBrowserHeaders(headers)) return [403, { 'content-type': 'text/html' }, '<p>refused</p>']
  return html(`<h1>Gökyüzü</h1><script type="application/json" id="article-data">${articleData}</script>`)
}

const site = {
  '/': () => html('<title>Ana</title><h1>Merhaba  dünya</h1><p>Bir <b>iki</b></p><script>no()</script><a href="b?q=1#x">b</a><a href="//other.example/">o</a><a href="http://[bad">bad</a>'),
  '/based': () => html('<base href="https://cdn.example/dir/"><a class=l href="x">x</a><a href="/y">y</a>'),
  '/turkish': () => [200, { 'content-type': 'text/html' }, Buffer.from('<meta charset=windows-1254><p>\xdeehir \xfd\xfe\xfd\xf0\xfd', 'latin1')],
  '/zipped': () => html(gzipSync('<p>zip</p>'), { 'content-encoding': 'gzip' }),
  '/one': () => to('/two', 301, { 'set-cookie': ['a=1; Path=/', 'b=2; Path=/elsewhere', 'c=3; Domain=example.com'] }),
  '/two': () => to('three?x=1', 307, { 'set-cookie': 'd=4' }),
  '/three?x=1': (r) => html(`<p>cookie: ${r.headers.cookie}</p><p>agent: ${r.headers['user-agent']}</p><p>x: ${r.headers['x-test']}</p>`),
  '/latest': () => to('/article'),
  '/near': () => to('/secrets'),
  '/away': () => to(`${origin(elsewhere)}/secrets`),
  '/there-and-back': () => to(`${origin(elsewhere)}/return`),
  '/return': () => to(`${origin(server)}/secrets`),
  '/secrets': ({ headers: h }) => html(`<p>${h.authorization} ${h['proxy-authorization']} ${h.cookie} ${h['x-test']}</p>`),
  '/article': article,
  '/interstitial': () => html(interstitial),
  '/headers': ({ headers: h }) => html(`<p>${h['user-agent']} ${h.accept} ${h['sec-fetch-mode']}</p>`),
  '/loop': () => to('/loop'),
  '/file': () => to('file:///etc/passwd'),
  '/missing': () => [404, { 'content-type': 'text/html' }, '<p>nothing here</p>'],
  '/data': () => [200, { 'content-type': 'application/json' }, '{"a":"<b>ş</b>"}'],
  '/cut': () => [200, { 'content-type': 'text/html', 'content-length': '1000' }, '<p>half', 'cut'],
  '/robots.txt': () => [200, { 'content-type': 'text/plain' },
    'User-agent: *\nDisallow: /\n\nUser-agent: Chrome\nDisallow: /based\n\nUser-agent: Vein\nDisallow: /private\nDisallow: /three\n'],
  '/private': () => html('<p>private</p>'),
}

const origin = (s) => `http://127.0.0.1:${s.address().port}`

function answer(request, response) {
  hits.push(request.url)
  if (request.url === '/robots.txt') robotsWithBrowserHeaders = hasBrowserHeaders(request.headers)
  const [status, headers, body, end] = (site[request.url] ?? site['/missing'])(request)
  response.writeHead(status, headers)
  if (end !== 'cut') return response.end(body)
  response.write(body)
  setTimeout(() => response.destroy(), 100)
}

const server = http.createServer(answer)
// The same site on another port, which makes it another origin.
const elsewhere = http.createServer(answer)

const run = (args, env = {}, input = '') =>
  new Promise((done, reject) => {
    const child = execFile(program, args, { env: { ...process.env, ...env }, timeout: 30000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err }))
    // Usage errors can close the pipe before the command reads anything.
    child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') reject(error) })
    child.stdin.end(input)
  })

let failed = 0
function same(what, got, expected) {
  if (got === expected) return
  failed++
  console.log(`FAIL ${what}\n  got      ${JSON.stringify(got)}\n  expected ${JSON.stringify(expected)}`)
}
function has(what, got, part) {
  if (got.includes(part)) return
  failed++
  console.log(`FAIL ${what}\n  got ${JSON.stringify(got)}\n  without ${JSON.stringify(part)}`)
}

for (const s of [server, elsewhere]) await new Promise((ready) => s.listen(0, '127.0.0.1', ready))
{
  const base = origin(server)
  const open = (path, ...more) => run(['fetch', base + path, '--allow-private-network', ...more])
  const parse = (input, ...more) => run(['parse', base + '/science/article', ...more], {}, input)

  let r = await open('/', '--dump', 'text')
  same('text', r.out, 'Merhaba dünya\n\nBir iki\n\nbobad\n')
  same('text code', r.code, 0)
  same('links', (await open('/', '--dump', 'links')).out, `${base}/b?q=1#x\nhttp://other.example/\n`)
  same('links with a base', (await open('/based', '--dump', 'links')).out, 'https://cdn.example/dir/x\nhttps://cdn.example/y\n')
  same('links of one element', (await open('/based', '--dump', 'links', '--select', '.l')).out, 'https://cdn.example/dir/x\n')
  same('html', (await open('/zipped')).out, '<html><head></head><body><p>zip</p></body></html>\n')
  same('select', (await open('/', '--select', 'h1, b')).out, '<h1>Merhaba  dünya</h1>\n<b>iki</b>\n')
  same('windows-1254', (await open('/turkish', '--dump', 'text')).out, 'Şehir ışığı\n')
  same('json stays as it is', (await open('/data')).out, '{"a":"<b>ş</b>"}')

  hits = []
  r = await open('/article', '--dump', 'text')
  same('no retry on refusal', `${r.code} ${r.out}${r.err}${hits}`, '0 refused\nvein: the server answered 403\n/article')
  r = await open('/latest', '--browser-headers', '--obey-robots', '--require', 'h1', '--select', 'script#article-data', '--dump', 'content')
  same('browser headers on robots.txt', robotsWithBrowserHeaders, true)
  same('script data after a redirect', `${r.code} ${r.err}${r.out}`, `0 ${articleData}\n`)
  same('script data stays hidden', (await open('/article', '--browser-headers', '--dump', 'text')).out, 'Gökyüzü\n')
  r = await open('/headers', '--user-agent', 'MyClient', '--header', 'accept: text/plain', '--browser-headers', '--header', 'Sec-Fetch-Mode: cors', '--dump', 'text')
  same('explicit headers win', r.out, 'MyClient text/plain cors\n')
  for (const [path, css] of [['/interstitial', heading], ['/data', 'b']]) {
    r = await open(path, '--require', css)
    same(`--require rejects ${path} despite HTTP 200`, r.code, 1)
    same(`no output for ${path}`, r.out, '')
    has(`reason for rejecting ${path}`, r.err, '--require')
  }

  r = await open('/one', '--dump', 'text', '--header', 'X-Test: yes', '--verbose')
  same('redirects with cookies', r.out, 'cookie: a=1; d=4\n\nagent: Vein/0.2.0 (+https://github.com/ferdiunal/vein)\n\nx: yes\n')
  same('verbose', r.err, `vein: 301 ${base}/one\nvein: 307 ${base}/two\nvein: 200 ${base}/three?x=1\n`)
  const secrets = ['--header', 'Authorization: Bearer key', '--header', 'proxy-authorization: Basic key', '--header', 'COOKIE: id=key', '--header', 'X-Test: yes']
  for (const [path, reached] of [
    ['/near', 'Bearer key Basic key id=key yes'],
    ['/away', 'undefined undefined undefined yes'],
    ['/there-and-back', 'undefined undefined undefined yes'],
  ]) {
    same(`credentials after ${path}`, (await open(path, '--dump', 'text', ...secrets)).out, `${reached}\n`)
  }
  hits = []
  r = await open('/loop')
  same('endless redirects', `${r.code} ${r.err} ${hits.length}`, '1 vein: more than 20 redirects\n 21')
  r = await open('/file')
  same('no files', `${r.code} ${r.out}${r.err}`, '1 vein: only http and https can be opened, not file\n')
  r = await open('/missing', '--dump', 'text')
  same('404', `${r.code} ${r.out}${r.err}`, '0 nothing here\nvein: the server answered 404\n')
  r = await open('/cut', '--dump', 'text')
  same('half a page', `${r.code} ${r.out}`, '1 half\n')
  has('half a page', r.err, 'vein: the page is not complete: ')

  same('robots.txt is off by default', (await open('/private', '--dump', 'text')).out, 'private\n')
  for (const [path, ...args] of [
    ['/private'],
    ['/private', '--browser-headers'], // Vein rules still apply.
    ['/based', '--browser-headers'], // Chrome rules apply too.
    ['/article', '--browser-headers', '--header', 'User-Agent: Other'], // The wildcard group.
  ]) {
    hits = []
    r = await open(path, '--obey-robots', ...args)
    same(`robots.txt ${path} ${args}`, `${r.code} ${r.err}${hits}`, '1 vein: robots.txt of 127.0.0.1 does not allow this page\n/robots.txt')
  }
  r = await open('/one', '--obey-robots')
  same('robots.txt after a redirect', `${r.code} ${r.err}`, '1 vein: robots.txt of 127.0.0.1 does not allow this page\n')
  same('robots.txt allows the rest', (await open('/based', '--obey-robots', '--select', '.l')).code, 0)

  hits = []
  for (const host of [base, base.replace('127.0.0.1', 'localhost'), base.replace('127.0.0.1', '[::ffff:127.0.0.1]'), base.replace('127.0.0.1', '2130706433')]) {
    r = await run(['fetch', host + '/'])
    same(`${host} is private`, r.code, 1)
    has(`${host} is private`, r.err, 'is on a private network')
  }
  r = await run(['fetch', 'http://127.0.0.1/', '--proxy', base])
  has('private behind a proxy', r.err, 'is on a private network')
  same('nobody was asked', hits.length, 0)
  same('allowed by the environment', (await run(['fetch', base + '/zipped', '--select', 'p'], { VEIN_ALLOW_PRIVATE_NETWORK: '1' })).out, '<p>zip</p>\n')

  r = await open('/', '--select', '..')
  same('a broken selector', `${r.code} ${r.err}`, '1 vein: --select has no valid selector\n')
  const file = `${process.env.TMPDIR ?? '/tmp'}/vein-check-${process.pid}.html`
  r = await open('/zipped', '--select', 'p', '-o', file)
  same('a file', `${r.code} ${r.out}${readFileSync(file, 'utf8')}`, '0 <p>zip</p>\n')

  hits = []
  r = await parse(saved, '--require', heading, '--select', '.author', '--dump', 'text')
  same('select independently of the required heading', `${r.code} ${r.out}`, '0 Işık\n')
  same('saved links', (await parse(saved, '--dump', 'links')).out, `${base}/science/notes\n`)
  r = await parse(saved, '--select', heading, '--dump', 'text', '-o', file)
  same('UTF-8 without a meta tag', `${r.code} ${r.out}${readFileSync(file, 'utf8')}`, '0 Güneş Sistemi\n')
  r = await parse(interstitial, '--require', heading, '-o', file)
  same('a missing heading preserves the file', `${r.code} ${r.out}${readFileSync(file, 'utf8')}`, '1 Güneş Sistemi\n')
  rmSync(file)
  r = await parse(saved, '--require', '..')
  same('a broken requirement', `${r.code} ${r.out}${r.err}`, '1 vein: --require has no valid selector\n')
  same('parse needs a base URL', (await run(['parse'])).code, 2)
  for (const args of [['--browser-headers'], ['--timeout', '5']]) {
    same(`parse refuses ${args[0]}`, (await parse(saved, ...args)).code, 2)
  }
  same('parse never requests the base URL', hits.length, 0)
  r = await run([])
  has('help', r.out, 'Usage: vein fetch URL')
  same('version', (await run(['--version'])).out, 'vein 0.2.0\n')
  same('wrong usage', (await run(['fetch'])).code, 2)

  console.log(failed ? `${failed} checks failed` : 'every check passed')
  for (const s of [server, elsewhere]) { s.closeAllConnections(); s.close() }
  process.exitCode = failed ? 1 : 0
}
