import { readFileSync } from "node:fs";
import process from "node:process";

import { InstallFailure, runJoinedBunInstall } from "../../setup-bun-deps.ts";

const [root, executable, lockPath] = process.argv.slice(2);
if (!root || !executable || !lockPath) {
  throw new Error("usage: joined-bun-install-driver.ts <root> <executable> <lock-path>");
}

const lockBytes = readFileSync(lockPath);
try {
  await runJoinedBunInstall({
    root,
    executable,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    lockBytes,
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(error instanceof InstallFailure ? error.status : 1);
}
