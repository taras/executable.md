import { copyFile, ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { chmod, readdir, realpath, rename } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { z } from "zod";
import { validateDocumentation } from "../validate-documentation.ts";
import { NOTICES, packagedDocuments } from "./npm-package-assets.ts";
import { verifyBunPrepared } from "./prepared-bun.ts";
import { useTempDirectory } from "./temp-directory.ts";
import { listWorkspacePaths } from "./workspace.ts";

const StringMap = z.record(z.string(), z.string());
const PackageManifest = z.object({
  name: z.string(),
  version: z.string(),
  private: z.boolean().optional(),
  description: z.string().optional(),
  dependencies: StringMap.optional(),
  bin: StringMap.optional(),
  main: z.string().optional(),
});
const DenoManifest = z.object({
  name: z.string(),
  version: z.string(),
  exports: z.union([z.string(), StringMap]),
});
const Workspace = z.object({ workspace: z.array(z.string()) });
const SCOPE = "@executablemd/";

interface Member {
  readonly path: URL;
  readonly deno: z.infer<typeof DenoManifest>;
  readonly npm: z.infer<typeof PackageManifest>;
}

function* readMembers(root: URL, version: string): Operation<Map<string, Member>> {
  const config = Workspace.parse(JSON.parse(yield* readTextFile(new URL("deno.json", root))));
  const members = new Map<string, Member>();
  for (const entry of yield* listWorkspacePaths(config.workspace, root)) {
    const path = new URL(entry + "/", root);
    const denoPath = new URL("deno.json", path);
    const npmPath = new URL("package.json", path);
    if (!(yield* exists(denoPath)) || !(yield* exists(npmPath))) {
      continue;
    }
    const deno = DenoManifest.parse(JSON.parse(yield* readTextFile(denoPath)));
    const npm = PackageManifest.parse(JSON.parse(yield* readTextFile(npmPath)));
    if (!deno.name.startsWith(SCOPE) || npm.private) {
      continue;
    }
    if (npm.name !== deno.name || members.has(deno.name)) {
      throw new Error(entry + " has a mismatched or duplicate package name");
    }
    if (npm.version !== version || deno.version !== version) {
      throw new Error(entry + " must declare version " + version + " in both manifests");
    }
    members.set(deno.name, { path, deno, npm });
  }
  if (members.size === 0) {
    throw new Error("no publishable workspace members");
  }
  return members;
}

function* runBun(cwd: string, args: string[]): Operation<void> {
  const result = yield* exec(process.execPath, {
    cwd,
    arguments: ["--no-install", "--no-env-file", ...args],
  }).join();
  if (result.code !== 0) {
    throw new Error(result.stdout + result.stderr || "Bun command exited " + result.code);
  }
}

function* copyInto(source: string | URL, target: string): Operation<void> {
  yield* ensureDir(dirname(target));
  yield* copyFile(source, target);
}

function moduleSpecifiers(file: string, text: string): ts.StringLiteralLike[] {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports: ts.StringLiteralLike[] = [];
  function visit(node: ts.Node): void {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier) && /^\.{1,2}\//.test(specifier.text)) {
      imports.push(specifier);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return imports;
}

/** TypeScript follows a supplied declaration and may omit the corresponding runtime module. */
function* completeRuntimeGraph(source: string, esm: string): Operation<void> {
  const files = yield* until(readdir(esm, { recursive: true }));
  const pending = files.filter((file) => /\.[cm]?js$/.test(file));
  for (const file of pending) {
    const text = yield* readTextFile(join(esm, file));
    for (const specifier of moduleSpecifiers(file, text)) {
      const target = resolve(esm, dirname(file), specifier.text);
      const module = relative(esm, target);
      if (module.startsWith(".." + sep) || isAbsolute(module)) {
        throw new Error(file + " imports outside its package: " + specifier.text);
      }
      if (yield* exists(target)) {
        continue;
      }
      const original = join(source, module);
      if (!(yield* exists(original))) {
        throw new Error(file + " imports missing module " + module);
      }
      yield* copyInto(original, target);
      if (/\.[cm]?js$/.test(module)) {
        pending.push(module);
      }
    }
  }
}

function* finishDeclarations(source: string, esm: string, types: string): Operation<void> {
  const dirs = new Set(
    (yield* until(readdir(esm, { recursive: true })))
      .filter((file) => /\.[cm]?js$/.test(file))
      .map(dirname),
  );
  for (const dir of dirs) {
    for (const name of yield* until(readdir(join(source, dir)))) {
      if (name.endsWith(".d.ts")) {
        yield* copyInto(join(source, dir, name), join(types, dir, name));
      }
    }
  }
  for (const file of yield* until(readdir(types, { recursive: true }))) {
    if (!file.endsWith(".d.ts")) {
      continue;
    }
    const path = join(types, file);
    const text = yield* readTextFile(path);
    const direct = moduleSpecifiers(file, text).filter((node) => node.text.endsWith(".d.ts"));
    if (direct.length === 0) {
      continue;
    }
    // NodeNext resolves the runtime spelling to its declarations without importing a .d.ts.
    let rewritten = text;
    for (const { end } of direct.reverse()) {
      rewritten = rewritten.slice(0, end - 6) + ".js" + rewritten.slice(end - 1);
    }
    yield* writeTextFile(path, rewritten);
  }
}

type ExportEntry = { import: { types: string; default: string }; default?: string };

function* packMember(
  root: string,
  member: Member,
  versions: ReadonlyMap<string, Member>,
  scratch: string,
  tarballs: string,
): Operation<void> {
  const { deno, npm, path } = member;
  const source = fileURLToPath(path);
  const id = deno.name.slice(SCOPE.length);
  const work = join(scratch, id);
  const output = join(work, "package");
  const esm = join(output, "esm");
  const types = join(output, "types");
  const bins = npm.bin ?? {};
  const exports = typeof deno.exports === "string" ? { ".": deno.exports } : deno.exports;
  const publicEntries = Object.entries(exports).filter(
    ([key]) => key !== "." || Object.keys(bins).length === 0,
  );
  const entries = [...Object.values(bins), ...publicEntries.map(([, file]) => file)];
  yield* ensureDir(output);
  const config = join(work, "tsconfig.json");
  yield* writeTextFile(
    config,
    JSON.stringify({
      files: entries.map((entry) => resolve(source, entry)),
      compilerOptions: {
        rootDir: source,
        outDir: esm,
        declarationDir: types,
        declaration: true,
        allowJs: true,
        resolveJsonModule: true,
        noEmitOnError: true,
        strict: true,
        skipLibCheck: true,
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        verbatimModuleSyntax: true,
        rewriteRelativeImportExtensions: true,
        lib: ["ESNext", "DOM"],
        types: ["node"],
        typeRoots: [join(root, "node_modules/@types")],
      },
    }),
  );
  yield* runBun(root, [
    join(root, "node_modules/typescript/lib/tsc.js"),
    "-p",
    config,
    "--pretty",
    "false",
  ]);
  yield* completeRuntimeGraph(source, esm);
  yield* finishDeclarations(source, esm, types);
  yield* copyInto(join(root, "LICENSE"), join(output, "LICENSE"));
  for (const file of [...(yield* packagedDocuments(path)), ...NOTICES]) {
    const asset = new URL(file, path);
    if (yield* exists(asset)) {
      yield* copyInto(asset, join(esm, file));
    }
  }

  const bin: Record<string, string> = {};
  for (const [command, file] of Object.entries(bins)) {
    const emitted = file.replace(/\.ts$/, ".js");
    const target = join(esm, emitted);
    const text = yield* readTextFile(target);
    if (!text.startsWith("#!")) {
      yield* writeTextFile(target, "#!/usr/bin/env node\n" + text);
    }
    yield* until(chmod(target, 0o755));
    bin[command] = "./esm/" + emitted.replace(/^\.\//, "");
  }

  const exportMap: Record<string, ExportEntry> = {};
  for (const [key, entry] of publicEntries) {
    const stem = entry.replace(/^\.\//, "").replace(/\.ts$/, "");
    const js = "./esm/" + stem + ".js";
    const declaration = "./types/" + stem + ".d.ts";
    if (!(yield* exists(join(output, js))) || !(yield* exists(join(output, declaration)))) {
      throw new Error(deno.name + " did not emit both files for export " + key);
    }
    exportMap[key] = { import: { types: declaration, default: js } };
  }
  if (npm.main !== undefined) {
    const entry = exportMap["."];
    if (!entry) {
      throw new Error(deno.name + " names a main module but has no root export");
    }
    entry.default = entry.import.default;
  }

  const dependencies: Record<string, string> = {};
  for (const [name, range] of Object.entries(npm.dependencies ?? {})) {
    if (name.startsWith(SCOPE)) {
      const dependency = versions.get(name);
      if (!dependency) {
        throw new Error(deno.name + " depends on unpublished workspace member " + name);
      }
      dependencies[name] = "^" + dependency.deno.version;
    } else {
      if (/^(?:workspace|file|link):/.test(range)) {
        throw new Error(deno.name + " declares a local dependency " + name);
      }
      dependencies[name] = range;
    }
  }

  yield* writeTextFile(
    join(output, "package.json"),
    JSON.stringify(
      {
        name: deno.name,
        version: deno.version,
        type: "module",
        description: npm.description,
        license: "MIT",
        homepage: "https://executable.md",
        repository: { type: "git", url: "git+https://github.com/taras/executable.md.git" },
        bugs: { url: "https://github.com/taras/executable.md/issues" },
        exports: exportMap,
        ...(Object.keys(bin).length === 0 ? {} : { bin }),
        dependencies,
      },
      null,
      2,
    ) + "\n",
  );
  yield* runBun(output, ["pm", "pack", "--ignore-scripts", "--quiet", "--destination", tarballs]);
  console.log("Packed " + deno.name + "@" + deno.version);
}

export function* buildNpmBun(root: URL, version: string, destination: string): Operation<void> {
  const repo = yield* until(realpath(fileURLToPath(root)));
  const parent = yield* until(realpath(dirname(destination)));
  const target = join(parent, basename(destination));
  const fromRepo = relative(repo, target);
  if (
    fromRepo === "" ||
    (!isAbsolute(fromRepo) && fromRepo !== ".." && !fromRepo.startsWith(".." + sep))
  ) {
    throw new Error("npm rehearsal output must be outside the checkout");
  }
  if (yield* exists(target)) {
    throw new Error("npm rehearsal output already exists: " + target);
  }
  const members = yield* readMembers(root, version);
  yield* validateDocumentation();
  const scratch = yield* useTempDirectory("xmd-npm-", { dir: parent });
  const tarballs = join(scratch, "tarballs");
  yield* ensureDir(tarballs);
  for (const member of members.values()) {
    yield* packMember(repo, member, members, scratch, tarballs);
  }
  verifyBunPrepared({ root: repo });
  if (yield* exists(target)) {
    throw new Error("npm rehearsal output already exists: " + target);
  }
  yield* until(rename(tarballs, target));
  console.log("Packed " + members.size + " workspace packages into " + target);
}
