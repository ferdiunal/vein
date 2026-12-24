"""TEST ONLY. h2srv.py CERTIFICATE MODE N. A small HTTP/2 server on loopback that misbehaves in one way.

closer N  answers N requests on a connection, then closes it without a GOAWAY
hole N    the first connection answers N requests and then says nothing any more, and later ones work
half N    like hole, but it still sends one half of an answer before it falls silent
"""
import os, socket, ssl, sys, threading, struct
cert, mode, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
def frame(kind, flags, sid, p=b""): return struct.pack(">I", len(p))[1:] + bytes([kind, flags]) + struct.pack(">I", sid) + p
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(cert); ctx.set_alpn_protocols(["h2"])
count = 0
def serve(c, number):
    try:
        c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        s = ctx.wrap_socket(c, server_side=True)
        f = s.makefile("rb")
        f.read(24); s.sendall(frame(4, 0, 0))
        done = 0
        while True:
            h = f.read(9)
            if len(h) < 9: return
            size = int.from_bytes(h[:3], "big"); f.read(size)
            if mode != "closer" and number == 1 and done >= n:
                if mode == "half" and done == n and h[3] == 1:
                    s.sendall(frame(1, 4, int.from_bytes(h[5:9], "big"), b"\x88") + frame(0, 0, int.from_bytes(h[5:9], "big"), b"half")); done += 1
                continue
            if h[3] == 4 and not h[4] & 1: s.sendall(frame(4, 1, 0))
            if h[3] == 1:
                sid = int.from_bytes(h[5:9], "big"); body = str(number).encode()
                s.sendall(frame(1, 4, sid, b"\x88") + frame(0, 1, sid, body)); done += 1
                if mode == "closer" and done == n: return
    except (OSError, ValueError): pass
    finally:
        try: c.close()
        except OSError: pass
        try: s.close()
        except Exception: pass
l = socket.create_server(("127.0.0.1", 0), backlog=512)
def main():
    global count
    while True:
        c, _ = l.accept(); count += 1
        threading.Thread(target=serve, args=(c, count), daemon=True).start()
threading.Thread(target=main, daemon=True).start()
print(l.getsockname()[1], os.getpid(), flush=True); sys.stdin.read(); os._exit(0)
