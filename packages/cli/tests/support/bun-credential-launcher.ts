import { useTempDirectory } from "@executablemd/test-support/temp";
import { expect } from "@executablemd/test-support/expect";
import { writeTextFile } from "@effectionx/fs";
import { spawnSync } from "node:child_process";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { until } from "effection";
import type { Operation } from "effection";
import {
  HELPER_VARIABLES,
  launcherName,
  launcherProgram,
} from "@executablemd/git/credential-helper";
import type { HelperAssembly } from "@executablemd/git/credential-helper";

export function* verifyBunCredentialLauncher(
  assembly: HelperAssembly,
  checkout: string,
  env: Record<string, string>,
): Operation<void> {
  const directory = yield* useTempDirectory("xmd-bun-credential-launcher-");
  const launcher = join(directory, launcherName(assembly));
  yield* writeTextFile(launcher, launcherProgram(assembly));
  if (assembly.platform !== "windows") {
    yield* until(chmod(launcher, 0o700));
  }
  // Invalid configuration makes an accidental startup in the checkout visible.
  yield* writeTextFile(join(checkout, "bunfig.toml"), "[invalid\n");
  const variables = HELPER_VARIABLES;
  const command = assembly.platform === "windows" ? '"' + launcher + '"' : launcher;
  const outcome = spawnSync(command, ["get"], {
    shell: assembly.platform === "windows",
    cwd: checkout,
    input: "protocol=https\nhost=helper.invalid\npath=octo/private.git\n\n",
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...env,
      HOME: directory,
      USERPROFILE: directory,
      [variables.protocol]: "https",
      [variables.host]: "helper.invalid",
      [variables.path]: "octo/private.git",
      [variables.usernameVariable]: "fixture-user",
      [variables.passwordVariable]: "fixture-proof",
    },
  });

  expect(outcome.status).toBe(0);
  const answer = outcome.stdout.split("\n");
  expect(
    answer.includes("username=fixture-user") && answer.includes("password=fixture-proof"),
  ).toBe(true);
  expect(outcome.stderr === "").toBe(true);
}
