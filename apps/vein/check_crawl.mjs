// Runs `vein map` and `vein crawl` against small sites that try to break them, and compares what comes out.
//
//     node apps/vein/check_crawl.mjs out/vein
//
// The sites are behind a proxy on 127.0.0.1 that answers for every host itself. So they can have any name, no
// name is looked up, and nothing leaves this machine.
import http from 'node:http'
import net from 'node:net'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const program = process.argv[2]
const page = (body, headers = {}) => [200, { 'content-type': 'text/html; charset=utf-8', ...headers }, body]
const text = (body) => [200, { 'content-type': 'text/plain' }, body]
const xml = (body) => [200, { 'content-type': 'application/xml' }, body]
const to = (location) => [302, { location }, '']
const missing = [404, { 'content-type': 'text/html' }, '<a href="/from-an-error-page">x</a>']
const links = (...all) => all.map((href) => `<a href="${href}">${href.length}</a> `).join('')
const urlset = (...all) => `<urlset>${all.map((a) => `<url><loc>${a}</loc></url>`).join('')}</urlset>`
const index = (...all) => `<sitemapindex>${all.map((a) => `<sitemap><loc>${a}</loc></sitemap>`).join('')}</sitemapindex>`
/** Text that commands a terminal, or that breaks out of a line. */
const CONTROL = /[\0-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/

/** What each host answers. A function gets the path, the request and the response. `null` means that it did it all. */
let hosts = {}
/** Every request as `host/path`, and when it came. */
let hits = []
let times = []

function answer(request, response) {
  const url = new URL(request.url, 'http://direct.test')
  const host = request.url.startsWith('http') ? url.host : 'direct.test'
  const path = url.pathname + url.search
  hits.push(host + path)
  times.push(performance.now())
  const site = hosts[host] ?? {}
  const found = site[path] ?? site['*'] ?? missing
  const result = typeof found === 'function' ? found(path, request, response) : found
  if (result === null) return
  const [status, headers, body] = result ?? missing
  response.writeHead(status, headers)
  response.end(body)
}

const server = http.createServer(answer)
// https goes through a tunnel. Who asks for one is noted and turned away.
server.on('connect', (request, socket) => { hits.push(`CONNECT ${request.url}`); socket.end('HTTP/1.1 502 No\r\n\r\n') })
server.on('clientError', (_, socket) => socket.destroy())
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
const proxy = `http://127.0.0.1:${server.address().port}`

const folder = mkdtempSync(join(tmpdir(), 'vein-crawl-'))
let runs = 0

const run = (args) => new Promise((done) => {
  hits = []
  times = []
  const started = performance.now()
  execFile(program, args, { timeout: 60_000, maxBuffer: 1 << 28 }, (error, out, err) =>
    done({ code: error ? error.code ?? error.signal : 0, out, err, ms: performance.now() - started }))
})

/** Crawls into a new folder. `files` are the names there and what is in them. */
async function crawl(address, ...more) {
  const output = join(folder, `${++runs}`, 'pages')
  const result = await run(['crawl', address, '--output', output, '--proxy', proxy, ...(more.includes('--delay') ? [] : ['--delay', '0']), ...more])
  const files = {}
  try { for (const name of readdirSync(output)) files[name] = readFileSync(join(output, name), 'utf8') } catch {}
  // Nothing else may appear next to the folder.
  let around = []
  try { around = readdirSync(join(folder, `${runs}`)) } catch {}
  same(`only the folder of run ${runs}`, around.filter((n) => n !== 'pages').join(), '')
  same(`no commands from run ${runs}`, CONTROL.test(result.out + result.err + Object.keys(files).join('')), false)
  return { ...result, files, names: Object.keys(files).sort().join() }
}

const map = (address, ...more) => run(['map', address, '--proxy', proxy, '--delay', '0', ...more])

let failed = 0
function same(what, got, expected) {
  if (got === expected) return
  failed++
  console.log(`FAIL ${what}\n  got      ${JSON.stringify(got)}\n  expected ${JSON.stringify(expected)}`)
}
function has(what, got, part) {
  if (`${got}`.includes(part)) return
  failed++
  console.log(`FAIL ${what}\n  got ${JSON.stringify(got)}\n  without ${JSON.stringify(part)}`)
}
const once = (what) => same(`each page once: ${what}`, hits.length, new Set(hits).size)
/** The addresses of the pages that were saved, in order. */
const saved = (r) => r.out.trim().split('\n').filter(Boolean).map((line) => line.split(' ')[1]).join()

try {
  // ---- Following links ----

  hosts = {
    'site.test': {
      '/': page('<title>Ana  sayfa</title><h1>Merhaba</h1>' + links('/a', 'b?x=1#one', '/b?x=1#two', 'http://blog.site.test/post', 'http://www.site.test/a',
        'http://other.test/', 'http://site.test:81/', 'https://user:pw@evil.test/', 'mailto:x@site.test', 'javascript:x()', 'http://[bad', '#top')),
      '/a': page('<title>A</title><p>Bir</p>' + links('/')),
      '/b?x=1': page('<p>İki</p>' + links('/missing')),
    },
    'blog.site.test': { '/post': page('<title>Yazı</title><p>Üç</p>') },
  }
  let r = await crawl('site.test'.replace(/^/, 'http://'))
  same('status', r.code, 0)
  same('pages in order', saved(r), 'http://site.test/,http://site.test/a,http://site.test/b?x=1,http://blog.site.test/post')
  same('what was asked for', hits.join(), 'site.test/,site.test/a,site.test/b?x=1,blog.site.test/post,site.test/missing')
  same('a file', r.files['site.test_a.md'], '---\nurl: "http://site.test/a"\ntitle: "A"\n---\n\nBir\n\n[1](http://site.test/)\n')
  has('a title on one line', r.files['site.test.md'], 'title: "Ana sayfa"\n')
  same('files', Object.keys(r.files).length, 4)
  has('each line names the file', r.out, 'site.test_a.md http://site.test/a\n')
  has('a page that is not there', r.err, 'vein: http://site.test/missing: the server answered 404\n')
  has('the end', r.err, 'vein: saved 4 pages')

  same('no links from the first page only', saved(await crawl('http://site.test/', '--depth', '0')), 'http://site.test/')
  r = await crawl('http://site.test/', '--limit', '2')
  same('--limit', saved(r), 'http://site.test/,http://site.test/a')
  same('--limit counts requests', hits.length, 2)
  has('more was there', r.err, '--limit')

  hosts = { 'deep.test': { '*': (path) => page(`<p>${path}</p>` + links(`/${Number(path.slice(1)) + 1}`)) } }
  await crawl('http://deep.test/')
  same('three links deep by default', hits.join(), 'deep.test/,deep.test/1,deep.test/2,deep.test/3')
  has('it says that there is more', (await crawl('http://deep.test/', '--depth', '1')).err, 'vein: there are more pages than --depth 1 reaches\n')
  await crawl('http://deep.test/', '--depth', '5')
  same('--depth', hits.length, 6)

  // ---- Sites without an end ----

  let n = 0
  hosts = { 'trap.test': { '*': () => page('<p>x</p>' + links(...Array.from({ length: 500 }, () => `/${++n}/?day=${n}`))) } }
  r = await crawl('http://trap.test/', '--limit', '30', '--depth', '1000')
  same('an endless calendar', `${r.code} ${hits.length} ${Object.keys(r.files).length}`, '0 30 30')

  hosts = { '*': {} }
  hosts = new Proxy({}, { get: (_, host) => ({ '*': () => page('<p>x</p>' + links(`http://${++n}.hosts.test/`, `http://${++n}.hosts.test/`)) }) })
  await crawl('http://hosts.test/', '--limit', '20', '--depth', '1000', '--obey-robots')
  same('endless hosts', hits.filter((h) => !h.endsWith('/robots.txt')).length <= 20 && hits.length <= 40, true)

  hosts = {
    'turn.test': {
      '/': page(links('/loop', '/chain/0', '/out', '/file', '/old', '/a', '/older')),
      '/loop': to('/loop'), '/out': to('http://other.test/'), '/file': to('file:///etc/passwd'), '/old': to('/a'), '/older': to('/old'),
      '/a': page('<p>A</p>'),
      '*': (path) => path.startsWith('/chain/') ? to(`/chain/${Number(path.slice(7)) + 1}`) : missing,
    },
    'other.test': { '*': page('<p>other</p>') },
  }
  r = await crawl('http://turn.test/')
  same('redirects', `${r.code} ${saved(r)}`, '0 http://turn.test/,http://turn.test/a')
  has('a redirect to a known page', r.err, 'vein: http://turn.test/older: it leads to http://turn.test/a, which was opened before\n')
  same('a loop ends', hits.filter((h) => h === 'turn.test/loop').length, 21)
  same('a chain ends', hits.filter((h) => h.includes('/chain/')).length, 21)
  same('no redirect to another site', hits.some((h) => h.startsWith('other.test')), false)
  hosts = {
    'forms.test': { '/': page('<p>1</p>' + links('http://www.forms.test/only', '/both', 'http://www.forms.test/both', '/fine', 'http://www.forms.test/fine',
      ...['moved', 'again', 'pic'].flatMap((a) => [`/${a}`, `http://www.forms.test/${a}`]))), '/fine': page('<p>4</p>'), '/moved': to('/new'), '/again': to('/fine'), '/new': page('<p>5</p>'), '/pic': [200, { 'content-type': 'image/png' }, ''] },
    'www.forms.test': { '/only': page('<p>2</p>'), '/both': page('<p>3</p>') },
  }
  r = await crawl('http://forms.test/')
  same('a page is where its link says', saved(r), 'http://forms.test/,http://www.forms.test/only,http://www.forms.test/both,http://forms.test/fine,http://forms.test/new')
  same('another form only after a failure', hits.filter((h) => h.startsWith('www')).join(), 'www.forms.test/only,www.forms.test/both')

  hosts = {
    'start.test': { '/': to('http://www.landed.test/') },
    'www.landed.test': { '/': page('<p>1</p>' + links('/x', 'http://start.test/y', 'http://landed.test/x')), '/x': page('<p>2</p>') },
  }
  r = await crawl('http://start.test/')
  same('the site is where the first page is', saved(r), 'http://www.landed.test/,http://www.landed.test/x')
  once('after a first redirect')

  hosts = {
    'copies.test': {
      '/': page(links('/tea?from=home', '/tea', '/cups', '/cups?page=2', '/lost')),
      '/tea?from=home': page('<link rel=canonical href="/tea"><p>Çay</p>'), '/tea': page('<link rel="Canonical nofollow" href="/tea"><p>Çay</p>'),
      // A mistake that many sites make: every page says it is the front page. And one that points elsewhere.
      '/cups': page('<link rel=canonical href="/"><p>Fincan</p>'), '/cups?page=2': page('<link rel=canonical href="http://other.test/"><p>Bardak</p>'),
    },
  }
  r = await crawl('http://copies.test/')
  has('it says what it left out', r.err, 'vein: http://copies.test/tea: a copy of a page that is saved, with the same title, text and canonical address\n')
  same('a page that names its own address', saved(r), 'http://copies.test/,http://copies.test/tea?from=home,http://copies.test/cups,http://copies.test/cups?page=2')

  // A page links to its own parts and to itself, and that is no difference. `?from=(home)` is how a campaign marks a link.
  const parts = (more = '') => page(`<title>Çay</title><link rel=canonical href="/tea"><a href="/tea">Çay</a> <a href="#how">Nasıl</a> <a href="/tea#top" title="Yukarı">Yukarı</a> <a href="/tea/green">Yeşil</a>${more}<p id=how>Demle.</p>`)
  for (const order of [['/tea?from=(home)', '/tea', '/tea?from=mail'], ['/tea', '/tea?from=mail', '/tea?from=(home)']]) {
    hosts = { 'parts.test': { '/': page(links(...order)), '/tea?from=(home)': parts(), '/tea?from=mail': parts(), '/tea': parts(), '/tea/green': page('<p>Yeşil</p>') } }
    r = await crawl('http://parts.test/')
    same(`links of a page to itself, ${order[0]} first`, saved(r), `http://parts.test/,http://parts.test${order[0]},http://parts.test/tea/green`)
  }
  hosts = { 'parts.test': { '/': page(links('/tea', '/tea?p=2')), '/tea': parts('<a href="/a">Devamı</a>'), '/tea?p=2': parts('<a href="/b">Devamı</a>') } }
  same('links to other pages are a difference', saved(await crawl('http://parts.test/')), 'http://parts.test/,http://parts.test/tea,http://parts.test/tea?p=2')
  // Links to the other orders of a list, on each of them.
  const teas = page('<link rel=canonical href="/l"><p>Çaylar</p>' + links('/l?s=a', '/l?s=b'))
  hosts = { 'orders.test': { '/l': teas, '/l?s=a': teas, '/l?s=b': teas } }
  same('a list in three orders', saved(await crawl('http://orders.test/l')), 'http://orders.test/l')
  // Both pages name the front page by mistake, and only one of them has its address where the other has none.
  for (const [a, b] of [
    ['<p>Yaz: [top]()</p>', '<p>Yaz: [top](http://wrong.test/b)</p>'], ['<p>Yaz: [top](#x)</p>', '<p>Yaz: [top](http://wrong.test/b#x)</p>'],
    ['<p>Yaz: [top](http://wrong.test/a)</p>', '<p>Yaz: [top](http://wrong.test/b)</p>'], ['<pre>[top]()</pre>', '<pre>[top](http://wrong.test/b)</pre>'],
  ]) {
    const named = (body) => page('<link rel=canonical href="/">' + body)
    hosts = { 'wrong.test': { '/': page('<p>Ana</p>' + links('/a', '/b')), '/a': named(a), '/b': named(b) } }
    same(`no text is lost: ${b}`, saved(await crawl('http://wrong.test/')), 'http://wrong.test/,http://wrong.test/a,http://wrong.test/b')
  }

  // The same mistake with other addresses than `/`. No text may be lost for it.
  for (const [start, named] of [['/en/', '/en/'], ['/', '/index.php'], ['/', '/en/?a=1'], ['/', '/about']]) {
    const all = (text, ...more) => page(`<link rel=canonical href="${named}"><p>${text}</p>` + links(...more))
    hosts = { 'same.test': { [start]: all('Ana', '/a', '/b?x', '/about'), '/a': all('A'), '/b?x': all('B'), '/about': all('Biz') } }
    r = await crawl(`http://same.test${start}`)
    same(`every page names ${named}`, `${r.code} ${saved(r)}`, `0 http://same.test${start},http://same.test/a,http://same.test/b?x,http://same.test/about`)
  }
  hosts = {
    'shop.test': {
      '/': page(links('/list', '/list?red', '/app?tea', '/tea', '/x/cup', '/cup', '/y/cup', '/old/tea')), '/list': page('<p>Hepsi</p>'), '/list?red': page('<link rel=canonical href="/list"><p>Kırmızı</p>'),
      '/app?tea': page('<link rel=canonical href="/tea"><script>draw()</script>'), '/tea': page('<p>Çay</p>'),
      '/x/cup': page('<link rel=canonical href="/cup"><p>Fincan</p>'), '/cup': page('<p>Fincan</p>'), '/y/cup': page('<link rel=canonical href="/cup"><p>Fincan, Y</p>'),
      '/old/tea': page('<link rel=canonical href="/tea"><p>Eski çay</p>'),
    },
  }
  r = await crawl('http://shop.test/')
  same('copies', saved(r), ['', 'list', 'list?red', 'tea', 'x/cup', 'y/cup', 'old/tea'].map((a) => `http://shop.test/${a}`).join())

  const one = (text) => page(`<link rel=canonical href="/index.php"><p>${text}</p>` + links('/index.php?p=1', '/index.php?p=2'))
  hosts = { 'one.test': { '/index.php': one('Ana'), '/index.php?p=1': one('Bir'), '/index.php?p=2': one('İki') } }
  same('a site in one file', saved(await crawl('http://one.test/index.php')), ['', '?p=1', '?p=2'].map((a) => `http://one.test/index.php${a}`).join())

  // What a browser sends and follows without a second thought.
  const sold = (title) => page(`<title>${title}</title><link rel=canonical href="/"><p>Tükendi</p>`)
  hosts = { 'sold.test': { '/': page(links('/a', '/b')), '/a': sold('Bardak'), '/b': sold('Demlik') } }
  same('another title is another page', saved(await crawl('http://sold.test/')), 'http://sold.test/,http://sold.test/a,http://sold.test/b')
  // Addresses go out as they are written. `%%32e` must not turn into a dot.
  hosts = { 'spell.test': { '/': page('<p>0</p>' + links('/%7eann', '/%7Eann', '/~ann', '/x/%%32e%%32e/y', '/q?')), '/%7eann': page('<p>1</p>'), '/x/%%32e%%32e/y': page('<p>2</p>'), '/q': page('<p>3</p>') } }
  r = await crawl('http://spell.test/')
  same('addresses as they are written', hits.join(), 'spell.test/,spell.test/%7eann,spell.test/x/%%32e%%32e/y,spell.test/q')
  hosts = { 'fresh.test': { '/': page('<meta http-equiv=Refresh content="0; URL=\'/en/\'">'), '/en/': page('<p>Ana</p>' + links('/old')), '/old': page('<meta http-equiv=refresh content="5;/new"><p>Taşındı</p>'), '/new': page('<p>Yeni</p>') } }
  r = await crawl('http://fresh.test/')
  same('a page that only leads on', saved(r), 'http://fresh.test/en/,http://fresh.test/old,http://fresh.test/new')
  has('it says so', r.err, 'vein: http://fresh.test/: it has no text and leads to http://fresh.test/en/\n')
  hosts = { 'far.test': { '/': page('<p>x</p>' + links('/far')), '/far': to('http://[' + 'z'.repeat(8_000)) } }
  same('a message has an end', (await crawl('http://far.test/')).err.length < 1_000, true)
  const raw = (text) => Buffer.from(text).toString('latin1')
  hosts = {
    'raw.test': {
      '/': page(links('/cookie', '/moved', '/nowhere')), '/cookie': (_, request) => page(`<p>${Buffer.from(request.headers.cookie ?? '', 'latin1')}</p>`),
      '/moved': [301, { location: raw('/çay'), 'content-type': 'text/html' }, '<h1>301 Moved Permanently</h1>'], '/%C3%A7ay': page('<p>Çay</p>'),
      '/nowhere': [302, { 'content-type': 'text/html' }, '<h1>Moved</h1>'],
    },
  }
  hosts['raw.test']['/'][1]['set-cookie'] = raw('sehir=Çorum')
  r = await crawl('http://raw.test/')
  same('a redirect with raw UTF-8', saved(r), 'http://raw.test/,http://raw.test/cookie,http://raw.test/%C3%A7ay')
  has('a cookie with raw UTF-8', r.files['raw.test_cookie.md'], 'sehir=Çorum')
  has('a redirect to nowhere', r.err, 'vein: http://raw.test/nowhere: the server answered 302\n')

  // ---- What is not a page, and what does not end ----

  const forever = (type) => (_, __, response) => {
    response.writeHead(200, { 'content-type': type })
    const timer = setInterval(() => response.write(type === 'text/html' ? '<p>more</p>' : Buffer.alloc(65536)), 20)
    response.on('close', () => clearInterval(timer))
    return null
  }
  hosts = {
    'types.test': {
      '/': page(links('/a.png', '/movie', '/slow', '/silent', '/notes.txt', '/feed', '/broken', '/empty.txt', '/' + 'l'.repeat(8_100), '/last')), '/empty.txt': text(''),
      '/a.png': [200, { 'content-type': 'image/png' }, 'PNG'], '/movie': forever('video/mp4'), '/slow': forever('text/html'), '/silent': () => null,
      '/notes.txt': text('Not\u001b[31m\r\nİki'), '/feed': xml('<rss/>'),
      '/broken': (_, __, response) => { response.writeHead(200, { 'content-type': 'text/html', 'content-length': '1000' }); response.write('<p>half'); setTimeout(() => response.destroy(), 50); return null },
      '/last': page('<p>Son</p>'),
    },
  }
  hosts['types.test']['/last'] = page('<p>Son</p>' + links('/odd'))
  hosts['types.test']['/odd'] = [200, { 'content-type': 'image/\u00e9' }, '<p>no</p>']
  r = await crawl('http://types.test/', '--timeout', '2')
  same('only pages', `${r.code} ${saved(r)}`, '0 http://types.test/,http://types.test/notes.txt,http://types.test/last')
  has('no commands in a text file', r.files['types.test_notes.txt.md'], '---\n\nNot [31m\n')
  has('nobody waits for a film', r.err, 'http://types.test/movie: not a page but video/mp4\n')
  has('half a page', r.err, 'http://types.test/broken: ')
  has('an empty file', r.err, 'http://types.test/empty.txt: it is empty\n')
  has('a very long address', r.err, 'left out 1 address of more than 8000 characters\n')

  hosts = { 'dead.test': { '/': page(links(...Array.from({ length: 40 }, (_, i) => `/${i}`))), '*': (_, __, response) => { response.destroy(); return null } } }
  r = await crawl('http://dead.test/')
  same('a server that went away', `${r.code} ${saved(r)}`, '1 http://dead.test/')
  same('it is not asked forty times', new Set(hits).size, 6)
  has('why it stopped', r.err, 'no whole answer from 5 addresses of dead.test in a row')
  const large = Buffer.alloc(21_000_000, 'x')
  hosts = { 'large.test': { '/': page(links('/1', '/2', '/3', '/4', '/5', '/6', '/a')), '/a': page('<p>A</p>'), '*': [200, { 'content-type': 'text/plain' }, large] } }
  r = await crawl('http://large.test/')
  same('long files are no silence', `${r.code} ${saved(r)}`, '0 http://large.test/,http://large.test/a')
  const hangUp = (_, __, response) => { response.destroy(); return null }
  hosts = {
    'big.test': { '/': page(links(...[1, 2, 3, 4, 5, 6, 7].map((i) => `http://old${i}.big.test/`), ...[1, 2, 3, 4, 5, 6, 7].map((i) => `http://down.big.test/${i}`), '/limited', '/a', '/b')),
      '/limited': [429, { 'retry-after': '0' }, ''], '/a': page('<p>A</p>'), '/b': page('<p>B</p>') },
    'down.big.test': { '*': hangUp }, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`old${i}.big.test`, { '*': hangUp }])),
  }
  r = await crawl('http://big.test/')
  same('dead hosts next to a good one', `${r.code} ${saved(r)}`, '0 http://big.test/,http://big.test/a,http://big.test/b')
  same('a dead host is asked five times', new Set(hits.filter((h) => h.startsWith('down'))).size, 5)

  hosts = { 'gone.test': {} }
  r = await crawl('http://gone.test/')
  same('no first page', `${r.code} ${r.names}`, '1 ')

  // ---- Names, titles and addresses that attack ----

  hosts = {
    'names.test': {
      '/': page('<title>\u001b]0;x\u0007 "\n---\nadmin: yes\u009b2J\u202e\\</title>' + links('/..%2f..%2f..%2fescaped', '/%2e%2e/%2e%2e/up', '/..\\..\\win', '/%00', '/a%0Aevil%20http://x/', '/%1b%5b2J',
        '/%C2%9B2J', '/%E2%80%AE', '/CASE', '/case', '/' + 'long/'.repeat(300), '/~/.ssh/authorized_keys', '/a&#10;b', '/-rf', '/$(id)`id`;id|id')),
      '*': (path) => page(`<title>${path}</title><p>x</p>`),
    },
  }
  r = await crawl('http://names.test/')
  same('a file for each', `${r.code} ${Object.keys(r.files).length} ${r.out.trim().split('\n').length}`, `0 ${hits.length} ${hits.length}`)
  same('plain names only', Object.keys(r.files).every((name) => /^[a-z0-9][a-z0-9._-]*\.md$/.test(name) && name.length < 200), true)
  same('small and capital letters', new Set(Object.keys(r.files).map((name) => name.toLowerCase())).size, hits.length)
  for (const [name, body] of Object.entries(r.files)) {
    const head = body.split('\n').slice(0, 4)
    same(`front matter of ${name}`, `${head[0]} ${/^url: "[^"]*"$/.test(head[1])} ${/^title: "([^"\\]|\\.)*"$/.test(head[2])} ${head[3]}`, '--- true true ---')
    same(`no commands in ${name}`, CONTROL.test(body), false)
  }

  const bold = '<b>'.repeat(30_000)
  hosts = {
    'heavy.test': {
      '/': page(links('/deep', '/bold', '/anchors', '/base', '/open', '/table')),
      '/deep': page('<div>'.repeat(200_000) + 'x'), '/bold': page(bold + '<p>x'.repeat(3_000)), '/anchors': page('<a href=/x>'.repeat(60_000)),
      '/base': page(`<base href="http://heavy.test/${'y'.repeat(7_000)}/">` + '<a href=z>z</a>'.repeat(20_000) + links(...Array.from({ length: 20_000 }, (_, i) => `q${i}`))),
      '/open': page('<!--'.repeat(300_000)), '/table': page('<table><tr><td>'.repeat(20_000)),
    },
  }
  r = await crawl('http://heavy.test/', '--limit', '7')
  same('heavy pages', `${r.code} ${hits.length}`, '0 7')
  same('heavy pages end', r.ms < 40_000, true)

  // ---- Menus, cookies and who is asking ----

  hosts = {
    'menu.test': {
      '/': page(`<nav>${links('/a')}</nav><main><h1>Çay</h1><p>Demle</p></main>`, { 'set-cookie': 'seen=1' }),
      '/a': (_, request) => page(`<p>${request.headers.cookie} ${request.headers['user-agent']}</p>`),
    },
  }
  r = await crawl('http://menu.test/', '--main-content')
  same('only the main content', r.files['menu.test.md'].split('---\n\n')[1], '# Çay\n\nDemle\n')
  has('links from a menu that is left out', r.files['menu.test_a.md'], 'seen=1 Vein/')
  hosts = {
    'one.keys.test': { '/': page(links('/a', 'http://two.keys.test/')), '/a': (_, request) => page(`<p>${request.headers.authorization}</p>`) },
    'two.keys.test': { '/': (_, request) => page(`<p>${request.headers.authorization}</p>`) },
  }
  r = await crawl('http://one.keys.test/', '--header', 'Authorization: Bearer key')
  has('credentials for the first host', r.files['one.keys.test_a.md'], 'Bearer key')
  has('and for no other', r.files['two.keys.test.md'], 'undefined')
  const guarded = (body) => (_, request) => request.headers.authorization ? page(body) : [401, {}, '']
  hosts = { 'www.door.test': { '/': guarded('<p>1</p>' + links('http://door.test/a', '/a')), '/a': guarded('<p>2</p>') }, 'door.test': { '*': (path) => to(`http://www.door.test${path}`) } }
  r = await crawl('http://www.door.test/', '--header', 'Authorization: Bearer key')
  same('credentials for a link without www', saved(r), 'http://www.door.test/,http://www.door.test/a')
  let seen = ''
  hosts = {
    'mine.test': { '/': page('x'), '/robots.txt': to('http://third.test/rules') },
    'third.test': { '*': (_, request) => { seen = JSON.stringify(request.headers); return text('') } },
  }
  await map('http://mine.test/', '--header', 'X-Api-Key: hush', '--header', 'User-Agent: Mine', '--cookie', 'a=hush')
  same('no header of the user for another site', `${seen.includes('hush')} ${seen.includes('Mine')}`, 'false true')
  const jar = join(folder, 'jar.json')
  writeFileSync(jar, JSON.stringify(['third.test', 'mine.test'].map((domain) => ({ name: 'id', value: 'hush', domain, path: '/' }))))
  let mine = ''
  hosts['mine.test']['/'] = (_, request) => { mine = request.headers.cookie; return page('x') }
  await map('http://mine.test/', '--cookies', jar)
  same('no cookie of the user for another site', `${mine} ${seen.includes('hush')}`, 'id=hush false')
  r = await crawl('http://user:hush@one.keys.test/')
  same('no credentials in the URL', `${r.code} ${hits.length} ${r.err.includes('hush')}`, '1 0 false')
  hosts = { 'menu.test': { '/': page(`<nav>${links('/a')}</nav><p>x</p>`), '/a': page('<p>a</p>') } }
  r = await crawl('http://menu.test/')
  has('everything by default', r.files['menu.test.md'], '[2](http://menu.test/a)')

  // ---- Pauses and rules ----

  const gaps = () => times.slice(1).map((t, i) => t - times[i])
  hosts = { 'pace.test': { '/': page(links('/1', '/2')), '/1': to('/3'), '/2': page('<p>2</p>'), '/3': page('<p>3</p>') } }
  await crawl('http://pace.test/', '--delay', '0.3')
  same('a pause before each request', `${hits.length} ${gaps().every((g) => g > 290)}`, '4 true')

  r = await crawl('http://pace.test/', '--delay', '1.3', '--timeout', '1', '--limit', '2')
  same('a pause takes no time from the page', saved(r), 'http://pace.test/,http://pace.test/3')

  let turns = 0
  hosts = {
    'busy.test': {
      '/': page(links('/a')), '/a': () => ++turns < 3 ? [429, { 'retry-after': '1' }, ''] : page('<p>A</p>'),
    },
  }
  r = await crawl('http://busy.test/')
  same('Retry-After', `${r.code} ${saved(r)} ${hits.length} ${gaps().slice(1).every((g) => g > 990)}`, '0 http://busy.test/,http://busy.test/a 4 true')
  for (const [after, asked] of [['86400', 2], ['99999999999999999999', 2]]) {
    hosts = { 'busy.test': { '/': page(links('/a', '/b')), '*': [429, { 'retry-after': after }, ''] } }
    r = await crawl('http://busy.test/')
    same(`Retry-After: ${after}`, `${r.code} ${saved(r)} ${hits.length} ${r.ms < 5_000}`, `1 http://busy.test/ ${asked} true`)
    has('why it stopped', r.err, 'asks for a pause')
  }
  hosts = { 'busy.test': { '/': page(links('/a', '/b', '/c')), '*': [429, { 'retry-after': '0' }, ''] } }
  r = await crawl('http://busy.test/')
  same('a server that never has time', `${r.code} ${hits.length}`, '0 10')
  has('each address is reported', r.err, 'vein: http://busy.test/c: busy.test asks for a pause again and again\n')
  // An error that is gone a moment later.
  for (const trouble of [[502, {}, ''], [504, {}, ''], [503, {}, ''], (_, __, response) => { response.destroy(); return null }]) {
    turns = 0
    hosts = { 'busy.test': { '/': (...all) => ++turns < 2 ? (typeof trouble === 'function' ? trouble(...all) : trouble) : page('<p>x</p>') } }
    r = await crawl('http://busy.test/')
    same(`a second try after ${trouble[0] ?? 'nothing'}`, `${r.code} ${saved(r)} ${hits.length} ${gaps()[0] > 990}`, '0 http://busy.test/ 2 true')
  }
  turns = 0
  hosts = { 'busy.test': { '/robots.txt': () => ++turns < 2 ? [503, { 'retry-after': '1' }, ''] : text(''), '/': page('<p>x</p>') } }
  r = await crawl('http://busy.test/', '--obey-robots')
  same('Retry-After for robots.txt', `${r.code} ${hits.length} ${gaps()[0] > 990}`, '0 3 true')

  hosts = {
    'rules.test': {
      '/robots.txt': text('User-agent: *\nDisallow: /private\nCrawl-delay: 0.4\n'),
      '/': page(links('/private/1', '/private/2', '/open')), '/open': page('<p>open</p>'), '/private/1': page('<p>1</p>'), '/private/2': page('<p>2</p>'),
    },
  }
  r = await crawl('http://rules.test/')
  same('robots.txt is off by default', hits.join(), 'rules.test/,rules.test/private/1,rules.test/private/2,rules.test/open')
  r = await crawl('http://rules.test/', '--obey-robots')
  same('--obey-robots', `${r.code} ${hits}`, '0 rules.test/robots.txt,rules.test/,rules.test/open')
  has('what was forbidden', r.err, 'vein: robots.txt forbids 2 addresses. --verbose names them\n')
  same('Crawl-delay', gaps().every((g) => g > 390), true)
  hosts = { 'rules.test': { '/': page(links('http://sick.rules.test/a')), '/robots.txt': text('') }, 'sick.rules.test': { '/robots.txt': [500, {}, ''], '/a': page('<p>a</p>') } }
  r = await crawl('http://rules.test/', '--obey-robots')
  same('rules that cannot be read', `${r.code} ${hits}`, '0 rules.test/robots.txt,rules.test/,sick.rules.test/robots.txt')
  has('the reason', r.err, 'vein: http://sick.rules.test/a: robots.txt of sick.rules.test cannot be read, so nothing there may be opened: the server answered 500\n')
  same('that is no rule', r.err.includes('forbids'), false)
  const gone = (_, __, response) => { response.destroy(); return null }
  hosts = { 'gone.test': { '*': gone } }
  r = await crawl('http://gone.test/', '--obey-robots')
  same('a dead server is no rule either', `${r.code} ${r.err.includes('forbids')} ${/may be opened: .*closed|may be opened: .*connection/i.test(r.err)}`, '1 false true')
  hosts = { 'rules.test': { '/robots.txt': text(''), '/': page(links(...Array.from({ length: 26 }, (_, i) => `http://d${i}.rules.test/`))) }, ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`d${i}.rules.test`, { '*': gone }])) }
  r = await crawl('http://rules.test/', '--obey-robots', '--limit', '3')
  same('--limit counts dead hosts', new Set(hits.map((h) => h.split('/')[0])).size, 3)
  hosts = { 'rules.test': { '/robots.txt': text('User-agent: Vein\nCrawl-delay: 0.4\n\nUser-agent: *\nCrawl-delay: 0.1\n'), '/': page(links('/open')), '/open': page('<p>open</p>') } }
  await crawl('http://rules.test/', '--obey-robots', '--browser-headers')
  same('Crawl-delay for Vein behind another name', `${hits.length} ${gaps().every((g) => g > 390)}`, '3 true')

  const cut = (body) => (_, __, response) => { response.writeHead(200, { 'content-type': 'text/plain', 'content-length': '9999' }); response.write(body); setTimeout(() => response.destroy(), 50); return null }
  hosts = { 'half.test': { '/robots.txt': cut('Sitemap: /1.xml\nUser-agent: *\n'), '/': page(links('/a')), '/a': page('<p>a</p>'), '/1.xml': xml(urlset('/one')) } }
  r = await crawl('http://half.test/', '--obey-robots')
  same('half of the rules are none', `${r.code} ${hits}`, '1 half.test/robots.txt')
  r = await map('http://half.test/')
  same('sitemaps from half a file', r.out, 'http://half.test/\nhttp://half.test/a\nhttp://half.test/one\n')
  has('half a file', r.err, 'vein: http://half.test/robots.txt: it is not complete')
  hosts = {
    'lines.test': {
      '/': page(''), '/robots.txt': text('Sitemap: http://[\u202e\u2066bad\nSitemap: /s.xml\n'),
      '/s.xml': xml(urlset('http://evil.test/a\nvein: saved 9 pages in /etc\u2028\u202e\tx')),
    },
  }
  r = await map('http://lines.test/')
  same('a site writes no messages', `${r.err.split('\n').some((l) => l.startsWith('vein: saved'))} ${CONTROL.test(r.err)} ${r.err.trim().split('\n').length}`, 'false false 2')
  hosts = { 'half.test': { '/robots.txt': text(`Sitemap: /1.xml\n${'#'.repeat(513_000)}\nSitemap: /2.xml\n`), '/': page(''), '/1.xml': xml(urlset('/one')) } }
  has('a very long robots.txt', (await map('http://half.test/')).err, 'vein: http://half.test/robots.txt: it has more than 500 KiB, so only the first part counts\n')

  // ---- The list of a site ----

  hosts = {
    'map.test': {
      '/robots.txt': text('User-agent: *\nDisallow:\nSitemap: http://map.test/index.xml\nSitemap: /more.txt\nSitemap: http://cdn.test/plain.xml\nSitemap: https://cdn.test/safe.xml\n'
        + 'Sitemap: https://127.0.0.1/private.xml\nSitemap: https://localhost/private.xml\nSitemap: https://[::1]/private.xml\nSitemap: file:///etc/passwd\nSitemap: http://\u001b[2J\n'),
      '/': page(links('/', '/linked', 'http://other.test/')),
      '/index.xml': xml(index('/1.xml', 'http://map.test/2.xml.gz', '/index.xml', '/gone.xml', 'http://cdn.test/plain.xml')),
      '/1.xml': xml(urlset('http://map.test/p1', 'http://map.test/p1#x', 'http://www.map.test/p1', 'http://blog.map.test/p2', 'http://other.test/no', 'http://map.test/a?b=1&amp;c=2',
        'http://map.test/\u001b[2J\u009b', 'javascript:x()', 'http://map.test/p\n3')),
      '/2.xml.gz': [200, { 'content-type': 'application/gzip' }, gzipSync(urlset('http://map.test/zipped'))],
      '/more.txt': text('http://map.test/line\nhttp://other.test/no\n'),
      '/sitemap.xml': xml(urlset('http://map.test/standard')),
    },
  }
  r = await map('http://map.test/')
  same('a map', `${r.code} ${r.out}`, '0 ' + ['/', '/linked', '/line', '/standard', '/p1', 'http://blog.map.test/p2', '/a?b=1&c=2', '/%1B[2J%C2%9B', '/p3', '/zipped']
    .map((a) => (a.startsWith('/') ? 'http://map.test' : '') + a + '\n').join(''))
  same('no commands in a map', CONTROL.test(r.out + r.err), false)
  once('a map')
  same('sitemaps on another host', hits.filter((h) => !h.startsWith('map.test')).join(), 'CONNECT cdn.test:443')
  await map('http://map.test/', '--allow-private-network')
  same('the option is for the site itself', hits.filter((h) => !h.startsWith('map.test')).join(), 'CONNECT cdn.test:443')
  has('a sitemap that is not there', r.err, 'vein: http://map.test/gone.xml: the server answered 404\n')
  has('a sitemap over http elsewhere', r.err, 'vein: http://cdn.test/plain.xml: a sitemap on another site needs https\n')
  r = await map('http://map.test/', '--limit', '3')
  same('--limit of a map', `${r.code} ${r.out.trim().split('\n').length}`, '0 3')
  has('it says that the list may be cut', r.err, '--limit 3')
  const list = join(folder, 'list.txt')
  r = await map('http://map.test/', '--output', list)
  same('a map in a file', `${r.code} ${r.out}${readFileSync(list, 'utf8').split('\n').length}`, '0 11')
  has('entries of another site', r.err, 'vein: http://map.test/1.xml: left out 2 entries that are not on this site, such as http://other.test/no\n')
  hosts = {
    'odd.test': {
      '/': page('<p a b c d e f g h>'.repeat(300_000) + links('/late')), '/robots.txt': text('Sitemap: http://[bad/s.xml\nSitemap: /' + 'l'.repeat(8_100) + '\nSitemap: /exact.xml\nSitemap: /quote.xml\n'),
      '/exact.xml': xml(urlset(...Array.from({ length: 50_000 }, () => '/x'))),
      '/quote.xml': xml('<urlset><url><x:link href="/5"inch"/><loc>/1</loc></url><url><loc>/2</loc></url><url a="broken><loc>/3</loc></url><url><loc>/4</loc></url></urlset>'),
    },
  }
  r = await map('http://odd.test/')
  same('stray quotes', r.out, ['', 'x', '1', '2', '3', '4'].map((a) => `http://odd.test/${a}\n`).join(''))
  has('a sitemap without an address', r.err, 'vein: http://odd.test/robots.txt: left out 1 sitemap without a whole address, such as http://[bad/s.xml\n')
  has('a sitemap with a long address', r.err, 'left out 1 address of more than 8000 characters\n')
  has('a first page that is too heavy', r.err, 'vein: http://odd.test/: it has too many elements, so only the first part was read\n')
  same('a full sitemap is whole', r.err.includes('50000'), false)
  hosts = { 'many.test': { '/': page(''), '/robots.txt': text(Array.from({ length: 30 }, (_, i) => `Sitemap: http://s${i}.many.test/s.xml\n`).join('')) }, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}.many.test`, { '*': (_, __, response) => { response.destroy(); return null } }])) }
  r = await map('http://many.test/')
  same('a map that gives up', `${r.code} ${r.out}`, '1 http://many.test/\n')
  has('it says that it does', r.err, 'no whole answer from 25 addresses in a row, so this ends here\n')
  same('and claims nothing else', r.err.includes('no sitemap'), false)
  let calls = 0
  hosts = {
    'marks.test': {
      '/': page(''), '/robots.txt': text('\ufeffSitemap: /1.xml\nSitemap: /2.xml\nSitemap: /3.xml\nSitemap: /4.xml\n'), '/4.xml': page('<p>Not found</p>'), '/1.xml': xml('\ufeff' + urlset('http://www.marks.test/one')),
      '/2.xml': () => ++calls < 2 ? [429, { 'retry-after': '1' }, ''] : xml(urlset('https://marks.test/two')), '/3.xml': [500, {}, ''],
    },
  }
  r = await map('http://marks.test/')
  same('a mark, a pause and an error', `${r.code} ${r.out}`, '0 ' + ['http://marks.test/', 'http://www.marks.test/one', 'https://marks.test/two', ''].join('\n'))
  has('a sitemap with an error', r.err, 'vein: http://marks.test/3.xml: the server answered 500\n')
  has('a sitemap that is none', r.err, 'vein: http://marks.test/4.xml: it has no entries\n')
  hosts = { 'marks.test': { '/': page(''), '/robots.txt': [500, {}, ''], '/sitemap.xml': xml(urlset('/a')) } }
  r = await map('http://marks.test/')
  same('a map without robots.txt', r.out, 'http://marks.test/\nhttp://marks.test/a\n')
  has('it may miss something', r.err, 'vein: http://marks.test/robots.txt: the server answered 500, so sitemaps that it names may be missing\n')
  hosts['marks.test']['/robots.txt'] = [503, { 'retry-after': '3600' }, '']
  r = await map('http://marks.test/')
  same('a long pause before the sitemaps', `${r.code} ${hits}`, '1 marks.test/,marks.test/robots.txt')
  hosts['marks.test'] = { '/': page(''), '/sitemap.xml': xml('\ufeff'.repeat(100_000) + urlset('/a')) }
  same('many byte order marks', (await map('http://marks.test/')).code, 0)
  same('no word on a sitemap that nobody promised', r.err.includes('sitemap.xml'), false)

  hosts = { '10.9.9.9': { '/': page(links('/a')), '/robots.txt': text('Sitemap: https://10.9.9.8/s.xml\n') } }
  r = await map('http://10.9.9.9/', '--allow-private-network')
  same('a private site behind a proxy has no private neighbours', `${r.code} ${hits}`, '0 10.9.9.9/,10.9.9.9/robots.txt,10.9.9.9/sitemap.xml')
  hosts = { 'port.test:3000': { '/': page('<p>1</p>' + links('http://port.test/admin', '/a')), '/a': page('<p>2</p>') } }
  r = await crawl('http://port.test:3000/')
  same('another port is another service', hits.join(), 'port.test:3000/,port.test:3000/a')

  // Another host on this machine, which the option allows for the site itself only.
  const direct = proxy.replace('127.0.0.1', '[::ffff:127.0.0.1]')
  hosts = { 'direct.test': { '/': page(links('/a')), '/robots.txt': text(`Sitemap: ${direct.replace('http:', 'https:')}/s.xml\nSitemap: ${direct}/s.xml\nSitemap: https://localhost:${server.address().port}/s.xml\n`) } }
  r = await run(['map', proxy, '--allow-private-network', '--delay', '0', '--verbose'])
  has('the reason is no option', r.err, 'is on a private network. Only a site that starts on one may go there')
  same('no private host next to an allowed one', `${r.code} ${hits}`, '0 direct.test/,direct.test/robots.txt,direct.test/sitemap.xml')
  // Its robots.txt can lead away before the first page is there.
  const near = http.createServer((request, response) => { hits.push(`near${request.url}`); request.url === '/hop' ? response.writeHead(302, { location: `${proxy}/back` }).end() : response.end('') })
  await new Promise((ready) => near.listen(0, '127.0.0.2', ready))
  hosts = { 'direct.test': { '/': page('<p>x</p>'), '/robots.txt': to(`http://127.0.0.2:${near.address().port}/admin`) } }
  for (const command of [['map', proxy], ['crawl', proxy, '--output', join(folder, 'near')]]) {
    await run([...command, '--allow-private-network', '--obey-robots', '--delay', '0'])
    same(`${command[0]} does not reach a neighbour through robots.txt`, hits.some((h) => h.startsWith('near')), false)
  }
  near.close()

  // The same for a name that only turns out to be private when it is looked up. The first run shows that it can be reached.
  const own = await lookup(hostname(), { family: 4 }).catch(() => null)
  if (own && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(own.address)) {
    calls = 0
    const near = net.createServer((socket) => { calls++; socket.destroy() })
    await new Promise((ready) => near.listen(0, own.address, ready))
    const address = `https://${hostname()}:${near.address().port}/s.xml`
    await run(['map', address, '--allow-private-network'])
    same('a name of this machine', calls > 0, true)
    calls = 0
    hosts = { 'direct.test': { '/': page(links('/a')), '/robots.txt': text(`Sitemap: ${address}\n`) } }
    r = await run(['map', proxy, '--allow-private-network', '--delay', '0'])
    same('no private name next to an allowed address', `${r.code} ${calls}`, '0 0')
    near.close()
    // An open connection from an earlier redirect must not be a way around that.
    const hop = http.createServer((request, response) => { hits.push(`near${request.url}`); response.writeHead(302, { location: `${proxy}/back` }).end() })
    await new Promise((ready) => hop.listen(0, own.address, ready))
    const name = `http://${hostname()}:${hop.address().port}`
    hosts = { 'direct.test': { '/': to(`${name}/hop`), '/back': page('<p>x</p>'), '/robots.txt': to(`${name}/secret`) } }
    r = await run(['map', proxy, '--allow-private-network', '--delay', '0'])
    same('no private name over an open connection', `${r.code} ${hits.filter((h) => h.startsWith('near'))}`, '0 near/hop')
    hop.closeAllConnections()
    hop.close()
  } else console.log('left out: the name of this machine has no private address')
  r = await run(['map', proxy])
  same('a private site needs the option', `${r.code} ${hits.length}`, '1 0')

  hosts = { 'bare.test': { '/': page(links('/a', '/b')), '/sitemap.xml': page('<html><p>Nothing here</p></html>') } }
  r = await map('http://bare.test/')
  same('a site without a sitemap', `${r.code} ${r.out}`, '0 http://bare.test/\nhttp://bare.test/a\nhttp://bare.test/b\n')
  has('it says so', r.err, 'no sitemap')
  hosts = { 'bare.test': {} }
  same('nothing at all', (await map('http://bare.test/')).code, 1)

  n = 0
  hosts = { 'nest.test': { '/': page(''), '*': () => xml(index(`/${++n}.xml`, `/${++n}.xml`, `/${++n}.xml`)) } }
  r = await map('http://nest.test/')
  same('indexes without an end', hits.length <= 105, true)

  hosts = {
    'bomb.test': {
      '/': page(''), '/robots.txt': text('Sitemap: /spaces.gz\nSitemap: /many.gz\nSitemap: /cut.gz\nSitemap: /slow.xml\nSitemap: /entities.xml\nSitemap: /after.xml\n'),
      '/spaces.gz': [200, {}, gzipSync(Buffer.alloc(300_000_000, ' '))],
      '/many.gz': [200, {}, gzipSync('<urlset>' + '<url><loc>http://bomb.test/same</loc></url>'.repeat(2_000_000))],
      '/cut.gz': [200, {}, gzipSync(urlset('http://bomb.test/cut') + ' '.repeat(100_000)).subarray(0, -40)],
      '/slow.xml': forever('text/html'),
      '/entities.xml': xml('<!DOCTYPE urlset [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><urlset><url><loc>http://bomb.test/&b;</loc></url></urlset>'),
      '/after.xml': xml(urlset('http://bomb.test/after')),
    },
  }
  r = await map('http://bomb.test/', '--timeout', '3')
  same('sitemaps that explode', `${r.code} ${r.out}`, '0 ' + ['', 'same', 'cut', '&b;', 'after'].map((a) => `http://bomb.test/${a}\n`).join(''))
  same('they end', r.ms < 20_000, true)

  hosts = { 'rules.test': { '/robots.txt': text('User-agent: *\nDisallow: /secret\nSitemap: /secret/s.xml\nSitemap: /s.xml'), '/': page(''), '/s.xml': xml(urlset('http://rules.test/a', 'http://rules.test/secret/b')), '/secret/s.xml': xml(urlset('http://rules.test/b')) } }
  r = await map('http://rules.test/', '--obey-robots')
  same('a map under rules', `${r.out} ${hits}`, 'http://rules.test/\nhttp://rules.test/a\n rules.test/robots.txt,rules.test/,rules.test/s.xml,rules.test/sitemap.xml')

  // ---- The folder ----

  const taken = join(folder, 'taken')
  writeFileSync(taken, '')
  hosts = { 'site.test': { '/': page('<p>x</p>') } }
  r = await run(['crawl', 'http://site.test/', '--output', join(taken, 'pages'), '--proxy', proxy])
  same('a folder that cannot be', `${r.code} ${hits.length}`, '1 0')
  // The name of a file can be foreseen, so somebody could put a link there.
  const linked = join(folder, 'linked')
  mkdirSync(linked)
  symlinkSync(taken, join(linked, 'site.test.md'))
  r = await run(['crawl', 'http://site.test/', '--output', linked, '--proxy', proxy])
  same('a link in the folder is replaced', `${r.code} ${readFileSync(taken, 'utf8')} ${readFileSync(join(linked, 'site.test.md'), 'utf8').endsWith('x\n')}`, '0  true')
  for (const address of ['ftp://site.test/', 'a:b://', 'x:://', 'file:///etc/passwd', 'http://', 'http://[']) {
    for (const command of [['map', address], ['crawl', address, '--output', join(folder, 'odd')]]) {
      r = await run([...command, '--proxy', proxy])
      same(`${command[0]} ${address}`, `${r.code} ${r.out}${hits.length} ${r.err.startsWith('vein: ')} ${r.err.trim().split('\n').length}`, '1 0 true 1')
    }
  }
  same('a crawl needs a folder', (await run(['crawl', 'http://site.test/'])).code, 2)
} finally {
  rmSync(folder, { recursive: true, force: true })
  server.closeAllConnections()
  server.close()
}
if (failed > 0) process.exit(1)
console.log('ok')
