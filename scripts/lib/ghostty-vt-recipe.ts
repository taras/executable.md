/**
 * The pinned Ghostty terminal module, and how a generated copy is held to it.
 *
 * This module imports only built-ins, so the Bun verification in a
 * `standalone-bun` row and the Deno preflight can both read it before any
 * third-party graph is resolved.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

export const GHOSTTY_VT_SOURCE = "packages/cli/vendor/ghostty-vt/";
export const GHOSTTY_VT_RECIPE = GHOSTTY_VT_SOURCE + "recipe.json";
export const GHOSTTY_VT_OUTPUT = "packages/cli/generated/ghostty-vt.ts";

export interface GhosttyRecipe {
  readonly version: string;
  readonly url: string;
  readonly bytes: number;
  readonly wasmSha256: string;
  readonly moduleSha256: string;
}

const DIGEST = /^[0-9a-f]{64}$/;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Parse the recipe's complete shape, refusing a missing, invalid or extra field. */
export function parseGhosttyRecipe(text: string): GhosttyRecipe {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${GHOSTTY_VT_RECIPE} is not JSON`, { cause: error });
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${GHOSTTY_VT_RECIPE} is not an object`);
  }
  const fields = Object.fromEntries(Object.entries(value));
  const keys = Object.keys(fields).toSorted().join(",");
  if (keys !== "bytes,moduleSha256,url,version,wasmSha256") {
    throw new Error(`${GHOSTTY_VT_RECIPE} has the fields ${keys}`);
  }
  const { version, url, bytes, wasmSha256, moduleSha256 } = fields;
  if (
    typeof version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    typeof url !== "string" ||
    !url.startsWith("https://release.files.ghostty.org/libghostty-vt/") ||
    typeof bytes !== "number" ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    typeof wasmSha256 !== "string" ||
    !DIGEST.test(wasmSha256) ||
    typeof moduleSha256 !== "string" ||
    !DIGEST.test(moduleSha256)
  ) {
    throw new Error(`${GHOSTTY_VT_RECIPE} is invalid`);
  }
  return { version, url, bytes, wasmSha256, moduleSha256 };
}

/** The generated declaration for these WASM bytes. */
export function ghosttyModule(wasm: Uint8Array): string {
  return `export const ghosttyVtBase64: string = "${Buffer.from(wasm).toString("base64")}";\n`;
}

/** Hold the downloaded bytes to the recipe's length and digest. */
export function verifyGhosttyWasm(name: string, wasm: Uint8Array, recipe: GhosttyRecipe): void {
  if (wasm.length !== recipe.bytes) {
    throw new Error(`${name}: expected ${recipe.bytes} bytes, actual ${wasm.length}`);
  }
  const actual = sha256(wasm);
  if (actual !== recipe.wasmSha256) {
    throw new Error(`${name}: expected SHA-256 ${recipe.wasmSha256}, actual ${actual}`);
  }
}

/**
 * Hold a generated module to the recipe and hand back the WASM it carries. The
 * bytes are compared and decoded, never evaluated.
 */
export function verifyGhosttyModule(
  name: string,
  bytes: Uint8Array,
  recipe: GhosttyRecipe,
): Uint8Array<ArrayBuffer> {
  const actual = sha256(bytes);
  if (actual !== recipe.moduleSha256) {
    throw new Error(`${name}: expected SHA-256 ${recipe.moduleSha256}, actual ${actual}`);
  }
  const [, encoded = ""] = /"([^"]*)"/.exec(Buffer.from(bytes).toString("latin1")) ?? [];
  const wasm = new Uint8Array(Buffer.from(encoded, "base64"));
  if (!Buffer.from(ghosttyModule(wasm)).equals(Buffer.from(bytes))) {
    throw new Error(`${name} is not the generated declaration`);
  }
  verifyGhosttyWasm(`${name} WASM`, wasm, recipe);
  return wasm;
}
