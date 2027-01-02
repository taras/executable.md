/**
 * The published Deno-built `xmd` the standalone Bun executable shares a machine
 * with, and the exact bytes of each target's asset.
 *
 * People keep this executable after a Bun-built one is installed beside it, so
 * it stays at a release Deno compiled while later releases move on. The digests
 * are stated here because a checksum downloaded with an asset vouches only for
 * the download.
 */

import type { Operation } from "effection";

import { RELEASE_TARGETS, releaseTargetFor } from "../../packages/cli/src/release-targets.ts";
import { downloadClaudeInput } from "./prepare-claude.ts";

export const DENO_BUILT_VERSION = "0.16.0";

export const DENO_BUILT_ASSETS: Readonly<
  Record<string, { readonly sha256: string; readonly bytes: number }>
> = {
  "aarch64-apple-darwin": {
    sha256: "debab1b86815a9ac27bb48e3ff252c2bb6bdf8470313abe62cecbdd05e0e0365",
    bytes: 164_818_226,
  },
  "x86_64-apple-darwin": {
    sha256: "782e013f96b40855efed8ba70a38ccc21972702bf234fe16e6fc9bc22acbcc42",
    bytes: 176_171_387,
  },
  "x86_64-unknown-linux-gnu": {
    sha256: "9d6342c5966b0098aa444ff2bffcd94f4efc62a78f6b6d6b828fdf80c82fa743",
    bytes: 208_649_048,
  },
  "aarch64-unknown-linux-gnu": {
    sha256: "29768e43b8fd99da42caa2282b7bdf9f6a5ff5ab048a0703be4cd89e7a2fa28c",
    bytes: 208_761_352,
  },
  "x86_64-pc-windows-msvc": {
    sha256: "1c2caa981a432e7b0c2bbc96052d68cb604a726fbb5c5fccaad8e4ab4af0ca96",
    bytes: 176_174_814,
  },
};

/** Download this machine's asset, refusing any bytes but the pinned ones. */
export function downloadDenoBuiltRelease(
  platform: string,
  architecture: string,
): Operation<Uint8Array> {
  const row = releaseTargetFor(platform, architecture);
  const pin = row === undefined ? undefined : DENO_BUILT_ASSETS[row.target];
  if (row === undefined || pin === undefined) {
    throw new Error(
      `v${DENO_BUILT_VERSION} pins no asset for ${platform}/${architecture}; it pins ` +
        RELEASE_TARGETS.map((one) => one.target).join(", "),
    );
  }
  return downloadClaudeInput({
    url: `https://github.com/taras/executable.md/releases/download/v${DENO_BUILT_VERSION}/${row.artifact}`,
    ...pin,
  });
}
