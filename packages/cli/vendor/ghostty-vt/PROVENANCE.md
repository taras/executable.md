# Ghostty terminal module provenance

Round Output draws a terminal passage through Ghostty's `libghostty-vt`. The
CLI embeds the official 1.1.0 size-optimized WebAssembly release,
`ghostty-vt-1.1.0-small.wasm`, unchanged. `recipe.json` pins its URL, length
and SHA-256, and the digest of the generated module `deno task deps` writes.

## Accepting the pin

`SHA256SUMS` and `SHA256SUMS.minisig` beside this file are the release's
checksum manifest and its Minisign signature, byte for byte as published at
`https://release.files.ghostty.org/libghostty-vt/1.1.0/`. Ghostty's
[installation guide](https://lib.ghostty.org/vt/installing.html) publishes the
release key:

```text
RWQlAjJC23149WL2sEpT/l0QKy7hMIFhYdQOFy0Z7z7PbneUgvlsnYcV
```

The pin was accepted after these checks:

1. `minisign -V -P <key> -m SHA256SUMS` verified the signature and its trusted
   comment (`timestamp:1796934206 file:SHA256SUMS hashed`, key ID
   `25023242db7d78f5`).
2. The manifest names `88a0576b…2101b` for `ghostty-vt-1.1.0-small.wasm`, the
   recipe's `wasmSha256`.
3. The downloaded module has that SHA-256 and 875,305 bytes.

`scripts/tests/ghostty-preparation.test.ts` repeats the first two checks
against these files, without network access.

## Changing the pin

A new version or artifact repeats every step: download the release's
`SHA256SUMS` and `SHA256SUMS.minisig`, verify them against the published key,
replace both files here, update `recipe.json` and this record, run
`deno task setup`, and collect fresh terminal behavior evidence for Round
Output.

The license is Ghostty's MIT license, shipped as
`packages/cli/ghostty-vt-NOTICE.txt`.
