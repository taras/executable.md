/**
 * The record `deno task deps` leaves behind, and what makes it current.
 *
 * This module imports nothing. `scripts/preflight.ts` reads it on a cold cache,
 * where any third-party specifier would fail to resolve before a line of it
 * ran, and a relative source file is the only kind of import that costs nothing
 * there.
 *
 * The record is a copy of each input, compared byte for byte, rather than a
 * digest of it. Four properties, all of which the comparison needs:
 *
 * - **byte-exact** — no digest, so no question of what two inputs could share;
 * - **synchronous** — a plain `readTextFileSync` and a string comparison;
 * - **dependency-free** — nothing to import beyond this file, which is what
 *   lets the preflight run before anything is cached;
 * - **cold-cache safe** — the record lives in `node_modules/`, so its absence
 *   is itself the "not prepared" answer.
 *
 * It is content-based, so a checkout or a branch switch that restores the same
 * bytes does not read as a change. Only small source inputs are copied; the generated Claude payload is checked
 * separately against the recipe's module hash.
 */

/** Where preparation records what it prepared from. Inside `node_modules/`, which is untracked. */
export const PREPARED_MARKER = "node_modules/.xmd-prepared";

/** Where a separate Bun checkout records its prepared state. Inside `node_modules/`, untracked. */
export const BUN_PREPARED_MARKER = "node_modules/.xmd-bun-prepared.json";

export const MARKDOWN_BOUNDARY_SOURCE = "packages/core/vendor/markdown-boundary/";
export const MARKDOWN_BOUNDARY_OUTPUT = "packages/core/generated/markdown-boundary.ts";
export const CLAUDE_SNAPSHOT_OUTPUT = "packages/acp/generated/claude-snapshot.ts";
export const TTY_GENERATED_OUTPUT = "packages/cli/generated/tty";
export const WEB_CLIENT_OUTPUT = "packages/web/generated/client-bundle.ts";
export const WEB_BUN_RECEIPT = "packages/web/generated/.bun-client.json";

/** The files whose contents decide whether a preparation is still current. */
export const PREPARED_INPUTS = [
  "deno.lock",
  "package.json",
  "scripts/lib/prepare-markdown-boundary.ts",
  ...[
    "recipe.json",
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "src/lib.rs",
    "src/indent.rs",
  ].map((path) => MARKDOWN_BOUNDARY_SOURCE + path),
  "packages/acp/vendor/adapters/claude/recipe.json",
  "packages/acp/vendor/adapters/claude/adapter.patch",
  "packages/acp/vendor/adapters/claude/sdk-transform.mjs",
  "packages/acp/vendor/adapters/claude/SDK-NOTICE.md",
  "scripts/lib/prepare-claude.ts",
  "scripts/lib/claude-recipe.ts",
  "scripts/lib/claude-snapshot-module.ts",
  "packages/acp/src/adapter-snapshot-type.ts",
  "packages/cli/vendor/tty/recipe.json",
  "packages/cli/vendor/tty/clay-text-cache.patch",
  "packages/cli/vendor/tty/NOTICE.txt",
  "scripts/lib/prepare-tty.ts",
  "scripts/lib/tty-recipe.ts",
  "packages/cli/vendor/ghostty-vt/recipe.json",
  "scripts/lib/ghostty-vt-recipe.ts",
  "scripts/lib/prepare-ghostty-vt.ts",
];

/** Where the copy of `input` lives inside the marker directory. */
export function recordedCopy(input: string): string {
  return `${PREPARED_MARKER}/${input.replaceAll("/", "__")}`;
}
