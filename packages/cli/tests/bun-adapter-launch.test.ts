/**
 * What a Bun host's adapter launcher keeps out of the entry it starts
 * (specs/acp-client-spec.md §Adapter snapshots).
 *
 * The entry is a script that reports what reached it, so the same rows run on
 * Windows, where the scripted provider CLIs do not. CI's `filesystem-contract`
 * job runs this suite on every release target.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { Operation } from "effection";
import { join } from "node:path";
import process from "node:process";

import { bunAdapterArchives } from "../src/bun-adapter-archives.ts";

const itOnBun = cliRuntime() === "bun" ? it : it.skip;

describe("the Bun adapter launcher", () => {
  itOnBun("starts an entry without the project's .env or bunfig.toml", function* () {
    const root = yield* useTempDirectory("xmd bun launch ");
    const project = join(root, "a project");
    yield* ensureDir(project);
    yield* writeTextFile(join(project, ".env"), "PROJECT_SETTING=env\n");
    yield* writeTextFile(join(project, "preload.ts"), "globalThis.projectPreload = true;\n");
    yield* writeTextFile(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
    const entry = join(root, "entry.mjs");
    yield* writeTextFile(
      entry,
      "console.log(JSON.stringify([process.env.PROJECT_SETTING ?? null, " +
        "globalThis.projectPreload ?? null]));\n",
    );

    function* reached([program, ...args]: readonly string[]): Operation<unknown> {
      const { stdout } = yield* exec(shellQuote(program!), {
        arguments: [...args, entry],
        cwd: project,
      }).expect();
      return JSON.parse(stdout);
    }

    // Bun alone reads both, so an entry that reports neither was kept from them.
    expect(yield* reached([process.execPath])).toEqual(["env", true]);
    expect(yield* reached(bunAdapterArchives(process.execPath).launch)).toEqual([null, null]);
  });
});
