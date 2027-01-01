# Vein

*written in Blood, flows like a vein*

A headless browser in [Blood](https://github.com/anomalyco/blood) v0.0.30: its own HTML parser, DOM, CSS
selectors, network stack and renderer, with V8 for JavaScript.

## Rules

1. **Blood first.** What Blood's `std` or its own packages do well comes from there. The rest is written
   here. No Rust: no code, library, bridge or tool.
2. **C and C++ only where Blood has nothing fit for the job:** V8 for JavaScript, OpenSSL 3 for HTTPS
   (Blood's own TLS is unaudited and has no TLS 1.2), and BoringSSL for stealth mode.
3. **Browsers decide.** Where the standards leave room or pages expect something else, do what Chrome and
   Firefox do. Test against a real browser where one can answer.
4. **Every input is hostile.** Pages, headers, cookies and files from a server must not crash the
   program, and must not cost more than linear time without a reason written down here.
5. **Do not translate MPL-2.0 source.** CSS parsing and matching are written from the W3C
   specifications.

## Packages

| Package | What it does | State |
|---|---|---|
| `pkg/ssrf` | Which addresses a request may reach | done |
| `pkg/dom` | The tree, forms, shadow roots, style sheets, serializer | done |
| `pkg/html` | HTML tokenizer and tree construction | done |
| `pkg/selectors` | CSS selectors: parsing, matching, queries | done |
| `pkg/encoding` | The 39 encodings of the web, and finding out which one a page has | done |
| `pkg/brotli` | Blood's own Brotli decoder, plus output for streams that were cut off | done |
| `pkg/h2` | HTTP/2 without sockets, from Blood's own `http` package | done |
| `pkg/net` | Cookies, `robots.txt`, sitemaps, blocklists, public suffixes | done |
| `pkg/wire` | Connections: DNS, TLS, proxies, HTTP/1.1, HTTP/2, decompression | done |
| `pkg/net` client | Requests as a browser makes them: redirects, cookies, CORS, cache | next |
| `pkg/v8` | V8 behind our own C interface (`shim.cc`) | scripts, values, callbacks, limits |
| `pkg/js` | Web APIs, event loop, modules | |
| `pkg/browser` | Pages, frames, navigation | |
| `apps/vein` | The `vein` command | Native `fetch` and offline `parse` share HTML, text, link, JSON, Markdown and accessibility output. An optional Chrome helper pipes rendered HTML to `fetch`. `mcp` serves pages to AI clients. `map` and `crawl` go through a site |
| `pkg/mcp` | The server side of the Model Context Protocol, without input or output | done |
| `pkg/cdp` | DevTools protocol server | |
| `pkg/render`, `pkg/webgl` | Layout, painting, WebGL | |
| `pkg/e2e` | End-to-end and load checks against a local site | grows with the packages |

URLs come from `std.url`, which agreed with Node's `URL` on 53 of 54 test URLs. It escapes `^` in a path.

Settings are environment variables that start with `VEIN_`, such as `VEIN_ALLOW_PRIVATE_NETWORK`.

## The HTTP client

**`pkg/wire` moves bytes and knows no policy.** It picks HTTP/2 or HTTP/1.1 in the TLS handshake and
decodes gzip, deflate, Brotli and Zstandard. `pkg/h2` does the HTTP/2 work on plain bytes, so TLS,
proxies and address checks stay in one place. In a trial against Node's server, 25 requests shared one
connection, and 20 answers that each took 300 ms arrived in 311 ms.

- **Sharing an HTTP/2 connection.** There is no thread for it. One of the waiting requests reads and writes
  for all of them, the others sleep, and when it leaves, the next one takes over. If a request times out and
  nothing came from the server since it went out, the server gets a PING. Without any sign of life for a
  second, new requests open a new connection.
- **Odd HTTP/2 answers.** Some servers pass on headers of HTTP/1.1 such as `connection`, or send a wrong
  `content-length`. The RFC wants such an answer to fail. Browsers show the page, and so does Vein.

- **Connecting.** It races IPv6 and IPv4 (RFC 8305), so a broken IPv6 route costs a fraction of a second.
- **Retrying.** Only requests that can be repeated safely are sent again: `GET`, `HEAD` and `OPTIONS`
  without a body, at most twice more, after a failed connection, a reset before the first response byte,
  or status 502, 503 or 504. `Retry-After` counts, and the deadline of the request covers all tries.
  A request that an HTTP/2 server says it did not process goes out again whatever its method. If the
  connection just closes, a `POST` does not, because the server may have acted on it. This is stricter than
  browsers: Chrome sends it twice, and so does Firefox over HTTP/1.1 but not over HTTP/2.
- **Looking names up.** The system's resolver cannot be interrupted, so it runs on threads, 64 for names
  that somebody waits for and 256 with those that were given up. An IP address never waits for them.
  `Resolver.Remembered` keeps the last 256 answers for a minute, as Chrome does. `vein mcp` puts it around the layer
  that refuses private addresses, so it only knows addresses that passed. A host that moves is found again after a minute.
- **Limits.** The caller sets one deadline and one limit on the decoded body. What arrived before a
  timeout stays available, so a slow page can still be shown in part.

- **Form against content.** What says where a body ends is read strictly. A header line that makes no
  sense is skipped, as browsers do. After an answer that two programs could read differently, the
  connection serves no other request.

**`pkg/net` decides what a request may do and carry.** Redirects, cookies, CORS, `Referer`, the SSRF
check and the cache live there.

- **Cache.** It follows RFC 9111, private cache: `max-age`, `Expires`, `Vary`, and heuristics from
  `Last-Modified`. A stale response is checked with `If-None-Match` or `If-Modified-Since`, and a 304
  keeps the stored body. It lives in memory, or in a folder that several runs share. It never stores what
  a response forbids, and it keeps the sites that load a resource apart, as browsers do.
- **Headers of one request stay with that request.** An interceptor that adds a header changes no other.

**Optional limits on a visit.** [RFC 9110 §15.4](https://www.rfc-editor.org/rfc/rfc9110#section-15.4)
asks callers to consider sensitive fields beyond `Authorization` and `Cookie`. Instead of guessing what
a custom header carries, `--same-origin-redirects` stops the visit before contacting another origin.
This includes the separate `robots.txt` request: a refused redirect there counts as unavailable rules,
so the page is not loaded. The flag does not restrict the first URL or replace private address checks.

`--no-cookies` ignores `Set-Cookie` ([RFC 6265 §5.2](https://www.rfc-editor.org/rfc/rfc6265#section-5.2))
and skips the jar when building a request. An explicit `Cookie` header conflicts with the option.
`--cookie` and `--cookies` fill the jar before the first request, so the rules for domains, paths, `Secure`
and expiry hold. Unlike a `Cookie` header, which ends at the first other origin, they follow a redirect within
their site, and no further. Nobody says whether a cookie from `--cookie` was for one host or for all. Sharing one
cookie would leave the old value next to the new one when a host renews it. So every host of the site gets a copy
before the first request there: a host replaces its own copy alone, and a cookie for the whole site ends them all. `mcp` has neither option: its client can read every
cookie, and a page can talk to that client.

`--no-cookies` is not an anonymous mode: a site still sees the network address and other request headers.

**`--profile` must not harm the profile.** Tools that drive Chrome start it with a fixed key, and Chrome then
deletes every cookie that it cannot read. So the helper leaves the key to the keyring, and Chrome first has
to keep every cookie of a copy. The data folder is a new one with a link to the profile: a copy that was
taken while Chrome ran still has the lock of that Chrome, and nothing is written next to the profile. Chrome goes on
with the last session, because many sign-ins end with it. The proxy lets nothing out until the old tabs are closed.
Chrome's own folder is refused, since Chrome protects it from being driven, and a link would get around that.

**`robots.txt` is off by default.** A browser opens the page that its user asks for and does not read
`robots.txt`, and `vein fetch` does the same. `--obey-robots` turns the check on, for programs that follow
links on their own. `vein map` and `vein crawl` do follow links, and still leave the choice to the user: one option
means the same in every command, and people crawl their own sites, where test servers often forbid everything. What
protects a site by default is the pause, the limit and an honest user agent.

**No tracker list comes with it.** The well-known lists have licences that this project cannot pass on.
`net.Blocklist` reads a list of domains or a hosts file that the user brings.

**Cookies follow RFC 6265bis as Chrome and Firefox do.** Where the two differ:

- A cookie without a `=` is sent as it was set, `foo`, as the RFC says. Firefox sends `foo=`.
- `kawasaki.jp` is a public suffix because of the rule `*.kawasaki.jp`, as in both browsers.
- `<meta charset=utf-16>` means UTF-8, and `x-user-defined` there means windows-1252, as in Firefox.

## The MCP server

`pkg/mcp` turns a line of text into an answer or a tool to run, and `apps/vein` runs the tools. Requests are
answered one after another.

- **Two dialects.** Version 2026-07-28 has no handshake: every request names its version. Clients from before
  that open with `initialize`, and get 2025-11-25, 2025-06-18 or 2024-11-05. 2025-03-26 is not offered,
  because it asks for batches. Claude Code 2.1 tries the new way first.
- **One active tab.** The tools work on the page of the active tab, as people know it from browsers, and need
  no page id. The new version of the protocol recommends an id in every call instead. The price is that two
  agents on one server share the tab. Clients start a server of their own, so this is rare.
- **Refs.** A ref such as `e3-7` is the seventh control of the third page of the session. It never names an
  element of another page. The tree is not changed for it.
- **Rights.** What a page says can steer the model, so a tool cannot widen what the command line allows:
  private addresses, proxy, user agent, `robots.txt`. `--header` is refused, since it would go to every site.
  With `--no-cookies`, the server neither lists nor accepts the three cookie tools. Since the tool list
  now depends on startup options, its [cache hints](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching)
  are private with zero lifetime. Discovery is unchanged.
- **Limits.** The server lives long, so no page may fill its memory or keep it busy. A page counts up to
  20 MiB and a weight of a million, which is about 300 MB, and says so when it had more. The weight is its
  nodes, attributes and the parser's long searches. All tabs together may weigh three million. An answer has about 200,000 characters, addresses over 8,000 characters count as none, and
  one call reads at most 100 MB, since a selector can match nested elements and a long `<base>` stands in
  front of every link. There are 20 tabs with 50 pages of history each.
- **No cancelling.** A request that waits behind a slow page is answered even if the client has cancelled it.
  `--timeout` bounds the wait.
- **A crash ends the session.** A bug in Blood code ends the process, and its tabs and cookies are gone. The
  client starts a new one. In a trial, 15,000 pages of random tags caused none.

## Reading a page

- **What an inline style hides.** `apps/vein/screen.blood` marks it the way `vein-browser.py` marks what Chrome keeps off
  the screen, so every output needs to know one mark only. More stays than in Chrome, because no script ran: also a box
  that a link on the page leads to or that comes right after a heading, a button or another control that is not open, and
  everything if the hidden boxes hold more than half of the text. A page that starts hidden waits for its script. What a
  selector names loses the mark, in `vein mcp` for as long as the answer takes. Pages from Chrome are not marked twice.
- **The main content.** `apps/vein/content.blood` takes out the elements around `<main>`, or around the only `<article>` if
  it has half of the text. Loose text next to them stays, since only elements can be hidden. The page's only `<h1>` and
  its JSON-LD stay wherever they are. If a `<main>` has little text and no prose, and there is prose elsewhere,
  both stay. Without either element, only the parts that HTML and ARIA set apart go. A list counts as furniture when nine
  tenths of it are links, it comes before the first or after the last block of prose, no words before it or at its start
  announce it and the content has three such blocks. Losing text is worse than keeping a menu, so each rule leaves things in when in doubt.
  No rule knows class names.
- **Checks of the visitor.** `apps/vein/verification.blood` refuses a page only for parts that the pages of the known
  services have and no others. `vein-browser.py` waits for the same parts to go, and `browser_test.py` compares the two
  lists. A few sentences in pages of up to 1,000 bytes of text only bring a warning: a contact form can have them too.
- **Control characters.** They become spaces before Markdown is written, so that what follows one cannot start a heading
  or a list. JSON escapes them, those from U+0080 to U+009F too, since some terminals obey those.

## Going through a site

`apps/vein/walk.blood` has `vein map` and `vein crawl`, `site.blood` what they need to know about addresses, and
`pkg/net/sitemap.blood` reads sitemaps. It is written from RFC 9309, sitemaps.org, RFC 3986 and RFC 6596.

- **It always ends.** Each round opens a page or drops an address for good, and `--limit` counts the pages that were asked
  for, not the saved ones. An address gets at most three tries, each with its `--timeout`, and may ask for a minute of pauses in all,
  with the `robots.txt` of every host on the way. `--delay` comes before each of its requests. Five addresses of a host in a row
  without a whole answer end that host and no other, since old names of dead machines are common. After 25 of any host, the
  walk is over. A body that is longer than Vein reads is no such failure.
- **Memory.** The queue holds 64 MiB of addresses, and what is known about each one is a hash. Rules of `robots.txt` have 64 MiB for all
  hosts together, and the ones read first go first.
- **Rules times links.** With `--obey-robots`, each link is compared with each rule, and both are up to the site. RFC 9309 wants
  500 KiB of rules to count, and a full queue of links made for them would take 20 minutes. So the walk ends when this took a
  minute in all, and says so. 28,000 plain rules and 20,000 links took 22 seconds.
- **One request at a time.** With a pause between requests, more of them at once would save little, and cookies, rules and
  the queue would need locks. The pause starts when an answer is complete, so a slow server gets more rest. It goes
  before every request, also for redirects and `robots.txt`, and takes nothing from `--timeout`. `pkg/wire` does not try again by itself here.
- **What one page is.** The key of a page has no scheme, `www.`, fragment or credentials, and its escapes are in one form. An
  address that turns out to lead to a known page is dropped after the redirect. Only one form may work, so `crawl` asks for each
  form that the site links to, as the URL parser gives it, until one gives a page. `map` lists the first one.
- **Copies.** Many sites name one address with `<link rel=canonical>` on all their pages by mistake, and losing text is worse than
  an extra file. So a page is a copy only if the same title and text are saved for the address that it names, or for a page that names it.
  Links of a page to itself and to its own parts have its address, which is no difference. Nor is a link to the address that it
  names, or code with a link to either, so pages that say the same and differ in those alone are one. Links to other pages are a
  difference. The price is a file for each order of the same list. Standard error has a line for each copy.
- **File names.** `a-z`, `0-9`, `.`, `-` and `_`, starting with a letter or a digit, at most 136 bytes. There is no slash, so nothing leads
  out of the folder, and nothing starts with a dot. If anything was replaced or cut, 48 bits of a SHA-256 of the key follow. A site that
  finds two addresses with the same name only replaces a page of its own. Files are written next to their place and then renamed, so a
  symbolic link in the folder is replaced and not followed.
- **Private addresses.** The site is where the redirects of the first page end. `--allow-private-network` lets the first page be on
  a private address, as in `fetch`, and only then the rest of the site may be there too. Otherwise a site on the internet could
  give a name in its domain the address of a router. A name with addresses of both kinds counts as public and is reached at the
  public ones alone, so an intranet with IPv6 can be read and a hostile name leads to its own server. When the redirects lead
  back to a public host, the connections made before are closed. The port is part of the site, since a machine has many services.
- **Other hosts.** Pages come from the site alone. Its `robots.txt` may redirect elsewhere, and a sitemap may be elsewhere over https,
  since anyone on the way could name one over http. Neither may be on a private network. Such requests use a client of their
  own, because an open connection needs no lookup. They carry the user agent and nothing else of the user, no cookies either: the
  site picks the address. A proxy that looks names up itself has to do this check itself. The proxy may be on a private address,
  but a page on its host may not use that.
- **Sitemaps.** At most 100 files of 50 MiB and 50,000 entries. The reader is no XML parser: Blood's `pkg/xml` stops at the first
  mistake, and this one goes on with the next tag. It takes linear time and does not expand entities.
- **Nothing is lost in silence.** Standard error has a line for each page that was not saved, each sitemap that gave nothing, and each
  limit that was reached. Where a site could make thousands of them, there is one line with a number and an example. A message
  is always one line, without control characters and direction marks, so a site cannot write messages of its own.
- **Rules that cannot be read.** RFC 9309 lets a server that cannot answer forbid everything, and a walk takes a 429 and half a file
  the same way. Such addresses are counted apart from those that the rules forbid, with the reason, and are not tried again. A
  single page of `fetch` or `mcp` does not wait for such a server, and opens after a 429 as it always did.
- **A crash ends the walk.** Pages are written as they come, so what was saved stays.

## The DevTools server

`pkg/cdp` is not written yet. It will listen on a port of this machine, and every page in the user's own browser can send
requests there. So it must refuse a request whose `Origin` is a website, and one whose `Host` is not a loopback
address, `localhost` or a name that the user allowed: a name that a page points at 127.0.0.1 shows in `Host`. This goes
for WebSocket handshakes too, which browsers send to any origin. `vein mcp` talks over standard input and has no such port.

## V8

`pkg/v8` drives V8 through `shim.cc`, a small C++ file of our own. For now it links Fedora's
`libnode.so.137` (package `nodejs24-libs`, V8 13.6), with headers from `v8-13.6-devel`. The finished
browser needs a newer V8 built from source.

**Bugs in Blood code must not end the process.** A trap (Blood's crash on a bug) inside a V8 callback
ends an ordinary program. In a shared library (`--emit cdylib`) the call returns `undefined` and V8
goes on. The engine therefore has to be a shared library behind a small launcher. That way a bug costs one
page and not the browser.

**Endless scripts.** V8 13.6 can drop the interrupt check from a loop that it optimizes while the loop
runs. Neither a watchdog nor the heap limit can stop such a page, and its memory keeps growing.
`shim.cc` turns that optimization off (`--no-use-osr`). Medians of five runs:

| Work | Default | `--no-use-osr` |
|---|---|---|
| One call that loops 300 million times | 97 ms | 1,601 ms |
| 2 million calls of a small function | 106 ms | 109 ms |
| Building, mapping and sorting 300,000 objects | 58 ms | 68 ms |
| JSON, 20 rounds of 20,000 objects | 61 ms | 61 ms |

Measure both again on every V8 upgrade. One shape still cannot be stopped: endless recursion that
catches its own stack overflow. It needs a deadline on the whole process.

## Blood patterns used here

- **Locks and V8.** Do nothing under a shared jar's lock except call the jar. A trap that an exported
  function catches while a `Mutex` is held leaves it locked for good, going by std's source.
- A pattern cannot edit an enum's payload in place. Move it out, edit it and move it back, as
  `Node.edit_element` does. Never put data that needs in-place edits inside an `Option`.
- A string a page controls is keyed with `std.SecureMap`. `Map` is fine for `NodeId` keys.
- A closure is only an argument: it cannot be stored, or used inside another closure.
- Capabilities stay as narrow as they can. `dom`, `html` and `selectors` have `caps: []`.
- Use one `Matcher` per tree, and let whoever owns the page own its `SelectorCache`.

## How it compares

- **HTML parser.** Of the 3,522 html5lib tree-construction runs, 10 fail: 2 for an `<input>` in a
  `<select>` fragment and 8 for `<selectedcontent>`. 2,247 HTML files found on a Fedora machine, mostly
  documentation, give the same tree as parse5. To repeat the first check, see
  `pkg/html/tools/gen_html5lib_tests.py`.
- **Selectors.** On random selectors, three differences from Firefox 157 are left: `&` is refused, and so
  are `::slotted(a):is(b)` and `::slotted(a):where(b)`. `::before` and `:nth-child(2 of .x)` are refused
  too. Brackets nest at most 64 deep.
- **Encodings.** The same text as Firefox on 48,160 random inputs: decoding, fatal mode, byte order
  marks, split input and URL queries.

- **Whole pages.** `pkg/e2e/run.sh` serves 240 generated pages over HTTP/2 without TLS, in UTF-8 and
  windows-1254, plain, gzip and Brotli. It checks the text, the selectors and the cookies of every page.
  On four cores shared with the server, 163,392 pages came through without a fault, about 5,500 a
  second. Each client stayed at 6 MB.

## Known costs

- **Parser.** Some hostile pages take quadratic time: 55 KB of `<a>`, 10,000 `<div>`s and 1,250 `</a>`
  take about a second. A 13 KB page can also build a million nodes (277 MB). `html.parse_html_up_to` counts
  both and stops at a limit. `vein mcp` uses it.
- **Selectors.** Nested `:is()` with descendant combinators, and `:has()` with several `~`, grow quickly
  with depth or with the number of siblings. Firefox grows the same way.

- **Brotli.** The tables at the start of a block are read again from their beginning when they arrive in
  parts. Long ones are tried again only once an eighth more has come, so the last bytes of a block can wait
  for the next ones. All encodings are decoded as they come, and the deadline stops them.

The deadline on the whole process has to cover the first two.

## Working on it

```sh
export PATH="$PWD/.toolchain/blood-0.0.30:$PATH"
blood check && blood test && blood lint       # the tests of pkg/wire need node, python3 and cc
blood build e2e.main --release -o out/e2e && pkg/e2e/run.sh out/e2e 12 1 4 16
blood build vein.main --release -o out/vein && node apps/vein/check.mjs out/vein && node apps/vein/check_mcp.mjs out/vein && node apps/vein/check_crawl.mjs out/vein
```
