// Runs the built `vein` command against a small site on 127.0.0.1 and compares what it prints.
//
//     node apps/vein/check.mjs out/vein
import http from 'node:http'
import { execFile } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const program = process.argv[2]
const html = (s, headers = {}) => [200, { 'content-type': 'text/html; charset=utf-8', ...headers }, s]
const to = (location, status = 302, headers = {}) => [status, { location, ...headers }, 'moved']
const articleData = '{"article":{"title":"Güneş  & <Ay>","year":2026}}'
const heading = 'h1[data-section=astronomy]'
const interstitial = '<h1>Güvenlik</h1><iframe src="/check"></iframe>'
const saved = '<h1 data-section="astronomy">Güneş Sistemi</h1><p class="author">Işık</p><a href="notes">Notlar</a>'
const recipe = { '@type': 'Recipe', name: 'Bir Çay', author: { name: 'Ayşe' } }
const ld = data => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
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
  '/bir-cay': ({ headers }) => hasBrowserHeaders(headers)
    ? html('<title>Çay</title><h1>Bir Çay</h1>' + ld({ '@graph': [recipe] })) : [403, {}, 'refused'],
  '/challenge': () => html('<form id="challenge-form"><button>Continue</button></form>'),
  '/either': ({ headers: h }) => h.accept?.startsWith('text/markdown') ? [200, { 'content-type': 'text/markdown; charset=utf-8' }, '# Kaynak\u001b[1m\n'] : html('<h1>Sayfa</h1>'),
  '/html-only': ({ headers: h }) => h.accept?.includes('markdown') ? [404, {}, 'no'] : html('<h1>Sayfa</h1>'),
  '/to-html-only': () => to('/html-only'),
  '/limited': () => [429, { 'content-type': 'text/html' }, '<p>slow down</p>'],
  '/crlf': () => [200, { 'content-type': 'text/plain' }, 'a \r\nb\r\n'],
  '/odd-json': () => [200, { 'content-type': 'application/json' }, '{\r\n"a": "x\u009b2Jy\u007f"}'],
  '/unauthorized': () => [401, {}, 'no'],
  '/forbidden': () => [403, { 'content-type': 'text/html' }, '<p>no</p>'],
  '/interstitial': () => html(interstitial),
  '/headers': ({ headers: h }) => html(`<p>${h['user-agent']} ${h.accept} ${h['sec-fetch-mode']}</p>`),
  '/loop': () => to('/loop'),
  '/file': () => to('file:///etc/passwd'),
  '/missing': () => [404, { 'content-type': 'text/html' }, '<p>nothing here</p>'],
  '/data': () => [200, { 'content-type': 'application/json' }, '{"a":"<b>ş</b>"}'],
  '/commands': () => html('<p>a\u001b[31mb\u009b2Jc</p>'),
  '/commands.txt': () => [200, { 'content-type': 'text/plain; charset=utf-8' }, 'a\u001b[31mb'],
  '/commands-ahead': () => to('http://[\u009b2J'),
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

const run = (args, env = {}, input = '') => run2(program, args, env, input)
const run2 = (command, args, env = {}, input = '') =>
  new Promise((done, reject) => {
    const child = execFile(command, args, { env: { ...process.env, ...env }, timeout: 30000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err }))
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

function checkJSON(what, result, expected) {
  same(`${what} status`, `${result.code} ${result.err}`, '0 ')
  const page = JSON.parse(result.out)
  for (const [key, value] of Object.entries(expected)) {
    same(`${what} ${key}`, JSON.stringify(page[key]), JSON.stringify(value))
  }
  return page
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
  same('valid non-HTML JSON passes through', (await open('/data', '--json')).out.trim(), '{"a":"<b>ş</b>"}')

  // A page must not reach the terminal of the reader with commands: colours, titles, a cleared screen.
  const commands = '<title>t&#27;]0;x&#7;</title><p title="&#27;[1m">a&#27;[31mb&#155;2Jc</p><a href="/x">l&#27;[2Jk</a>'
  const C1 = /[\0-\x08\x0b-\x1f\x7f-\x9f]/
  same('text without commands', (await parse(commands, '--dump', 'text')).out, 'a [31mb›2Jc\n\nl [2Jk\n')
  for (const format of ['text', 'markdown', 'links', 'json', 'accessibility']) {
    for (const input of [commands, commands.replace(/&#(27|7|155);/g, (_, n) => String.fromCodePoint(+n))]) {
      same(`no commands in ${format}`, C1.test((await parse(input, '--dump', format)).out), false)
    }
  }
  const raw = '<p>a\u001b[31mb\u009b2Jc</p>'
  same('a JSON value keeps every character', JSON.parse((await parse(raw, '--json')).out).text, 'a\u001b[31mb\u009b2Jc')
  same('HTML for a program stays as it is', (await parse(raw)).out, `<html><head></head><body>${raw}</body></html>\n`)
  const inTerminal = (...args) => run2('python3', ['-c', 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)', program, ...args])
  r = await inTerminal('fetch', base + '/commands', '--allow-private-network')
  same('HTML in a terminal', `${r.code} ${r.out}`, '0 <html><head></head><body><p>a [31mb 2Jc</p></body></html>\r\n')
  r = await inTerminal('fetch', base + '/commands.txt', '--allow-private-network')
  same('plain text in a terminal', `${r.code} ${r.out}`, '0 a [31mb')
  same('plain text for a program', (await open('/commands.txt')).out, 'a\u001b[31mb')
  r = await open('/commands-ahead')
  same('no commands in a message', C1.test(r.err.trimEnd()), false)

  // The default output is stdout. No helper, display or files are needed for these requests.
  r = await open('/bir-cay', '--json', '--no-browser')
  const page = checkJSON('JSON on stdout', r, {
    url: base + '/bir-cay', title: 'Çay', text: 'Bir Çay', headings: [{ level: 1, text: 'Bir Çay' }], jsonld: [{ '@graph': [recipe] }],
  })
  same('nothing else in the JSON', Object.keys(page).join(), 'title,url,text,headings,links,images,meta,jsonld,tables')
  same('Markdown on stdout', (await open('/bir-cay', '--markdown')).out, '# Bir Çay\n')
  same('plain Markdown', (await parse(saved, '--dump', 'markdown')).out, `# Güneş Sistemi\n\nIşık\n\n[Notlar](${base}/science/notes)\n`)
  same('a selected copy for the eyes', (await parse('<b>749 km</b> <b aria-hidden=true>749 km</b>', '--markdown', '--select', '[aria-hidden]')).out, '**749 km**\n')
  same('selected Markdown', (await open('/based', '--markdown', '--select', '.l')).out, `[x](https://cdn.example/dir/x)\n`)
  checkJSON('page JSON', await parse('<title>Kitap</title><p>İki</p>', '--json'), {
    title: 'Kitap', text: 'İki', url: base + '/science/article',
    headings: [], links: [], images: [], meta: [], jsonld: [], tables: [],
  })
  checkJSON('final URL after a redirect', await open('/latest', '--dump', 'json'),
    { url: base + '/article', text: 'Gökyüzü', jsonld: [] })
  checkJSON('the title of a picture is not the title', await parse('<svg><title>Resim</title></svg><p>Metin</p>', '--json'), { title: '' })
  // vein-browser.py marks what a style sheet keeps off the screen. Pictures and data there still count.
  const off = '<div data-vein-off-screen><h2>Gizli</h2><p>Gizli</p><a href="x">Gizli</a><table><tr><td>Gizli</table>'
    + '<img src="/p.png" alt="Resim"><meta name="a" content="b">' + ld(recipe) + '</div>'
  const seen = checkJSON('what is off the screen', await parse(off + '<h2>Açık</h2>', '--json'), {
    text: 'Açık', headings: [{ level: 2, text: 'Açık' }], links: [], tables: [],
    images: [{ src: base + '/p.png', alt: 'Resim' }], meta: [{ name: 'a', content: 'b' }], jsonld: [recipe],
  })
  same('nothing hidden in the JSON', JSON.stringify(seen).includes('Gizli'), false)
  same('what is off the screen as Markdown', (await parse(off + '<h2>Açık</h2>', '--markdown')).out, '## Açık\n')
  // An inline style says the same without Chrome. Source and links stay as the server sent them.
  const styled = `<p>${'Uzun metin. '.repeat(9)}</p><div style="display:none"><h2>Gizli</h2><a href="x">Gizli</a></div>`
  for (const format of ['text', 'markdown', 'json', 'accessibility']) {
    r = await parse(styled, '--dump', format)
    same(`an inline style in ${format}`, `${r.code} ${r.out.includes('Uzun')} ${r.out.includes('Gizli')}`, '0 true false')
  }
  same('an inline style in HTML', (await parse(styled)).out, `<html><head></head><body>${styled}</body></html>\n`)
  same('an inline style in links', (await parse(styled, '--dump', 'links')).out, `${base}/science/x\n`)
  same('Markdown skips a match below a hidden element',
    (await parse('<div hidden><p class=x>Gizli</p></div><p class=x>Açık</p>', '--markdown', '--select', '.x')).out, 'Açık\n')
  // A visible page can have more than one value for a metadata key or more than one JSON-LD script.
  const graph = { '@graph': [{ name: 'Başlık' }] }
  const notes = [{ name: 'Gözlem' }, { year: 2026 }]
  const document = `<title>Arşiv</title><base href="https://cdn.example/docs/">
    <meta name="author" content="Işık"><meta property="tag" content="a"><meta property="tag" content="b">
    ${ld(graph)}<script type="application/ld+json">invalid</script>
    <h1>Güneş</h1><a href="../index">Dizin</a><img src="/logo.png" alt="Logo">
    <div hidden><h3>Gizli</h3><img src="secret"><a href="secret">Gizli</a>${ld({ secret: true })}</div>
    <script>secret()</script><style>.secret{}</style><a href="javascript:secret()"></a><img src="javascript:secret()">
    <main><meta itemprop="category" content="Bilim">${ld(notes)}
      <h2>Ay <em>ışığı</em></h2><a href="a?q=1&amp;p=2#b">Detay <b>oku</b></a>
      <img src="" data-src="moon.png" alt="Ay">
      <table><tr><th>Gün<th>Saat<tr><td>Pazartesi<td>10:30<tr hidden><td>Gizli</table>
    </main><table><tr><td>Son</table>`
  const inside = {
    title: 'Arşiv', headings: [{ level: 2, text: 'Ay ışığı' }],
    links: [{ href: 'https://cdn.example/docs/a?q=1&p=2#b', text: 'Detay oku' }],
    images: [{ src: 'https://cdn.example/docs/moon.png', alt: 'Ay' }],
    meta: [{ name: 'category', content: 'Bilim' }], jsonld: [notes],
    tables: [[['Gün', 'Saat'], ['Pazartesi', '10:30']]],
  }
  const full = checkJSON('whole document', await parse(document, '--dump', 'json'), {
    title: inside.title, headings: [{ level: 1, text: 'Güneş' }, ...inside.headings],
    links: [{ href: 'https://cdn.example/index', text: 'Dizin' }, ...inside.links],
    images: [{ src: 'https://cdn.example/logo.png', alt: 'Logo' }, ...inside.images],
    meta: [{ name: 'author', content: 'Işık' }, { name: 'tag', content: 'a' }, { name: 'tag', content: 'b' }, ...inside.meta],
    jsonld: [graph, notes], tables: [...inside.tables, [['Son']]],
  })
  same('only visible text', /Gizli|secret|invalid|Gözlem/.test(full.text), false)
  has('visible table text', full.text, 'Pazartesi 10:30')
  const subtree = checkJSON('selected subtree', await parse(document, '--json', '--select', 'main'), inside)
  checkJSON('selected roots', await parse(document, '--json', '--select', 'main > *'), inside)
  checkJSON('overlapping matches appear once', await parse(document, '--json', '--select', 'main, main > *'),
    { ...inside, text: subtree.text })
  checkJSON('selection skips other data', await parse('<title>Belge</title>' + saved + ld(recipe), '--json', '--select', 'h1'),
    { title: 'Belge', text: 'Güneş Sistemi', jsonld: [], links: [] })
  same('the accessibility tree', (await parse('<title>Çay</title><nav aria-label=Menü><a href=x aria-current=page>Bir</a></nav><p>İki<div tabindex=0>Üç</div>', '--accessibility')).out,
    `- document "Çay" url="${base}/science/article"
  - navigation "Menü"
    - link "Bir" url="${base}/science/x" current=page
  - text "İki"
  - generic tabindex=0
    - text "Üç"
`)
  same('a part of the tree', (await parse('<div hidden><button>Gizli</button></div><button>Açık</button>', '--accessibility', '--select', 'button')).out, '- button "Açık"\n')
  same('no tree of an error page', (await open('/missing', '--accessibility')).out, '')
  const framed = `<title>Çay</title><nav><a href="/">Ana</a><img src="logo.png" alt="Logo"></nav><main><h1>Çay</h1><p class=x>Demle</p></main><footer><p class=x>Son</p></footer>`
  same('main content as text', (await parse(framed, '--dump', 'text', '--main-content')).out, 'Çay\n\nDemle\n')
  same('main content as Markdown', (await parse(framed, '--markdown', '--main-content')).out, '# Çay\n\nDemle\n')
  same('main content in the tree', (await parse(framed, '--accessibility', '--main-content')).out.includes('contentinfo'), false)
  checkJSON('main content as JSON', await parse(framed, '--json', '--main-content'), { title: 'Çay', text: 'Çay\n\nDemle', links: [], images: [] })
  for (const format of ['text', 'markdown']) same(`selection in the main content as ${format}`, (await parse(framed, '--dump', format, '--main-content', '--select', '.x')).out, 'Demle\n')
  same('everything without the option', (await parse(framed, '--dump', 'text')).out, 'Ana\n\nÇay\n\nDemle\n\nSon\n')
  same('no main content of the source', (await parse(framed, '--main-content')).code, 2)
  const nested = '<table><tr><td>Dış<table><tr><td>İç</table><td>Son</table>'
  checkJSON('independent nested tables', await parse(nested, '--json'), { tables: [[['Dış', 'Son']], [['İç']]] })
  r = await parse('<h1>Fincan</h1><form id="challenge-form"></form>', '--json', '--select', 'h1')
  same('selection cannot hide a verification page', `${r.code} ${r.out}`, '1 ')
  r = await run(['parse', 'https://account:secret@docs.example/test', '--json', '--select', 'h1'], {}, saved)
  same('reject credentials in JSON URL', r.code !== 0 && !r.out && !/account|secret/.test(r.err), true)
  r = await parse(document, '--json', '--require', '.absent')
  same('JSON requires a match before output', `${r.code} ${r.out}`, '1 ')
  // Chrome opens https only, so there is nothing to try here.
  same('a check', (await open('/challenge', '--json')).err, 'vein: the response is a verification page\n')
  same('a refusal', (await open('/forbidden', '--markdown')).err, 'vein: the server answered 403\n')
  r = await parse('<p>Verify you are human</p>', '--markdown')
  same('words of a check', `${r.code} ${r.out}${r.err}`, '0 Verify you are human\nvein: this may be a check of the visitor and not the page\n')
  same('the text of a check', (await parse('<p>Verify you are human</p>', '--dump', 'text')).err, '')
  same('a hidden message of a form', (await parse('<p>Sign in with your name and password</p><p style="display:none">Verify you are human</p>', '--json')).err, '')
  // A page of three closed answers, and one that a selector names.
  const answers = `<p>${'Uzun metin. '.repeat(30)}</p>` + [1, 2, 3].map(i => `<div class=q>Soru ${i}</div><div class=a style="display:none"><p>Yanıt ${i}</p></div>`).join('')
  for (const format of ['text', 'markdown']) same(`selected ${format} in spite of its style`, (await parse(answers, '--dump', format, '--select', '.a')).out, 'Yanıt 1\nYanıt 2\nYanıt 3\n')
  same('selected JSON in spite of its style', JSON.parse((await parse(answers, '--json', '--select', '.a p')).out).text, 'Yanıt 1\nYanıt 2\nYanıt 3')
  same('lines of other systems', (await open('/crlf', '--dump', 'text')).out, 'a \nb\n')
  same('lines of other systems as source', (await open('/crlf')).out, 'a \r\nb\r\n')
  r = await open('/odd-json', '--json')
  same('JSON of a site without commands', `${C1.test(r.out.replaceAll('\r', ''))} ${JSON.parse(r.out).a}`, 'false x\u009b2Jy\u007f')
  for (const path of ['/missing', '/cut', '/challenge']) {
    for (const flag of ['--json', '--markdown']) {
      const result = await open(path, flag, '--no-browser')
      same(`reject ${path} ${flag}`, `${result.code} ${result.out} ${!!result.err}`, '1  true')
    }
  }

  for (const [path, expected, asked] of [
    ['/either', '0 # Kaynak [1m\n', '/either'],
    ['/html-only', '0 # Sayfa\n', '/html-only,/html-only'],
    ['/to-html-only', '0 # Sayfa\n', '/to-html-only,/html-only,/html-only'],
    ['/missing', '1 vein: the server answered 404\n', '/missing,/missing'],
    ['/limited', '1 vein: the server answered 429\n', '/limited'],
    ['/unauthorized', '1 vein: the server answered 401\n', '/unauthorized'],
  ]) {
    hits = []
    r = await open(path, '--markdown', '--accept-markdown')
    same(`Markdown from the site at ${path}`, `${r.code} ${r.out}${r.err}`, expected)
    same(`requests to ${path}`, hits.join(), asked)
  }
  same('no Markdown from the site by default', (await open('/either', '--markdown')).out, '# Sayfa\n')
  same('--header wins over --accept-markdown', (await open('/either', '--markdown', '--accept-markdown', '--header', 'Accept: text/html')).out, '# Sayfa\n')
  hits = []
  await open('/missing', '--markdown', '--accept-markdown', '--header', 'accept: text/html')
  same('one request with an Accept header of the user', hits.join(), '/missing')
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
  same('redirects with cookies', r.out, 'cookie: a=1; d=4\n\nagent: Vein/0.8.0 (+https://github.com/ferdiunal/vein)\n\nx: yes\n')
  same('verbose', r.err, `vein: 301 ${base}/one\nvein: 307 ${base}/two\nvein: 200 ${base}/three?x=1\n`)
  r = await open('/one', '--dump', 'text', '--no-cookies', '--same-origin-redirects', '--header', 'X-Test: yes')
  same('same-origin redirects without cookies', r.out.split('\n')[0], 'cookie: undefined')
  has('same-origin custom header', r.out, 'x: yes\n')
  r = await open('/one', '--dump', 'text', '--cookie', 'mine=1; a=old')
  same('own cookies next to those of the site', r.out.split('\n')[0], 'cookie: mine=1; a=1; d=4')
  r = await open('/one', '--dump', 'text', '--cookie', 'a=old')
  same('the site renews it', r.out.split('\n')[0], 'cookie: a=1; d=4')
  const jar = join(tmpdir(), `vein-cookies-${process.pid}`)
  try {
    const cookie = { name: 'mine', value: 'hush', domain: '127.0.0.1', path: '/' }
    writeFileSync(jar, JSON.stringify([cookie, { ...cookie, name: 'other', domain: 'example.com' }]))
    r = await open('/three?x=1', '--dump', 'text', '--cookies', jar, '--verbose')
    same('cookies of a file', r.out.split('\n')[0], 'cookie: mine=hush')
    same('no message shows a cookie', r.err.includes('hush'), false)
    r = await open('/three?x=1', '--dump', 'text', '--cookies', jar, '--cookie', 'mine=typed')
    same('the command line wins over the file', r.out.split('\n')[0], 'cookie: mine=typed')
    // More than a jar holds. The site of the page keeps its cookie.
    writeFileSync(jar, JSON.stringify([cookie, { ...cookie, name: 'odd', value: 'ğ-hush' }, { ...cookie, domain: 'example.com', value: 'ğ-hush' },
      ...Array.from({ length: 3400 }, (_, i) => ({ ...cookie, name: `n${i}`, domain: `s${i >> 5}.example` }))]))
    r = await open('/three?x=1', '--dump', 'text', '--cookies', jar)
    same('cookies of a large file', r.out.split('\n')[0], 'cookie: mine=hush')
    same('one that cannot be sent', r.err, 'vein: left out cookies with a character that cannot be sent: "odd" 1 of other sites\n')
    for (const text of ['nothing', '[]', JSON.stringify([{ ...cookie, expires: 1e9 }])]) {
      writeFileSync(jar, text)
      hits = []
      r = await open('/', '--cookies', jar)
      same(`a file with ${text}`, `${r.code} ${r.out}${hits}`, '1 ')
      has(`reason for ${text}`, r.err, 'no cookies to use in')
    }
  } finally { rmSync(jar, { force: true }) }
  r = await open('/', '--cookies', jar)
  same('a missing file of cookies', `${r.code} ${r.out}${r.err}`, '1 vein: cannot read the file of --cookies\n')
  for (const slip of [['--cookies', 'id=hush'], ['--cookie=id=hush'], ['--cookie', 'a=1', 'id=hush'], ['--cookie', 'id=1; hush'], ['--cookie', 'a=1', 'hush']]) {
    r = await open('/', ...slip)
    same(`no message shows the value after ${slip[0]}`, `${r.code !== 0} ${r.err.includes('hush')}`, 'true false')
  }
  hits = []
  r = await open('/there-and-back', '--same-origin-redirects')
  same('a different port ends the visit', `${r.code} ${r.out}${r.err}`, '1 vein: --same-origin-redirects refused a redirect to another origin\n')
  same('no request to the second origin', hits.join(), '/there-and-back')
  const savedRobots = site['/robots.txt']
  site['/robots.txt'] = () => to(`${origin(elsewhere)}/rules`)
  hits = []
  r = await open('/', '--obey-robots', '--same-origin-redirects')
  site['/robots.txt'] = savedRobots
  same('the same rule for robots.txt', `${r.code} ${hits}`, '1 /robots.txt')
  // One page is no reason to wait.
  for (const headers of [{}, { 'retry-after': '20' }]) {
    site['/robots.txt'] = () => [429, headers, '']
    const started = performance.now()
    same('a busy robots.txt allows the page', (await open('/', '--obey-robots', '--select', 'b')).out, '<b>iki</b>\n')
    same('and nobody waits for it', performance.now() - started < 2_000, true)
  }
  site['/robots.txt'] = savedRobots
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
  r = await run(['fetch', 'https://127.0.0.1:1/article', '--json', '--verbose'], { VEIN_ALLOW_PRIVATE_NETWORK: '1' })
  same('Chrome opens only when asked to', `${r.code} ${r.err}`, '1 vein: 127.0.0.1: cannot connect: Connection refused\n')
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
  same('version', (await run(['--version'])).out, 'vein 0.8.0\n')
  same('wrong usage', (await run(['fetch'])).code, 2)

  console.log(failed ? `${failed} checks failed` : 'every check passed')
  for (const s of [server, elsewhere]) { s.closeAllConnections(); s.close() }
  process.exitCode = failed ? 1 : 0
}
