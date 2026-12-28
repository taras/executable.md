import { until } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { cliCommand, cliRuntime } from "@executablemd/test-support/launch";
import { symlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const repoRoot = new URL("../../../", import.meta.url);

/** Link prepared dependencies and run the real generator in a fixture workspace. */
export function* launchPublishWorkflowGenerator(root: URL): Operation<void> {
  yield* until(
    symlink(
      fileURLToPath(new URL("node_modules", repoRoot)),
      fileURLToPath(new URL("node_modules", root)),
      "dir",
    ),
  );

  if (cliRuntime() === "deno") {
    yield* exec(Deno.execPath(), {
      arguments: [
        "run",
        "--allow-all",
        // The fixture config has no repo dependencies, so use the prepared repository config.
        "--config",
        fileURLToPath(new URL("deno.json", repoRoot)),
        fileURLToPath(new URL("packages/cli/src/deno.ts", repoRoot)),
        "run",
        fileURLToPath(new URL("scripts/gen-publish-workflow.md", repoRoot)),
      ],
      cwd: fileURLToPath(root),
    }).expect();
    return;
  }

  const command = cliCommand([
    "run",
    fileURLToPath(new URL("scripts/gen-publish-workflow.md", repoRoot)),
  ]);
  yield* exec(command.command, {
    arguments: command.arguments,
    cwd: fileURLToPath(root),
  }).expect();
}
