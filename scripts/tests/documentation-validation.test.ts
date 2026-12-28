/**
 * Tier SYN — the build gate for first-party documentation.
 *
 * `scripts/validate-documentation.ts` is what stands between a drifted
 * documentation set and a published distribution. A gate nobody has watched
 * fail is a gate nobody knows is connected, so each case here plants one class
 * of drift in a real shipped asset, runs the real entrypoint, and puts the file
 * back.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { cliBase, cliRuntime } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { expect } from "@executablemd/test-support/expect";
import { ensure, until } from "effection";
import type { Operation } from "effection";
import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { cp, readdir, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { copyPreparedCandidate } from "./candidate-copy.ts";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
let ROOT = "";

function* stageCandidate(): Operation<void> {
  ROOT = yield* useTempDirectory("xmd-documentation-gate-");
  yield* copyPreparedCandidate(ROOT);
  yield* writeTextFile(join(ROOT, "tsconfig.node.json"), "{}\n");

  const sourceModules = join(REPOSITORY, "node_modules");
  const stagedModules = join(ROOT, "node_modules");
  yield* until(unlink(stagedModules));
  yield* until(
    cp(sourceModules, stagedModules, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => source !== join(sourceModules, ".pnpm"),
    }),
  );
  yield* until(symlink(join(sourceModules, ".pnpm"), join(stagedModules, ".pnpm"), "dir"));

  for (const entry of yield* until(
    readdir(join(REPOSITORY, "packages"), { withFileTypes: true }),
  )) {
    if (!entry.isDirectory()) continue;
    const source = join(REPOSITORY, "packages", entry.name, "node_modules");
    const destination = join(ROOT, "packages", entry.name, "node_modules");
    if (yield* exists(source)) {
      yield* until(cp(source, destination, { recursive: true, verbatimSymlinks: true }));
    }
  }
}

/** A shipped asset, restored however the case ends. */
function* planted(relative: string, change: (text: string) => string): Operation<void> {
  const path = join(ROOT, relative);
  const original = yield* readTextFile(path);
  yield* ensure(() => writeTextFile(path, original));
  yield* writeTextFile(path, change(original));
}

/** The real gate, as the build runs it. */
function* validate(): Operation<{ ok: boolean; stderr: string }> {
  const runtime = cliRuntime();
  let command = process.execPath;
  let arguments_: string[];
  if (runtime === "node") {
    const [nodeCommand, ...base] = cliBase();
    command = nodeCommand;
    arguments_ = [
      ...base.slice(0, -3),
      "--tsconfig",
      join(ROOT, "tsconfig.node.json"),
      join(ROOT, "scripts/validate-documentation.ts"),
    ];
  } else if (runtime === "deno") {
    arguments_ = [
      "run",
      "--allow-all",
      "--node-modules-dir=manual",
      "--cached-only",
      "--frozen",
      "scripts/validate-documentation.ts",
    ];
  } else {
    arguments_ = ["--no-install", "--no-env-file", "run", "scripts/validate-documentation.ts"];
  }
  const run = yield* exec(command, {
    arguments: arguments_,
    cwd: ROOT,
  }).join();
  return { ok: run.code === 0, stderr: run.stderr };
}

const CORE = "packages/core/src/components/components.md";
const COMPOSITION = "packages/git/src/composition/components.md";

describe("Tier SYN — the documentation build gate", () => {
  beforeAll(stageCandidate);
  it("SYN41: passes on the shipped set", function* () {
    const clean = yield* validate();
    expect(clean.ok).toBe(true);
    expect(clean.stderr).toContain("complete");
  });

  it("SYN42: refuses a deleted section", function* () {
    // `## Fetch` and its body, gone — the drift that happens when a component
    // is documented and the section is later lost to a bad merge.
    yield* planted(CORE, (text) => {
      const start = text.indexOf("## Fetch");
      const end = text.indexOf("## Glob");
      return text.slice(0, start) + text.slice(end);
    });
    const refused = yield* validate();
    expect(refused.ok).toBe(false);
    expect(refused.stderr).toContain("Fetch");
    expect(refused.stderr).toContain("no documentation");
  });

  it("SYN43: refuses an unknown section", function* () {
    // Documentation for something the package does not supply — a rename that
    // updated the code and not the file.
    yield* planted(CORE, (text) => `${text}\n## Nonexistent\n\nAbout nothing.\n`);
    const refused = yield* validate();
    expect(refused.ok).toBe(false);
    expect(refused.stderr).toContain("Nonexistent");
  });

  it("SYN44: refuses a duplicated section", function* () {
    yield* planted(CORE, (text) => `${text}\n## Fetch\n\nA second Fetch.\n`);
    const refused = yield* validate();
    expect(refused.ok).toBe(false);
    expect(refused.stderr).toContain("Fetch");
  });

  it("SYN45: refuses drift in a package outside core", function* () {
    // The same gate covers every boundary, not only the first one wired.
    yield* planted(COMPOSITION, (text) => {
      const start = text.indexOf("## Git.Push");
      const end = text.indexOf("## PullRequest\n");
      return text.slice(0, start) + text.slice(end);
    });
    const refused = yield* validate();
    expect(refused.ok).toBe(false);
    expect(refused.stderr).toContain("Git.Push");
  });
});
