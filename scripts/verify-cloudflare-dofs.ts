import { lstat, readdir, readTextFile } from "@effectionx/fs";
import { main, scoped, until } from "effection";
import { exec, useQuietProcessOutput } from "@executablemd/runtime";
import type { Operation } from "effection";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, posix, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { useTempDirectory } from "./lib/temp-directory.ts";
import { z } from "zod";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const bun = process.versions.bun !== undefined;
const snapshot = process.argv[2];
const root =
  snapshot === undefined
    ? join(repositoryRoot, "packages/workflow/vendor/cloudflare-computer-dofs")
    : resolve(snapshot);
const manifestPath = join(root, "MANIFEST.json");

const expectedRepository = "https://github.com/cloudflare/computer";
const expectedCommit = "63d363632e558f7e077794988d36ed75017c2a62";

const manifestSchema = z.object({
  format: z.literal(1),
  repository: z.literal(expectedRepository),
  commit: z.literal(expectedCommit),
  compiler: z.string().min(1),
  files: z.array(
    z.object({
      path: z.string().min(1),
      kind: z.enum(["license", "provenance", "upstream", "generated"]),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});

type Manifest = z.infer<typeof manifestSchema>;

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function* walk(directory: string): Operation<string[]> {
  const files: string[] = [];
  for (const name of yield* readdir(directory)) {
    const path = join(directory, name);
    const info = yield* lstat(path);
    if (info.isDirectory()) {
      files.push(...(yield* walk(path)));
    } else if (info.isFile()) {
      files.push(relative(root, path).split(sep).join("/"));
    } else {
      throw new Error(`vendored entry is not a regular file: ${relative(root, path)}`);
    }
  }
  return files.sort();
}

function* loadManifest(): Operation<Manifest> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(yield* readTextFile(manifestPath));
  } catch (error) {
    throw new Error("Cloudflare DOFS manifest is unreadable", { cause: error });
  }
  return manifestSchema.parse(parsed);
}

function* verifyInventory(manifest: Manifest): Operation<void> {
  const recorded = manifest.files.map((file) => file.path);
  const duplicates = recorded.filter((path, index) => recorded.indexOf(path) !== index);
  if (duplicates.length > 0) {
    throw new Error(`duplicate vendored paths: ${[...new Set(duplicates)].join(", ")}`);
  }

  const expected = [...recorded, "MANIFEST.json"].sort();
  const actual = yield* walk(root);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `vendored inventory differs\nexpected: ${expected.join("\n")}\nactual: ${actual.join("\n")}`,
    );
  }

  for (const file of manifest.files) {
    const actualDigest = digest(yield* until(readFile(join(root, file.path))));
    if (actualDigest !== file.sha256) {
      throw new Error(
        `vendored file changed: ${file.path}\nexpected ${file.sha256}\nactual   ${actualDigest}`,
      );
    }
  }
}

function sourceFiles(manifest: Manifest): string[] {
  return manifest.files
    .filter((file) => file.kind === "upstream")
    .map((file) => join(root, file.path));
}

function generatedFiles(manifest: Manifest): string[] {
  return manifest.files
    .filter((file) => file.kind === "generated")
    .map((file) => file.path.slice("generated/".length))
    .sort();
}

function* runCompiler(tsc: string, args: string[], output?: string) {
  return yield* scoped(function* () {
    yield* useQuietProcessOutput();
    const flags = bun
      ? ["--no-install", "--no-env-file"]
      : [
          "run",
          "--allow-read",
          "--allow-env",
          ...(output === undefined ? [] : [`--allow-write=${output}`]),
        ];
    return yield* exec({
      command: [process.execPath, ...flags, tsc, ...args],
      cwd: repositoryRoot,
    });
  });
}

function* compilerVersion(tsc: string): Operation<string> {
  const result = yield* runCompiler(tsc, ["--version"]);
  if (result.exitCode !== 0) {
    throw new Error(
      `installed TypeScript compiler did not report its version\n${result.stderr}${result.stdout}`,
    );
  }
  const output = result.stdout.trim();
  const match = /^Version (\S+)$/.exec(output);
  if (match === null) {
    throw new Error(`installed TypeScript compiler reported an unrecognized version: ${output}`);
  }
  return match[1];
}

function* verifiedCompiler(manifest: Manifest): Operation<string> {
  const tsc = join(repositoryRoot, "node_modules/typescript/bin/tsc");
  const installed = yield* compilerVersion(tsc);
  if (installed !== manifest.compiler) {
    throw new Error(
      `TypeScript compiler provenance mismatch\nmanifest:  ${manifest.compiler}\ninstalled: ${installed}`,
    );
  }
  return tsc;
}

function* emit(manifest: Manifest, output: string, tsc: string): Operation<void> {
  const result = yield* runCompiler(
    tsc,
    [
      "--newLine",
      "lf",
      "--target",
      "ES2022",
      "--module",
      "ES2022",
      "--moduleResolution",
      "bundler",
      "--lib",
      "ES2023,WebWorker",
      "--strict",
      "--skipLibCheck",
      "--noEmit",
      "false",
      "--declaration",
      "true",
      "--rootDir",
      join(root, "upstream/src"),
      "--outDir",
      output,
      ...sourceFiles(manifest),
    ],
    output,
  );
  if (result.exitCode !== 0) {
    throw new Error(`vendored generated output did not compile\n${result.stderr}${result.stdout}`);
  }
}

function* verifyGenerated(manifest: Manifest, tsc: string): Operation<void> {
  // Under /tmp, because the task grants write to that path alone.
  const temporary = yield* useTempDirectory("xmd-dofs-vendor-", bun ? {} : { dir: "/tmp" });

  yield* emit(manifest, temporary, tsc);
  const actual = yield* walkGenerated(temporary);
  const expected = generatedFiles(manifest);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `generated inventory drifted\nexpected: ${expected.join("\n")}\nactual: ${actual.join("\n")}`,
    );
  }
  for (const path of expected) {
    const committed = yield* until(readFile(join(root, "generated", path)));
    const reproduced = yield* until(readFile(join(temporary, path)));
    if (digest(committed) !== digest(reproduced)) {
      throw new Error(`generated output drifted: generated/${path}`);
    }
  }
}

function* walkGenerated(directory: string): Operation<string[]> {
  const files: string[] = [];
  for (const name of yield* readdir(directory)) {
    const path = join(directory, name);
    const info = yield* lstat(path);
    if (info.isDirectory()) {
      for (const child of yield* walkGenerated(path)) {
        files.push(posix.join(name, child));
      }
    } else if (info.isFile()) {
      files.push(name);
    }
  }
  return files.sort();
}

await main(function* () {
  const manifest = yield* loadManifest();
  yield* verifyInventory(manifest);
  const tsc = yield* verifiedCompiler(manifest);
  yield* verifyGenerated(manifest, tsc);
  console.log(
    `verified Cloudflare Computer DOFS ${expectedCommit}: ${manifest.files.length} recorded files; regenerated with TypeScript ${manifest.compiler}`,
  );
});
