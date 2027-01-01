# vein_brotli

Pure-Blood RFC 7932 Brotli decoder with no capabilities and no FFI. The package is named `vein_brotli`, so
that a program can link it together with Blood's own `brotli`.

## Key exports

- `Error` (`Truncated`, `InvalidStream`, `OutputTooLarge`, `TrailingGarbage`), `DEFAULT_MAX_OUT` (`67_108_864`), and `Bits` (bit-stream reader) live in `brotli.blood`
- `decompress(input: [u8], max_out: u64) -> Vec<u8> fails { Error }` and `decompress_into(input: [u8], max_out: u64, mut out: Vec<u8>) -> u64 fails { Error }` live in `brotli/decode.blood` (alongside `fast`, `huffman`, `state`, and `tables` under `brotli/`)
- `Stream` in `brotli/stream.blood` decodes input as it comes: `Stream.new`, `feed`, `step`, `finish`, and `Progress` (`More`, `Hungry`, `Done`)

## Tests

```sh
blood check pkg/brotli/
blood test pkg/brotli/
```

## This copy

Blood's own `pkg/brotli` at v0.0.22 (commit `0d07ddcf8972`), MIT-licensed, see `LICENSE`. It adds
`Stream`, which decodes in steps of 64 KiB and a few milliseconds at the most. A caller can stop between two
steps, and a stream that is cut off yields what came before the cut. Its tests are in `prefix_tests.blood`.

What it needed elsewhere:

- `brotli/decode.blood`: `read_block_tables` and `chunk_state_new` are split off from the functions around
  them, and `decode_chunk` goes back to the start of a command that runs out of input (`block_marks`,
  `restore_blocks`, `ChunkExit.NeedInput`, `LITERAL_STEP`).
- `brotli/state.blood`: `Decoder.streams`, `Decoder.cut_run` with its two `errdefer` lines, and
  `read_metadata_length`.

Without `Decoder.streams`, decoding is unchanged.

To update, copy the package from a newer release and make the same changes, or drop this copy once
Blood's own package can decode a stream.
