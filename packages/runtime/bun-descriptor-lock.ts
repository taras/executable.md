/**
 * Kernel advisory locks on an open descriptor, for the Bun host.
 *
 * Bun has no file-lock function, so this calls the operating system's own
 * `flock` through `bun:ffi`. It is the same call Deno's `FsFile.tryLock` makes,
 * which is what lets a Bun process and a Deno-built `xmd` exclude each other
 * over one lock file.
 *
 * There is no waiting form. A blocking `flock` would stop the interpreter, and
 * with it the cancellation that ends the wait, so a caller that waits asks
 * again.
 */

import { constants } from "node:os";
import process from "node:process";

interface DescriptorLock {
  /** Take the lock, or answer `false` when another holder excludes it. */
  tryLock(descriptor: number, exclusive: boolean): boolean;
  unlock(descriptor: number): void;
}

const LOCK_SH = 1;
const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;

const LIBC: Partial<Record<NodeJS.Platform, { library: string; errno: string }>> = {
  darwin: { library: "/usr/lib/libSystem.B.dylib", errno: "__error" },
  linux: { library: "libc.so.6", errno: "__errno_location" },
};

function native(host: unknown, name: string): (...args: unknown[]) => unknown {
  const member: unknown = Reflect.get(Object(host), name);
  if (typeof member !== "function") {
    throw new Error(`bun:ffi has no "${name}" to take an advisory lock with`);
  }
  return (...args) => Reflect.apply(member, host, args);
}

/**
 * This host's descriptor locks, or nothing outside Bun on macOS and Linux.
 *
 * Windows locks byte ranges of a native handle rather than a descriptor, so it
 * is absent here and never approximated.
 */
export function createBunDescriptorLock(): DescriptorLock | undefined {
  const ffi: unknown = process.getBuiltinModule("bun:ffi");
  const libc = LIBC[process.platform];
  if (ffi === undefined || libc === undefined) {
    return undefined;
  }
  const opened = native(ffi, "dlopen")(libc.library, {
    flock: { args: ["i32", "i32"], returns: "i32" },
    [libc.errno]: { args: [], returns: "ptr" },
  });
  const symbols: unknown = Reflect.get(Object(opened), "symbols");
  const flock = native(symbols, "flock");
  const errnoLocation = native(symbols, libc.errno);
  const readInt = native(Reflect.get(Object(ffi), "read"), "i32");

  /** Zero, or the error the kernel gave, read before anything else can replace it. */
  function attempt(descriptor: number, operation: number): unknown {
    return flock(descriptor, operation) === 0 ? 0 : readInt(errnoLocation(), 0);
  }

  return {
    tryLock(descriptor, exclusive) {
      const failure = attempt(descriptor, (exclusive ? LOCK_EX : LOCK_SH) | LOCK_NB);
      if (failure === 0) {
        return true;
      }
      if (failure === constants.errno.EWOULDBLOCK) {
        return false;
      }
      throw new Error(`the operating system refused an advisory lock (errno ${failure})`);
    },
    unlock(descriptor) {
      const failure = attempt(descriptor, LOCK_UN);
      if (failure !== 0) {
        throw new Error(`the operating system refused to unlock (errno ${failure})`);
      }
    },
  };
}
