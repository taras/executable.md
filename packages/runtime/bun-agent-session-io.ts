/**
 * What machine-wide agent sessions need from the operating system, on Bun.
 *
 * It fills the same `AgentSessionHostIO` the Deno host does, over Bun's own
 * files and the descriptor lock, so both runtimes run one coordinator over one
 * namespace and exclude each other in it.
 */

import { closeSync, constants, open, read, write } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import process from "node:process";
import { promisify } from "node:util";
import type { AgentSessionHost } from "./agent-session-coordinator.ts";
import { createBunDescriptorLock } from "./bun-descriptor-lock.ts";
import { createAgentSessionHostFromIO } from "./deno-agent-session-coordinator.ts";
import type { AgentSessionHostIO } from "./deno-agent-session-coordinator.ts";

const openDescriptor = promisify(open);
const readDescriptor = promisify(read);
const writeDescriptor = promisify(write);

/** Bun 1.5 is the first version `xmd` supports owning sessions on. */
function supportedBun(): boolean {
  const [major = 0, minor = 0] = (process.versions.bun ?? "0").split(".").map(Number);
  return major > 1 || (major === 1 && minor >= 5);
}

function openFlags(options: Record<string, boolean | number>): number {
  if (options.flushed) {
    // Windows flushes only what it may write, and a POSIX directory opens only
    // for reading.
    return process.platform === "win32" ? constants.O_RDWR : constants.O_RDONLY;
  }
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
 *
 * Windows reads a file's mode only for whether it is read-only. What keeps these
 * files private there is the access list they inherit from the user's profile.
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
      openDescriptor(
        path,
        openFlags(options),
        typeof options.mode === "number" ? options.mode : 0o666,
      ).then((descriptor) => ({
        read: (bytes) =>
          readDescriptor(descriptor, bytes, 0, bytes.length, null).then(({ bytesRead }) =>
            bytesRead === 0 ? null : bytesRead,
          ),
        write: (bytes) =>
          writeDescriptor(descriptor, bytes).then(({ bytesWritten }) => bytesWritten),
        tryLock: (exclusive) => Promise.resolve().then(() => lock.tryLock(descriptor, exclusive)),
        unlock: () => Promise.resolve().then(() => lock.unlock(descriptor)),
        sync: () => lock.sync(descriptor),
        close() {
          // Closing is what releases a lock that could not be unlocked, and the
          // session is free to its next owner the moment this returns. An
          // asynchronous close would leave the kernel refusing that owner.
          // oxlint-disable-next-line local/no-sync-filesystem
          closeSync(descriptor);
        },
      })),
  };
}

/** One Bun host's sessions, and the durability its other session state needs. */
export interface BunAgentSessionHost extends AgentSessionHost {
  /** Make what `path` holds durable, whether it is a file or a directory. */
  flush(path: string): Promise<void>;
}

/** This machine's agent sessions under `root`, or nothing where Bun cannot own one. */
export function createBunAgentSessionHost(root: string): BunAgentSessionHost | undefined {
  const io = createBunAgentSessionHostIO();
  if (io === undefined) {
    return undefined;
  }
  return {
    ...createAgentSessionHostFromIO(root, io),
    flush: (path) =>
      io
        .open(path, { read: true, flushed: true })
        .then((file) => file.sync().finally(() => file.close())),
  };
}
