/**
 * This runtime's file locks, in the two shapes XMD's lock owners already take.
 *
 * Managed Git opens sidecars through an explicit opener. Upgrade uses a
 * test-scoped Deno global over the same Bun opener. Native agent sessions
 * use the production AgentSessionHostIO for each runtime.
 */
import { ensure, resource } from "effection";
import type { Operation } from "effection";
import { closeSync, constants, openSync } from "node:fs";
import process from "node:process";
import { createBunDescriptorLock } from "../../packages/runtime/bun-descriptor-lock.ts";
import type { AdvisoryLockOpener } from "../../packages/git/src/deno/run-composition/advisory-lock.ts";
import {
  createAgentSessionHostFromIO,
  createDenoAgentSessionHostIO,
} from "../../packages/runtime/deno-agent-session-coordinator.ts";
import { createBunAgentSessionHostIO } from "../../packages/runtime/bun-agent-session-io.ts";
import type { AgentSessionHostIO } from "../../packages/runtime/deno-agent-session-coordinator.ts";
import type { AgentSessionHost, AgentSessionKey } from "@executablemd/runtime";

export const SESSION: AgentSessionKey = {
  provider: "acpx",
  agent: "scripted-cmd",
  sessionKey: "xmd:v1:advisory-lock",
};

function descriptorLock() {
  const lock = createBunDescriptorLock();
  if (!lock) {
    throw new Error("this host has no descriptor lock");
  }
  return lock;
}

/** Open, lock and close a managed Git sidecar through Bun's native descriptor lock. */
export const bunGitLockOpener: AdvisoryLockOpener = (path) => {
  const lock = descriptorLock();
  // The lock interface requires a descriptor before its immediate try-lock call.
  // oxlint-disable-next-line local/no-sync-filesystem
  const descriptor = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o666);
  let closed = false;
  return {
    tryLockSync: (exclusive) => lock.tryLock(descriptor, exclusive),
    unlockSync: () => lock.unlock(descriptor),
    close: () => {
      if (!closed) {
        closed = true;
        // The owner closes synchronously before its scope settles.
        // oxlint-disable-next-line local/no-sync-filesystem
        closeSync(descriptor);
      }
    },
  };
};

/** Let the owners that open through the `Deno` global open here, for this scope. */
export function useLockFiles(): Operation<void> {
  return resource<void>(function* (provide) {
    if (!Reflect.has(globalThis, "Deno")) {
      yield* ensure(() => {
        Reflect.deleteProperty(globalThis, "Deno");
      });
      Reflect.set(globalThis, "Deno", { openSync: bunGitLockOpener });
    }
    yield* provide(undefined);
  });
}

/** The files this runtime's production coordinator owns sessions through. */
export function advisorySessionIO(): AgentSessionHostIO {
  const io = createDenoAgentSessionHostIO() ?? createBunAgentSessionHostIO();
  if (!io) {
    throw new Error("this host owns no agent session");
  }
  return io;
}

/** The production session coordinator over this runtime's own file locks. */
export function advisorySessionHost(root: string): AgentSessionHost {
  return createAgentSessionHostFromIO(root, advisorySessionIO());
}

/**
 * Stop every thread of a Windows process, or let them go on.
 *
 * Windows has no `SIGSTOP`. This is what a debugger uses for the same state: the
 * process runs nothing and everything it holds stays its own.
 */
export function suspendWindowsProcess(pid: number, suspended: boolean): void {
  const ffi = process.getBuiltinModule("bun:ffi") as any;
  const kernel = ffi.dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "i64" },
    CloseHandle: { args: ["i64"], returns: "i32" },
  }).symbols;
  const name = suspended ? "NtSuspendProcess" : "NtResumeProcess";
  const change = ffi.dlopen("ntdll.dll", { [name]: { args: ["i64"], returns: "i32" } }).symbols[
    name
  ];
  const PROCESS_SUSPEND_RESUME = 0x0800;
  const handle = kernel.OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
  if (handle === 0n) {
    throw new Error(`process ${pid} could not be opened to ${suspended ? "stop" : "resume"} it`);
  }
  const status = change(handle);
  kernel.CloseHandle(handle);
  if (status !== 0) {
    throw new Error(`${name} answered 0x${(status >>> 0).toString(16)}`);
  }
}
