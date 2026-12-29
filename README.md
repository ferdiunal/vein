<p align="center">
  <img src="docs/cover/cover.jpg" alt="Vein: written in Blood, flows like a vein. The DOM tree of a web page drawn as an angiogram, with one red vessel leading to the element that matches a[title=&quot;Blood&quot;].">
</p>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

Vein is a headless browser written in [Blood](https://github.com/anomalyco/blood). It has its own HTML
parser, DOM, CSS selectors, character encodings and network stack, and compiles to one 3.3 MB program.

Vein fetches a page or reads HTML from standard input. It prints HTML, text, links, JSON or
Markdown to standard output. Use a CSS selector to narrow the result or require a match
before printing. It can also list the pages of a [whole site](#a-whole-site) or save them as Markdown.
See [what works](#what-works).

```console
$ vein fetch https://en.wikipedia.org/wiki/Vein --select '#firstHeading, .shortdescription' --dump text
Vein
Blood vessels that carry blood towards the heart
```

## Install

Download the program for Linux on x86-64 from the [releases](https://github.com/ferdiunal/vein/releases).
It needs OpenSSL 3 and glibc 2.34 or newer, so it runs on Ubuntu 22.04, Debian 12, Fedora 36
and anything newer. A bare container also needs the `ca-certificates` package. Neither the command
line nor the MCP server needs a separate installation of V8 or Node.js.

```sh
sha256sum -c vein-0.7.0-linux-x86_64.tar.gz.sha256
tar xzf vein-0.7.0-linux-x86_64.tar.gz
./vein-0.7.0/vein --version
```

To build it yourself, you need [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22),
Clang 16 or newer, and the OpenSSL 3 headers (`openssl-devel` or `libssl-dev`):

```sh
git clone https://github.com/ferdiunal/vein && cd vein
blood build vein.main --release -o vein
cp apps/vein/vein-browser.py .  # optional, for Chrome rendering
```

## Use

```sh
vein fetch example.com                                       # the parsed page as HTML
vein fetch example.com --dump text                           # what a reader sees
vein fetch example.com --dump links                          # every link, as a full URL
vein fetch https://httpbin.org/html --select h1 --dump text  # only what matches a CSS selector
vein fetch https://httpbin.org/html -o page.html --verbose   # save the page and log each request
```

To work with HTML saved from a browser, use `parse`. It reads up to 100 MiB from standard input
and uses the URL to resolve links. It makes no network requests.

```sh
vein parse https://httpbin.org/html --require h1 --select h1 --dump text < page.html
```

`fetch` and `parse` accept `--dump`, `--json`, `--markdown`, `--accessibility`, `--main-content`, `--select`,
`--require` and `--output`. The other options apply to `fetch` only. To read JSON-LD embedded in a page, use
`--select 'script[type="application/ld+json"]' --dump content`.

| Option | What it does |
|---|---|
| `--dump html\|text\|content\|links` | Parsed HTML (default), visible text, DOM `textContent` or links |
| `--json` | Print the page as a single JSON value. Same as `--dump json` |
| `--markdown` | Print Markdown. Same as `--dump markdown` |
| `--accessibility` | Print the [accessibility tree](#accessibility-tree). Same as `--dump accessibility` |
| `--browser` | Open the page in Chrome, without a window, for JSON, Markdown or the accessibility tree |
| `--show-browser` | The same with a window, to pass a recognised verification yourself |
| `--no-browser` | Use Vein's HTTP client only, without Chrome or Python. This is the default |
| `--main-content` | Leave out menus, side bars, headers and footers. See [below](#only-the-main-content) |
| `--select CSS` | Print only the elements that match |
| `--require CSS` | Fail before writing output if the HTML has no matching element |
| `--output FILE`, `-o` | Write to a file |
| `--timeout SECONDS` | One limit for everything together. The default is 30 |
| `--browser-headers` | Send Chrome's user agent, client hints and navigation headers |
| `--accept-markdown` | Ask the site for Markdown of its own. Needs `--markdown`. See [below](#only-the-main-content) |
| `--profile FOLDER` | Open the page in Chrome with your own profile. See [below](#use-your-own-chrome-profile) |
| `--header "Name: value"` | Add or replace a header. Can be repeated |
| `--cookie "name=value"` | A cookie for the site of the URL, subdomains included. Can be repeated, and takes `a=1; b=2` |
| `--cookies FILE` | Start with the cookies of a browser: exported JSON or a `cookies.txt`. Each goes only to its own site |
| `--user-agent TEXT` | Override the user agent, including with `--browser-headers` |
| `--proxy URL` | `http`, `https`, `socks4`, `socks4a`, `socks5` or `socks5h` |
| `--obey-robots` | Do not fetch what the site's `robots.txt` forbids |
| `--same-origin-redirects` | Stop before following a redirect to another scheme, host or effective port, including for `robots.txt` |
| `--no-cookies` | Ignore `Set-Cookie` and send no cookies. Cannot be combined with `--cookie`, `--cookies` or a `Cookie` header |
| `--allow-private-network` | Allow addresses such as `127.0.0.1` and `192.168.0.1` |
| `--verbose`, `-v` | Print every request and its status on standard error |

Cookies given with `--cookie` and `--cookies` are kept with the ones that the site sets on the way. When a host
sets or removes a cookie that you gave with `--cookie`, that counts there. `--cookie` wins over the file, which
Vein never changes. Cookies can hold your session: anyone with them is signed in as you. Prefer the file for
those, since other users of the computer can see a command line. In `vein mcp`, use the `browser_set_cookie` tool instead.

Vein exits with 0 on success, 1 on failure or a partial page, and 2 for a command line error.
HTTP status alone does not determine success. A sign-in page can return 200, for example.
Use `--require` to check that the expected content is present.

## JSON and Markdown

Choose one format. The result goes to stdout and diagnostics go to stderr. These examples
print directly to the terminal.

```sh
vein fetch 'https://httpbin.org/html' --json
vein fetch 'https://httpbin.org/html' --markdown
vein fetch 'https://httpbin.org/html' --json --select h1 | jq '.headings'
printf '%s\n' '<h1>First light</h1><p>Read <a href="/more">more</a>.</p>' |
  vein parse https://example.com/ --markdown
```

For HTML, `--json` prints one object with the page URL, title and all readable text.
Use `--select` to limit the text and collections to matching elements. The URL and
document title stay available. A JSON response from an API passes through unchanged.

| Field | Contents |
|---|---|
| `url`, `title`, `text` | Page address, title and readable text in document order |
| `headings` | One `level` and `text` pair per heading |
| `links`, `images` | Links with `href` and `text`, images with `src` and `alt`. Relative addresses resolve against the page base |
| `tables` | Tables in document order, each containing rows of cell text |
| `meta` | Each tag's `name` and `content`, including repeated names |
| `jsonld` | One object or array per valid JSON-LD block up to 2 MiB, preserving `@graph` entries |

The text skips scripts, styles and elements with the `hidden` attribute. It also skips an
`aria-hidden` element that repeats the short text right before it. The
native client reads the HTML the server sends and does not evaluate stylesheets or
JavaScript. It does read inline styles: a box with `display: none` or `visibility: hidden` in its `style`
is left out. It stays if a reader can open it: with a heading, a button or a closed ARIA control right before it, or
with a link to it. When such boxes hold most of the page's text, they all stay, since they wait for a script. Without
Chrome, `--select` prints what it names, whatever its style. Markdown keeps headings, lists, links, code with its language, images that have
a description, and tables. Tables that only arrange a page are read through as text. Use
`--select` to print only a part of the page.

JSON, Markdown and accessibility requests use browser headers. Vein fetches the HTML directly and does not
start Chrome by itself. Add `--browser` for a page that builds itself with JavaScript. HTTP
errors and detected verification pages produce a nonzero exit status and no result. The message says when
`--browser` or `--show-browser` may help. If only the words of a short page sound like a verification, Vein prints
the page and says so on standard error.

Chrome rendering needs `vein-browser.py` next to the executable, Google Chrome,
Python 3.11+ and Playwright for Python (`python3 -m pip install playwright`). Use
`--show-browser` on a desktop to complete verification yourself. The window stays open for
pages that Vein recognises as a verification and for HTTP errors. Any other page, such as a
sign-in page that answers 200, is printed as it is. Chrome's connections go through a proxy
inside the helper, which only allows public addresses on port 443. Chrome cannot follow custom
network options, including `--cookies` and `--obey-robots`, so Vein refuses the two together. Offline
`parse` never launches Chrome.

In Chrome, Vein scrolls to the end of the page before it reads it, so parts that load on
scrolling are included. This takes about ten seconds at most, or half of the time left if
that is shorter. Vein then leaves out text that the page keeps off the screen with
`display: none`, such as messages, templates and menus. A closed section stays if it has a
filled table, two headings or a control that opens it.

### Only the main content

`--main-content` leaves out what surrounds the text of a page. It works with text, JSON, Markdown and the
accessibility tree.

```sh
echo '<nav><a href="/">Home</a></nav><main><h1>Tea</h1><p>Steep it.</p></main><footer>About us</footer>' |
  vein parse https://example.com/ --markdown --main-content
```

```text
# Tea

Steep it.
```

Vein goes by what HTML and ARIA say: `<main>`, `<article>`, `<nav>`, `<footer>`, `role="navigation"` and the like.
Before and after a longer text, lists of nothing but links go too, unless a heading or a few words announce them. So
does a choice of languages. Pages that are mostly links stay. No rule is made for one site, so more is left of a
page that does not say what its parts are. Use `--select` when you know where the text is.

`--accept-markdown` asks the site first. Some sites have a Markdown version of a page, and Vein prints that
one. HTML is converted as usual, also when a site has no page for such a request and Vein asks again for HTML. No
browser asks this way, so a site can tell that a program is reading. The site's Markdown can also say things that the
page does not show, such as instructions for AI agents. Treat it like any other text from the web.

### Accessibility tree

`--accessibility` prints what a screen reader gets: the role and name of each element, its ARIA states, `tabindex`,
where links lead and what fields hold. It helps to test a page or to let a program find its way in it.

```sh
echo '<nav aria-label="Main"><a href="/tea" aria-current="page">Tea</a></nav>
<label>Email <input type="email" required></label><button aria-expanded="false">More</button>' |
  vein parse https://example.com/ --accessibility
```

```text
- document "" url="https://example.com/"
  - navigation "Main"
    - link "Tea" url="https://example.com/tea" current=page
  - text "Email"
  - textbox "Email" type="email" required=true
  - button "More" expanded=false
```

A box without a role of its own appears as `generic` when it has a `tabindex` or an ARIA attribute. Elements with
`hidden`, `aria-hidden="true"` or an inline style that hides them are left out, as is what is in a closed `<details>` or `<dialog>`. The value of a
password field is never shown. The tree comes from the HTML and not from Chrome's own tree, so it does not know what
a style sheet hides unless you add `--browser`.

### Use your own Chrome profile

With `--profile`, Chrome opens the page with the cookies, sign-ins and site data of a profile of yours. Close
Chrome, copy its folder once, and give Vein the copy:

```sh
cp -r ~/.config/google-chrome/. my-chrome
vein fetch https://example.com/account --markdown --profile my-chrome
```

- Vein takes the profile called `Default`. For another one, name its folder: `--profile "my-chrome/Profile 1"`.
- What a site changes stays in the copy, so a renewed sign-in or a check that you passed with `--show-browser`
  also counts next time. One Vein can use a profile at a time.
- Chrome does not let programs work in its own folder, so Vein refuses `~/.config/google-chrome` itself, and those
  of other browsers of its family.
- Chrome encrypts cookies with the keyring of your computer. The copy works for you on that computer only.
  Elsewhere Vein refuses it, since Chrome would delete the cookies. Export them and use `--cookies` there.
- Extensions stay off, and tabs of the last time are closed before they load.
- Whoever has the folder can be signed in as you. Keep it private and out of repositories.

## A whole site

`vein map` lists the pages of a site. `vein crawl` opens them and writes one Markdown file for each.

```sh
vein map https://example.com/ > pages.txt
vein crawl https://example.com/docs/ --output docs --depth 2 --main-content
```

`map` lists the page you give and its links, then what the sitemaps have: the ones that `robots.txt` names and
`/sitemap.xml`. It opens no other page, so it is quick, but it cannot know whether an address still works.

`crawl` starts at your page and follows links, nearest pages first. Each file starts with the address and title of
its page:

```text
---
url: "https://example.com/docs/tea"
title: "Tea"
---

# Tea

Steep it.
```

Standard output gets a line with the file and the address of each page. Standard error says which pages were not saved, and why.

| Option | What it does |
|---|---|
| `--limit NUMBER` | `crawl` opens at most this many pages, 100 by default. `map` lists at most this many, 5,000 by default |
| `--depth NUMBER` | How many links `crawl` follows from the first page. The default is 3, and 0 saves that page only |
| `--delay SECONDS` | The pause between two requests. The default is 1, and `0.5` works too |
| `--output`, `-o` | The folder for `crawl`, which needs one, or a file for `map`. Files of the same name are replaced |
| `--main-content` | For `crawl`: [only the main content](#only-the-main-content). It still follows the links in menus |

They also take the options of `fetch` for requests, such as `--header`, `--cookies`, `--proxy`, `--timeout` and `--verbose`,
but not those for Chrome or `--accept-markdown`.

- **What a site is.** A registered domain with all its hosts: `example.com`, `www.example.com` and `blog.example.com`, on the port
  of your page. Hosts such as `you.github.io` belong to different people, so each is a site of its own. Redirects to another
  site are not followed. With `--allow-private-network`, only a site whose first page is on a private address may use others
  there. Redirects on the way to the first page work as in `fetch`, but after that a site on the internet cannot send Vein to
  your router through a name in its domain. A name with public and private addresses counts as public, and only its public
  addresses are used. If the server listens on the private one alone, give that address and not the name.
- **Each page once.** Addresses that differ only in `www`, `http` or `#part` are one page, and so are those that lead to the
  same place. A page that names another one with `<link rel="canonical">` is left out if the same title and text are saved for
  that one. If they differ, both are saved, because many sites name the wrong page.
- **`robots.txt` is up to you here too.** `--obey-robots` leaves out what it forbids and takes the pause of its `Crawl-delay`,
  up to 30 seconds. Use it on sites that are not yours. Vein says how many addresses were forbidden, and which with `--verbose`.
- **Vein says who it is.** Unlike `fetch --markdown`, both send Vein's own user agent. If a site refuses that, there is
  `--browser-headers`.
- **A busy server gets its pause.** After a 429, 502, 503 or 504, Vein waits as long as `Retry-After` says, up to 30 seconds, and
  tries again, twice at most. After a broken connection it tries once more. If a host wants a longer pause, or five of its
  addresses in a row give no whole answer, the rest of that host is left out. If it is the host of the first page, the exit
  status is 1. After 25 such addresses in a row on any hosts, the crawl ends with status 1 too. What was saved stays.
- **What is yours stays with the site.** `Authorization`, `Cookie` and `Proxy-Authorization` from `--header` go to the host of your
  URL only, and other headers to all hosts of the site. A sitemap or `robots.txt` elsewhere gets your user agent, and no cookies or
  other headers. Redirects of the first page work as in `fetch`: headers other than those three go along.
- **Pages without scripts.** A page that builds itself with JavaScript has no text here, and Vein says so. Try
  `vein fetch --browser` for it.

## Use it from an AI assistant

`vein mcp` lets assistants such as Claude open and read pages, through the
[Model Context Protocol](https://modelcontextprotocol.io). The assistant starts the program itself.
For Claude Code:

```sh
claude mcp add vein -- /path/to/vein mcp
```

For Claude Desktop and most other clients, add this to their configuration file:

```json
{ "mcpServers": { "vein": { "command": "/path/to/vein", "args": ["mcp"] } } }
```

A page is loaded once and can then be asked many questions. With `main_content`, `browser_markdown` leaves out
menus, side bars, headers and footers. By default there are 23 tools:

| To | Tools, each starting with `browser_` |
|---|---|
| Open pages | `navigate`, `back`, `forward`, `reload` |
| Read a page | `snapshot`, `markdown`, `accessibility_tree`, `links`, `search`, `extract`, `count`, `get_attribute` |
| Find controls | `interactive_elements`, `detect_forms` |
| Work with tabs | `tab_new`, `tab_list`, `tab_switch`, `tab_close`, `close` |
| Look behind the page | `network_requests`, `get_cookies`, `set_cookie`, `clear_cookies` |

There is no clicking, typing or screenshot yet, because those need JavaScript and layout.

For public pages that need no session, try `vein mcp --no-cookies --same-origin-redirects`.
The first option also removes the three cookie tools. The second applies to each navigation, not
to the whole session: the assistant can still open a different site directly. Even a redirect from
HTTP to HTTPS changes the origin, so start with the final HTTPS URL. Neither option works with Chrome.

You decide what the assistant may do when you add the server: `--allow-private-network`, `--proxy`,
`--browser-headers`, `--user-agent`, `--obey-robots`, `--timeout` and `--verbose` work as in `fetch`. No tool
can change them, and none writes a file. By default all tabs share one set of cookies, which is gone
when the program ends. Run a separate server per assistant to keep their tabs and cookies apart.

## Good to know

- **The default user agent is `Vein/0.7.0 (+https://github.com/ferdiunal/vein)`.** Some sites serve
  different pages depending on the request headers. `--browser-headers` changes HTTP headers only.
  Vein keeps its own TLS stack and reports a 403 without retrying.
- **`robots.txt` is up to you.** Use `--obey-robots` in programs that follow links on their own, and with `vein crawl`.
  With `--browser-headers`, the page must be allowed for both Vein and the user agent sent.
- **The native HTTP client refuses private addresses** unless you allow them, also after a redirect and also when a public
  name points to one. So a page cannot send Vein to your router or to a cloud's metadata service. With a
  proxy, the proxy looks names up, and that check is its job. Leave `VEIN_ALLOW_PRIVATE_NETWORK`
  unset unless you intend to allow private addresses.
- **Check which headers follow redirects.** When a redirect leads to another origin, Vein drops
  `Authorization`, `Cookie` and `Proxy-Authorization` headers given with `--header`. Other headers go along
  by default. Use `--same-origin-redirects` to keep custom headers on the original site.
- **A page cannot write to your terminal.** Text, Markdown, links and messages have a space where a page has a control
  character, which could otherwise change colours or fake a prompt. JSON and the accessibility tree escape them. HTML,
  script text and other files keep them in a file or a pipe, and lose them only in a terminal.
- **Certificates are always checked.** There is no option to turn that off.

## What works

| Part | State |
|---|---|
| HTML parsing | Done. 3,512 of 3,522 [html5lib](https://github.com/html5lib/html5lib-tests) tree tests pass |
| CSS selectors | Done, with `:has()`, `:is()` and `:nth-child()` |
| Character encodings | Done. All 39 of the web, found out as browsers do |
| Cookies, `robots.txt`, redirects | Done |
| Listing and saving the pages of a site | Done for pages that need no JavaScript |
| MCP server for AI assistants | Done for reading pages. Clicking and typing need JavaScript |
| HTTP/2 and HTTP/1.1 over TLS 1.2 and 1.3, proxies, gzip, deflate, Brotli, Zstandard | Done |
| JavaScript (V8) | Scripts, values and callbacks work inside `pkg/v8`. No web APIs yet |
| Chrome DevTools Protocol, screenshots, layout | Planned |

How the parts were compared with Firefox and other tools is in [the design notes](docs/DESIGN.md).

## Work on it

To run all Blood tests on Linux x86-64 with Docker, run `./tools/test.sh` from the checkout.
The first run downloads Blood and the test dependencies into a Fedora image. Tests run without
external network access. Use `./tools/test.sh pkg/v8` for just the JavaScript engine.
Run `./tools/test.sh --ci` to also check types and permissions, build the release binary
and test the CLI and MCP server against local sites.

For local tests, `pkg/v8` needs matching [V8 13.6 headers and libraries](docs/DESIGN.md#v8)
(`v8-13.6-devel` and `nodejs24-libs` on Fedora 43). The network tests use Node.js and Python 3.

```sh
blood check                                   # types and permissions
blood test pkg/html apps/vein                 # the tests of some packages
blood test                                    # all packages, including V8
node apps/vein/check.mjs ./vein               # the program against a small local site
node apps/vein/check_mcp.mjs ./vein           # the same for vein mcp
node apps/vein/check_crawl.mjs ./vein         # vein map and vein crawl against hostile sites
python3 apps/vein/browser_test.py ./vein      # the same with Chrome, for vein-browser.py
```

[docs/DESIGN.md](docs/DESIGN.md) explains the packages, the rules they follow, and the known limits. The
cover is drawn by [docs/cover/make.mjs](docs/cover/make.mjs) from the Wikipedia article on veins: every
vessel ends in a leaf of its DOM tree, and its radius follows Murray's law.

Found a security problem? Please
[report it in private](https://github.com/ferdiunal/vein/security/advisories/new).

## License

[Apache License 2.0](LICENSE). Some parts are derived from other projects or have a licence of their own.
[NOTICE](NOTICE) names them all.
