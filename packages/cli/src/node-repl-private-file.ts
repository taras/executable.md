import { open, rename, rm } from "node:fs/promises";
import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { ReplHost } from "./repl/host.ts";
import type { PrivateFileWriteRequest } from "./repl/host.ts";

interface PrivateFileHandle {
  writeFile(data: string, encoding: "utf8"): Promise<void>;
  close(): Promise<void>;
}

interface PrivateFileNativeFs {
  openExclusive(path: string, mode: number): Promise<PrivateFileHandle>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/**
 * Native `node:fs/promises` handle primitives used by {@link useNodeReplPrivateFile}.
 *
 * Exported so boundary tests can wrap real descriptor writes, exclusive creates,
 * renames and unlinks with post-start settlement gates.
 */
export const nodePrivateFileOperations: PrivateFileNativeFs = {
  openExclusive: (path, mode) => open(path, "wx", mode),
  rename: (from, to) => rename(from, to),
  remove: (path) => rm(path, { force: true }),
};

/** Install handle-owned 0o600 private session file operations on {@link ReplHost}. */
export function* useNodeReplPrivateFile(
  native: PrivateFileNativeFs = nodePrivateFileOperations,
): Operation<void> {
  yield* ReplHost.around(
    {
      writePrivateFile: ([request]) => writePrivateFile(request, native),
      removePrivateFile: ([path]) => removePrivateFile(path, native),
    },
    { at: "min" },
  );
}

function ignore(): undefined {
  return undefined;
}

function joined<T>(start: () => Promise<T>): Operation<T> {
  return scoped(function* () {
    let pending: Promise<T> | undefined;
    yield* ensure(function* () {
      if (pending !== undefined) {
        yield* until(pending.then(ignore, ignore));
        pending = undefined;
      }
    });
    pending = start();
    const value = yield* until(pending);
    pending = undefined;
    return value;
  });
}

function writePrivateFile(
  request: PrivateFileWriteRequest,
  native: PrivateFileNativeFs,
): Operation<"written" | "stale"> {
  const { temporary, target, content, shouldPublish } = request;
  return scoped(function* () {
    let opening: Promise<PrivateFileHandle> | undefined;
    let handle: PrivateFileHandle | undefined;
    let writing: Promise<void> | undefined;
    let closing: Promise<void> | undefined;
    let renaming: Promise<void> | undefined;
    let created = false;
    let published = false;

    // Registered before any native call starts: teardown joins every started
    // create, handle write, close and rename before unlinking `temporary`, so a
    // late create leaves no orphan and a late write stays on the 0o600 handle.
    yield* ensure(function* () {
      if (writing !== undefined) {
        yield* until(writing.then(ignore, ignore));
        writing = undefined;
      }
      if (closing !== undefined) {
        yield* until(closing.then(ignore, ignore));
        closing = undefined;
      }
      if (handle === undefined && opening !== undefined) {
        const opened = yield* until(opening.then((file) => file, ignore));
        opening = undefined;
        if (opened !== undefined) {
          handle = opened;
          created = true;
        }
      }
      if (handle !== undefined) {
        const toClose = handle;
        handle = undefined;
        yield* until(toClose.close().then(ignore, ignore));
      }
      if (renaming !== undefined) {
        const settled = yield* until(
          renaming.then(
            () => true,
            () => false,
          ),
        );
        renaming = undefined;
        if (settled) {
          published = true;
        }
      }
      if (created && !published) {
        yield* joined(() => native.remove(temporary));
      }
    });

    const openPromise = native.openExclusive(temporary, 0o600);
    opening = openPromise;
    const opened = yield* until(openPromise);
    opening = undefined;
    handle = opened;
    created = true;

    const writePromise = opened.writeFile(content, "utf8");
    writing = writePromise;
    yield* until(writePromise);
    writing = undefined;

    const closePromise = opened.close();
    handle = undefined;
    closing = closePromise;
    yield* until(closePromise);
    closing = undefined;

    if (shouldPublish !== undefined && !shouldPublish()) {
      return "stale";
    }

    const renamePromise = native.rename(temporary, target);
    renaming = renamePromise;
    yield* until(renamePromise);
    renaming = undefined;
    published = true;
    return "written";
  });
}

function removePrivateFile(path: string, native: PrivateFileNativeFs): Operation<void> {
  return joined(() => native.remove(path));
}
