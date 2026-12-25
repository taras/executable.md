/**
 * Shared stylesheet assembly, output path calculation, and staged publication
 * for the `@executablemd/web` browser client.
 *
 * Both the Deno builder (`scripts/build-web-client.ts`) and the native Bun
 * builder (`scripts/build-web-client-bun.ts`) supply their own bundled browser
 * JavaScript and the installed dependency directory to read from, then share
 * this module for CSS assembly, font embedding, serialization and atomic
 * publication. Nothing here detects which runtime or dependency store exists.
 *
 * The stylesheet is three parts joined in a fixed order with single LF
 * separators: the shadcn theme's compiled `default.css` verbatim, then the
 * `@font-face` rules this module generates separated by two LFs, then
 * `packages/web/client/theme/mx-brutalist.css` verbatim. The override wins
 * because the vendored palette blocks are unlayered and near the end of
 * `default.css`, so an unlayered `:root` after them wins on source order.
 *
 * Fonts are embedded rather than linked: their faces are read from pinned
 * `@fontsource` packages and inlined as `data:` URIs, so the page makes no
 * request off the machine. That is what `font-src data:` in the page's fixed
 * policy admits, and the only thing it admits.
 */

import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { readTextFile } from "@effectionx/fs";
import { Buffer } from "node:buffer";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { replaceThroughStaging } from "./staged-write.ts";
import { generatedModule } from "./web-client-module.ts";

export const CLIENT_ENTRY = "packages/web/client/main.tsx";
const OVERRIDE_CSS = "packages/web/client/theme/mx-brutalist.css";

/** Where a build writes when it is not told otherwise. Gitignored, never tracked. */
export const OUTPUT_MODULE = "packages/web/generated/client-bundle.ts";

const THEME_PACKAGE = "@rjsf/shadcn";
const THEME_VERSION = "6.7.1";
const THEME_CSS_SUBPATH = `${THEME_PACKAGE}/dist/default.css`;

const FONT_SCOPE = "@fontsource/";

/** The font packages a build reads bytes out of, pinned the way the theme is. */
const FONT_PACKAGES: Readonly<Record<string, string>> = {
  "@fontsource/montserrat": "5.3.0",
  "@fontsource/space-mono": "5.3.0",
};

export interface FontFace {
  readonly package: string;
  readonly family: string;
  readonly weight: number;
}

/**
 * The faces the compiled stylesheet can actually reach: 400 from preflight, 500
 * and 600 from `--font-weight-medium` and `--font-weight-semibold`, 700 from
 * `b,strong{font-weight:bolder}`. Space Mono publishes only 400 and 700. Lora
 * is named by `--font-serif` and read by no rule, so it ships no bytes.
 */
export const FONT_FACES: readonly FontFace[] = [
  { package: "@fontsource/montserrat", family: "Montserrat", weight: 400 },
  { package: "@fontsource/montserrat", family: "Montserrat", weight: 500 },
  { package: "@fontsource/montserrat", family: "Montserrat", weight: 600 },
  { package: "@fontsource/montserrat", family: "Montserrat", weight: 700 },
  { package: "@fontsource/space-mono", family: "Space Mono", weight: 400 },
  { package: "@fontsource/space-mono", family: "Space Mono", weight: 700 },
];

export interface ClientBuildResult {
  clientJs: string;
  themeCss: string;
  module: string;
}

/** Package-relative path of one font face's WOFF2 file under a `node_modules` directory. */
export function fontFilePath(face: FontFace): string {
  const slug = face.package.slice(FONT_SCOPE.length);
  return `${face.package}/files/${slug}-latin-${face.weight}-normal.woff2`;
}

function parseJsonObject(text: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} could not be parsed as JSON: ${why}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${label} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed));
}

/**
 * Guard the bytes about to be inlined the way the manifest check guards the
 * bundle: a resolved package that is not the pinned one would be embedded
 * silently, and the stylesheet has no version to check afterwards.
 */
export function* verifyInstalledPackage(
  nodeModules: URL,
  name: string,
  version: string,
): Operation<Record<string, unknown>> {
  const manifestUrl = new URL(`${name}/package.json`, nodeModules);
  const manifestPath = fileURLToPath(manifestUrl);
  const manifest = parseJsonObject(yield* readTextFile(manifestUrl), manifestPath);
  if (manifest.name !== name || manifest.version !== version) {
    throw new Error(
      `${manifestPath} resolved to ${String(manifest.name)}@${String(manifest.version)}, expected ` +
        `${name}@${version}`,
    );
  }
  return manifest;
}

function* readNonEmptyText(path: URL): Operation<string> {
  const text = yield* readTextFile(path);
  if (text.length === 0) {
    throw new Error(`${fileURLToPath(path)} is empty`);
  }
  return text;
}

/** `@effectionx/fs` reads text only, and a woff2 file is not text. */
function* fontFace(nodeModules: URL, face: FontFace): Operation<string> {
  const fontUrl = new URL(fontFilePath(face), nodeModules);
  const bytes = yield* until(readFile(fontUrl));
  if (bytes.byteLength === 0) {
    throw new Error(`${fileURLToPath(fontUrl)} is empty`);
  }
  const encoded = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  return [
    "@font-face {",
    `  font-family: "${face.family}";`,
    "  font-style: normal;",
    "  font-display: swap;",
    `  font-weight: ${face.weight};`,
    `  src: url(data:font/woff2;base64,${encoded}) format("woff2");`,
    "}",
  ].join("\n");
}

function* fontFaces(nodeModules: URL): Operation<string> {
  for (const [name, version] of Object.entries(FONT_PACKAGES)) {
    yield* verifyInstalledPackage(nodeModules, name, version);
  }
  const blocks: string[] = [];
  for (const face of FONT_FACES) {
    blocks.push(yield* fontFace(nodeModules, face));
  }
  return blocks.join("\n\n");
}

/**
 * Assemble the stylesheet and serialize both browser assets without writing
 * anything to disk. `nodeModules` must end with `/` and points at the installed
 * directory owning `@rjsf/shadcn` and the `@fontsource/*` packages.
 */
export function* assembleWebClient(
  repoRoot: URL,
  nodeModules: URL,
  clientJs: string,
): Operation<ClientBuildResult> {
  if (clientJs.length === 0) {
    throw new Error("assembled browser JavaScript is empty");
  }
  yield* verifyInstalledPackage(nodeModules, THEME_PACKAGE, THEME_VERSION);
  const themeCss = [
    yield* readNonEmptyText(new URL(THEME_CSS_SUBPATH, nodeModules)),
    yield* fontFaces(nodeModules),
    yield* readNonEmptyText(new URL(OVERRIDE_CSS, repoRoot)),
  ].join("\n");
  return { clientJs, themeCss, module: generatedModule(clientJs, themeCss) };
}

function settled(promise: Promise<unknown>): Operation<void> {
  return until(
    promise.then(
      () => {},
      () => {},
    ),
  );
}

/**
 * Create the output's parent directory and wait for the underlying filesystem
 * mutation to settle on halt, matching `staged-write.ts`.
 */
function ensureParentDirectory(output: URL): Operation<void> {
  return scoped(function* () {
    const parent = new URL(".", output);
    let pending: Promise<unknown> = Promise.resolve();
    yield* ensure(() => settled(pending));
    pending = mkdir(parent, { recursive: true });
    yield* until(pending);
  });
}

/**
 * Ensure the output directory exists and publish the serialized module
 * atomically through `replaceThroughStaging`.
 */
export function* publishWebClient(output: URL, contents: string): Operation<void> {
  yield* ensureParentDirectory(output);
  yield* replaceThroughStaging(output, contents);
}

/**
 * Where this invocation writes: `--out <path>`, relative to the working
 * directory, or the generated module the repository serves from.
 *
 * Every check in the battery reads the default path, so a test that needs the
 * script to write asks for a path of its own instead of taking a turn at that
 * one.
 */
export function outputModule(args: readonly string[], root: URL): URL {
  const flag = args.indexOf("--out");
  if (flag === -1) {
    return new URL(OUTPUT_MODULE, root);
  }
  const path = args[flag + 1];
  if (!path) {
    throw new Error("--out requires a path");
  }
  return pathToFileURL(resolve(path));
}
