/** The Bun source entrypoint runs both carried archives with no Node or npm. */

import { describe, it } from "@executablemd/test-support/bdd";
import { cliRuntime, shellQuote } from "@executablemd/test-support/launch";
import { exec } from "@effectionx/process";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { bunAdapterArchives } from "../../packages/cli/src/bun-adapter-archives.ts";
import { carriedArchiveProbe } from "../lib/carried-archive-probe.ts";

const ENTRY = fileURLToPath(new URL("../../packages/cli/src/bun.ts", import.meta.url));
const itOnBun = cliRuntime() === "bun" && process.platform !== "win32" ? it : it.skip;

describe("carried archives through bun.ts", () => {
  itOnBun("installs, refuses, launches, continues and serves Claude and Codex", function* () {
    yield* carriedArchiveProbe({
      launch: bunAdapterArchives(process.execPath).launch,
      ask: (args, cwd, env) =>
        exec(shellQuote(process.execPath), {
          arguments: ["--no-install", "--no-env-file", ENTRY, ...args],
          cwd,
          env,
        }).join(),
    });
  });
});
