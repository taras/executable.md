/**
 * Build the standalone `xmd` that carries Bun, from the same packaged assets as
 * the Deno release build.
 *
 * Bun bundles every module into one, which gives each of them the entry's
 * `import.meta.url`. Packaged Markdown is located from its own module's URL, so
 * the six `components.md` files would share one address and no document would be
 * where its reader looks. The build therefore states each module's repository
 * path in place of the shared URL and embeds every asset at its repository path.
 */

import { readTextFile } from "@effectionx/fs";
import { until, useScope } from "effection";
import type { Operation } from "effection";
import { readdir, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { EMBEDDED_ASSETS } from "./compile.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * A module only this build sees, at the repository root.
 *
 * Every module's stated path resolves from the entry's URL. Bun 1.4 and later
 * put any entry at the bundle's root; Bun 1.3 puts it at its repository path, so
 * an entry named where it lives sends each lookup beneath `packages/cli/src/`.
 * Naming entries without their directory is no remedy: Bun names the assets by
 * the same template, and six of them are called `components.md`.
 */
const ENTRYPOINT = join(ROOT, "xmd.ts");

/** One module the bundler asks this build to read. */
interface Module {
  readonly path: string;
}

/** Every embedded file: a directory entry contributes everything beneath it. */
function* embeddedFiles(assets: readonly string[]): Operation<string[]> {
  const files: string[] = [];
  for (const asset of assets) {
    const path = join(ROOT, asset);
    if ((yield* until(stat(path))).isFile()) {
      files.push(path);
      continue;
    }
    for (const entry of yield* until(readdir(path, { recursive: true, withFileTypes: true }))) {
      if (entry.isFile()) {
        files.push(join(entry.parentPath, entry.name));
      }
    }
  }
  return files;
}

/**
 * One module's source with its own URL spelled as its repository path, or
 * nothing when it never asks for one.
 */
function* located(path: string): Operation<{ contents: string; loader: string } | undefined> {
  const source = yield* readTextFile(path);
  if (!source.includes("import.meta.url")) {
    return undefined;
  }
  const module = JSON.stringify(`./${relative(ROOT, path).split(sep).join("/")}`);
  return {
    contents: source.replaceAll("import.meta.url", `new URL(${module}, import.meta.url).href`),
    loader: path.endsWith("x") ? "tsx" : "ts",
  };
}

export interface BunCompileRequest {
  /** Where the executable is written, relative to the repository root. */
  readonly output: string;
  /** What it carries beside its module graph; every packaged asset by default. */
  readonly assets?: readonly string[];
}

/** Compile one standalone executable for this platform with the running Bun. */
export function* compileBun(request: BunCompileRequest): Operation<void> {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("build" in bun) ||
    typeof bun.build !== "function"
  ) {
    throw new Error("the standalone Bun build runs under Bun");
  }
  const scope = yield* useScope();
  const built: { success: boolean; logs: unknown[] } = yield* until(
    bun.build({
      entrypoints: [ENTRYPOINT, ...(yield* embeddedFiles(request.assets ?? EMBEDDED_ASSETS))],
      files: { [ENTRYPOINT]: 'import "./packages/cli/src/bun-compiled.ts";' },
      root: ROOT,
      naming: { entry: "[dir]/[name].[ext]", asset: "[dir]/[name].[ext]" },
      loader: { ".md": "file", ".txt": "file" },
      compile: {
        outfile: resolve(ROOT, request.output),
        // The directory a person runs `xmd` in configures their project, not
        // the program.
        autoloadDotenv: false,
        autoloadBunfig: false,
        // A selected Plugin's own packages resolve through their manifests.
        autoloadPackageJson: true,
      },
      plugins: [
        {
          name: "repository module locations",
          setup(build: {
            onLoad(
              match: { filter: RegExp },
              load: (module: Module) => Promise<{ contents: string; loader: string } | undefined>,
            ): void;
          }) {
            build.onLoad({ filter: /\.tsx?$/ }, async ({ path }) =>
              path.startsWith(join(ROOT, "packages") + sep) && !path.includes("node_modules")
                ? await scope.run(() => located(path))
                : undefined,
            );
          },
        },
      ],
    }),
  );
  if (!built.success) {
    throw new Error(["the standalone Bun build failed", ...built.logs.map(String)].join("\n"));
  }
}
