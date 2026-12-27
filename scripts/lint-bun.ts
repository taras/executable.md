import process from "node:process";
import { fileURLToPath } from "node:url";

import { assertBunPrepared } from "./lib/preflight-bun.ts";

async function runCli(args: readonly string[]): Promise<void> {
  const mode = args[0];
  if (args.length > 1 || (mode !== undefined && mode !== "--dead-code" && mode !== "--fmt-write")) {
    throw new Error(
      "usage: bun --no-install --no-env-file scripts/lint-bun.ts [--dead-code | --fmt-write]",
    );
  }
  const root = fileURLToPath(new URL("../", import.meta.url));
  assertBunPrepared({ root });

  // Knip loads its configuration through jiti, which otherwise caches in node_modules.
  process.env.JITI_FS_CACHE = "false";

  const { exit, main } = await import("effection");
  const { lintWithBun } = await import("./lib/lint-bun.ts");
  await main(function* () {
    const status = yield* lintWithBun(root, mode);
    if (status !== 0) {
      yield* exit(status);
    }
  });
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
