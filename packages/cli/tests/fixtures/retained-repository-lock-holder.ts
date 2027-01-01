import { main, sleep } from "effection";
import { once } from "@effectionx/node/events";
import type { Operation } from "effection";
import process from "node:process";
import { useAdvisoryLock } from "@executablemd/git/deno";
import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";

const [path, mode] = process.argv.slice(-2);
if (path === undefined || mode === undefined) {
  throw new Error("the lock holder needs a path and wait mode");
}

await main(function* (): Operation<void> {
  const file = yield* useAdvisoryLock(path, testManagedGitLockOptions().lockOpener);
  if (file === undefined) {
    process.stdout.write("refused\n");
    return;
  }
  process.stdout.write("locked\n");
  if (mode === "ignore-stdin") {
    yield* sleep(600_000);
  } else {
    process.stdin.resume();
    yield* once(process.stdin, "end");
  }
});
