/**
 * What machine-wide agent sessions need from the operating system, on Bun.
 *
 * It fills the same `AgentSessionHostIO` the Deno host does, over Bun's own
 * files and the descriptor lock, so both runtimes run one coordinator over one
 * namespace and exclude each other in it.
 */

import { constants, mkdir, open, rename, rm } from "node:fs/promises";
import process from "node:process";
import { createBunDescriptorLock } from "./bun-descriptor-lock.ts";
import type { AgentSessionHostIO } from "./deno-agent-session-coordinator.ts";

/** Bun 1.5 is the first version `xmd` supports owning sessions on. */
function supportedBun(): boolean {
  const [major = 0, minor = 0] = (process.versions.bun ?? "0").split(".").map(Number);
  return major > 1 || (major === 1 && minor >= 5);
}

function openFlags(options: Record<string, boolean | number>): number {
  const access = options.write
    ? options.read
      ? constants.O_RDWR
      : constants.O_WRONLY
    : constants.O_RDONLY;
  return (
    access |
    (options.create || options.createNew ? constants.O_CREAT : 0) |
    (options.createNew ? constants.O_EXCL : 0)
  );
}

/**
 * This host's session files, or nothing where it cannot own a session: outside
 * Bun, before Bun 1.5, and wherever the kernel's descriptor lock is absent.
 */
export function createBunAgentSessionHostIO(): AgentSessionHostIO | undefined {
  const lock = supportedBun() ? createBunDescriptorLock() : undefined;
  if (lock === undefined) {
    return undefined;
  }
  return {
    mkdir: (path, options) => mkdir(path, options),
    rename: (from, to) => rename(from, to),
    remove: (path) => rm(path),
    open: (path, options) =>
      open(path, openFlags(options), typeof options.mode === "number" ? options.mode : 0o666).then(
        (handle) => ({
          read: (bytes) =>
            handle
              .read(bytes, 0, bytes.length, null)
              .then(({ bytesRead }) => (bytesRead === 0 ? null : bytesRead)),
          write: (bytes) => handle.write(bytes).then(({ bytesWritten }) => bytesWritten),
          tryLock: (exclusive) => Promise.resolve().then(() => lock.tryLock(handle.fd, exclusive)),
          unlock: () => Promise.resolve().then(() => lock.unlock(handle.fd)),
          sync: () => handle.sync().then(() => lock.flush(handle.fd)),
          // Content is flushed and the lock released before anyone closes, so a
          // close that fails has nothing left to report.
          close: () => void handle.close().catch(() => {}),
        }),
      ),
  };
}
