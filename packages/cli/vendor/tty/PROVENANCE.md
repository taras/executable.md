# Provenance of the terminal runtime's Bun producer

`recipe.json` pins the terminal engine and everything it is built from.
[Release process §12](../../../../specs/release-process-spec.md#12-prepared-terminal-runtime-executablemdcli)
owns how it is prepared. This file covers the two inputs only Bun's producer,
`scripts/prepare-tty-bun.ts`, uses: `encoder/` and `host.mjs`. Neither is
distributed, and nor is anything built from them.

## Why an encoder is built

Upstream's generator, `tasks/bundle-wasm.ts`, compresses the engine with
`node:zlib` and runs in Deno. The recipe pins its output, which holds the Brotli
stream one particular encoder produces. Bun's `node:zlib` has a different encoder:
its stream decodes to the same engine and is not the same bytes.

Deno's `node:zlib` uses the Rust crate `brotli` 6.0.0. The path from its
`brotliCompressSync` to `BrotliEncoder` is in `ext/node/polyfills/zlib.js` and
`ext/node/ops/zlib/mod.rs`, read at v2.9.7, commit
`0c071246a412575e07423263404a5d13e7ed6aa2`. Deno v2.9.5, commit
`17fadf33a8df3af9488b9f42efd1f2290d6dc7a3`, locks the same crate and checksum.

## `encoder/`

An unpublished crate original to this repository. `Cargo.lock` holds four archives
from crates.io:

| Crate | SHA-256 of the archive | License |
| --- | --- | --- |
| `brotli` 6.0.0 | `74f7971dbd9326d58187408ab83117d8ac1bb9c17b085fdacd1cf2f598719b6b` | BSD-3-Clause OR MIT |
| `brotli-decompressor` 4.0.1 | `9a45bd2e4095a8b518033b128020dd4a55aab1c0a381ba4404a472630f4bc362` | BSD-3-Clause/MIT |
| `alloc-no-stdlib` 2.0.4 | `cc7bb162ec39d46ab1ca8c77bf72e890535becd1751bb45f64c597edb4c8c6b3` | BSD-3-Clause |
| `alloc-stdlib` 0.2.2 | `94fb8275041c72129eb51b7d0322c29b8387a0386127718b096429201a5d6ece` | BSD-3-Clause |

`brotli` 6.0.0 records
[dropbox/rust-brotli](https://github.com/dropbox/rust-brotli) commit
`8e0b2a87608a6db12c5d66102ec77857a3c8a131`. Deno enables its `ffi-api` feature,
which adds C entry points and does not change the encoder; this crate calls the
Rust API and leaves it off.

The compiler is Rust 1.99.1: rustc `58cf8f9c35b355199727627d07ae34a4e2846d67`, cargo
`5f94df4789f005f9a352888e8355ffc645b7ed0e`, target `wasm32-unknown-unknown`. The
module it builds imports nothing, so no host's math library reaches the encoder.

The crate exports `log2f`. The encoder prices literals with `f32::log2`, and Rust's
implementation for WASM differs from the correctly rounded one by a unit in the last
place at thousands of integers, enough to choose other matches. Without the export
the crate still builds, and `wasm.ts` comes out as `ec1f0de4…` instead of the
recipe's `130d2161…`. Rust promises no precision for `log2`, so this is a measured
match for one input and not a general equivalence.

No crate source, compiler or built module is tracked, distributed or carried
between machines, so no notice for them is shipped. The other archives carry
their licenses. `alloc-stdlib` 0.2.2 has no license file; its repository is
[dropbox/rust-alloc-no-stdlib](https://github.com/dropbox/rust-alloc-no-stdlib), and
the terms are [BSD-3-Clause](https://opensource.org/license/bsd-3-clause).
Distributing any of them would need their copyright, conditions and disclaimers.

## `host.mjs`

Original to this repository. It provides what the generator uses from Deno: reading
`clayterm.wasm`, writing `wasm.ts`, and one `brotliCompressSync` call with quality 11,
window 24 and the input's length as its size hint. Anything else throws.

The generator's first line is pointed at it in a scratch copy, and no other byte of
the generator changes:

```ts
import { brotliCompressSync, constants } from "node:zlib";
import { brotliCompressSync, constants, Deno } from "./host.mjs";
```

## Changing any of this

A new Deno, engine, generator, Rust or `brotli` can each change the stream.

1. Prepare the runtime with `deno task setup` in one checkout.
2. In a separate checkout installed as release process §10 describes, run
   `bun --no-install scripts/prepare-tty-bun.ts` with none supplied, and compare the
   directory with the first one.
3. Run
   `bun --no-install scripts/tests/fixtures/tty-preparation-driver.ts --bun-controls <empty directory>`.
   It decodes the stream independently, holds `host.mjs` and a newly built encoder to
   that stream and to what the host must refuse, and repeats the build without `log2f`,
   which must still fail.
4. After a deliberate edit to a file here, or to the generator, update the digests in
   `scripts/prepare-tty-bun.ts`. A difference in the output is never repaired by
   recording the new output.
