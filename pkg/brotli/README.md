# brotli

Pure-Blood RFC 7932 Brotli decoder with no capabilities and no FFI.

## Key exports

- `Error` (`Truncated`, `InvalidStream`, `OutputTooLarge`, `TrailingGarbage`), `DEFAULT_MAX_OUT` (`67_108_864`), and `Bits` (bit-stream reader) live in `brotli.blood`
- `decompress(input: [u8], max_out: u64) -> Vec<u8> fails { Error }` and `decompress_into(input: [u8], max_out: u64, mut out: Vec<u8>) -> u64 fails { Error }` live in `brotli/decode.blood` (alongside `fast`, `huffman`, `state`, and `tables` under `brotli/`)

## Tests

```sh
blood check pkg/brotli/
blood test pkg/brotli/
```

## This copy

Blood's own `pkg/brotli` at v0.0.22 (commit `0d07ddcf8972`), MIT-licensed, see `LICENSE`. It adds
`decompress_prefix`, which returns what a cut-off stream held, and its tests in `prefix_tests.blood`.
The changes are in `brotli/decode.blood` and `brotli/state.blood`: `Decoder.keeps_prefix`,
`Decoder.cut_run`, two `errdefer` lines, and the tail of a stored block. Without `keeps_prefix`,
decoding is unchanged.

To update, copy the package from a newer release and make the same changes, or drop this copy once
Blood's own package can return partial output.

