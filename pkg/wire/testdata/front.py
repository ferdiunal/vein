"""TEST ONLY. Puts TLS in front of a plain server of the tests.

front.py CERTIFICATE PORT MODE. It prints the port that it listens on, and ends when its input closes,
so it cannot outlive the test that started it.

Modes:
  relay     passes everything on, and ends a session properly
  abrupt    the same, but closes without ending the session
  h2        the same as relay, but it chooses HTTP/2 if the client offers it
  deaf      the same as h2, but once the server speaks it reads nothing more from the client
  chatty    the same as relay, after hundreds of messages that only concern the session
  describe  answers every request itself, with what it learned in the handshake
  slow      the same as describe, but each answer takes 200 ms
  old       speaks nothing newer than TLS 1.1
  member    wants a certificate from the client
  silent    accepts connections and never says a word
"""
import os
import select
import socket
import ssl
import sys
import threading
import time

certificate, port, mode = sys.argv[1], int(sys.argv[2]), sys.argv[3]


def context():
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.set_ciphers("DEFAULT:@SECLEVEL=0")
    ctx.load_cert_chain(certificate)
    ctx.set_alpn_protocols(["h2", "http/1.1"] if mode in ("h2", "deaf") else ["http/1.1"])
    ctx.sni_callback = lambda session, name, _: setattr(session, "asked_for", name)
    if mode == "chatty":
        ctx.num_tickets = 500
    if mode == "old":
        ctx.minimum_version = ssl.TLSVersion.TLSv1
        ctx.maximum_version = ssl.TLSVersion.TLSv1_1
    if mode == "member":
        ctx.verify_mode = ssl.CERT_REQUIRED
        ctx.load_verify_locations(certificate)
    return ctx


def relay(session, plain):
    heard = [session, plain]
    while True:
        ready = [session] if session in heard and session.pending() else select.select(heard, [], [])[0]
        if mode == "deaf" and plain in ready:
            heard = ready = [plain]
        for source, sink in ((session, plain), (plain, session)):
            if source in ready:
                data = source.recv(65536)
                if not data:
                    return
                sink.sendall(data)


def serve(ctx, conn):
    try:
        if mode == "silent":
            conn.recv(1 << 20)
            while conn.recv(1 << 20):
                pass
            return
        with ctx.wrap_socket(conn, server_side=True, suppress_ragged_eofs=True) as session:
            if mode in ("describe", "slow"):
                while session.recv(65536):
                    time.sleep(0.2 if mode == "slow" else 0)
                    name = getattr(session, "asked_for", None)
                    text = f"{session.version()} {name} {session.selected_alpn_protocol()}"
                    session.sendall(f"HTTP/1.1 200 OK\r\nContent-Length: {len(text)}\r\n\r\n{text}".encode())
                return
            with socket.create_connection(("127.0.0.1", port)) as plain:
                relay(session, plain)
            if mode != "abrupt":
                session.unwrap()
    except OSError:
        pass  # The client went away or refused us, which many tests want.
    finally:
        conn.close()


def main():
    ctx = context()
    listener = socket.create_server(("127.0.0.1", 0))
    if mode == "deaf":
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    print(listener.getsockname()[1], flush=True)
    while True:
        conn, _ = listener.accept()
        threading.Thread(target=serve, args=(ctx, conn), daemon=True).start()


threading.Thread(target=main, daemon=True).start()
sys.stdin.read()
os._exit(0)
