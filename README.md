<p align="center">
  <img src="docs/cover/cover.jpg" alt="Vein: written in Blood, flows like a vein. The DOM tree of a web page drawn as an angiogram, with one red vessel leading to the element that matches a[title=&quot;Blood&quot;].">
</p>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

Vein is a headless browser written in [Blood](https://github.com/anomalyco/blood). It has its own HTML
parser, DOM, CSS selectors, character encodings and network stack, and compiles to one 2.3 MB program.

**Vein is young.** Version 0.2 can fetch a page or read saved HTML from standard input. It prints
HTML, text or links and can check that a CSS selector matches before writing the result. It does
not run JavaScript yet, so pages that build themselves in the browser can come out mostly empty.
See [what works](#what-works).

```console
$ vein fetch https://en.wikipedia.org/wiki/Vein --select '#firstHeading, .shortdescription' --dump text
Vein
Blood vessels that carry blood towards the heart
```

## Install

Download the program for Linux on x86-64 from the [releases](https://github.com/ferdiunal/vein/releases).
It needs OpenSSL 3 and glibc 2.34 or newer, so it runs on Ubuntu 22.04, Debian 12, Fedora 36
and anything newer. A bare container also needs the `ca-certificates` package.

```sh
sha256sum -c vein-0.2.0-linux-x86_64.tar.gz.sha256
tar xzf vein-0.2.0-linux-x86_64.tar.gz
./vein-0.2.0/vein --version
```

To build it yourself, you need [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22),
clang, and the OpenSSL 3 headers (`openssl-devel` or `libssl-dev`):

```sh
git clone https://github.com/ferdiunal/vein && cd vein
blood build vein.main --release -o vein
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

Both commands accept `--dump`, `--select`, `--require` and `--output`. The other options apply to
`fetch` only. To read JSON-LD embedded in a page, use
`--select 'script[type="application/ld+json"]' --dump content`.

| Option | What it does |
|---|---|
| `--dump html\|text\|content\|links` | Parsed HTML (default), visible text, DOM `textContent` or links |
| `--select CSS` | Print only the elements that match |
| `--require CSS` | Fail before writing output if the HTML has no matching element |
| `--output FILE`, `-o` | Write to a file |
| `--timeout SECONDS` | One limit for everything together. The default is 30 |
| `--browser-headers` | Send Chrome's user agent, client hints and navigation headers |
| `--header "Name: value"` | Add or replace a header. Can be repeated |
| `--user-agent TEXT` | Override the user agent, including with `--browser-headers` |
| `--proxy URL` | `http`, `https`, `socks4`, `socks4a`, `socks5` or `socks5h` |
| `--obey-robots` | Do not fetch what the site's `robots.txt` forbids |
| `--allow-private-network` | Allow addresses such as `127.0.0.1` and `192.168.0.1` |
| `--verbose`, `-v` | Print every request and its status on standard error |

Vein exits with 0 on success, 1 on failure or a partial page, and 2 for a command line error.
HTTP status alone does not determine success. A sign-in page can return 200, for example.
Use `--require` to check that the expected content is present.

## Good to know

- **The default user agent is `Vein/0.2.0 (+https://github.com/ferdiunal/vein)`.** Some sites serve
  different pages depending on the request headers. `--browser-headers` changes HTTP headers only.
  Vein keeps its own TLS stack and reports a 403 without retrying.
- **`robots.txt` is up to you.** Use `--obey-robots` in programs that follow links on their own.
  With `--browser-headers`, the page must be allowed for both Vein and the user agent sent.
- **Private addresses are refused** unless you allow them, also after a redirect and also when a public
  name points to one. So a page cannot send Vein to your router or to a cloud's metadata service. With a
  proxy, the proxy looks names up, and that check is its job.
- **Credentials stay with the site you name.** When a redirect leads to another origin, Vein drops
  `Authorization`, `Cookie` and `Proxy-Authorization` headers given with `--header`. Other headers go along.
- **Certificates are always checked.** There is no option to turn that off.

## What works

| Part | State |
|---|---|
| HTML parsing | Done. 3,512 of 3,522 [html5lib](https://github.com/html5lib/html5lib-tests) tree tests pass |
| CSS selectors | Done, with `:has()`, `:is()` and `:nth-child()` |
| Character encodings | Done. All 39 of the web, found out as browsers do |
| Cookies, `robots.txt`, redirects | Done |
| HTTP/1.1 over TLS 1.2 and 1.3, proxies, gzip, deflate, Brotli, Zstandard | Done |
| HTTP/2 | The protocol is there, not yet connected to TLS |
| JavaScript (V8) | Scripts, values and callbacks work inside `pkg/v8`. No web APIs yet |
| Chrome DevTools Protocol, screenshots, layout | Planned |

How the parts were compared with Firefox and other tools is in [the design notes](docs/DESIGN.md).

## Work on it

```sh
blood check                                   # types and permissions
blood test pkg/html apps/vein                 # the tests of some packages
blood test                                    # all of them; pkg/v8 needs the V8 headers
node apps/vein/check.mjs ./vein               # the program against a small local site
```

[docs/DESIGN.md](docs/DESIGN.md) explains the packages, the rules they follow, and the known limits. The
cover is drawn by [docs/cover/make.mjs](docs/cover/make.mjs) from the Wikipedia article on veins: every
vessel ends in a leaf of its DOM tree, and its radius follows Murray's law.

Found a security problem? Please
[report it in private](https://github.com/ferdiunal/vein/security/advisories/new).

## License

[Apache License 2.0](LICENSE). Some parts are derived from other projects or have a licence of their own.
[NOTICE](NOTICE) names them all.
