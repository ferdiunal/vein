"""Runs Vein with its helper and a real Chrome against a local site. It needs Chrome and Playwright.

    python3 apps/vein/browser_test.py out/vein

Names never reach a real resolver, and every connection ends at the local site.
"""

import fcntl
import importlib.util
import json
import os
import shutil
import site
import socket
import sqlite3
import ssl
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

CERTIFICATE = Path(__file__).parents[2] / "pkg/wire/testdata/good.pem"
SITE = "https://site.example"
TEA = "/recipes/tea?foo=bar"
# The time is only there once the script ran.
PAGE = """<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Fincan</title></head>
<body><main>
  <h1> Çay &amp; Kahve </h1>
  <p id="time"></p>
  <a href="author">Örnek Yazar</a>
  <img src="cup.jpg" alt="Fincan">
</main><aside>Diğer yazılar</aside>
<script>document.getElementById('time').textContent = 'Üç dakika'</script></body></html>"""
EXPECTED = dict(title="Fincan", text="Çay & Kahve\n\nÜç dakika\n\nÖrnek Yazar\nDiğer yazılar")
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
# Each part comes from the server once the one before it scrolls into view.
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
NOISE = ["Gönderilemedi", "ham veri", "Site menüsü", "Çerez tercihleri", "veri kutusu", "2 / 5", "Kaydedilemedi"]
CLOSED = ["Ağırlık", "Uzun açıklama", "Sık sorulan", "İçteki yanıt", "Dıştaki yanıt", "Yorum sekmesi", "Katlanmış", "Sonradan"]
HIDDEN = PAGE.replace("</main>", """</main><style>.off { display: none }</style>
<div class="off">Gönderilemedi</div><div class="off">{"ham veri": 1}</div>
<nav><div class="off"><h2>Site menüsü</h2><h2>Çay</h2></div></nav>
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
ADDRESSES = {"site.example": "1.2.3.4", "www.site.example": "1.2.3.4", "inside.example": "10.0.0.7"}
look_up, connect, launch = socket.getaddrinfo, socket.create_connection, BrowserType.launch
launch_persistent = BrowserType.launch_persistent_context

def log(*entry):
    with open(os.environ["TEST_LOG"], "a") as file:
        file.write(json.dumps(entry) + "\\n")

def fake_look_up(host, port, *args, **kwargs):
    return look_up(ADDRESSES.get(host, host), port, *args, **{**kwargs, "flags": socket.AI_NUMERICHOST})

def fake_connect(address, *args, **kwargs):
    log("connect", *address)
    return connect(("127.0.0.1", PORT), *args, **kwargs)

def adapt(options):
    log("launch", options["headless"], options["chromium_sandbox"])
    rule = f"--host-resolver-rules=MAP * 127.0.0.1:{PORT}, EXCLUDE 127.0.0.1"
    options.update(headless=True, args=[*options.get("args", []), "--ignore-certificate-errors", rule])
    return options

def fake_launch(self, **options):
    return launch(self, **adapt(options))

def fake_launch_persistent(self, data, **options):
    return launch_persistent(self, data, **adapt(options))

BrowserType.launch_persistent_context = fake_launch_persistent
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
            "/tea?ref=list": TEA,
            "/to-www": "https://www.site.example" + TEA,
            "/to-inside": "https://inside.example/private",
            "/to-loopback": f"https://127.0.0.1:{port}/private",
            "/to-missing": "https://www.site.example/missing",
            "/to-login": "/login",
        }
        pages = {
            TEA: PAGE,
            "/challenge": CHALLENGE,
            "/images": ARTICLE + '<img src="/to-inside"><img src="/to-loopback">',
            "/article": ARTICLE,
            "/lazy": LAZY,
            "/part-1": "<h2>Benzer yazılar</h2>",
            "/part-2": "<h2>Yorumlar</h2><p>Güzel</p>",
            "/endless": ENDLESS,
            "/hidden": HIDDEN,
            "/frozen": ARTICLE + "<script>window.setTimeout = () => 0</script>",
            "/unscrollable": ARTICLE + "<script>window.scrollBy = () => { throw Error() }</script>",
            "/expires": "<title>Yasak</title>" if passed else PAGE + PASSES,
            "/leaves": PAGE + "<script>setTimeout(() => { location = '/article' }, 700)</script>",
            "/stalled": ARTICLE + '<img src="/never">',
            "/calls": ARTICLE + CALLS % self.server.udp.getsockname(),
            "/login": "<title>Giriş</title>",
            "/check-200": ARTICLE if passed else CHALLENGE + PASSES,
            "/check-other": ARTICLE if passed else "<title>Kontrol</title><div id=px-captcha></div>" + PASSES,
            "/check-title": ARTICLE if passed else "<title>Just a moment...</title>" + PASSES,
            "/check-403": ARTICLE if passed else "<title>Kontrol</title>" + PASSES,
        }
        if self.path in ("/never", "/slow"):
            threading.Event().wait(30 if self.path == "/never" else 2)
        if self.path in moves:
            return self.answer(302, "", Location=moves[self.path])
        denied = passed if self.path == "/expires" else self.path == "/check-403" and not passed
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
    if module.CHECKS not in Path(__file__).with_name("verification.blood").read_text():
        print("FAIL the helper and verification.blood know different checks")
        wrong.append("checks")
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


def make_profile(root):
    """A data folder as Chrome leaves it, with a cookie that opens /check-403 and tabs that come back."""
    from playwright.sync_api import sync_playwright
    data = root / "profile"
    with sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(str(data), channel="chrome", headless=True,
                                                        ignore_default_args=["--password-store=basic", "--use-mock-keychain"])
        context.add_cookies([dict(name="passed", value="1", domain="site.example", path="/", secure=True, expires=4102444800)])
        context.close()
    settings = data / "Default/Preferences"
    changed = json.loads(settings.read_text())
    changed["session"] = {"restore_on_startup": 4, "startup_urls": [SITE + "/left-open"]}
    settings.write_text(json.dumps(changed))
    return data


def check_profiles(root, fetch, expect, refuses, shows):
    data = make_profile(root)

    def copy(name):
        return Path(shutil.copytree(data, root / name, symlinks=True))

    def open_with(folder, path="/check-403", *args, **more):
        return fetch(path, "--json", "--profile", str(folder), *args, **more)

    r = open_with(copy("whole"))
    shows("a page that only the profile may see", r, title="Yazı")
    expect("no tab of the last time is loaded", r, lambda r: not any("left-open" in hit for hit in r.hits))
    expect("the profile stays without a window", r, lambda r: ["launch", True, True] in r.log)
    alone = Path(shutil.copytree(data / "Default", root / "alone/My profile"))
    shows("the folder of one profile", open_with(alone, "/check-403", "--show-browser"), title="Yazı")

    # What a visit leaves in the profile is there for the next one.
    empty = copy("empty")
    with sqlite3.connect(empty / "Default/Cookies") as db:
        db.execute("DELETE FROM cookies")
    db.close()
    first = open_with(empty, "/check-200", "--show-browser")
    shows("a check passed in a window", first, title="Yazı")
    first.result()
    r = open_with(empty)
    shows("the same profile later, without a window", r, title="Yazı")
    expect("the page of the first visit is not loaded again", r, lambda r: "site.example/check-200" not in r.hits)

    # Copied while Chrome runs: the lock names a live process that does not work here.
    copied = copy("copied")
    (copied / "SingletonLock").symlink_to(f"{socket.gethostname()}-{os.getpid()}")
    shows("a copy with the lock of a running Chrome", open_with(copied), title="Yazı")
    used = copy("used")
    (used / "SingletonLock").symlink_to(f"{socket.gethostname()}-{os.getpid()}")
    with open(used / "Default/Preferences"):
        r = open_with(used)
        r.result()
    refuses("a profile that Chrome uses", r, "Close it first")
    lock = os.open(used / "Default", os.O_RDONLY)
    fcntl.flock(lock, fcntl.LOCK_EX)
    r = open_with(used)
    r.result()
    os.close(lock)
    refuses("a profile that another Vein uses", r, "Another Vein")

    # Cookies from another computer. Chrome would delete them.
    lock = "encrypted_value = CAST('v11' AS BLOB) || randomblob(48), value = ''"
    session = "UPDATE cookies SET expires_utc = 0, has_expires = 0, is_persistent = 0, "
    with sqlite3.connect(data / "Default/Cookies") as db:
        names = [row[1] for row in db.execute("PRAGMA table_info(cookies)")]
    db.close()
    chosen = ["'other.example'" if n == "host_key" else "CAST('v11' AS BLOB) || randomblob(48)" if n == "encrypted_value" else n for n in names]
    second = f"INSERT INTO cookies ({', '.join(names)}) SELECT {', '.join(chosen)} FROM cookies"
    for name, change in [("foreign", "UPDATE cookies SET " + lock), ("a #1 100%25?", "UPDATE cookies SET " + lock),
                         ("ends with the session", session + lock),
                         ("from a Mac", "UPDATE cookies SET " + lock.replace("v11", "v10")), ("one of two", second)]:
        folder = copy(name)
        with sqlite3.connect(folder / "Default/Cookies") as db:
            db.execute(change)
        db.close()
        before = (folder / "Default/Cookies").read_bytes()
        r = open_with(folder)
        refuses(f"cookies without their key: {name}", r, "keyring")
        expect(f"they stay in the profile: {name}", r,
               lambda r, file=folder / "Default/Cookies", before=before: file.read_bytes() == before and not r.hits)
    windows = copy("from Windows")
    (windows / "Default/Network").mkdir(exist_ok=True)
    (windows / "Default/Cookies").rename(windows / "Default/Network/Cookies")
    refuses("cookies where this Chrome does not look", open_with(windows), "keyring")
    # Copied in the middle of a write: the old state is in the journal.
    torn = copy("torn")
    with sqlite3.connect(torn / "Default/Cookies") as db:
        db.execute("UPDATE cookies SET " + lock)
    db.close()
    db = sqlite3.connect(torn / "Default/Cookies", isolation_level=None)
    db.execute("PRAGMA cache_size = 1")
    db.execute("PRAGMA cache_spill = 1")
    db.execute("BEGIN IMMEDIATE")
    db.execute("DELETE FROM cookies")
    db.execute("CREATE TABLE filler AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)"
               " SELECT i, randomblob(500) AS b FROM n")
    middle = Path(shutil.copytree(torn, root / "middle", symlinks=True))
    db.execute("ROLLBACK")
    db.close()
    journal = middle / "Default/Cookies-journal"
    refuses("cookies in the middle of a write", open_with(middle), "keyring" if journal.stat().st_size else "no journal")
    cut = copy("cut")
    (cut / "Default/Cookies").write_bytes((data / "Default/Cookies").read_bytes()[:5000])
    refuses("a damaged file of cookies", open_with(cut), "damaged")

    several = root / "several"
    for name in ["Profile 1", "Profile 2"]:
        shutil.copytree(data / "Default", several / name)
    refuses("several profiles", open_with(several), "Profile 1, Profile 2")
    refuses("no profile", open_with(root / "bin"), "no Chrome profile")
    refuses("no folder", open_with(root / "none"), "no Chrome profile")
    other_program = root / "other program/Slack"
    shutil.copytree(data / "Default", other_program)
    refuses("a folder of another program", open_with(other_program.parent), "no Chrome profile")

    # A folder on a bigger disk with a link where Chrome looks for it, and a copy that only has the link.
    moved = copy("bigger disk")
    config = root / "home/.config"
    config.mkdir(parents=True)
    (config / "google-chrome").symlink_to(moved)
    (root / "link").symlink_to(config / "google-chrome")
    (root / "shell").mkdir()
    (root / "shell/Default").symlink_to(moved / "Default")
    brave = shutil.copytree(data, config / "BraveSoftware/Brave-Browser", symlinks=True)
    flatpak = shutil.copytree(data, root / "home/.var/app/com.google.Chrome/config/google-chrome", symlinks=True)
    home = dict(fetch.env, XDG_CONFIG_HOME=str(config))
    for folder in [config / "google-chrome", config / "google-chrome/Default", moved, moved / "Default/", root / "link", root / "shell", brave]:
        refuses(f"Chrome's own folder: {folder}", open_with(folder, env=home), "copy the folder")
    expect("the fake home", open_with(flatpak, env=dict(home, HOME=str(root / "home"), PYTHONUSERBASE=site.getuserbase())),
           lambda r: r.code == 1 and "copy the folder" in r.err)
    beside = Path(shutil.copytree(data, config / "google-chrome-copy", symlinks=True))
    shows("a copy next to the original", open_with(beside, env=home), title="Yazı")
    return alone.parent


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
        args = args if "--show-browser" in args else ["--browser", *args]
        return run("fetch", SITE + path, *(args if "--timeout" in args else [*args, "--timeout", "15"]), **more)

    def expect(what, r, holds):
        checks.append((what, r, holds))

    def refuses(what, r, reason):
        expect(what, r, lambda r: r.code == 1 and not r.out and reason in r.err and "Traceback" not in r.err)

    def shows(what, r, **fields):
        def holds(r):
            page = json.loads(r.out) if r.code == 0 else {}
            return page and {key: page.get(key) for key in fields} == fields
        expect(what, r, holds)

    fetch.env = env
    beside = check_profiles(root, fetch, expect, refuses, shows)
    folder = SITE + "/recipes"
    whole = dict(EXPECTED, url=SITE + TEA, headings=[{"level": 1, "text": "Çay & Kahve"}],
                 links=[{"href": f"{folder}/author", "text": "Örnek Yazar"}],
                 images=[{"src": f"{folder}/cup.jpg", "alt": "Fincan"}])
    r = fetch("/tea?ref=list", "--json")
    shows("a page after a redirect", r, **whole)
    expect("Chrome runs in its sandbox without a window", r, lambda r: ["launch", True, True] in r.log)
    expect("the address that was checked is used", r, lambda r: ["connect", "1.2.3.4", 443] in r.log)
    r = fetch("/tea?ref=list", "--show-browser", "--dump", "json")
    shows("a page in a window", r, **whole)
    expect("--show-browser opens a window", r, lambda r: ["launch", False, True] in r.log)
    shows("a page on another host of the site", fetch("/to-www", "--json"),
          **EXPECTED, url="https://www.site.example" + TEA)
    expect("a page as Markdown", fetch(TEA, "--markdown"),
           lambda r: r.out.startswith("# Çay & Kahve\n") and "Üç dakika" in r.out and "Diğer yazılar" in r.out)
    expect("the accessibility tree of a page", fetch(TEA, "--accessibility"),
           lambda r: '  - main\n    - heading "Çay & Kahve" level=1\n    - text "Üç dakika"\n' in r.out)
    for flag in ["--json", "--markdown"]:
        expect(f"{flag} has what loads on scrolling", fetch("/lazy", flag),
               lambda r: r.code == 0 and "Benzer yazılar" in r.out and "Güzel" in r.out and "Bekleyin" not in r.out)
        expect(f"{flag} leaves out what stays off the screen", fetch("/hidden", flag),
               lambda r: r.code == 0 and [t for t in NOISE + CLOSED if t in r.out] == CLOSED)
    r = fetch("/hidden", "--json")
    shows("a page with hidden boxes", r, title="Fincan")
    expect("data in a hidden box", r, lambda r: json.loads(r.out)["jsonld"] == [{"name": "Kutudaki"}])
    expect("metadata and pictures in a hidden box", r, lambda r: '"name":"kept"' in r.out and "second.jpg" in r.out)
    expect("links of an image map", r, lambda r: SITE + "/from-a-map" in r.out)
    shows("a page without an end", fetch("/endless", "--json", "--show-browser", "--timeout", "6"), title="Yazı")
    for path in ["/frozen", "/unscrollable"]:
        shows(f"{path} without scrolling", fetch(path, "--json", "--show-browser", "--timeout", "4"), title="Yazı")
    for path in ["/expires", "/leaves"]:
        shows(f"{path} from before it moved on", fetch(path, "--json"), **EXPECTED, url=SITE + path)
    shows("a short page", fetch("/article", "--json"), title="Yazı", text="Yazı")
    shows("a login page keeps its own address", fetch("/to-login", "--json"), title="Giriş", url=SITE + "/login")

    refuses("a missing page", fetch("/missing", "--json"), "answered 404")
    refuses("a check without a visitor", fetch("/challenge", "--json", "--timeout", "4"), "--show-browser")
    for path in ["/check-200", "/check-other", "/check-title", "/check-403"]:
        shows(f"{path} after the visitor passed", fetch(path, "--json", "--show-browser"), title="Yazı")
    for path in ["/missing", "/to-missing", "/challenge"]:
        refuses(f"{path} in a window", fetch(path, "--json", "--show-browser", "--timeout", "4"), "timed out")

    r = fetch("/images", "--json", "--show-browser")
    shows("a page with images from private addresses", r, title="Yazı")
    expect("the images were redirected", r, lambda r: {"site.example/to-inside", "site.example/to-loopback"} <= set(r.hits))
    expect("no image from a private address", r, lambda r: not any("/private" in hit for hit in r.hits))
    for path in ["/to-inside", "/to-loopback"]:
        r = fetch(path, "--json", "--show-browser", "--timeout", "4")
        refuses(f"no page from a private address {path}", r, "Could not open")
        expect(f"no request to a private address {path}", r,
               lambda r, path=path: "site.example" + path in r.hits and not any("/private" in hit for hit in r.hits))
    r = fetch("/calls", "--json", "--show-browser")
    shows("a page that makes calls", r, title="Arıyor")
    expect("no UDP around the proxy", r, lambda r: r.udp == 0)
    shows("a page with a stalled image", fetch("/stalled", "--json", "--show-browser"), title="Yazı")
    refuses("a private name", run("fetch", "https://inside.example/", "--json", "--browser"), "public")

    refuses("no Python", fetch(TEA, "--json", env=dict(env, PATH=str(install))), "Python 3.11+")
    refuses("a helper that hangs", fetch(TEA, "--json", "--timeout", "1", program=hanging / "vein"), "hangs")
    refuses("no helper", fetch(TEA, "--json", program=alone), "vein-browser.py")
    saved = PAGE.replace('<p id="time">', '<p id="time">Üç dakika')
    shows("a saved page needs no helper", run("parse", SITE + TEA, "--json", program=alone, stdin=saved), **whole)
    # The native address guard rejects the literal before a connection can be made.
    refuses("private addresses in the native client", run("fetch", "https://127.0.0.1/", "--json", "--no-browser"),
            "private network")

    for _, future, _ in checks:
        future.result()
    if [p.name for p in beside.iterdir()] != ["My profile"]:
        failed.append("nothing is written next to a profile")
        print("FAIL nothing is written next to a profile", list(beside.iterdir()))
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
