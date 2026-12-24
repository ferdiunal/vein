<p align="center">
  <img src="docs/cover/cover.jpg" alt="Vein: written in Blood, flows like a vein. The DOM tree of a web page drawn as an angiogram, with one red vessel leading to the element that matches a[title=&quot;Blood&quot;].">
</p>

Vein is a headless browser written in [Blood](https://github.com/anomalyco/blood). It has its own HTML
parser, DOM, CSS selectors, character encodings and network stack, and compiles to one 2.3 MB program.

**Vein is young.** Version 0.1 opens a page, follows its redirects, and gives you the parsed HTML, the
text or the links. It does not run JavaScript yet, so pages that build themselves in the browser come out
mostly empty. See [what works](#what-works).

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
tar xzf vein-0.1.0-linux-x86_64.tar.gz
./vein-0.1.0/vein --version
```

To build it yourself, you need [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22),
clang, and the OpenSSL 3 headers (`openssl-devel` or `libssl-dev`):

```sh
git clone https://github.com/ferdiunal/vein && cd vein
blood build vein.main --release -o vein
```

## Use

```sh
vein fetch example.com                                  # the parsed page as HTML
vein fetch example.com --dump text                      # what a reader sees
vein fetch example.com --dump links                     # every link, as a full URL
vein fetch example.com --select 'main h2' --dump text   # only what matches a CSS selector
vein fetch example.com -o page.html --verbose           # into a file, and say what happens
```

| Option | What it does |
|---|---|
| `--dump html\|text\|links` | What to print. The default is `html` |
| `--select CSS` | Print only the elements that match |
| `--output FILE`, `-o` | Write to a file |
| `--timeout SECONDS` | One limit for everything together. The default is 30 |
| `--header "Name: value"` | Send one more header. Can be repeated |
| `--user-agent TEXT` | Replace `Vein/0.1.0 (+https://github.com/ferdiunal/vein)` |
| `--proxy URL` | `http`, `https`, `socks4`, `socks4a`, `socks5` or `socks5h` |
| `--obey-robots` | Do not fetch what the site's `robots.txt` forbids |
| `--allow-private-network` | Allow addresses such as `127.0.0.1` and `192.168.0.1` |
| `--verbose`, `-v` | Print every request and its status on standard error |

The exit status is 0 when the page came through, whatever its HTTP status, 1 when it did not or only in
part, and 2 when the command line is wrong.

## Good to know

- **Vein says who it is.** The user agent names Vein and links here. A site that turns automated clients
  away gets its wish: Vein reports the status and stops.
- **`robots.txt` is up to you.** Like any browser, `vein fetch` opens the page you ask for. Use
  `--obey-robots` in programs that follow links on their own.
- **Private addresses are refused** unless you allow them, also after a redirect and also when a public
  name points to one. So a page cannot send Vein to your router or to a cloud's metadata service. With a
  proxy, the proxy looks names up, and that check is its job.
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
