"""TEST ONLY. oldtls.py CERTIFICATE. A TLS 1.2 server that knows nothing of secure renegotiation (RFC 5746),
as many old servers and appliances. It prints its port and ends when its input closes."""
import ctypes as C, os, socket, sys, threading
g = C.CDLL("libgnutls.so.30"); g.gnutls_record_send.restype = g.gnutls_record_recv.restype = C.c_ssize_t
g.gnutls_strerror.restype = C.c_char_p
def start(cert, answer):
    cred = C.c_void_p(); g.gnutls_certificate_allocate_credentials(C.byref(cred))
    r = g.gnutls_certificate_set_x509_key_file2(cred, cert.encode(), cert.encode(), 1, None, 0); assert r == 0, g.gnutls_strerror(r)
    l = socket.create_server(("127.0.0.1", 0))
    def one(c):
        s = C.c_void_p(); g.gnutls_init(C.byref(s), 1)
        r = g.gnutls_priority_set_direct(s, b"NORMAL:-VERS-ALL:+VERS-TLS1.2:%DISABLE_SAFE_RENEGOTIATION", None); assert r == 0, g.gnutls_strerror(r)
        g.gnutls_credentials_set(s, 1, cred); g.gnutls_transport_set_int2(s, c.fileno(), c.fileno())
        r = g.gnutls_handshake(s)
        print("handshake:", g.gnutls_strerror(r).decode(), file=sys.stderr)
        buf = C.create_string_buffer(65536)
        while r == 0 and g.gnutls_record_recv(s, buf, C.c_size_t(65536)) > 0:
            g.gnutls_record_send(s, answer, C.c_size_t(len(answer)))
        c.close()
    def go():
        while True: threading.Thread(target=one, args=(l.accept()[0],), daemon=True).start()
    threading.Thread(target=go, daemon=True).start()
    return l.getsockname()[1]
if __name__ == "__main__":
    print(start(sys.argv[1], b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello"), flush=True); sys.stdin.read(); os._exit(0)
