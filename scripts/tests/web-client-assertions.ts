/**
 * Reusable browser-asset assertions shared between the Deno builder suite
 * (`scripts/tests/build-web-client.test.ts`) and the native Bun Web client
 * group in `scripts/tests/bun-standalone.test.ts`.
 *
 * This module imports neither the Deno builder nor Bun-only host APIs so both
 * suites check the same security policy, classic-script form, stylesheet order,
 * decoded font bytes and generated-module contract.
 */

import { expect } from "@executablemd/test-support/expect";
import { readTextFile } from "@effectionx/fs";
import { until } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { Script } from "node:vm";

import { readAssets } from "../../packages/web/src/assets.ts";
import type { BrowserAssets } from "../../packages/web/src/assets.ts";
import { checkGenerated } from "../lib/consumer-cycle.ts";
import { FONT_FACES, fontFilePath } from "../lib/web-client-assets.ts";
import { generatedModule, incomplete } from "../lib/web-client-module.ts";

/**
 * Both the vendored stylesheet's banner and the override's provenance header
 * name a URL in a comment. A comment is not a reference, so the external-URL
 * assertion reads the CSS without them.
 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Verify the bundle carries no `new Function`, no `eval`, and no bare
 * `Function(` constructor call outside lodash-es's single short-circuited
 * `&&self,...||Function("return this")()` fallback.
 */
export function assertNoEvalPath(clientJs: string): void {
  expect(clientJs.includes("new Function")).toBe(false);
  expect(/\beval\s*\(/.test(clientJs)).toBe(false);
  expect(clientJs.includes(".eval(")).toBe(false);

  const functionCalls = [...clientJs.matchAll(/\bFunction\s*\(/g)];
  expect(functionCalls.length).toBeLessThanOrEqual(1);
  for (const match of functionCalls) {
    const index = match.index;
    const invocation = clientJs.slice(index, index + 28);
    expect(/^Function\(["']return this["']\)\(\)/.test(invocation)).toBe(true);
    const preceding = clientJs.slice(Math.max(0, index - 80), index);
    expect(/&&\s*self\b[^;{}]*\|\|\s*$/.test(preceding)).toBe(true);
  }
}

export function assertNoNonSelfAssets(clientJs: string): void {
  expect(clientJs.includes("importScripts")).toBe(false);
  expect(/src\s*=\s*["']https?:/.test(clientJs)).toBe(false);
  expect(/import\(["']https?:/.test(clientJs)).toBe(false);
  expect(/fetch\(["']https?:/.test(clientJs)).toBe(false);
  expect(clientJs.includes("document.write")).toBe(false);
}

export function assertFixedValidatorPath(clientJs: string): void {
  expect(clientJs).toContain('"validator.js"');
}

/**
 * Verify the bundle parses as a classic script without executing it and carries
 * no `export` keyword that would break classic `<script src="client.js">`.
 */
export function assertClassicScript(clientJs: string): void {
  expect(/\bexport\b/.test(clientJs)).toBe(false);
  expect(new Script(clientJs)).toBeInstanceOf(Script);
}

const EXPECTED_FONT_FACES = [
  "Montserrat 400",
  "Montserrat 500",
  "Montserrat 600",
  "Montserrat 700",
  "Space Mono 400",
  "Space Mono 700",
];

export function assertThemeAndFontRules(themeCss: string): void {
  expect(themeCss).toContain("tailwindcss");

  const faces = themeCss.match(/@font-face \{[^}]*\}/g) ?? [];
  expect(
    faces.map((face) => {
      const family = face.match(/font-family: "([^"]+)"/)?.[1];
      const weight = face.match(/font-weight: (\d+)/)?.[1];
      return `${family} ${weight}`;
    }),
  ).toEqual(EXPECTED_FONT_FACES);

  // Every reference, not just the ones inside a face: an external `url()` or
  // `@import` anywhere would be a request the fixed policy has no directive for.
  const stripped = stripComments(themeCss);
  expect(/@import\b/i.test(stripped)).toBe(false);
  const references = themeCss.match(/url\([^)]*\)/g) ?? [];
  expect(references).toHaveLength(6);
  expect(references.every((url) => url.startsWith("url(data:font/woff2;base64,"))).toBe(true);
  expect(/https?:\/\//.test(stripped)).toBe(false);
}

/**
 * Decode every embedded WOFF2 data URI in `themeCss` and compare its bytes
 * directly against the installed font binary under `nodeModules`.
 */
export function* assertDecodedFontsMatch(themeCss: string, nodeModules: URL): Operation<void> {
  const references = [...themeCss.matchAll(/url\(data:font\/woff2;base64,([^)]+)\)/g)];
  expect(references).toHaveLength(6);
  expect(FONT_FACES).toHaveLength(6);
  for (let i = 0; i < FONT_FACES.length; i++) {
    const face = FONT_FACES[i]!;
    const encoded = references[i]?.[1] ?? "";
    const decoded = Buffer.from(encoded, "base64");
    const expected = yield* until(readFile(new URL(fontFilePath(face), nodeModules)));
    expect(decoded.byteLength).toBeGreaterThan(0);
    expect(decoded.equals(expected)).toBe(true);
  }
}

/**
 * Verify `themeCss` preserves the exact three-part concatenation order:
 * `@rjsf/shadcn/dist/default.css` verbatim, then the `@font-face` rules, then
 * `packages/web/client/theme/mx-brutalist.css` verbatim.
 */
export function* assertCssExactOrder(
  themeCss: string,
  repoRoot: URL,
  nodeModules: URL,
): Operation<void> {
  const base = yield* readTextFile(new URL("@rjsf/shadcn/dist/default.css", nodeModules));
  const override = yield* readTextFile(
    new URL("packages/web/client/theme/mx-brutalist.css", repoRoot),
  );
  expect(themeCss.startsWith(`${base}\n@font-face {`)).toBe(true);
  expect(themeCss.endsWith(`\n${override}`)).toBe(true);
}

export function assertBrutalistPalette(themeCss: string): void {
  expect(themeCss).toContain("--background: oklch(0.9923 0.0104 91.4994)");
  expect(themeCss).toContain("color-scheme: light");
  expect(themeCss).toContain("--radius: 0px");
  expect(themeCss).toContain("--radius-xs: 0px");

  const dark = themeCss.match(/@media \(prefers-color-scheme: dark\) \{[\s\S]*$/)?.[0];
  expect(dark).toContain("color-scheme: dark");
  expect(dark).toContain("--background: oklch(0.1649 0.0308 162.2739)");
}

export function assertPageLayoutAndWidgets(themeCss: string): void {
  expect(themeCss).toContain("max-width: 720px");
  expect(themeCss).toContain('#status[data-outcome="accepted"]');
  expect(themeCss).toContain('#status[data-outcome="failed"]');
  expect(themeCss).toContain(".rjsf-field-required");
  expect(themeCss).toContain("box-shadow: 8px 8px 0 0 var(--foreground)");
}

/**
 * Verify a published module's source text and loaded exports satisfy the shared
 * contract: complete syntax, exactly four exports, valid UTF-8 counts,
 * `readAssets` compatibility and exact reserialization.
 */
export function assertExactModuleContract(
  source: string,
  loaded: unknown,
  label: string,
): BrowserAssets {
  expect(incomplete(source)).toBeUndefined();
  checkGenerated(loaded, label);
  if (typeof loaded !== "object" || loaded === null) {
    throw new Error(`${label} did not evaluate to an object`);
  }
  expect(Object.keys(loaded).sort()).toEqual([
    "clientJs",
    "clientJsBytes",
    "themeCss",
    "themeCssBytes",
  ]);
  const assets = readAssets(loaded);
  expect(generatedModule(assets.clientJs, assets.themeCss)).toBe(source);
  return assets;
}
