/**
 * The exclusive file locks this host takes beside a run.
 *
 * Two callers need one, and they need opposite answers to the same question.
 * A workflow executor asks "may I advance this run", and being told to wait
 * would turn "somebody else is executing it" into a hang, so its acquisition
 * refuses immediately. Recovery coordination asks "may I touch this database
 * and its journal as a pair", where the other holder is finishing in
 * milliseconds and refusing would fail an inspection that only had to wait.
 * Both are the same operating-system primitive, so the file shape, the runtime
 * narrowing and the release live here once and each acquisition states its own
 * waiting behavior.
 *
 * Neither unlinks its file. Unlinking a locked path lets the next caller create
 * and lock a different file at the same name while this lock is still held, so
 * the sidecar is created if absent and then left, empty, for whoever comes next.
 *
 * The kernel is what makes this survive a lost host. A process that is killed
 * runs no cleanup, and the operating system releases its locks anyway; that
 * released lock is the only evidence an acquisition accepts that the previous
 * holder is gone.
 */

import { ensure, type Operation, resource, sleep } from "effection";
import { ensureDir } from "@effectionx/fs";
import { dirname } from "node:path";
import {
  type AdvisoryLockFile,
  locking,
  releaseAdvisoryLock,
} from "../../../../packages/git/src/deno/run-composition/advisory-lock.ts";

export {
  type AdvisoryLockFile,
  releaseAdvisoryLock,
  useAdvisoryLock,
} from "../../../../packages/git/src/deno/run-composition/advisory-lock.ts";

/** How long a waiting acquisition rests before asking again. */
const RETRY_INTERVAL = 10;

/**
 * Wait for the exclusive lock at `path` and hand it to an owner that outlives
 * this call.
 *
 * Shared or exclusive, because the two owners of a pair are not symmetric. Any
 * number of connections may be open at once — deciding who may *advance* a run
 * is the executor lock's separate question — so a connection takes this shared.
 * Inspection copying the pair needs every one of them to be still, so it takes
 * it exclusive and waits.
 *
 * A scope-bound hold cannot express a lock that belongs to a cached connection:
 * that connection outlives the call that opened it, and so must its lock. The
 * caller therefore releases explicitly, and the only safe place to do that is
 * wherever it closes the thing the lock belongs to.
 *
 * Nothing is leaked by cancelling the wait. Until the lock is taken this holds
 * only an open descriptor, and the `finally` closes it; once it is taken the
 * handoff has happened and the owner is responsible for it.
 */
export function* takeAdvisoryLock(
  path: string,
  { exclusive }: { exclusive: boolean },
): Operation<AdvisoryLockFile> {
  yield* ensureDir(dirname(path));

  let file: AdvisoryLockFile | undefined;
  let locked = false;
  let handed = false;
  try {
    file = locking().openSync(path, { read: true, write: true, create: true });
    while (!locked) {
      locked = file.tryLockSync(exclusive);
      if (!locked) {
        yield* sleep(RETRY_INTERVAL);
      }
    }
    handed = true;
    return file;
  } finally {
    if (!handed && file !== undefined) {
      if (locked) {
        releaseAdvisoryLock(file);
      } else {
        file.close();
      }
    }
  }
}

/**
 * Wait for the exclusive lock at `path`, asking again until it is free.
 *
 * Waiting is cooperative on purpose. `lockSync` would block the whole
 * interpreter, so nothing else in this process — including the owner this
 * caller is waiting for, and including a cancellation aimed at this scope —
 * would make progress until the host returned. Sleeping between attempts keeps
 * every one of those live.
 *
 * The release is registered before the file is opened, so no acquisition and no
 * cancellation of the wait can leave an open or locked file nothing owns.
 */
export function useWaitingAdvisoryLock(path: string): Operation<void> {
  return resource<void>(function* (provide) {
    yield* ensureDir(dirname(path));

    let file: AdvisoryLockFile | undefined;
    let locked = false;
    yield* ensure(() => {
      if (file === undefined) {
        return;
      }
      if (locked) {
        releaseAdvisoryLock(file);
      } else {
        file.close();
      }
    });

    file = locking().openSync(path, { read: true, write: true, create: true });
    while (!locked) {
      locked = file.tryLockSync(true);
      if (!locked) {
        yield* sleep(RETRY_INTERVAL);
      }
    }

    yield* provide(undefined);
  });
}
