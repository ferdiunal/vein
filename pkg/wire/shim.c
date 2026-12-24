// Client TLS for Blood, over OpenSSL 3.
//
// Blood moves every byte: a session reads and writes memory, never a socket. That keeps deadlines and
// cancellation in one place, and lets one session run inside another, for a target behind an https proxy.
//
// The server's certificate and name are always checked. Nothing here can turn that off, and nothing here
// can act as a server.
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/ssl.h>
#include <openssl/x509v3.h>

#include <limits.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct session {
  SSL *ssl;
  BIO *in;   // from the server, owned by ssl
  BIO *out;  // to the server, owned by ssl
  char host[256];
  char error[512];
};

static struct session *session_of(uint64_t raw) { return (struct session *)(uintptr_t)raw; }
static SSL_CTX *context_of(uint64_t raw) { return (SSL_CTX *)(uintptr_t)raw; }

// A context that trusts nobody yet, or 0. OpenSSL's own certificate paths are not loaded: the variables
// SSL_CERT_FILE and SSL_CERT_DIR come with them, and those would replace the system's authorities instead
// of adding to them.
uint64_t vwire_tls_context_new(void) {
  ERR_clear_error();
  SSL_CTX *ctx = SSL_CTX_new(TLS_client_method());
  if (!ctx) return 0;
  // Level 2 refuses short keys and SHA-1. It is OpenSSL's default, but openssl.cnf can lower it, and it
  // can also allow what is cleared here.
  SSL_CTX_set_security_level(ctx, 2);
  SSL_CTX_clear_options(ctx, SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION);
  // Chrome and Firefox still connect to old TLS 1.2 servers that do not know RFC 5746. This side never
  // renegotiates, with any server.
  SSL_CTX_set_options(ctx, SSL_OP_NO_COMPRESSION | SSL_OP_NO_RENEGOTIATION | SSL_OP_LEGACY_SERVER_CONNECT);
  SSL_CTX_set_session_cache_mode(ctx, SSL_SESS_CACHE_OFF);
  // A certificate that the user trusts is trusted as it is, even if another authority signed it.
  X509_VERIFY_PARAM_set_flags(SSL_CTX_get0_param(ctx), X509_V_FLAG_PARTIAL_CHAIN);
  if (!SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION) || !SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION)) {
    SSL_CTX_free(ctx);
    return 0;
  }
  return (uint64_t)(uintptr_t)ctx;
}

void vwire_tls_context_free(uint64_t ctx) { SSL_CTX_free(context_of(ctx)); }

// Adds one certificate. OpenSSL reads its extensions on first use. That happens here, so that sessions on
// several threads find them ready.
static bool trust(X509_STORE *store, X509 *cert) {
  X509_check_purpose(cert, -1, 0);
  return X509_STORE_add_cert(store, cert);
}

// Trusts every certificate in `data`: a PEM bundle, or one certificate in DER. Returns how many, or -1
// when any part of it is not a certificate.
int32_t vwire_tls_context_trust(uint64_t ctx, const uint8_t *data, size_t len) {
  if (len == 0 || len > INT_MAX) return -1;
  ERR_clear_error();
  X509_STORE *store = SSL_CTX_get_cert_store(context_of(ctx));
  BIO *bio = BIO_new_mem_buf(data, (int)len);
  if (!bio) return -1;
  int32_t count = 0;
  X509 *cert;
  while (count >= 0 && (cert = PEM_read_bio_X509(bio, NULL, NULL, NULL))) {
    count = trust(store, cert) ? count + 1 : -1;
    X509_free(cert);
  }
  // Running out of certificates is how a bundle ends. Any other error means a broken one.
  if (count >= 0 && ERR_GET_REASON(ERR_peek_last_error()) != PEM_R_NO_START_LINE) count = -1;
  BIO_free(bio);
  if (count == 0) {
    const uint8_t *at = data;
    cert = d2i_X509(NULL, &at, (long)len);
    count = cert && at == data + len && trust(store, cert) ? 1 : -1;
    X509_free(cert);
  }
  ERR_clear_error();
  return count;
}

struct text {
  char *at;
  size_t room;
};

static void add(struct text *t, const char *s) {
  size_t n = strlen(s);
  if (n >= t->room) n = t->room - 1;
  memcpy(t->at, s, n);
  t->at += n;
  t->room -= n;
  *t->at = 0;
}

// Lists the names a certificate is for. They come from the server, so anything but plain text is masked.
static void add_names(struct text *t, X509 *cert) {
  GENERAL_NAMES *names = X509_get_ext_d2i(cert, NID_subject_alt_name, NULL, NULL);
  int shown = 0;
  for (int i = 0; names && i < sk_GENERAL_NAME_num(names) && shown < 4; i++) {
    const GENERAL_NAME *name = sk_GENERAL_NAME_value(names, i);
    char one[64] = "";
    if (name->type == GEN_DNS) {
      const unsigned char *raw = ASN1_STRING_get0_data(name->d.dNSName);
      int len = ASN1_STRING_length(name->d.dNSName);
      for (int k = 0; k < len && k < (int)sizeof one - 1; k++) {
        one[k] = raw[k] > 0x20 && raw[k] < 0x7f ? (char)raw[k] : '?';
        one[k + 1] = 0;
      }
    } else if (name->type == GEN_IPADD && ASN1_STRING_length(name->d.iPAddress) == 4) {
      const unsigned char *ip = ASN1_STRING_get0_data(name->d.iPAddress);
      snprintf(one, sizeof one, "%u.%u.%u.%u", ip[0], ip[1], ip[2], ip[3]);
    } else {
      continue;
    }
    add(t, shown++ ? ", " : "it is for ");
    add(t, one);
  }
  if (!shown) add(t, "it names no host");
  GENERAL_NAMES_free(names);
}

// Writes down why a certificate was refused. It cannot overrule that: the answer is OpenSSL's own.
static int on_verify(int ok, X509_STORE_CTX *store) {
  if (ok) return 1;
  SSL *ssl = X509_STORE_CTX_get_ex_data(store, SSL_get_ex_data_X509_STORE_CTX_idx());
  struct session *s = ssl ? SSL_get_app_data(ssl) : NULL;
  if (!s) return 0;
  int code = X509_STORE_CTX_get_error(store);
  X509 *cert = X509_STORE_CTX_get_current_cert(store);
  struct text t = {s->error, sizeof s->error};
  add(&t, "certificate refused: ");
  if ((code == X509_V_ERR_HOSTNAME_MISMATCH || code == X509_V_ERR_IP_ADDRESS_MISMATCH) && cert) {
    add(&t, "it is not valid for ");
    add(&t, s->host);
    add(&t, ", ");
    add_names(&t, cert);
  } else {
    add(&t, X509_verify_cert_error_string(code));
  }
  return 0;
}

// Keeps the reason of a failed call, unless `on_verify` has already written a better one.
static void note_error(struct session *s) {
  if (!s->error[0]) {
    unsigned long code = ERR_peek_error();
    const char *reason = ERR_reason_error_string(code);
    // OpenSSL takes the first bytes of plain text for a version it does not know.
    if (ERR_GET_REASON(code) == SSL_R_WRONG_VERSION_NUMBER) reason = "the server does not speak TLS";
    snprintf(s->error, sizeof s->error, "TLS failed: %s", reason ? reason : "the session broke");
  }
  ERR_clear_error();
}

// A session for `host`, a name or an address without brackets, or 0. The server has to prove that it is
// that host. `alpn` lists the protocols to offer, each behind a length byte. It may be empty.
uint64_t vwire_tls_new(uint64_t ctx, const uint8_t *host, size_t host_len, bool is_address, const uint8_t *alpn,
                       size_t alpn_len) {
  struct session *s = calloc(1, sizeof *s);
  if (!s) return 0;
  ERR_clear_error();
  s->in = BIO_new(BIO_s_mem());
  s->out = BIO_new(BIO_s_mem());
  s->ssl = SSL_new(context_of(ctx));
  bool ready = s->in && s->out && s->ssl && host_len > 0 && host_len < sizeof s->host && !memchr(host, 0, host_len) &&
               host[0] != '.';  // OpenSSL takes a dot in front for "any subdomain".
  if (!ready) {
    BIO_free(s->in);
    BIO_free(s->out);
  } else {
    memcpy(s->host, host, host_len);
    SSL_set_bio(s->ssl, s->in, s->out);
    SSL_set_app_data(s->ssl, s);
    SSL_set_connect_state(s->ssl);
    SSL_set_verify(s->ssl, SSL_VERIFY_PEER, on_verify);
    X509_VERIFY_PARAM *param = SSL_get0_param(s->ssl);
    // Browsers have long stopped reading the subject's common name.
    X509_VERIFY_PARAM_set_hostflags(param,
                                    X509_CHECK_FLAG_NEVER_CHECK_SUBJECT | X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
    ready = is_address ? X509_VERIFY_PARAM_set1_ip_asc(param, s->host)
                       : X509_VERIFY_PARAM_set1_host(param, s->host, host_len) &&
                             SSL_set_tlsext_host_name(s->ssl, s->host);
    if (alpn_len) ready = ready && SSL_set_alpn_protos(s->ssl, alpn, (unsigned)alpn_len) == 0;
  }
  if (!ready) {
    SSL_free(s->ssl);
    free(s);
    return 0;
  }
  return (uint64_t)(uintptr_t)s;
}

void vwire_tls_free(uint64_t raw) {
  struct session *s = session_of(raw);
  SSL_free(s->ssl);
  free(s);
}

// 1 when the handshake is complete, 0 when it needs more from the server, -1 when it failed.
int32_t vwire_tls_handshake(uint64_t raw) {
  struct session *s = session_of(raw);
  ERR_clear_error();
  int r = SSL_do_handshake(s->ssl);
  if (r == 1) return 1;
  if (SSL_get_error(s->ssl, r) == SSL_ERROR_WANT_READ) return 0;
  note_error(s);
  return -1;
}

// The protocol that the server chose from those offered. Returns its length, 0 when it chose none.
size_t vwire_tls_protocol(uint64_t raw, uint8_t *out, size_t room) {
  const unsigned char *name = NULL;
  unsigned len = 0;
  SSL_get0_alpn_selected(session_of(raw)->ssl, &name, &len);
  if (len > room) return 0;
  if (len) memcpy(out, name, len);
  return len;
}

// Hands over bytes that came from the server.
bool vwire_tls_feed(uint64_t raw, const uint8_t *data, size_t len) {
  size_t written = 0;
  return len == 0 || (BIO_write_ex(session_of(raw)->in, data, len, &written) && written == len);
}

// Moves bytes meant for the server into `out`. Returns how many, 0 when there are none.
size_t vwire_tls_drain(uint64_t raw, uint8_t *out, size_t room) {
  size_t got = 0;
  return room && BIO_read_ex(session_of(raw)->out, out, room, &got) ? got : 0;
}

// How many decrypted bytes went into `out`. 0 when the server ended the session, -1 when it takes more
// bytes from the server, -2 when the session is broken.
int64_t vwire_tls_read(uint64_t raw, uint8_t *out, size_t room) {
  struct session *s = session_of(raw);
  size_t got = 0;
  ERR_clear_error();
  if (SSL_read_ex(s->ssl, out, room, &got)) return (int64_t)got;
  switch (SSL_get_error(s->ssl, 0)) {
    case SSL_ERROR_ZERO_RETURN: return 0;
    case SSL_ERROR_WANT_READ: return -1;
    default: note_error(s); return -2;
  }
}

// Whether the session holds bytes from the server that it has not handed over, such as half a record.
bool vwire_tls_pending(uint64_t raw) {
  struct session *s = session_of(raw);
  return SSL_has_pending(s->ssl) || BIO_ctrl_pending(s->in) > 0;
}

// Encrypts all of `data`. The result waits for `vwire_tls_drain`.
bool vwire_tls_write(uint64_t raw, const uint8_t *data, size_t len) {
  struct session *s = session_of(raw);
  size_t written = 0;
  ERR_clear_error();
  if (len == 0 || (SSL_write_ex(s->ssl, data, len, &written) && written == len)) return true;
  note_error(s);
  return false;
}

// Tells the server that nothing more will come.
void vwire_tls_close(uint64_t raw) {
  struct session *s = session_of(raw);
  ERR_clear_error();
  if (SSL_is_init_finished(s->ssl)) SSL_shutdown(s->ssl);
  ERR_clear_error();
}

// Why the last call failed.
size_t vwire_tls_error(uint64_t raw, uint8_t *out, size_t room) {
  const char *text = session_of(raw)->error;
  size_t n = strlen(text);
  if (n > room) n = room;
  if (n) memcpy(out, text, n);
  return n;
}
