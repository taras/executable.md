import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import type { Operation } from "effection";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  GHOSTTY_VT_OUTPUT,
  GHOSTTY_VT_RECIPE,
  GHOSTTY_VT_SOURCE,
  ghosttyModule,
  parseGhosttyRecipe,
  verifyGhosttyModule,
} from "../lib/ghostty-vt-recipe.ts";
import type { GhosttyRecipe } from "../lib/ghostty-vt-recipe.ts";
import { GhosttyDownloads, prepareGhosttyVt } from "../lib/prepare-ghostty-vt.ts";
import { unpreparedGhosttyVt } from "../lib/preflight-deno.ts";
import { verifyGhosttyWithBun } from "../verify-ghostty-bun.ts";

const REPO = new URL("../../", import.meta.url);
/** Ghostty's release key, as https://lib.ghostty.org/vt/installing.html publishes it. */
const RELEASE_KEY = "RWQlAjJC23149WL2sEpT/l0QKy7hMIFhYdQOFy0Z7z7PbneUgvlsnYcV";

const sha256 = (bytes: Uint8Array | string): string =>
  createHash("sha256").update(bytes).digest("hex");

/** A Minisign prehashed signature and its trusted comment, verified with built-ins. */
function minisignVerifies(key: string, file: Uint8Array, signature: string): boolean {
  const publicKey = Buffer.from(key, "base64");
  const [, line = "", comment = "", global = ""] = signature.split("\n");
  const signed = Buffer.from(line, "base64");
  if (
    publicKey.subarray(0, 2).toString() !== "Ed" ||
    signed.subarray(0, 2).toString() !== "ED" ||
    !signed.subarray(2, 10).equals(publicKey.subarray(2, 10))
  ) {
    return false;
  }
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    publicKey.subarray(10),
  ]);
  const pk = createPublicKey({ key: spki, format: "der", type: "spki" });
  const digest = createHash("blake2b512").update(file).digest();
  const trusted = Buffer.from(comment.replace(/^trusted comment: /, ""));
  return (
    verify(null, digest, pk, signed.subarray(10)) &&
    verify(null, Buffer.concat([signed.subarray(10), trusted]), pk, Buffer.from(global, "base64"))
  );
}

function* repoRecipe(): Operation<GhosttyRecipe> {
  return parseGhosttyRecipe(yield* until(readFile(new URL(GHOSTTY_VT_RECIPE, REPO), "utf8")));
}

/** A checkout holding a recipe for `wasm`, and nothing else. */
function* checkout(wasm: Uint8Array, edit = (recipe: GhosttyRecipe) => recipe): Operation<URL> {
  // A space, so a URL path read as a file path names a different directory.
  const base = yield* useTempDirectory("xmd ghostty prep-");
  const root = pathToFileURL(`${base}/`);
  const recipe = edit({
    ...(yield* repoRecipe()),
    bytes: wasm.length,
    wasmSha256: sha256(wasm),
    moduleSha256: sha256(ghosttyModule(wasm)),
  });
  yield* until(mkdir(join(base, GHOSTTY_VT_SOURCE), { recursive: true }));
  yield* until(writeFile(join(base, GHOSTTY_VT_RECIPE), JSON.stringify(recipe, null, 2) + "\n"));
  return root;
}

function* serving(bytes: Uint8Array, urls: string[] = []): Operation<void> {
  yield* GhosttyDownloads.set(function* (url) {
    urls.push(url);
    return bytes;
  });
}

const SYNTHETIC = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

describe("the pinned Ghostty module", () => {
  it("is named by the signed upstream checksum manifest", function* () {
    const recipe = yield* repoRecipe();
    const manifest = yield* until(readFile(new URL(GHOSTTY_VT_SOURCE + "SHA256SUMS", REPO)));
    const signature = yield* until(
      readFile(new URL(GHOSTTY_VT_SOURCE + "SHA256SUMS.minisig", REPO), "utf8"),
    );
    expect(minisignVerifies(RELEASE_KEY, manifest, signature)).toBe(true);
    const altered = Buffer.from(manifest);
    altered[0] = altered[0]! ^ 1;
    expect(minisignVerifies(RELEASE_KEY, altered, signature)).toBe(false);

    const name = recipe.url.split("/").at(-1);
    expect(name).toBe(`ghostty-vt-${recipe.version}-small.wasm`);
    expect(recipe.url).toBe(
      `https://release.files.ghostty.org/libghostty-vt/${recipe.version}/${name}`,
    );
    const lines = manifest.toString("utf8").trimEnd().split("\n");
    expect(lines).toContain(`${recipe.wasmSha256}  ${name}`);
  });

  it("refuses a recipe with a missing, invalid or extra field", function* () {
    const text = yield* until(readFile(new URL(GHOSTTY_VT_RECIPE, REPO), "utf8"));
    const recipe = JSON.parse(text);
    expect(parseGhosttyRecipe(text)).toEqual(recipe);
    for (const damaged of [
      { ...recipe, extra: true },
      { ...recipe, bytes: "875305" },
      { ...recipe, url: "https://example.com/ghostty.wasm" },
      { ...recipe, wasmSha256: "00" },
      Object.fromEntries(Object.entries(recipe).filter(([key]) => key !== "moduleSha256")),
    ]) {
      expect(() => parseGhosttyRecipe(JSON.stringify(damaged))).toThrow(GHOSTTY_VT_RECIPE);
    }
  });
});

describe("preparing the Ghostty module", () => {
  it("downloads the pinned URL once and publishes the generated declaration", function* () {
    const root = yield* checkout(SYNTHETIC);
    const urls: string[] = [];
    yield* serving(SYNTHETIC, urls);
    yield* prepareGhosttyVt(root);
    const recipe = parseGhosttyRecipe(
      yield* until(readFile(new URL(GHOSTTY_VT_RECIPE, root), "utf8")),
    );
    expect(urls).toEqual([recipe.url]);
    const module = yield* until(readFile(new URL(GHOSTTY_VT_OUTPUT, root)));
    expect(module.toString("utf8")).toBe(
      `export const ghosttyVtBase64: string = "${Buffer.from(SYNTHETIC).toString("base64")}";\n`,
    );
    expect([...verifyGhosttyModule(GHOSTTY_VT_OUTPUT, module, recipe)]).toEqual([...SYNTHETIC]);
    expect(unpreparedGhosttyVt(root)).toBeUndefined();
  });

  it("leaves the previous module when the download differs from the pin", function* () {
    const prior = "previous complete module\n";
    for (const served of [
      new Uint8Array([...SYNTHETIC.subarray(0, 7), 1]),
      new Uint8Array([...SYNTHETIC, 0]),
    ]) {
      const root = yield* checkout(SYNTHETIC);
      const output = new URL(GHOSTTY_VT_OUTPUT, root);
      yield* until(mkdir(dirname(fileURLToPath(output)), { recursive: true }));
      yield* until(writeFile(output, prior));
      yield* serving(served);
      let failure: unknown;
      try {
        yield* prepareGhosttyVt(root);
      } catch (error) {
        failure = error;
      }
      expect(String(failure)).toMatch(/expected (SHA-256|8 bytes)/);
      expect(yield* until(readFile(output, "utf8"))).toBe(prior);
      expect(yield* until(readdir(new URL("./", output)))).toEqual(["ghostty-vt.ts"]);
    }
  });

  it("refuses a recipe whose module digest is not the declaration's", function* () {
    const root = yield* checkout(SYNTHETIC, (recipe) => ({
      ...recipe,
      moduleSha256: "0".repeat(64),
    }));
    yield* serving(SYNTHETIC);
    let failure: unknown;
    try {
      yield* prepareGhosttyVt(root);
    } catch (error) {
      failure = error;
    }
    expect(String(failure)).toContain("Ghostty module: expected SHA-256");
    expect(unpreparedGhosttyVt(root)).toContain("is missing");
  });

  it("is refused by the preflight when missing or altered", function* () {
    const root = yield* checkout(SYNTHETIC);
    expect(unpreparedGhosttyVt(root)).toBe(`${GHOSTTY_VT_OUTPUT} is missing`);
    yield* serving(SYNTHETIC);
    yield* prepareGhosttyVt(root);
    expect(unpreparedGhosttyVt(root)).toBeUndefined();
    yield* until(writeFile(new URL(GHOSTTY_VT_OUTPUT, root), ghosttyModule(new Uint8Array([1]))));
    expect(unpreparedGhosttyVt(root)).toBe(
      `${GHOSTTY_VT_OUTPUT} does not match the prepared recipe`,
    );
  });

  it("is the module this checkout prepared", function* () {
    const recipe = yield* repoRecipe();
    const module = yield* until(readFile(new URL(GHOSTTY_VT_OUTPUT, REPO)));
    const wasm = verifyGhosttyModule(GHOSTTY_VT_OUTPUT, module, recipe);
    expect(WebAssembly.validate(wasm)).toBe(true);
    expect(unpreparedGhosttyVt(REPO)).toBeUndefined();
  });
});

describe("verifying the Ghostty module with Bun", () => {
  it("refuses pinned bytes that are not the generated declaration", function* () {
    const altered = `${ghosttyModule(SYNTHETIC)}export {};\n`;
    const root = yield* checkout(SYNTHETIC, (recipe) => ({
      ...recipe,
      moduleSha256: sha256(altered),
    }));
    const output = new URL(GHOSTTY_VT_OUTPUT, root);
    yield* until(mkdir(dirname(fileURLToPath(output)), { recursive: true }));
    yield* until(writeFile(output, altered));
    expect(() => verifyGhosttyWithBun(root, [], "1.5.0")).toThrow(
      "is not the generated declaration",
    );
  });

  it("holds the delivered module to the recipe and refuses anything else", function* () {
    const root = yield* checkout(SYNTHETIC);
    expect(() => verifyGhosttyWithBun(root, [], "1.5.0")).toThrow("is absent");
    yield* serving(SYNTHETIC);
    yield* prepareGhosttyVt(root);
    const report = verifyGhosttyWithBun(root, [], "1.5.0");
    expect(report).toContain(`WASM:   8 bytes, SHA-256 ${sha256(SYNTHETIC)}`);
    expect(report).toContain(`verified ${GHOSTTY_VT_OUTPUT}`);
    expect(() => verifyGhosttyWithBun(root, ["--compare"], "1.5.0")).toThrow("usage");
    expect(() => verifyGhosttyWithBun(root, [], "1.3.14")).toThrow("Bun 1.5.0");
    expect(() => verifyGhosttyWithBun(root, [], undefined)).toThrow("another runtime");
    yield* until(writeFile(new URL(GHOSTTY_VT_OUTPUT, root), "altered"));
    expect(() => verifyGhosttyWithBun(root, [], "1.5.0")).toThrow("expected SHA-256");
    yield* until(writeFile(new URL(GHOSTTY_VT_RECIPE, root), "{}"));
    expect(() => verifyGhosttyWithBun(root, [], "1.5.0")).toThrow(GHOSTTY_VT_RECIPE);
  });
});
