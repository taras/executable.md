/**
 * An exclusive file lock taken without waiting.
 *
 * The lock file is created if absent and never unlinked. Unlinking a locked path
 * lets the next caller lock a different file at the same name while this lock is
 * still held. The operating system releases the lock when its process dies, so a
 * free lock is evidence that the previous holder is gone.
 */

import { ensure, type Operation, resource } from "effection";
import { ensureDir } from "@effectionx/fs";
import { dirname } from "node:path";

/**
 * The open lock file this host holds, as much of it as this module uses.
 *
 * Named here rather than referred to as `Deno.FsFile` because this file
 * typechecks under the Node project like every other source, and that project
 * has no `Deno` namespace to name. Every other Deno-only capability in this
 * adapter arrives through a cross-runtime package; advisory locking is the one
 * with no such wrapper, so the shape it needs is stated and reached through the
 * global — a Deno-only adapter naming exactly the Deno it depends on.
 */
export interface AdvisoryLockFile {
  tryLockSync(exclusive: boolean): boolean;
  unlockSync(): void;
  close(): void;
}

interface LockingRuntime {
  openSync(
    path: string,
    options: { read: boolean; write: boolean; create: boolean },
  ): AdvisoryLockFile;
}

/** Open or create a sidecar for reading and writing without truncating it. */
export type AdvisoryLockOpener = (path: string) => AdvisoryLockFile;

/**
 * Whether the global this host found is one that opens files.
 *
 * Asked rather than assumed. Describing the global's type at the point of use
 * would be this module telling its own typechecker what is out there — an
 * assertion the compiler accepts and nothing verifies, which is exactly
 * backwards for a value that arrives from outside every module in this project.
 * So the one property this adapter depends on is checked, and the answer is
 * what narrows.
 *
 * It cannot check further than one call deep: what `openSync` returns is only
 * knowable by calling it. That is the honest boundary of a runtime reached
 * through a global, and it is why the interface above is kept to the three
 * methods this module actually uses.
 */
function opensFiles(candidate: unknown): candidate is LockingRuntime {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof Reflect.get(candidate, "openSync") === "function"
  );
}

/** The runtime that opens lock files, or a refusal where there is none. */
export function locking(): LockingRuntime {
  const runtime: unknown = Reflect.get(globalThis, "Deno");
  if (!opensFiles(runtime)) {
    throw new Error(
      "this host takes an advisory lock through the Deno runtime, and no Deno runtime that opens " +
        "files is present.",
    );
  }
  return runtime;
}

/** Unlock and close a held lock file. */
export function releaseAdvisoryLock(file: AdvisoryLockFile): void {
  try {
    file.unlockSync();
  } finally {
    file.close();
  }
}

/**
 * Take the exclusive lock at `path`, or report that another holder has it.
 *
 * The file is closed immediately when the lock is refused: a descriptor that
 * holds nothing has nothing to release, and keeping it open until the scope
 * ends would make a refusal cost the caller a handle it never acquired.
 *
 * The release is registered before the file is opened
 * so no acquisition and no cancellation between the open and the lock can
 * leave an open or locked file nothing owns. Registering it afterwards is the
 * ordering a descriptor outliving its owner comes from: `ensure` suspends, and
 * an owner halted while it registers unwinds with no cleanup on it at all.
 */
export function useAdvisoryLock(
  path: string,
  open: AdvisoryLockOpener = (name) =>
    locking().openSync(name, { read: true, write: true, create: true }),
): Operation<AdvisoryLockFile | undefined> {
  return resource<AdvisoryLockFile | undefined>(function* (provide) {
    yield* ensureDir(dirname(path));

    let file: AdvisoryLockFile | undefined;
    let locked = false;
    let closed = false;
    yield* ensure(() => {
      if (file === undefined || closed) {
        return;
      }
      closed = true;
      if (locked) {
        releaseAdvisoryLock(file);
      } else {
        file.close();
      }
    });

    file = open(path);
    try {
      locked = file.tryLockSync(true);
    } catch (error) {
      closed = true;
      file.close();
      throw error;
    }
    if (!locked) {
      closed = true;
      file.close();
      yield* provide(undefined);
      return;
    }

    yield* provide(file);
  });
}
