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

import { fsync } from "node:fs";
import { constants } from "node:os";
import process from "node:process";
import { promisify } from "node:util";

interface DescriptorLock {
  /**
   * Take the lock, or answer `false` when another holder excludes it.
   *
   * The descriptor becomes close-on-exec first. A lock belongs to the open file,
   * so a spawned child that inherited it would keep the lock after its holder
   * died. Bun 1.5 opens files that way and earlier versions do not.
   */
  tryLock(descriptor: number, exclusive: boolean): boolean;
  unlock(descriptor: number): void;
  /**
   * Make written content durable, as Deno's `FsFile.sync` does.
   *
   * On macOS that is `F_FULLFSYNC` alone: `fsync`, which is what Bun's own call
   * makes, leaves content in the drive's cache. A filesystem that cannot do it
   * raises here because it raises under Deno too, and settling for `fsync` would
   * report a durability the record does not have.
   */
  sync(descriptor: number): Promise<void>;
}

const LOCK_SH = 1;
const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;
const F_FULLFSYNC = 51;

/**
 * `closeOnExec` is `FIOCLEX`, not `fcntl(F_SETFD)`: that one takes a variadic
 * argument, which macOS on arm64 passes where `bun:ffi` does not put it.
 */
const LIBC: Partial<
  Record<
    NodeJS.Platform,
    { library: string; errno: string; closeOnExec: number; requires?: string }
  >
> = {
  darwin: { library: "/usr/lib/libSystem.B.dylib", errno: "__error", closeOnExec: 0x20006601 },
  // musl answers glibc's library name with itself, so the name alone does not
  // say which one loaded. Only glibc has this function.
  linux: {
    library: "libc.so.6",
    errno: "__errno_location",
    closeOnExec: 0x5451,
    requires: "gnu_get_libc_version",
  },
};

const fsyncDescriptor = promisify(fsync);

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
 * Linux means glibc, which every Linux release target uses; a system with
 * another C library has no lock here. Windows locks byte
 * ranges of a native handle rather than a descriptor, so it is absent here and
 * never approximated.
 *
 * A host creates this once and keeps it. Each call binds the library again.
 */
export function createBunDescriptorLock(): DescriptorLock | undefined {
  const ffi: unknown = process.getBuiltinModule("bun:ffi");
  const libc = LIBC[process.platform];
  if (ffi === undefined || libc === undefined) {
    return undefined;
  }
  const dlopen = native(ffi, "dlopen");
  let opened: unknown;
  try {
    opened = dlopen(libc.library, {
      flock: { args: ["i32", "i32"], returns: "i32" },
      ioctl: { args: ["i32", "u64"], returns: "i32" },
      fcntl: { args: ["i32", "i32"], returns: "i32" },
      [libc.errno]: { args: [], returns: "ptr" },
      ...(libc.requires === undefined ? {} : { [libc.requires]: { args: [], returns: "ptr" } }),
    });
  } catch {
    return undefined;
  }
  const symbols: unknown = Reflect.get(Object(opened), "symbols");
  const flock = native(symbols, "flock");
  const ioctl = native(symbols, "ioctl");
  const fcntl = native(symbols, "fcntl");
  const memory = native(ffi, "toArrayBuffer")(native(symbols, libc.errno)(), 0, 4);
  if (!(memory instanceof ArrayBuffer)) {
    throw new Error("bun:ffi gave no view of errno to read a lock failure from");
  }
  // This thread's own errno, so reading it needs no second native call that
  // could replace it.
  const errno = new Int32Array(memory);

  /**
   * Whether the call succeeded, or `false` for the one failure `expected` names.
   *
   * Errno is cleared first, so a failure that reports nothing raises instead of
   * borrowing the reason an earlier call left there.
   */
  function succeeds(call: () => unknown, expected?: number): boolean {
    for (;;) {
      errno[0] = 0;
      const result = call();
      const failure = errno[0];
      if (result === 0) {
        return true;
      }
      if (result === -1 && failure === constants.errno.EINTR) {
        continue;
      }
      if (result === -1 && failure === expected) {
        return false;
      }
      throw new Error(`an advisory lock call answered ${String(result)} (errno ${failure})`);
    }
  }

  return {
    tryLock(descriptor, exclusive) {
      succeeds(() => ioctl(descriptor, libc.closeOnExec));
      const operation = (exclusive ? LOCK_EX : LOCK_SH) | LOCK_NB;
      return succeeds(() => flock(descriptor, operation), constants.errno.EWOULDBLOCK);
    },
    unlock(descriptor) {
      succeeds(() => flock(descriptor, LOCK_UN));
    },
    sync(descriptor) {
      return process.platform === "darwin"
        ? Promise.resolve().then(() => {
            succeeds(() => fcntl(descriptor, F_FULLFSYNC));
          })
        : fsyncDescriptor(descriptor);
    },
  };
}
