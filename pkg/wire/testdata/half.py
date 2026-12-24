"""TEST ONLY. half.py CERTIFICATE. A TLS server that answers the first request, then sends the first bytes of
one more record that nobody asked for, and the rest of it once the second request is there."""
import os, socket, ssl, sys, threading, time
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(sys.argv[1])
def serve(c):
    i, o = ssl.MemoryBIO(), ssl.MemoryBIO()
    s = ctx.wrap_bio(i, o, server_side=True)
    def do(f):
        while True:
            try: r = f(); break
            except ssl.SSLWantReadError:
                if o.pending: c.sendall(o.read())
                d = c.recv(65536)
                if not d: raise OSError
                i.write(d)
        return r
    try:
        do(s.do_handshake)
        do(lambda: s.read(65536))
        s.write(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello"); c.sendall(o.read())
        s.write(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nforged"); rest = o.read()
        time.sleep(0.05); c.sendall(rest[:20])
        d = c.recv(65536)  # the second request, still encrypted
        if d: c.sendall(rest[20:])
        while c.recv(65536): pass
    except OSError: pass
    c.close()
def main():
    l = socket.create_server(("127.0.0.1", 0)); print(l.getsockname()[1], flush=True)
    while True: threading.Thread(target=serve, args=(l.accept()[0],), daemon=True).start()
threading.Thread(target=main, daemon=True).start()
sys.stdin.read(); os._exit(0)
