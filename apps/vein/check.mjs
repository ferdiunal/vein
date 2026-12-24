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
const offer = { '@type': 'Product', name: 'Bir Çay', sku: '5078', offers: {
  '@type': 'Offer', price: '420.90', priceCurrency: 'TRY', availability: 'https://schema.org/InStock',
  seller: { name: 'Dükkan' },
} }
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
  '/bir-cay-p-5078': ({ headers }) => hasBrowserHeaders(headers)
    ? html('<h1>Bir Çay 40 g</h1>' + ld({ '@graph': [offer] })) : [403, {}, 'refused'],
  '/dp/0123456789': () => html('<form action="/validateCaptcha"><button>Continue</button></form>'),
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

  // The default output is stdout. No helper, display or files are needed for these requests.
  r = await open('/bir-cay-p-5078', '--json', '--no-browser')
  const item = { title: 'Bir Çay 40 g', price: '420,90 TL', availability: 'Stokta var', seller: 'Dükkan' }
  const product = checkJSON('offer on stdout', r, {
    ...item, url: base + '/bir-cay-p-5078', text: item.title, headings: [{ level: 1, text: item.title }],
  })
  same('offer keeps the original graph', product.jsonld[0]['@graph'][0].offers.price, '420.90')
  r = await open('/bir-cay-p-5078', '--markdown', '--no-browser')
  const summary = '# Bir Çay 40 g\n\n- **Fiyat:** 420,90 TL\n- **Stok:** Stokta var\n- **Satıcı:** Dükkan\n'
  same('offer Markdown', r.out, summary + '\n---\n\n# Bir Çay 40 g\n')
  const described = '<nav><a href="/">Ana sayfa</a></nav><h1>Bir Çay 40 g</h1><p>Üç dakika demleyin.</p><h2>Yorumlar</h2><p>Güzel</p>'
  same('the whole page follows the offer', (await parse(described + ld(offer), '--markdown')).out,
    `${summary}\n---\n\n[Ana sayfa](${base}/)\n\n# Bir Çay 40 g\n\nÜç dakika demleyin.\n\n## Yorumlar\n\nGüzel\n`)
  same('an offer without a visible page', (await parse(ld(offer), '--markdown')).out, summary.replace(' 40 g', ''))
  same('plain Markdown', (await parse(saved, '--dump', 'markdown')).out, `# Güneş Sistemi\n\nIşık\n\n[Notlar](${base}/science/notes)\n`)
  same('a selected copy for the eyes', (await parse('<b>749 TL</b> <b aria-hidden=true>749 TL</b>', '--markdown', '--select', '[aria-hidden]')).out, '**749 TL**\n')
  same('selected Markdown', (await open('/based', '--markdown', '--select', '.l')).out, `[x](https://cdn.example/dir/x)\n`)
  checkJSON('page JSON', await parse('<title>Kitap</title><p>İki</p>', '--json'), {
    title: 'Kitap', text: 'İki', url: base + '/science/article',
    headings: [], links: [], images: [], meta: [], jsonld: [], tables: [],
  })
  checkJSON('an array of offers', await parse(ld([{ ...offer, offers: [offer.offers] }]), '--json'),
    { ...item, title: offer.name })
  checkJSON('final URL after a redirect', await open('/latest', '--dump', 'json'),
    { url: base + '/article', text: 'Gökyüzü', jsonld: [] })
  const noOffer = { price: undefined, availability: undefined, seller: undefined }
  checkJSON('article with a numeric suffix', await run(['parse', base + '/guide-p-123', '--json'], {},
    '<title>Kılavuz</title><h1>Başlangıç</h1>'), { ...noOffer, title: 'Kılavuz', text: 'Başlangıç' })
  same('Markdown of an article with a numeric suffix',
    (await run(['parse', base + '/guide-p-123', '--markdown'], {}, '<h1>Başlangıç</h1><p>Adımlar</p>')).out, '# Başlangıç\n\nAdımlar\n')
  const tea = (name, price) => ({ ...offer, name, sku: undefined, offers: { ...offer.offers, price } })
  const teas = '<title>Çaylar</title><h1>Çaylar</h1><p>Siyah, yeşil</p>' + ld(tea('Siyah', '10')) + ld({ '@graph': [tea('Yeşil', '20')] })
  checkJSON('a list of products has no offer of its own', await parse(teas, '--json'), { ...noOffer, title: 'Çaylar' })
  same('Markdown keeps a list of products', (await parse(teas, '--markdown')).out, '# Çaylar\n\nSiyah, yeşil\n')
  checkJSON('one product described twice', await parse(ld(tea('Siyah', '10')).repeat(2), '--json'), { ...item, title: 'Siyah', price: '10 TL' })
  checkJSON('the named item wins over one without a code',
    await run(['parse', base + '/cup-p-5078', '--json'], {}, ld([tea('Siyah', '10'), offer])), { ...item, title: offer.name })
  checkJSON('a product with several types', await parse(ld({ ...offer, '@type': ['Product', 'Vehicle'] }), '--json'), { ...item, title: offer.name })
  const soldOut = '<h1 id="productTitle">Fincan</h1><p>Tükendi</p>'
  same('Markdown of an item without a price',
    (await run(['parse', base + '/dp/ABCDEF1234', '--markdown'], {}, soldOut)).out, '# Fincan\n\nTükendi\n')
  // The box around the name repeats it in a popover.
  const soldBy = name => '<h1 id="productTitle">Fincan</h1><span id="apex-pricetopay-accessibility-label">12,50 TL</span>'
    + `<div id="merchantInfoFeature_feature_div"><p>Satıcı</p><div class="offer-display-feature-text">${name}</div></div>`
  const popover = '<div class="offer-display-feature-text"><span class="offer-display-feature-text-message">Dükkan</span></div>'
    + '<a href="#">Dükkan</a><div><h4>Satıcı</h4><span class="offer-display-feature-text-message">Dükkan</span></div>'
  for (const [what, name] of [['with a popover', popover], ['as plain text', 'Dükkan']]) {
    checkJSON(`the seller ${what}`, await run(['parse', base + '/dp/ABCDEF1234', '--json'], {}, soldBy(name)),
      { title: 'Fincan', price: '12,50 TL', seller: 'Dükkan' })
  }
  // vein-browser.py marks what a style sheet keeps off the screen.
  const off = (inside, more = '') => `<div data-vein-off-screen ${more}>${inside}</div>`
  const prices = (...all) => `<div id="corePrice_feature_div">${all.join('')}</div>`
  const price = text => `<span class="a-price"><span class="a-offscreen">${text}</span></span>`
  const priced = ld({ ...offer, sku: 'ABCDEF1234', offers: { ...offer.offers, price: '749.00' } })
  for (const [what, inside, expected] of [
    ['a price that shows wins over the same one off the screen', prices(off(price('10,00 TL')), price('12,50 TL')), { price: '12,50 TL' }],
    ['the price to pay wins over a unit price', off('1.250,00 TL', 'id="apex-pricetopay-accessibility-label"') + prices(price('12,50 TL')), { price: '1.250,00 TL' }],
    ['structured data wins over a price off the screen', prices(price(' '), off(price('10,00 TL'))) + priced, { price: '749,00 TL' }],
    ['a hidden price does not lead to the crossed-out one', prices(`<p hidden>${price('749,00 TL')}</p>`, price('999,00 TL')) + '<b id="priceblock_ourprice">749,00 TL</b>', { price: '749,00 TL' }],
    ['a price off the screen before a hidden one', prices(off(price('749,00 TL')), `<div hidden>${price('999,00 TL')}</div>`), { price: '749,00 TL' }],
    ['a price that shows after both', prices(off(price('10,00 TL')), `<div hidden>${price('999,00 TL')}</div>`, price('749,00 TL')), { price: '749,00 TL' }],
    ['a hidden price that is off the screen too', prices('<b class="a-price"><i class="a-offscreen" hidden data-vein-off-screen>749,00 TL</i></b>', price('999,00 TL')) + '<b id="priceblock_ourprice">749,00 TL</b>', { price: '749,00 TL' }],
    ['a stock off the screen before an empty one', prices(price('5,00 TL')) + off('<b id="availability">Stokta yok</b>') + '<b id="availability"></b>', { availability: 'Stokta yok' }],
    ['a stock that is only off the screen', prices(price('5,00 TL')) + `<div id="availability">${off('Stokta yok')}</div>`, { availability: 'Stokta yok' }],
    ['a stock that shows', prices(price('5,00 TL')) + `<div id="availability">${off('Stokta yok')}Stokta var</div>`, { availability: 'Stokta var' }],
  ]) {
    checkJSON(what, await run(['parse', base + '/dp/ABCDEF1234', '--json'], {}, `<h1 id="productTitle">Fincan</h1>${inside}`), expected)
  }
  const related = '<title>Ana</title><h1>Ana</h1>' + ld([{ ...offer, sku: 'MODEL9' }, tea('İlgili', '5')])
  checkJSON('a related product is not the item', await run(['parse', base + '/main-p-5078', '--json'], {}, related),
    { ...noOffer, title: 'Ana' })
  same('a related product is not the item as Markdown', (await run(['parse', base + '/main-p-5078', '--markdown'], {}, related)).out, '# Ana\n')
  same('Markdown of an item known by its code', (await run(['parse', base + '/dp/ABCDEF1234', '--markdown'], {},
    '<h1>Fincan</h1>' + ld({ '@type': 'Product', name: 'Fincan', sku: 'ABCDEF1234' }))).out, '# Fincan\n')
  const human = '<title>Dur</title><h1>Bir dakika</h1><p>Basılı tutun</p>'
  for (const more of [[], ['--select', 'h1']]) {
    r = await run(['parse', base + '/dp/ABCDEF1234', '--markdown', ...more], {}, human)
    same(`Markdown refuses a page without the item ${more}`, `${r.code} ${r.out}`, '1 ')
    r = await run(['parse', base + '/dp/ABCDEF1234', '--json', ...more], {}, human)
    same(`JSON warns about a page without the item ${more}`,
      `${r.code} ${JSON.parse(r.out).title} ${r.err.includes('does not show the item')}`, '0 Dur true')
  }
  // Comparing each name with all before it would take minutes here, and `run` waits half of one.
  const crowd = Array.from({ length: 300_000 }, (_, i) => ({ '@type': 'Product', name: 'Çay ' + i }))
  const crowded = Array.from({ length: 10 }, (_, i) => ld(crowd.slice(i * 30_000, (i + 1) * 30_000))).join('')
  same('many products take no longer than their size', (await parse('<p>Çok</p>' + crowded, '--markdown')).out, 'Çok\n')
  same('Markdown skips a match below a hidden element',
    (await parse('<div hidden><p class=x>Gizli</p></div><p class=x>Açık</p>', '--markdown', '--select', '.x')).out, 'Açık\n')
  const unpriced = { '@type': 'Product', name: 'Fincan', sku: 'ABCDEF1234' }
  checkJSON('matching product without offers', await run(['parse', base + '/dp/ABCDEF1234', '--json'], {},
    '<h1>Fincan</h1>' + ld(unpriced)), { ...noOffer, text: 'Fincan', jsonld: [unpriced] })
  for (const path of ['/dp/ABCDEF1234', '/gp/product/ABCDEF1234/', '/cup-p-ABCDEF1234/']) {
    const args = ['parse', base + path, '--json']
    const matching = { ...offer, name: 'Fincan', sku: 'ABCDEF1234' }
    const found = await run(args, {}, ld([offer, matching]))
    checkJSON('select matching item ' + path, found, { ...item, title: 'Fincan' })
    const wrong = await run(args, {}, ld(offer))
    same('refuse mismatched item ' + path, `${wrong.code} ${wrong.out}`, '1 ')
  }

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
  checkJSON('selection skips the offer', await parse('<title>Belge</title>' + saved + ld(offer), '--json', '--select', 'h1'),
    { title: 'Belge', text: 'Güneş Sistemi', price: undefined, jsonld: [], links: [] })
  const nested = '<table><tr><td>Dış<table><tr><td>İç</table><td>Son</table>'
  checkJSON('independent nested tables', await parse(nested, '--json'), { tables: [[['Dış', 'Son']], [['İç']]] })
  for (const marker of ['<form action="/validateCaptcha"></form>', '<input id="ASIN" value="WRONG12345">']) {
    r = await run(['parse', base + '/dp/ABCDEF1234', '--json', '--select', 'h1'], {}, '<h1>Fincan</h1>' + marker)
    same(`selection cannot hide ${marker}`, `${r.code} ${r.out}`, '1 ')
  }
  r = await run(['parse', 'https://account:secret@docs.example/test', '--json', '--select', 'h1'], {}, saved)
  same('reject credentials in JSON URL', r.code !== 0 && !r.out && !/account|secret/.test(r.err), true)
  r = await parse(document, '--json', '--require', '.absent')
  same('JSON requires a match before output', `${r.code} ${r.out}`, '1 ')
  for (const path of ['/missing', '/cut', '/dp/0123456789']) {
    for (const flag of ['--json', '--markdown']) {
      const result = await open(path, flag, '--no-browser')
      same(`reject ${path} ${flag}`, `${result.code} ${result.out} ${!!result.err}`, '1  true')
    }
  }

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
  same('redirects with cookies', r.out, 'cookie: a=1; d=4\n\nagent: Vein/0.5.0 (+https://github.com/ferdiunal/vein)\n\nx: yes\n')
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
  r = await run(['fetch', 'https://127.0.0.1:1/dp/ABCDEF1234', '--json'], { VEIN_ALLOW_PRIVATE_NETWORK: '1' })
  same('the environment keeps product links in the native client', `${r.code} ${r.err.includes('Chrome')}`, '1 false')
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
  same('version', (await run(['--version'])).out, 'vein 0.5.0\n')
  same('wrong usage', (await run(['fetch'])).code, 2)

  console.log(failed ? `${failed} checks failed` : 'every check passed')
  for (const s of [server, elsewhere]) { s.closeAllConnections(); s.close() }
  process.exitCode = failed ? 1 : 0
}
