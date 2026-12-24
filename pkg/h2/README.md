# h2

HTTP/2 framing, header compression and flow control, without sockets: `H2Conn` takes the bytes that
arrived, returns events, and appends what to send.

The files `conn`, `fields`, `hpack`, `recv` and `send` and their tests come from the `http` package of
[Blood](https://github.com/anomalyco/blood) at v0.0.22 (commit `0d07ddcf8972`), MIT-licensed, see
`LICENSE`. The rest of that package stays out: it brings servers, its own TLS and wide permissions.

Changed here:

- `compat.blood` holds the few helpers that the files shared with the HTTP/1.1 half.
- A request path may hold everything a parsed URL can, such as `|` and `%zz`. Browsers send those.
- An answer may have blanks around a header value, and a 204 may have a `Content-Length`. The RFC forbids
  both, but curl and Node take them.
- `H2Message.request` is gone. A browser builds its fields itself, in its own order.

To update, copy the same files from a newer release and make the same changes.
