import { cliRuntime } from "@executablemd/test-support/launch";
import { bunManagedGitLockOpener } from "@executablemd/runtime/bun-managed-git-lock";
import { locking, type AdvisoryLockOpener } from "../../src/deno/run-composition/advisory-lock.ts";

/** Use Bun's production opener and leave Deno's default opener in place. */
export function testManagedGitLockOptions(): { lockOpener?: AdvisoryLockOpener } {
  return cliRuntime() === "bun" ? { lockOpener: bunManagedGitLockOpener } : {};
}

/** The native opener for tests that observe the returned descriptor. */
export function testManagedGitLockOpener(): AdvisoryLockOpener {
  return (
    testManagedGitLockOptions().lockOpener ??
    ((path) => locking().openSync(path, { read: true, write: true, create: true }))
  );
}
