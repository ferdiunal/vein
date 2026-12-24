"""Opens a page in an isolated Chrome session and pipes its address and DOM to Vein.

    python3 vein-browser.py URL SECONDS [--show-browser]
"""
import ipaddress
import os
import re
import socket
import socketserver
import sys
import threading
from time import monotonic
from urllib.parse import urlsplit


def is_public(address):
    """Follows pkg/ssrf, which does this for the native client."""
    ip = ipaddress.ip_address(address)
    if ip.version == 6:
        if int(ip) >> 32 in (0, 0xFFFF, 0x64FF9B << 64):  # ::1.2.3.4, ::ffff:1.2.3.4 and 64:ff9b::1.2.3.4
            ip = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        elif ip.sixtofour or ip.teredo or ip.is_site_local:
            return False
    return ip.is_global and not ip.is_multicast


def public_addresses(host):
    """The addresses of `host`, or none at all if one of them is not public."""
    try:
        found = [row[4][0] for row in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]
        return found if all(is_public(address) for address in found) else []
    except (OSError, ValueError):
        return []


def connect(host):
    for address in public_addresses(host):
        try:
            return socket.create_connection((address, 443), timeout=5)
        except OSError:
            continue
    return None


def pump(source, sink):
    try:
        while data := source.recv(65536):
            sink.sendall(data)
        sink.shutdown(socket.SHUT_WR)
    except OSError:
        pass


class Tunnel(socketserver.StreamRequestHandler):
    """The proxy that Chrome sends everything through.

    It looks a name up, checks the addresses and connects to one of those. So neither a redirect nor a
    name that changes its answer leads to a private network.
    """
    rbufsize = 0  # What follows the request belongs to TLS.

    def handle(self):
        try:
            method, target, _ = self.rfile.readline(4096).decode("ascii").split()
            while self.rfile.readline(4096).strip():
                pass
            address = urlsplit("//" + target)
            server = connect(address.hostname) if method == "CONNECT" and address.port == 443 else None
            if server is None:
                self.wfile.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                return
            with server:
                server.settimeout(None)
                self.wfile.write(b"HTTP/1.1 200 Connected\r\n\r\n")
                threading.Thread(target=pump, args=(self.connection, server), daemon=True).start()
                pump(server, self.connection)
        except (OSError, ValueError):
            pass


class Proxy(socketserver.ThreadingTCPServer):
    daemon_threads = True


# Nothing here clicks a check or submits a form. In a window, the visitor can do that and end up at the
# item. The status is the one of the document that is shown now. After `patience` milliseconds, an image
# that never arrives no longer holds up the page.
READY = r"""
({item, patience}) => (document.readyState === 'complete'
        || document.readyState === 'interactive' && performance.now() > patience)
    && !document.querySelector('#challenge-form, form[action*="validateCaptcha"]')
    && performance.getEntriesByType('navigation')[0].responseStatus < 400
    && location.pathname.toUpperCase().includes(item)
"""

# Shops load parts of a page only when they come into view. This goes down until the end stays the end and
# nothing more arrives, or for `most` milliseconds, since a feed may never end. What a page draws only
# around the visible part is back once it is at the top again.
SCROLL = r"""
async most => {
  const pause = () => new Promise(done => setTimeout(done, 200))
  const until = performance.now() + most
  const root = document.scrollingElement ?? document.documentElement
  let still = 0, size = 0
  while (still < 4 && performance.now() < until) {
    scrollBy({top: innerHeight, behavior: 'instant'})
    await pause()
    const now = document.getElementsByTagName('*').length
    still = now === size && root.scrollTop + innerHeight >= root.scrollHeight - 1 ? still + 1 : 0
    size = now
  }
  scrollTo({top: 0, behavior: 'instant'})
  await pause()
  return true
}
"""

# The HTML of the page. Vein does not read style sheets, so what `display: none` keeps off the screen gets an
# attribute that tells it, for as long as this takes. Messages, templates and menus go that way. A closed
# section goes without: it has a table, two headings or a control that opens it.
CAPTURE = r"""
() => {
  const MARK = 'data-vein-off-screen'
  const DATA = 'script, style, noscript, template, meta, link, input, area'
  const ASIDE = 'dialog, [role=dialog], [role=alertdialog], [role=alert], nav, [role=navigation], [role=menu]'
  const isOff = el => getComputedStyle(el).display === 'none'
  const found = []
  try {
    const closed = [...document.querySelectorAll('[aria-expanded=false][aria-controls]')].flatMap(button =>
      button.getAttribute('aria-controls').split(/\s+/).map(id => ({button, panel: document.getElementById(id)})))
    // What hides can also be a box around the panel, or one in a panel that is on the screen itself.
    const opens = (el, {button, panel}) => panel && !el.contains(button)
      && (el.contains(panel) || panel.contains(el) && !isOff(panel))
    const isSection = el => !el.closest(ASIDE) && (el.matches('[role=tabpanel]') || closed.some(pair => opens(el, pair))
      || el.querySelectorAll('h1, h2, h3, h4, h5, h6').length > 1
      || [...el.querySelectorAll('td, th')].some(cell => cell.textContent.trim()))
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, el => {
      if (el.matches(DATA)) return NodeFilter.FILTER_REJECT
      if (!isOff(el) || isSection(el)) return NodeFilter.FILTER_ACCEPT
      found.push(el)
      return NodeFilter.FILTER_REJECT
    })
    while (walk.nextNode());
    for (const el of found) el.setAttribute(MARK, '')
  } catch {}  // A page can break any of this. Then it comes as it is.
  const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : ''
  const html = doctype + document.documentElement.outerHTML
  for (const el of found) el.removeAttribute(MARK)
  return html
}
"""


def render(url, seconds, visible):
    deadline = monotonic() + seconds

    def left():
        return max(1, int((deadline - monotonic()) * 1000))

    parsed = urlsplit(url)
    if (parsed.scheme != "https" or parsed.username is not None or parsed.port not in (None, 443)
            or not public_addresses(parsed.hostname)):
        raise RuntimeError("Chrome needs a public HTTPS link without credentials.")
    if visible and not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        raise RuntimeError("--show-browser needs a desktop display.")
    try:
        from playwright.sync_api import Error, TimeoutError, sync_playwright
    except ImportError:
        raise RuntimeError("Install Playwright for Python or pass --no-browser.")
    match = re.search(r"/(?:dp|gp/product)/([a-zA-Z0-9]{10})(?:/|$)", parsed.path)
    item = match[1].upper() if match and visible else ""
    proxy = Proxy(("127.0.0.1", 0), Tunnel)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                channel="chrome", headless=not visible, chromium_sandbox=True, timeout=left(),
                args=["--webrtc-ip-handling-policy=disable_non_proxied_udp"],  # Calls would go around the proxy.
                proxy={"server": f"http://127.0.0.1:{proxy.server_address[1]}"})
            try:
                page = browser.new_context(service_workers="block", accept_downloads=False).new_page()
                if visible and sys.stderr.isatty():
                    print("Complete any verification in the browser window.", file=sys.stderr)
                response = page.goto(url, wait_until="domcontentloaded", timeout=left())
                if response and response.status >= 400 and not visible:
                    raise RuntimeError(f"The server answered {response.status}.")
                page.wait_for_function(READY, arg={"item": item, "patience": min(5, seconds / 2) * 1000}, polling=200, timeout=left())
                born = page.evaluate("performance.timeOrigin")
                address, html = page.url, page.evaluate(CAPTURE)
                # A page can reload or lead elsewhere meanwhile. Then the one from before is the one to print.
                try:
                    most = min(10_000, left() // 2)
                    page.wait_for_function(SCROLL, arg=most, timeout=min(most + 1000, left()))
                    scrolled = page.evaluate(CAPTURE)
                    if page.evaluate("performance.timeOrigin") == born:
                        html = scrolled
                except Error:
                    pass
                html = html.encode("utf-8")
                if len(html) > 32 * 1024 * 1024:
                    raise RuntimeError("Rendered HTML exceeds 32 MiB.")
                return address, html
            finally:
                browser.close()
    except TimeoutError:
        hint = "" if visible else " If verification is needed, try --show-browser."
        raise RuntimeError("The page timed out." + hint) from None
    except Error:
        raise RuntimeError("Could not open this page in Chrome. Check Chrome or pass --no-browser.") from None


if __name__ == "__main__":
    try:
        address, html = render(sys.argv[1], int(sys.argv[2]), "--show-browser" in sys.argv)
        sys.stdout.buffer.write(address.encode("utf-8") + b"\n")
        sys.stdout.buffer.write(html)
    except (RuntimeError, ValueError, OSError) as error:
        print(f"vein: {error}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
