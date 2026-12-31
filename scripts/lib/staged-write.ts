/**
 * Replace a file through a staging copy of this invocation's own.
 *
 * Two hazards, one mechanism.
 *
 * The staged name carries a UUID because the file being replaced is shared:
 * two preparations running at once, in two worktrees or two terminals, would
 * otherwise stage to the same path, and one would delete the other's file
 * mid-write.
 *
 * Cleanup waits for the staging write before removing it. `@effectionx/fs`
 * writes through a promise adapted with `until()`, and halting stops
 * *observing* that promise rather than the write behind it — so a removal
 * issued from `ensure()` races the write it is undoing, and losing that race
 * leaves the staged file on disk forever. Waiting on the write means holding
 * it, and no `@effectionx/fs` operation hands its promise back, so this module
 * calls `node:fs/promises` directly. `FileWrites` is the seam through which a
 * test drives a write that has started and not yet settled, and `FileRenames`
 * the one for a rename.
 *
 * The rename is what makes the replacement atomic: a reader opening the target
 * sees every old byte or every new one, never a truncated file. Cleanup waits for
 * a rename that has started as it does for the write, because the target may
 * still change until that rename settles.
 */
import { createContext, ensure, scoped, until } from "effection";
import type { Context, Operation } from "effection";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export type WriteFile = (path: URL, contents: string) => Promise<void>;

export const FileWrites: Context<WriteFile> = createContext<WriteFile>(
  "staged-write.file-writes",
  (path, contents) => writeFile(path, contents),
);

export type RenameFile = (from: URL, to: URL) => Promise<void>;

export const FileRenames: Context<RenameFile> = createContext<RenameFile>(
  "staged-write.file-renames",
  (from, to) => rename(from, to),
);

export const StagedCleanupReports: Context<(message: string) => void> = createContext(
  "staged-write.cleanup-reports",
  (message) => console.error(message),
);

/** Settles when `promise` does, whether it resolves or rejects. */
function settled(promise: Promise<unknown>): Operation<void> {
  return until(promise.then(ignore, ignore));
}

function ignore(): void {}

function stagedPath(path: URL): URL {
  const name = path.pathname.split("/").pop();
  return new URL(`${name}.${crypto.randomUUID()}.staged`, path);
}

/**
 * Write `contents` over `path`, staging it beside the target first.
 *
 * The staged file belongs to this invocation on every exit path — return,
 * error, and halt — and a concurrent invocation's staging is never touched.
 */
export function* replaceThroughStaging(path: URL, contents: string): Operation<void> {
  const write = yield* FileWrites.expect();
  const replace = yield* FileRenames.expect();
  const reportCleanup = yield* StagedCleanupReports.expect();
  const staged = stagedPath(path);

  let pending: Promise<unknown> = Promise.resolve();
  let failed = false;
  yield* ensure(function* () {
    yield* settled(pending);
    try {
      yield* until(rm(staged, { force: true }));
    } catch (error) {
      if (!failed) {
        throw error;
      }
      try {
        reportCleanup(`staged publication cleanup failed at ${fileURLToPath(staged)}`);
      } catch {
        // Reporting is secondary to the publication failure already in flight.
      }
    }
  });

  try {
    pending = write(staged, contents);
    yield* until(pending);
    pending = replace(staged, path);
    yield* until(pending);
  } catch (error) {
    failed = true;
    throw error;
  }
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function present(path: URL): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Replace the directory `path` with exactly `files`, staged beside it.
 *
 * Two renames swap the directories, so a reader never sees a partial set. Every
 * host call is held in `pending` until it settles; teardown then reads the
 * filesystem rather than flags, because a rename this invocation stopped
 * observing may still have completed. A moved-aside previous directory returns
 * unless the complete replacement is already in place. Cleanup that fails is
 * reported after the failure it was cleaning up, and says where the files are.
 */
export function replaceDirectoryThroughStaging(
  path: URL,
  files: Readonly<Record<string, string>>,
): Operation<void> {
  return scoped(function* () {
    const write = yield* FileWrites.expect();
    const replace = yield* FileRenames.expect();
    const name = path.pathname.split("/").pop();
    const id = crypto.randomUUID();
    const staged = new URL(`${name}.${id}.staged`, path);
    const previous = new URL(`${name}.${id}.previous`, path);

    let pending: Promise<unknown> = Promise.resolve();
    let failure: unknown;
    yield* ensure(function* () {
      yield* settled(pending);
      const problems: string[] = [];
      if (yield* until(present(previous))) {
        const replaced = yield* until(present(path));
        try {
          yield* until(
            replaced ? rm(previous, { recursive: true, force: true }) : rename(previous, path),
          );
        } catch (error) {
          const kept = replaced ? "is replaced" : "could not be put back";
          problems.push(
            `${fileURLToPath(path)} ${kept}; its previous files are still in ${fileURLToPath(previous)}: ${why(error)}`,
          );
        }
      }
      try {
        yield* until(rm(staged, { recursive: true, force: true }));
      } catch (error) {
        problems.push(`${fileURLToPath(staged)} could not be removed: ${why(error)}`);
      }
      if (problems.length > 0) {
        const first = failure === undefined ? [] : [why(failure)];
        throw new Error([...first, ...problems].join("\n"), { cause: failure });
      }
    });

    try {
      pending = mkdir(staged);
      yield* until(pending);
      for (const file of Object.keys(files).sort()) {
        if (!/^[A-Za-z0-9_.-]+$/.test(file)) {
          throw new Error(`Unexpected staged file name: ${file}`);
        }
        pending = write(new URL(`${name}.${id}.staged/${file}`, path), files[file]!);
        yield* until(pending);
      }
      if (yield* until(present(path))) {
        pending = replace(path, previous);
        yield* until(pending);
      }
      pending = replace(staged, path);
      yield* until(pending);
    } catch (error) {
      failure = error;
      throw error;
    }
  });
}
