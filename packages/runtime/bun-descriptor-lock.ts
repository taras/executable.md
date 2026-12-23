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
   * Finish making synchronized content durable.
   *
   * On macOS `fsync` leaves content in the drive's own cache, and Bun's `sync`
   * is that call. Deno's asks the drive to empty it, so a record Bun wrote would
   * otherwise survive less than the same record from Deno. Elsewhere `fsync`
   * already asked, and there is nothing more to do.
   */
  flush(descriptor: number): void;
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
  Record<NodeJS.Platform, { library: string; errno: string; closeOnExec: number }>
> = {
  darwin: { library: "/usr/lib/libSystem.B.dylib", errno: "__error", closeOnExec: 0x20006601 },
  linux: { library: "libc.so.6", errno: "__errno_location", closeOnExec: 0x5451 },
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
 * Linux means glibc, which every Linux release target uses; a system whose C
 * library is another one loads nothing and has no lock. Windows locks byte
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
    flush(descriptor) {
      if (process.platform === "darwin") {
        succeeds(() => fcntl(descriptor, F_FULLFSYNC));
      }
    },
  };
}
