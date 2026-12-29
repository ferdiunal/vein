// Runs the built `vein mcp` against a small site on 127.0.0.1, as a client of the Model Context Protocol.
//
//     node apps/vein/check_mcp.mjs out/vein
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const program = process.argv[2]
const VERSION = '2026-07-28'
const meta = {
  'io.modelcontextprotocol/protocolVersion': VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'check', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
}
const page = (s, headers = {}) => [200, { 'content-type': 'text/html; charset=utf-8', ...headers }, s]
const big = `<p>${'x'.repeat(300_000)}</p>`
const site = {
  '/': () => page(`<title>Ana sayfa</title><h1>Merhaba  dünya</h1><p>İstanbul ve istanbul</p>
    <a href="b?q=1">İkinci</a><a href="/b?q=1">again</a><a href="//other.example/">Out</a><a href="#top">Top</a>
    <ul><li class=row data-n=1>bir<li class=row data-n=2>iki</ul>
    <form action=/find><label>Aranan <input name=q required></label><button>Bul</button></form>`),
  '/b?q=1': (r) => page(`<title>B</title><p>cookie: ${r.headers.cookie ?? 'none'}</p>`, { 'set-cookie': 'seen=1' }),
  '/moved': () => [302, { location: '/b?q=1' }, ''],
  '/away': () => [302, { location: `http://localhost:${server.address().port}/` }, ''],
  '/data': () => [200, { 'content-type': 'application/json' }, '{"a":"ş"}'],
  '/image': () => [200, { 'content-type': 'image/png' }, 'x'],
  '/app': () => page('<title>App</title><div id=root></div><script>render()</script>'),
  '/big': () => page(big),
  '/length': () => page('<p><b>749,00 km</b><b aria-hidden=true>749,00km</b></p>'),
  '/nested': () => page('<section>'.repeat(110) + ('<div aria-hidden=true>'.repeat(200) + '</div>'.repeat(200)).repeat(2300)),
  '/attributes': () => page('<section>'.repeat(470) + `<u ${Array.from({ length: 2000 }, (_, i) => 'a' + i).join(' ')}></u>${'<i aria-hidden=true>'.repeat(14)}x${'</i>'.repeat(14)}`.repeat(240)),
  '/styled': () => page(`<p>${'Uzun metin. '.repeat(9)}</p><div class=a style="display:none"><p>Gizli</p><button>Al</button></div>`),
  '/framed': () => page('<nav>Menü</nav><main><p>Metin</p></main><footer>Son</footer>'),
  '/check': () => page('<title>Just a moment...</title><p>Verify you are human</p>'),
  '/slow': () => page('late'),
}
const server = http.createServer((request, response) => {
  const [status, headers, body] = (site[request.url] ?? (() => [404, { 'content-type': 'text/html' }, '<p>yok</p>']))(request)
  const send = () => { response.writeHead(status, headers); response.end(body) }
  if (request.url === '/slow') setTimeout(send, 5000).unref(); else send()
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
  console.log(`FAIL ${what}\n  got ${JSON.stringify(got.slice(0, 500))}\n  without ${JSON.stringify(part)}`)
}

/** One running server. `ask` sends a request and waits for the answer with its id. */
function start(...args) {
  const child = spawn(program, ['mcp', ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
  const waiting = new Map()
  const lines = []
  let next = 1
  let errors = ''
  child.stderr.on('data', (d) => { errors += d })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    lines.push(message)
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  })
  const closed = new Promise((done) => child.on('close', (code) => {
    for (const end of waiting.values()) end({ error: { code: 0, message: 'the server ended' } })
    done(code)
  }))
  const ask = (method, params, id = next++) => new Promise((done) => {
    waiting.set(id, done)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  const call = async (name, args = {}, more = { _meta: meta }) => {
    const { result, error } = await ask('tools/call', { ...more, name, arguments: args })
    if (error) return `${error.code} ${error.message}`
    return result.content[0].text
  }
  return { child, ask, call, closed, lines, errors: () => errors }
}

/** Text that is there twice, and a page that makes looking for such text as slow as it can be. */
async function checkCopies(base) {
  const { call, child, closed } = start('--allow-private-network')
  await call('browser_navigate', { url: base + '/length' })
  same('a length once', await call('browser_extract', { schema: { length: 'p' } }), '{"length":"749,00 km"}')
  for (const path of ['/nested', '/attributes']) {
    await call('browser_navigate', { url: base + path })
    const began = Date.now()
    for (const [name, args] of [['browser_extract', { schema: { 'x[]': 'section' } }], ['browser_markdown'], ['browser_snapshot'], ['browser_accessibility_tree']]) await call(name, args)
    const seconds = (Date.now() - began) / 1000
    if (seconds > 10) same(`${path} does not hold up the server`, `${seconds} s`, 'under 10 s')
  }
  child.stdin.end()
  await closed
}

async function checkTools(base) {
  const { call, ask, child, closed, errors } = start('--allow-private-network', '--verbose')
  same('nothing is open yet', await call('browser_snapshot'), 'Error: no page is open. Call browser_navigate first')
  same('no tabs', await call('browser_tab_list'), 'No tabs are open.')
  same('navigate', await call('browser_navigate', { url: base + '/' }), `Navigated to ${base}/ "Ana sayfa"`)
  same('accessibility tree', await call('browser_accessibility_tree', { selector: 'input, button' }), '- textbox "Aranan" ref=e1-5 required=true\n- button "Bul" ref=e1-6\n')
  same('accessibility tree of nothing', await call('browser_accessibility_tree', { selector: 'x-none' }), 'Nothing matches.')
  has('accessibility tree cut', await call('browser_accessibility_tree', { max_chars: 30 }), '...(truncated, ')
  const snapshot = await call('browser_snapshot')
  same('snapshot', snapshot, `URL: ${base}/\nTitle: Ana sayfa\n
ref=e1-1 a "İkinci" role=link
ref=e1-2 a "again" role=link
ref=e1-3 a "Out" role=link
ref=e1-4 a "Top" role=link
ref=e1-5 input "Aranan" role=textbox name="q" required=true
ref=e1-6 button "Bul" role=button

Merhaba dünya\n\nİstanbul ve istanbul\n\nİkinciagainOutTop\n\nbir\niki\n\nAranan\u0020Bul`)
  same('no budget', await call('browser_snapshot', { max_chars: 0 }), `URL: ${base}/\nTitle: Ana sayfa`)
  has('a small budget', await call('browser_snapshot', { max_chars: 40.0 }), '...(5 more elements: browser_interactive_elements lists them)')
  same('markdown', await call('browser_markdown'), `# Merhaba dünya\n\nİstanbul ve istanbul\n\n[İkinci](${base}/b?q=1)[again](${base}/b?q=1)[Out](http://other.example/)[Top](${base}/#top)\n\n- bir\n- iki\n\nAranan Bul`)
  same('links', await call('browser_links'), `{"text":"İkinci","href":"${base}/b?q=1"}\n{"text":"Out","href":"http://other.example/"}\n`)
  same('links inside', await call('browser_links', { internal_only: true }), `{"text":"İkinci","href":"${base}/b?q=1"}\n`)
  same('links with a limit', await call('browser_links', { limit: 1 }), `{"text":"İkinci","href":"${base}/b?q=1"}\n...(there are more links)`)
  has('elements with a limit', await call('browser_interactive_elements', { limit: 2 }), 'ref=e1-2 a "again" role=link\n...(4 more elements)')
  const [form] = JSON.parse(await call('browser_detect_forms'))
  same('form', `${form.action} ${form.method} ${form.fields.map((f) => `${f.name}:${f.label}:${f.ref}`)}`, `${base}/find get q:Aranan:e1-5,:Bul:e1-6`)
  same('attribute by ref', await call('browser_get_attribute', { ref: 'e1-1', attribute: 'href' }), 'b?q=1')
  same('attribute by selector', await call('browser_get_attribute', { selector: '.row', attribute: 'data-n' }), '1')
  same('count', await call('browser_count', { selector: 'li.row' }), '2')
  same('extract', await call('browser_extract', { schema: { title: 'h1', 'rows[]': '.row', 'n[]': '.row@data-n', none: 'video', out: 'a[href^="//"]@href' } }),
    '{"title":"Merhaba dünya","rows":["bir","iki"],"n":["1","2"],"none":null,"out":"//other.example/"}')
  same('search', await call('browser_search', { query: 'İSTANBUL', context_chars: 4 }), '2 matches:\n{"offset":16,"snippet":"ya İstanbul ve"}\n{"offset":29,"snippet":"ve istanbul İk"}')
  same('search with case', await call('browser_search', { query: 'istanbul', case_sensitive: true, context_chars: 0 }), '1 match:\n{"offset":29,"snippet":"istanbul"}')
  same('search without a match', await call('browser_search', { query: 'yok' }), 'No matches for "yok".')

  for (const [name, args, message] of [
    ['browser_navigate', {}, 'url is missing'],
    ['browser_navigate', { url: 5 }, 'url must be text'],
    ['browser_navigate', { url: 'file:///etc/passwd' }, 'only http and https can be opened, not file'],
    ['browser_navigate', { url: base + '/image' }, `${base}/image is image/png, which Vein cannot show`],
    ['browser_snapshot', { max_chars: -1 }, 'max_chars must be a whole number from 0'],
    ['browser_snapshot', { max_chars: 1.5 }, 'max_chars must be a whole number from 0'],
    ['browser_snapshot', { max_chars: '9' }, 'max_chars must be a whole number from 0'],
    ['browser_links', { internal_only: 'yes' }, 'internal_only must be true or false'],
    ['browser_get_attribute', { attribute: 'href' }, 'ref or selector is missing'],
    ['browser_get_attribute', { ref: 'e9-1', attribute: 'href' }, 'e9-1 is not a ref of the page that is open. Call browser_snapshot for the current ones'],
    ['browser_get_attribute', { selector: 'video', attribute: 'src' }, 'no element matches video'],
    ['browser_extract', { schema: { a: 1 } }, 'schema must be an object that names a selector for each field'],
    ['browser_search', { query: '' }, 'query is empty'],
    ['browser_back', {}, 'this tab has no earlier page'],
    ['browser_tab_switch', { tab_id: 'tab-9' }, 'there is no tab tab-9. browser_tab_list shows the open ones'],
  ]) same(`${name} ${JSON.stringify(args)}`, await call(name, args), `Error: ${message}`)
  has('a broken selector', await call('browser_count', { selector: '..' }), 'Error: .. is not a selector that works here: ')
  same('a failed page leaves the tab alone', await call('browser_snapshot'), snapshot)

  same('a redirect', await call('browser_navigate', { url: base + '/moved' }), `Navigated to ${base}/b?q=1 "B"`)
  same('requests', await call('browser_network_requests'), `[302] GET ${base}/moved (0 bytes)\n[200] GET ${base}/b?q=1 (35 bytes)\n`)
  has('a ref of the page before', await call('browser_get_attribute', { ref: 'e1-1', attribute: 'href' }), 'Error: e1-1 is not a ref')
  same('back', await call('browser_back'), `Back to ${base}/ "Ana sayfa"`)
  same('forward', await call('browser_forward'), `Forward to ${base}/b?q=1 "B"`)
  same('no later page', await call('browser_forward'), 'Error: this tab has no later page')
  same('reload', await call('browser_reload'), `Reloaded ${base}/b?q=1 "B"`)

  same('cookies stay between pages', await call('browser_extract', { schema: { p: 'p' } }), '{"p":"cookie: seen=1"}')
  same('cookies', await call('browser_get_cookies'), '{"name":"seen","value":"1","domain":"127.0.0.1","path":"/","secure":false,"http_only":false}\n')
  same('cookies of another domain', await call('browser_get_cookies', { domain: 'example.com' }), 'No cookies.')
  same('set a cookie', await call('browser_set_cookie', { name: 'token', value: 'abc', domain: '127.0.0.1' }), 'Set the cookie token for 127.0.0.1/')
  await call('browser_reload')
  same('both cookies are sent', await call('browser_extract', { schema: { p: 'p' } }), '{"p":"cookie: seen=1; token=abc"}')
  has('a cookie that adds another', await call('browser_set_cookie', { name: 'a', value: 'b; c=d', domain: '127.0.0.1' }), 'Error: a browser would refuse this cookie')
  same('clear cookies', await call('browser_clear_cookies'), 'Cleared all cookies.')
  same('no cookies', await call('browser_get_cookies'), 'No cookies.')

  same('a new tab', await call('browser_tab_new'), 'Opened tab-2')
  same('a new tab is empty', await call('browser_markdown'), 'Error: no page is open. Call browser_navigate first')
  same('a tab with a page', await call('browser_tab_new', { url: base + '/data' }), `Opened tab-3 with ${base}/data ""`)
  same('JSON is text', await call('browser_markdown'), '```\n{"a":"ş"}\n```')
  has('a tab whose page fails', await call('browser_tab_new', { url: 'http://127.0.0.1:1/' }), 'Error: 127.0.0.1: ')
  same('tabs', await call('browser_tab_list'), `  tab-1 ${base}/b?q=1 "B"\n  tab-2 about:blank ""\n* tab-3 ${base}/data ""\n`)
  same('switch', await call('browser_tab_switch', { tab_id: 'tab-1' }), `Switched to tab-1 ${base}/b?q=1 "B"`)
  same('close another tab', await call('browser_tab_close', { tab_id: 'tab-2' }), 'Closed tab-2. The active tab is tab-1.')
  same('close the active tab', await call('browser_tab_close'), 'Closed tab-1. The active tab is tab-3.')
  same('its page is there', await call('browser_count', { selector: 'pre' }), '1')
  same('close everything', await call('browser_close'), 'Closed all tabs.')
  same('no tab to close', await call('browser_tab_close'), 'Error: no tabs are open')

  has('404', await call('browser_navigate', { url: base + '/nothing' }), `Navigated to ${base}/nothing ""\nThe server answered 404.`)
  has('a page made by scripts', await call('browser_navigate', { url: base + '/app' }), 'The page shows nothing without JavaScript, which Vein does not run yet.')
  has('a check', await call('browser_navigate', { url: base + '/check' }), '\nThis looks like a check of the visitor and not like the page.')
  await call('browser_navigate', { url: base + '/framed' })
  same('main content', await call('browser_markdown', { main_content: true }), 'Metin')
  same('the whole page again', await call('browser_markdown'), 'Menü\n\nMetin\n\nSon')
  same('main_content is a flag', await call('browser_markdown', { main_content: 'yes' }), 'Error: main_content must be true or false')
  await call('browser_navigate', { url: base + '/styled' })
  for (const tool of ['browser_snapshot', 'browser_markdown', 'browser_accessibility_tree']) same(`an inline style in ${tool}`, (await call(tool)).includes('Gizli'), false)
  same('a selector finds it all the same', await call('browser_extract', { schema: { 'a[]': '.a', p: '.a p' } }), '{"a":["Gizli\\n\\nAl"],"p":"Gizli"}')
  for (const selector of ['.a', '.a button']) has(`the tree of ${selector}`, await call('browser_accessibility_tree', { selector }), '- button "Al" ref=')
  same('the rest of the tree has not changed', (await call('browser_accessibility_tree')).includes('Gizli'), false)
  await call('browser_navigate', { url: base + '/big' })
  same('text is cut', (await call('browser_markdown')).slice(3990), 'x'.repeat(10) + '\n...(truncated, 296000 more characters)')
  same('no answer is endless', (await call('browser_markdown', { max_chars: 1e9 })).slice(199_990), 'x'.repeat(10) + '\n...(truncated, 100000 more characters)')
  // Many requests at once are answered in order.
  const all = await Promise.all(Array.from({ length: 50 }, (_, i) => ask('tools/list', { _meta: meta }, `many-${i}`)))
  same('many at once', all.filter((m) => m.result.tools.length === 23).length, 50)
  child.stdin.end()
  same('the end of the input ends the server', await closed, 0)
  has('--verbose goes to standard error', errors(), `vein: 200 ${base}/\n`)
}

async function checkPrivacy(base) {
  const { call, ask, child, closed } = start('--allow-private-network', '--no-cookies', '--same-origin-redirects')
  const { result } = await ask('tools/list', { _meta: meta })
  same('the list depends on startup options', `${result.cacheScope} ${result.ttlMs}`, 'private 0')
  same('all other tools remain', result.tools.length, 20)
  for (const name of ['browser_get_cookies', 'browser_set_cookie', 'browser_clear_cookies']) {
    same(`${name} is not listed`, result.tools.some(t => t.name === name), false)
    same(`${name} is not callable`, await call(name), `-32602 Unknown tool: ${name}`)
  }
  await call('browser_navigate', { url: base + '/moved' })
  same('same-origin navigation', await call('browser_reload'), `Reloaded ${base}/b?q=1 "B"`)
  same('no cookie on reload', await call('browser_extract', { schema: { p: 'p' } }), '{"p":"cookie: none"}')
  same('cross-origin redirect', await call('browser_navigate', { url: base + '/away' }), 'Error: --same-origin-redirects refused a redirect to another origin')
  same('kept the previous page', await call('browser_extract', { schema: { title: 'title' } }), '{"title":"B"}')
  child.stdin.end()
  same('restricted session closed', await closed, 0)
}

async function checkProtocol(base) {
  const now = start()
  let r = (await now.ask('server/discover', { _meta: meta })).result
  same('discover', `${r.resultType} ${r.supportedVersions} ${JSON.stringify(r.capabilities)} ${r._meta['io.modelcontextprotocol/serverInfo'].name}`, `complete ${VERSION} {"tools":{}} vein`)
  r = (await now.ask('tools/list', { _meta: meta })).result
  same('every tool has a schema and a hint', r.tools.filter((t) => t.inputSchema.type === 'object' && t.description && typeof t.annotations.readOnlyHint === 'boolean').length, 23)
  same('an unknown tool', await now.call('browser_fly'), '-32602 Unknown tool: browser_fly')
  same('private addresses', await now.call('browser_navigate', { url: base }), 'Error: 127.0.0.1 is on a private network. --allow-private-network allows that')
  same('a tool cannot allow them', await now.call('browser_navigate', { url: base, allow_private: true }), 'Error: 127.0.0.1 is on a private network. --allow-private-network allows that')

  // Broken lines get an answer without an id, and the server goes on.
  now.child.stdin.write('nonsense\n\n')
  now.child.stdin.write(Buffer.from([0x7b, 0xff, 0x7d, 0x0a]))
  now.child.stdin.write(`{"id":1,"method":"${'x'.repeat(3_000_000)}"}\n`)
  await now.ask('tools/list', { _meta: meta }, 'after')
  same('broken lines', now.lines.filter((m) => m.id === undefined).map((m) => m.error.code).join(), '-32700,-32700,-32600')
  // The last message may have no line break.
  now.child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 'last', method: 'ping' }))
  same('it ends well', await now.closed, 0)
  same('the last message counts', now.lines.at(-1).id, 'last')

  const old = start('--allow-private-network', '--timeout', '1')
  r = (await old.ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'check', version: '1' } })).result
  same('handshake', `${r.protocolVersion} ${r.serverInfo.name}`, '2025-11-25 vein')
  old.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  same('tools after a handshake', (await old.ask('tools/list')).result.tools.length, 23)
  same('a call after a handshake', await old.call('browser_navigate', { url: base + '/' }, {}), `Navigated to ${base}/ "Ana sayfa"`)
  same('a slow page', await old.call('browser_navigate', { url: base + '/slow' }, {}), 'Error: 127.0.0.1: the request took too long')
  const { result } = await old.ask('tools/call', { name: 'browser_count', arguments: {} })
  same('a failure is marked', `${result.isError} ${result.content[0].text}`, 'true Error: selector is missing')
  old.child.stdin.end()
  same('it ends well too', await old.closed, 0)
}

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`
  await checkTools(base)
  await checkPrivacy(base)
  await checkCopies(base)
  await checkProtocol(base)
  console.log(failed ? `${failed} checks failed` : 'every check passed')
  server.closeAllConnections()
  server.close()
  process.exitCode = failed ? 1 : 0
})
