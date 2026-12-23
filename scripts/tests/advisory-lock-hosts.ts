/**
 * This runtime's file locks, in the two shapes XMD's lock owners already take.
 *
 * Git, Workflow and `xmd upgrade` open lock files through the `Deno` global;
 * native agent sessions take an `AgentSessionHostIO`. The session shape is the
 * production one on both runtimes. The `Deno` global is filled from the
 * descriptor lock under Bun, so the same owners run unchanged over it.
 */
import { ensure, resource } from "effection";
import type { Operation } from "effection";
import { closeSync, constants, openSync } from "node:fs";
import { createBunDescriptorLock } from "../../packages/runtime/bun-descriptor-lock.ts";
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

/** Let the owners that open through the `Deno` global open here, for this scope. */
export function useLockFiles(): Operation<void> {
  return resource<void>(function* (provide) {
    if (!Reflect.has(globalThis, "Deno")) {
      const lock = descriptorLock();
      yield* ensure(() => {
        Reflect.deleteProperty(globalThis, "Deno");
      });
      Reflect.set(globalThis, "Deno", {
        openSync(path: string) {
          // Opening and owning the descriptor is one step for every caller.
          // oxlint-disable-next-line local/no-sync-filesystem
          const descriptor = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o666);
          return {
            tryLockSync: (exclusive: boolean) => lock.tryLock(descriptor, exclusive),
            unlockSync: () => lock.unlock(descriptor),
            // Released in the same step, so no owner can observe it half closed.
            // oxlint-disable-next-line local/no-sync-filesystem
            close: () => closeSync(descriptor),
          };
        },
      });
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
