"""Runs Vein with its helper and a real Chrome against a local site. It needs Chrome and Playwright.

    python3 apps/vein/browser_test.py out/vein

Names never reach a real resolver, and every connection ends at the local site.
"""

import importlib.util
import json
import os
import shutil
import socket
import ssl
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

CERTIFICATE = Path(__file__).parents[2] / "pkg/wire/testdata/good.pem"
SHOP = "https://shop.example"
ITEM = "/products/dp/ABCDEF1234?foo=bar"
PAGE = """<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Fincan</title></head>
<body><main>
  <input type="hidden" id="ASIN" value="ABCDEF1234">
  <h1><span id="productTitle"> Çay &amp; Kahve </span></h1>
  <div><span id="apex-pricetopay-accessibility-label">%20 tasarruf ile 1.250,00&nbsp;TL</span></div>
  <div id="availability"></div>
  <a id="sellerProfileTriggerId" href="seller">Örnek Mağaza</a>
  <img src="cup.jpg" alt="Fincan">
</main><aside>Diğer ürünler 25 TL</aside>
<script>document.getElementById('availability').textContent = 'Stokta var'</script></body></html>"""
EXPECTED = dict(title="Çay & Kahve", price="1.250,00 TL", availability="Stokta var", seller="Örnek Mağaza")
ARTICLE = "<title>Yazı</title><h1>Yazı</h1>"
# WebRTC sends UDP by itself. The page is complete once it gave up looking for a way out.
CALLS = """<script>
  document.title = 'Arıyor'
  const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:%s:%d' }] })
  call.createDataChannel('x')
  call.createOffer().then(o => call.setLocalDescription(o))
</script><img src="/slow">"""
# What a visitor does to pass a check, without the visitor.
PASSES = "<script>setTimeout(() => { document.cookie = 'passed=1'; location.reload() }, 700)</script>"
# Each part comes from the server once the one before it scrolls into view, as shops do it.
LAZY = PAGE.replace("</main>", """</main><div style="height: 5000px"></div><section id="part-1">Bekleyin</section>
<script>
  const seen = new IntersectionObserver(async entries => {
    for (const {isIntersecting, target} of entries) {
      if (!isIntersecting) continue
      seen.unobserve(target)
      const n = +target.id.slice(5)
      target.innerHTML = await (await fetch('/part-' + n)).text()
      if (n == 2) continue
      const next = Object.assign(document.createElement('section'), { id: 'part-' + (n + 1), style: 'margin-top: 3000px' })
      document.body.append(next)
      seen.observe(next)
    }
  })
  seen.observe(document.getElementById('part-1'))
</script>""")
# What CSS keeps off the screen: first what only gets in the way, then what a visitor can open.
NOISE = ["Gönderilemedi", "ham veri", "Mağaza menüsü", "Çerez tercihleri", "veri kutusu", "2 / 5", "Kaydedilemedi"]
CLOSED = ["Ağırlık", "Uzun açıklama", "Sık sorulan", "İçteki yanıt", "Dıştaki yanıt", "Yorum sekmesi", "Katlanmış", "Sonradan"]
HIDDEN = PAGE.replace("</main>", """</main><style>.off { display: none }</style>
<div class="off">Gönderilemedi</div><div class="off">{"ham veri": 1}</div>
<nav><div class="off"><h2>Mağaza menüsü</h2><h2>Çay</h2></div></nav>
<div class="off" role="dialog"><h2>Çerez tercihleri</h2><h2>Reklam</h2></div>
<div class="off"><p>veri kutusu</p><meta name="kept" content="1"><script type="application/ld+json">{"name": "Kutudaki"}</script></div>
<div class="off"><img src="second.jpg" alt=""><span>2 / 5</span></div>
<script>customElements.define('x-toast', class extends HTMLElement {
  static observedAttributes = ['hidden']
  attributeChangedCallback() { this.style.display = 'block' }
})</script><x-toast class="off">Kaydedilemedi</x-toast>
<div class="off"><table><tr><td>Ağırlık<td>223 g</table><p class="off">Gönderilemedi</p></div>
<div class="off"><h2>Özet</h2><p>Uzun açıklama</p><h2>Renk</h2></div>
<button aria-expanded="false" aria-controls="faq">Aç</button><div class="off" id="faq">Sık sorulan</div>
<button aria-expanded="false" aria-controls="inner">Aç</button><div id="inner"><div class="off">İçteki yanıt</div></div>
<button aria-expanded="false" aria-controls="outer">Aç</button><div class="off"><div id="outer">Dıştaki yanıt</div></div>
<div class="off" role="tabpanel">Yorum sekmesi</div>
<map><area href="from-a-map"></map>
<details><summary>Daha</summary>Katlanmış</details>
<p class="off" id="later">Sonradan</p><div style="height: 3000px"></div>
<script>addEventListener('scroll', () => document.getElementById('later').classList.remove('off'))</script>""")
# The price that shows comes after one that does not, and the stock is only in the page's own data.
HIDDEN_OFFER = PAGE.replace('id="availability"', 'id="availability" style="display: none"').replace(
    '<span id="apex-pricetopay-accessibility-label">%20 tasarruf ile 1.250,00&nbsp;TL</span>', """<div id="corePrice_feature_div">
<div style="display: none"><span class="a-price"><span class="a-offscreen">10,00 TL</span></span></div>
<span class="a-price"><span class="a-offscreen">1.250,00 TL</span></span></div>""")
ENDLESS = ARTICLE + """<script>
  const more = () => { while (scrollY + 2 * innerHeight > document.documentElement.scrollHeight) {
    document.body.append(Object.assign(document.createElement('p'), { textContent: 'Satır', style: 'height: 500px' })) } }
  addEventListener('scroll', more)
  more()
</script>"""
CHALLENGE = '<title>Kontrol</title><form id="challenge-form"></form>'

# Runs before the helper in its own Python. The rule sends whatever Chrome looks up by itself to the local
# site too, so a request that goes around the helper's address check shows up there.
CUSTOMIZE = """
import json, os, socket
from playwright.sync_api import BrowserType

PORT = int(os.environ["TEST_PORT"])
ADDRESSES = {"shop.example": "1.2.3.4", "www.shop.example": "1.2.3.4", "inside.example": "10.0.0.7"}
look_up, connect, launch = socket.getaddrinfo, socket.create_connection, BrowserType.launch

def log(*entry):
    with open(os.environ["TEST_LOG"], "a") as file:
        file.write(json.dumps(entry) + "\\n")

def fake_look_up(host, port, *args, **kwargs):
    return look_up(ADDRESSES.get(host, host), port, *args, **{**kwargs, "flags": socket.AI_NUMERICHOST})

def fake_connect(address, *args, **kwargs):
    log("connect", *address)
    return connect(("127.0.0.1", PORT), *args, **kwargs)

def fake_launch(self, **options):
    log("launch", options["headless"], options["chromium_sandbox"])
    rule = f"--host-resolver-rules=MAP * 127.0.0.1:{PORT}, EXCLUDE 127.0.0.1"
    options.update(headless=True, args=[*options.get("args", []), "--ignore-certificate-errors", rule])
    return launch(self, **options)

socket.getaddrinfo, socket.create_connection, BrowserType.launch = fake_look_up, fake_connect, fake_launch
"""


class Site(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        host, passed = self.headers["Host"], "passed=1" in self.headers.get("Cookie", "")
        self.server.hits.append(host + self.path)
        port = self.server.server_port
        moves = {
            "/dp/ABCDEF1234?ref=listing": ITEM,
            "/to-www/dp/ABCDEF1234": "https://www.shop.example" + ITEM,
            "/to-inside": "https://inside.example/private",
            "/to-loopback": f"https://127.0.0.1:{port}/private",
            "/to-missing": "https://www.shop.example/missing",
            "/to-login/dp/ABCDEF1234": ITEM if passed else "/login",
        }
        pages = {
            ITEM: PAGE,
            "/dollar/dp/ABCDEF1234": PAGE.replace("1.250,00&nbsp;TL", "$12.99"),
            "/sold-out/dp/ABCDEF1234": PAGE.replace("%20 tasarruf ile 1.250,00&nbsp;TL", ""),
            "/untitled/dp/ABCDEF1234": ARTICLE,
            "/wrong/dp/ABCDEF1234": PAGE.replace("ABCDEF1234", "WRONG12345"),
            "/challenge/dp/ABCDEF1234": CHALLENGE,
            "/images": ARTICLE + '<img src="/to-inside"><img src="/to-loopback">',
            "/article": ARTICLE,
            "/lazy/dp/ABCDEF1234": LAZY,
            "/part-1": "<h2>Benzer ürünler</h2>",
            "/part-2": "<h2>Yorumlar</h2><p>Güzel</p>",
            "/endless": ENDLESS,
            "/hidden/dp/ABCDEF1234": HIDDEN,
            "/hidden-offer/dp/ABCDEF1234": HIDDEN_OFFER,
            "/frozen": ARTICLE + "<script>window.setTimeout = () => 0</script>",
            "/unscrollable": ARTICLE + "<script>window.scrollBy = () => { throw Error() }</script>",
            "/expires/dp/ABCDEF1234": "<title>Yasak</title>" if passed else PAGE + PASSES,
            "/leaves/dp/ABCDEF1234": PAGE + "<script>setTimeout(() => { location = '/article' }, 700)</script>",
            "/stalled": ARTICLE + '<img src="/never">',
            "/calls": ARTICLE + CALLS % self.server.udp.getsockname(),
            "/login": "<title>Giriş</title><script>setTimeout(() => { document.cookie = 'passed=1; path=/'; location = '/to-login/dp/ABCDEF1234' }, 700)</script>",
            "/check-200": ARTICLE if passed else CHALLENGE + PASSES,
            "/check-403": ARTICLE if passed else "<title>Kontrol</title>" + PASSES,
        }
        if self.path in ("/never", "/slow"):
            threading.Event().wait(30 if self.path == "/never" else 2)
        if self.path in moves:
            return self.answer(302, "", Location=moves[self.path])
        denied = passed if self.path.startswith("/expires/") else self.path == "/check-403" and not passed
        status = 403 if denied else 200 if self.path in pages else 404
        self.answer(status, pages.get(self.path, "<title>Yok</title>"))

    def answer(self, status, body, **headers):
        body = body.encode()
        self.send_response(status)
        for name, value in {"Content-Type": "text/html; charset=utf-8", "Content-Length": len(body), **headers}.items():
            self.send_header(name, str(value))
        self.end_headers()
        self.wfile.write(body)


def own_address():
    """This machine's address in its network. Connecting a UDP socket sends nothing."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 9))
        except OSError:
            return "127.0.0.1"
        return s.getsockname()[0]


def check_addresses(helper):
    """The helper has to agree with pkg/ssrf about what is public."""
    spec = importlib.util.spec_from_file_location("helper", helper)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    public = ["1.2.3.4", "2606:4700::1111", "64:ff9b::102:304"]
    private = ["127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1",
               "fec0::1", "ff02::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:a00:1::1", "::10.0.0.1"]
    wrong = [a for a in public if not module.public_addresses(a)] + [a for a in private if module.public_addresses(a)]
    for address in wrong:
        print(f"FAIL address {address}")
    return wrong


class Result:
    """One run of Vein with a site and a log of its own."""

    def __init__(self, command, root, env, stdin):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
        server.hits = self.hits = []
        server.udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        server.udp.bind((own_address(), 0))
        server.udp.setblocking(False)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(CERTIFICATE)
        server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        log = root / f"log-{server.server_port}"
        log.touch()
        env = {**env, "TEST_PORT": str(server.server_port), "TEST_LOG": str(log)}
        r = subprocess.run(command, cwd=root, env=env, input=stdin, capture_output=True, text=True, timeout=40)
        server.shutdown()
        try:
            self.udp = len(server.udp.recv(2048))
        except BlockingIOError:
            self.udp = 0
        self.code, self.out, self.err = r.returncode, r.stdout, r.stderr
        self.log = [json.loads(line) for line in log.read_text().splitlines()]


def check(binary, root, pool):
    install = root / "bin"
    install.mkdir()
    vein = shutil.copy2(binary, install / "vein")
    helper = shutil.copy2(binary.with_name("vein-browser.py"), install)
    alone = shutil.copy2(binary, root / "vein")
    hanging = root / "hanging"
    hanging.mkdir()
    shutil.copy2(binary, hanging / "vein")
    (hanging / "vein-browser.py").write_text("import time; time.sleep(60)")
    (root / "sitecustomize.py").write_text(CUSTOMIZE)
    (root / "python3").symlink_to(sys.executable)
    env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", PYTHONPATH=str(root), DISPLAY=":99")
    env.pop("VEIN_ALLOW_PRIVATE_NETWORK", None)
    checks, failed = [], []

    def run(*args, program=vein, stdin="", env=env):
        return pool.submit(Result, [program, *args], root, env, stdin)

    def fetch(path, *args, **more):
        return run("fetch", SHOP + path, *(args if "--timeout" in args else [*args, "--timeout", "15"]), **more)

    def expect(what, r, holds):
        checks.append((what, r, holds))

    def refuses(what, r, reason):
        expect(what, r, lambda r: r.code == 1 and not r.out and reason in r.err and "Traceback" not in r.err)

    def shows(what, r, **fields):
        def holds(r):
            page = json.loads(r.out) if r.code == 0 else {}
            return page and {key: page.get(key) for key in fields} == fields
        expect(what, r, holds)

    final = SHOP + "/products/dp"
    whole = dict(EXPECTED, url=SHOP + ITEM, headings=[{"level": 1, "text": EXPECTED["title"]}],
                 links=[{"href": f"{final}/seller", "text": EXPECTED["seller"]}],
                 images=[{"src": f"{final}/cup.jpg", "alt": "Fincan"}])
    r = fetch("/dp/ABCDEF1234?ref=listing", "--json")
    shows("an item after a redirect", r, **whole)
    expect("the page has all its text", r, lambda r: "Diğer ürünler 25 TL" in r.out)
    expect("Chrome runs in its sandbox without a window", r, lambda r: ["launch", True, True] in r.log)
    expect("the address that was checked is used", r, lambda r: ["connect", "1.2.3.4", 443] in r.log)
    r = fetch("/dp/ABCDEF1234?ref=listing", "--show-browser", "--dump", "json")
    shows("an item in a window", r, **whole)
    expect("--show-browser opens a window", r, lambda r: ["launch", False, True] in r.log)
    shows("an item on another host of the shop", fetch("/to-www/dp/ABCDEF1234", "--json"),
          **EXPECTED, url="https://www.shop.example" + ITEM)
    expect("an item as Markdown", fetch(ITEM, "--markdown"),
           lambda r: r.out.startswith("# Çay & Kahve\n") and "1.250,00 TL" in r.out and "Diğer ürünler 25 TL" in r.out)
    for flag in ["--json", "--markdown"]:
        expect(f"{flag} has what loads on scrolling", fetch("/lazy/dp/ABCDEF1234", flag),
               lambda r: r.code == 0 and "Benzer ürünler" in r.out and "Güzel" in r.out and "Bekleyin" not in r.out)
        expect(f"{flag} leaves out what stays off the screen", fetch("/hidden/dp/ABCDEF1234", flag),
               lambda r: r.code == 0 and [t for t in NOISE + CLOSED if t in r.out] == CLOSED)
    r = fetch("/hidden/dp/ABCDEF1234", "--json")
    shows("data in a hidden box", r, **EXPECTED, jsonld=[{"name": "Kutudaki"}])
    expect("metadata and pictures in a hidden box", r, lambda r: '"name":"kept"' in r.out and "second.jpg" in r.out)
    expect("links of an image map", r, lambda r: "dp/from-a-map" in r.out)
    shows("an offer that is partly off the screen", fetch("/hidden-offer/dp/ABCDEF1234", "--json"), **EXPECTED)
    shows("a page without an end", fetch("/endless", "--json", "--show-browser", "--timeout", "6"), title="Yazı")
    for path in ["/frozen", "/unscrollable"]:
        shows(f"{path} without scrolling", fetch(path, "--json", "--show-browser", "--timeout", "4"), title="Yazı")
    for path in ["/expires/dp/ABCDEF1234", "/leaves/dp/ABCDEF1234"]:
        shows(f"{path} from before it moved on", fetch(path, "--json"), **EXPECTED, url=SHOP + path)
    for path, text in [("/dollar/dp/ABCDEF1234", "$12.99"), ("/sold-out/dp/ABCDEF1234", "Örnek Mağaza")]:
        expect(f"Markdown of {path}", fetch(path, "--markdown"),
               lambda r, text=text: r.code == 0 and "Çay & Kahve" in r.out and text in r.out)
        shows(f"JSON of {path}", fetch(path, "--json"), title="Fincan", price=None)
    shows("a page that is marked up differently", fetch("/untitled/dp/ABCDEF1234", "--json"), title="Yazı")

    refuses("another item", fetch("/wrong/dp/ABCDEF1234", "--json"), "different item")
    refuses("a login page", fetch("/to-login/dp/ABCDEF1234", "--json"), "different item")
    refuses("a missing page", fetch("/missing/dp/ABCDEF1234", "--json"), "answered 404")
    refuses("a check without a visitor", fetch("/challenge/dp/ABCDEF1234", "--json", "--timeout", "4"), "--show-browser")
    for path, title in [("/check-200", "Yazı"), ("/check-403", "Yazı"), ("/to-login/dp/ABCDEF1234", EXPECTED["title"])]:
        shows(f"{path} after the visitor passed", fetch(path, "--json", "--show-browser"), title=title)
    for path in ["/missing", "/to-missing", "/challenge/dp/ABCDEF1234"]:
        refuses(f"{path} in a window", fetch(path, "--json", "--show-browser", "--timeout", "4"), "timed out")

    r = fetch("/images", "--json", "--show-browser")
    shows("a page with images from private addresses", r, title="Yazı")
    expect("the images were redirected", r, lambda r: {"shop.example/to-inside", "shop.example/to-loopback"} <= set(r.hits))
    expect("no image from a private address", r, lambda r: not any("/private" in hit for hit in r.hits))
    for path in ["/to-inside", "/to-loopback"]:
        r = fetch(path, "--json", "--show-browser", "--timeout", "4")
        refuses(f"no page from a private address {path}", r, "Could not open")
        expect(f"no request to a private address {path}", r,
               lambda r, path=path: "shop.example" + path in r.hits and not any("/private" in hit for hit in r.hits))
    r = fetch("/calls", "--json", "--show-browser")
    shows("a page that makes calls", r, title="Arıyor")
    expect("no UDP around the proxy", r, lambda r: r.udp == 0)
    shows("a page with a stalled image", fetch("/stalled", "--json", "--show-browser"), title="Yazı")
    refuses("a private name", run("fetch", "https://inside.example/dp/ABCDEF1234", "--json"), "public")

    refuses("no Python", fetch(ITEM, "--json", env=dict(env, PATH=str(install))), "Python 3.11+")
    refuses("a helper that hangs", fetch(ITEM, "--json", "--timeout", "1", program=hanging / "vein"), "hangs")
    refuses("no helper", fetch(ITEM, "--json", program=alone), "vein-browser.py")
    saved = PAGE.replace('id="availability">', 'id="availability">Stokta var')
    shows("a saved page needs no helper", run("parse", SHOP + ITEM, "--json", program=alone, stdin=saved), **whole)
    # The native address guard rejects the literal before a connection can be made.
    refuses("private addresses in the native client", run("fetch", "https://127.0.0.1/dp/ABCDEF1234", "--json", "--no-browser"),
            "private network")

    for what, future, holds in checks:
        r = future.result()
        if not holds(r):
            failed.append(what)
            print(f"FAIL {what}\n  code {r.code}, out {r.out[:300]!r}\n  err {r.err[:300]!r}\n  {r.hits} {r.log}")
    return failed


if __name__ == "__main__":
    # Three windows of Chrome at a time are quick and still fit a small machine.
    with TemporaryDirectory() as directory, ThreadPoolExecutor(3) as workers:
        binary = Path(sys.argv[1]).resolve()
        failures = check_addresses(binary.with_name("vein-browser.py")) + check(binary, Path(directory), workers)
    print(f"{len(failures)} browser checks failed" if failures else "browser checks passed")
    sys.exit(bool(failures))
