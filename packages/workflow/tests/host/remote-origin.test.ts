/**
 * Tier WFH — a credential helper that has no file.
 *
 * A package from JSR is evaluated from its `https:` URLs. This loads the helper
 * from a real HTTP origin, so a module that needs a path to itself fails here as
 * it would there. Only the helper is loaded that way, not the whole Plugin.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import {
  HELPER_VARIABLES,
  launcherName,
  launcherProgram,
} from "@executablemd/git/credential-helper";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import type { Operation } from "effection";
import { until } from "effection";
import { chmod, symlink } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { CREDENTIAL_HELPER_MODULE } from "../../src/git/credential-helper-entry.ts";
import { useRemoteSource } from "./support/remote-source.ts";

/**
 * A module cache of this case's own, which reads npm packages from the shared
 * one. An ephemeral origin is never asked for again, so its modules do not
 * belong in a cache that outlives it.
 */
function* moduleCache(directory: string): Operation<Record<string, string>> {
  const answered = yield* exec(process.execPath, { arguments: ["info", "--json"] }).expect();
  const cache = join(directory, "deno");
  yield* ensureDir(cache);
  yield* until(symlink(JSON.parse(answered.stdout).npmCache, join(cache, "npm"), "dir"));
  return { DENO_DIR: cache, HOME: directory, PATH: process.env.PATH ?? "" };
}

describe("Tier WFH — the credential helper from a remote origin", () => {
  it("names itself by URL, and the launcher runs that URL", function* () {
    const directory = yield* useTempDirectory("xmd-remote-origin-");
    const environment = yield* moduleCache(directory);
    const origin = yield* useRemoteSource();
    const helper = `${origin}/packages/workflow/src/git/credential-helper-entry.ts`;

    const loaded = yield* exec(process.execPath, {
      arguments: [
        "eval",
        "--quiet",
        `console.log((await import(${JSON.stringify(helper)})).CREDENTIAL_HELPER_MODULE)`,
      ],
      cwd: directory,
      env: environment,
    }).join();
    if (loaded.code !== 0) {
      throw new Error(`the remote helper module did not load\n${loaded.stderr}`);
    }
    expect(loaded.stdout.trim()).toBe(helper);

    const assembly: HelperAssembly = {
      runtime: "source",
      platform: "unix",
      execPath: process.execPath,
      modulePath: loaded.stdout.trim(),
      launcherEnvironment: environment,
    };
    const launcher = join(directory, launcherName(assembly));
    yield* writeTextFile(launcher, launcherProgram(assembly));
    yield* until(chmod(launcher, 0o700));

    // Git closes the helper's input once the question is written, as this pipe
    // does.
    const asked = yield* exec("/bin/sh", {
      arguments: ["-c", 'printf "%s" "$2" | "$1" get', "sh", launcher, QUESTION],
      cwd: directory,
      env: {
        [HELPER_VARIABLES.usernameVariable]: "remote-user",
        [HELPER_VARIABLES.passwordVariable]: "remote-answer",
        [HELPER_VARIABLES.protocol]: "https",
        [HELPER_VARIABLES.host]: "assembly.invalid",
        [HELPER_VARIABLES.path]: "octo/one.git",
      },
    }).join();
    expect({ code: asked.code, stdout: asked.stdout }).toEqual({
      code: 0,
      stdout: "username=remote-user\npassword=remote-answer\n",
    });
  });

  it("names the helper by its path when the package is on disk", function* () {
    expect(CREDENTIAL_HELPER_MODULE).toBe(
      fileURLToPath(new URL("../../src/git/credential-helper-entry.ts", import.meta.url)),
    );
  });
});

const QUESTION = "protocol=https\nhost=assembly.invalid\npath=octo/one.git\n\n";
