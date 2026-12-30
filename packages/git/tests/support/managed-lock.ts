import { cliRuntime } from "@executablemd/test-support/launch";
import { bunManagedGitLockOpener } from "@executablemd/runtime/bun-managed-git-lock";
import type { AdvisoryLockOpener } from "../../src/deno/run-composition/advisory-lock.ts";

/** Use Bun's production opener and leave Deno's default opener in place. */
export function testManagedGitLockOptions(): { lockOpener?: AdvisoryLockOpener } {
  return cliRuntime() === "bun" ? { lockOpener: bunManagedGitLockOpener } : {};
}
