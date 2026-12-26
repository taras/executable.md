import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { assertBunPrepared } from "./lib/preflight-bun.ts";

async function runCli(args: readonly string[]): Promise<void> {
  if (args.length !== 0) {
    throw new Error("usage: bun --no-install --no-env-file scripts/check-bun.ts");
  }
  const root = fileURLToPath(new URL("../", import.meta.url));
  assertBunPrepared({ root });

  const { exit, main, scoped } = await import("effection");
  const { ProcessApi } = await import("@effectionx/process");
  const tsc = join(root, "node_modules/typescript/bin/tsc");
  await main(function* () {
    for (const project of ["tsconfig.bun-host.json", "tsconfig.bun-tooling.json"]) {
      const status = yield* scoped(function* () {
        const child = yield* ProcessApi.operations.exec(process.execPath, {
          arguments: ["--no-install", "--no-env-file", tsc, "--project", project],
          cwd: root,
        });
        return yield* child.join();
      });
      if (status.code !== 0) {
        yield* exit(status.code ?? 1);
      }
    }
  });
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
