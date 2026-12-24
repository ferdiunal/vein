# h2

HTTP/2 framing, header compression and flow control, without sockets: `H2Conn` takes the bytes that
arrived, returns events, and appends what to send.

The files `conn`, `fields`, `hpack`, `recv` and `send` and their tests come from the `http` package of
[Blood](https://github.com/anomalyco/blood) at v0.0.22 (commit `0d07ddcf8972`), MIT-licensed, see
`LICENSE`. The rest of that package stays out: it brings servers, its own TLS and wide permissions.

Changed here:

- `compat.blood` holds the few helpers that the files shared with the HTTP/1.1 half.
- A request path may hold everything a parsed URL can, such as `|` and `%zz`. Browsers send those.
- `H2Config.loose_answers` reads answers as browsers do: headers of HTTP/1.1, blanks around a value, a
  `content-length` that is wrong, a body that a 204 cannot have, and up to 100 hints do not cost the page. It is off by default.
- The ids of 512 closed streams are remembered, not 128, because a page can give up many requests at once.
- Credit that a peer gives back for bytes that went out does not count towards the limit on idle frames.
- `H2Message.request` is gone. A browser builds its fields itself, in its own order.

To update, copy the same files from a newer release and make the same changes.
