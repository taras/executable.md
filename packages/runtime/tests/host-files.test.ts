/**
 * Tier HF — the host `API.Files` provider.
 *
 * These drive the provider directly rather than through a document, because
 * what they assert is the contract a component cannot see: which phase a
 * failure came from, that an ordinary condition is an `Err` and never a throw,
 * that a missing provider throws and never falls back, and where the host
 * guarantee actually stops.
 *
 * The replacement cases are the last of those. The host contract holds while
 * the pathname namespace is stable, and the adapter's test-only observer is
 * what makes "stable" falsifiable: it swaps part of the tree between the
 * moment the adapter observes a path and the moment it uses one,
 * synchronously, with no sleeping and no racing. What they prove is the
 * documented weakness, not a containment guarantee.
 *
 * `mkdtemp`, `realpath`, `symlink`, `lstat`, and `readdir` have no
 * `@effectionx/fs` equivalent; everything else goes through it.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  ensure,
  lift,
  Ok,
  race,
  resource,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation, Result } from "effection";
import { exists, FsApi, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { renameSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import process from "node:process";
import { API } from "../apis.ts";
import {
  captureHostFilesAccess,
  hostFileAccessReason,
  hostFilesHandler,
  useHostFiles,
} from "../host-files.ts";
import { Permissions } from "../permissions.ts";
import type { HostFilesAccess, HostFilesEvent } from "../host-files.ts";
import {
  FILES_ERROR,
  FILES_WRITE_SUCCESS,
  Files,
  FilesProviderUnavailableError,
  parseFileWriteFailure,
  parseFileWriteSuccess,
  parseFilesFailure,
  parseFilesFatal,
} from "../files.ts";
import type { FilesHandler } from "../files.ts";

/** A workspace, and a directory beside it that is deliberately out of reach. */
interface Fixture {
  root: string;
  workspace: string;
  outside: string;
}

function useFixture(): Operation<Fixture> {
  return resource(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "hf-test-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    yield* until(mkdir(workspace));
    yield* until(mkdir(outside));
    yield* provide({ root, workspace, outside });
  });
}

/**
 * A directory symlink, spelled the way the running platform accepts one.
 *
 * A junction is what Windows gives an unprivileged process, and it is the
 * reparse point the guarantee statement names; everywhere else it is an
 * ordinary directory symlink.
 */
const DIRECTORY_LINK = process.platform === "win32" ? "junction" : "dir";

function linkDirectory(target: string, path: string): Operation<void> {
  return until(symlink(target, path, DIRECTORY_LINK));
}

function handler(observe?: (event: HostFilesEvent) => void): FilesHandler {
  return hostFilesHandler(observe === undefined ? {} : { observe });
}

function failed<T>(result: Result<T>): unknown {
  if (result.ok) {
    throw new Error("expected a failure, got a value");
  }
  return result.error;
}

function value<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/** Everything in a directory, sorted, so an assertion names a set. */
function* entries(directory: string): Operation<string[]> {
  return (yield* until(readdir(directory))).sort();
}

/** Create each file beneath `root`, along with the directories above it. */
function* plant(root: string, paths: string[]): Operation<void> {
  for (const path of paths) {
    yield* until(mkdir(dirname(join(root, path)), { recursive: true }));
    yield* writeTextFile(join(root, path), path);
  }
}

/** What a search answers, and how many directories it read to answer it. */
function* searchCounting(
  cwd: string,
  include: string[],
  exclude: string[] = [],
  options: { access?: HostFilesAccess } = {},
): Operation<{ paths: string[]; reads: number }> {
  let reads = 0;
  const files = hostFilesHandler({
    ...options,
    observe(event) {
      if (event.operation === "glob" && event.phase === "read-dir") {
        reads += 1;
      }
    },
  });
  const paths = value(yield* files.globFiles({ cwd, include, exclude }));
  return { paths, reads };
}

/** A platform error shaped like the ones that leak: a code, and a path. */
const PLANTED = "/planted/absolute/path/secret.txt";

function planted(code: string): Error {
  return Object.assign(new Error(`${code}: operation failed, at '${PLANTED}'`), { code });
}

/**
 * The first Files infrastructure failure in a thrown graph.
 *
 * A destructor failure arrives wrapped in whatever Effection collected it with,
 * so a test that only inspected the top of the graph would assert about the
 * wrapper. Core owns the real traversal; this is the small local one a runtime
 * test can have without importing the engine.
 */
function firstFilesFatal(error: unknown, seen = new Set<unknown>()): unknown {
  if (parseFilesFatal(error) !== undefined) {
    return error;
  }
  if (typeof error !== "object" || error === null || seen.has(error)) {
    return undefined;
  }
  seen.add(error);
  const causes =
    error instanceof AggregateError
      ? error.errors
      : error instanceof Error && error.cause !== undefined
        ? [error.cause]
        : [];
  for (const cause of causes) {
    const found = firstFilesFatal(cause, seen);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** Every field a failure carries, as one string, for a leak assertion. */
function inspected(error: unknown): string {
  return JSON.stringify({
    message: error instanceof Error ? error.message : String(error),
    data: error instanceof Error && "data" in error ? error.data : undefined,
  });
}

describe("Tier HF — host Files provider", () => {
  // HF1: the preliminary check is arithmetic. It has to be, because it runs
  // before a write's children and its whole job is to cost nothing.
  it("HF1: checkFilePath refuses inadmissible paths with no filesystem access", function* () {
    const fixture = yield* useFixture();
    const touched: string[] = [];

    yield* scoped(function* () {
      yield* API.Fs.around({
        *stat([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *realpath([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *readTextFile([path], next) {
          touched.push(path);
          return yield* next(path);
        },
      });
      const files = handler();

      for (const [path, reason] of [
        ["", "empty-path"],
        [join(fixture.outside, "secret.txt"), "absolute-path"],
        ["../outside/secret.txt", "lexical-escape"],
      ]) {
        const result = yield* files.checkFilePath({ cwd: fixture.workspace, path });
        expect(parseFilesFailure(failed(result))).toEqual({
          type: FILES_ERROR,
          operation: "check-file-path",
          phase: "lexical",
          reason,
        });
      }

      // And an admissible path answers with nothing usable.
      const admitted = yield* files.checkFilePath({ cwd: fixture.workspace, path: "notes.md" });
      expect(admitted).toEqual({ ok: true, value: undefined });
    });

    expect(touched).toEqual([]);
  });

  // HF2: the ordinary round trip, and the shape a success has.
  it("HF2: a write commits and reads back, reporting a validated outcome", function* () {
    const fixture = yield* useFixture();
    const files = handler();

    const written = yield* files.writeTextFile({
      cwd: fixture.workspace,
      path: "nested/notes.md",
      content: "first",
    });
    expect(parseFileWriteSuccess(value(written))).toEqual({
      type: FILES_WRITE_SUCCESS,
      publication: "host-committed",
    });

    const read = yield* files.readTextFile({ cwd: fixture.workspace, path: "nested/notes.md" });
    expect(value(read)).toBe("first");
    // The commit consumed the temporary, so nothing is left beside the file.
    expect(yield* entries(join(fixture.workspace, "nested"))).toEqual(["notes.md"]);
  });

  // HF3: the search's document-facing shape. Sorting and deduplication are the
  // provider's, so a document that branches on a listing branches the same way
  // wherever it runs.
  it("HF3: globFiles returns sorted, deduplicated regular files", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "zebra.md"), "z");
    yield* writeTextFile(join(fixture.workspace, "Beta.md"), "b");
    yield* until(mkdir(join(fixture.workspace, "one")));
    yield* writeTextFile(join(fixture.workspace, "one/middle.md"), "m");
    yield* until(symlink(join(fixture.workspace, "Beta.md"), join(fixture.workspace, "link.md")));

    const found = yield* handler().globFiles({
      cwd: fixture.workspace,
      include: ["**/*.md", "**/*.md"],
      exclude: [],
    });

    // A symbolic link is a link rather than a file, so it is not a result.
    expect(value(found)).toEqual(["Beta.md", "one/middle.md", "zebra.md"]);
  });

  // HF4: every ordinary failure is a Result. Nothing throws, and nothing the
  // platform said reaches the caller — a code that is not recognized selects
  // the generic reason rather than being carried across.
  it("HF4: platform failures become structured Errs, and leak nothing", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "existing");

    const cases: Array<{
      code: string;
      install: () => Operation<void>;
      expected: { phase: string; reason: string };
    }> = [
      {
        code: "ELOOP",
        expected: { phase: "resolution", reason: "too-many-symlinks" },
        *install() {
          yield* API.Fs.around({
            *realpath([path], next) {
              if (path.endsWith("notes.md")) {
                throw planted("ELOOP");
              }
              return yield* next(path);
            },
          });
        },
      },
      {
        code: "EACCES",
        expected: { phase: "target", reason: "permission-denied" },
        *install() {
          yield* API.Fs.around({
            *stat([path], next) {
              if (path.endsWith("notes.md")) {
                throw planted("EACCES");
              }
              return yield* next(path);
            },
          });
        },
      },
      {
        code: "ENOTAREALCODE",
        expected: { phase: "access", reason: "operation-failed" },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *readTextFile() {
              throw planted("ENOTAREALCODE");
            },
          });
        },
      },
    ];

    for (const shape of cases) {
      yield* scoped(function* () {
        yield* shape.install();
        const result = yield* handler().readTextFile({
          cwd: fixture.workspace,
          path: "notes.md",
        });
        const error = failed(result);
        expect(parseFilesFailure(error)).toEqual({
          type: FILES_ERROR,
          operation: "read",
          phase: shape.expected.phase,
          reason: shape.expected.reason,
        });
        const text = inspected(error);
        expect(text).not.toContain(PLANTED);
        expect(text).not.toContain(shape.code);
        expect(text).not.toContain(fixture.workspace);
      });
    }
  });

  // HF5: the write's phase table. Which phase a write stopped at is the only
  // thing that decides what may be said about the target, so each one is
  // produced from the outside and its whole structure checked.
  it("HF5: each write phase reports a valid, phase-consistent outcome", function* () {
    const fixture = yield* useFixture();

    const cases: Array<{
      name: string;
      install?: () => Operation<void>;
      path?: string;
      prepare?: () => Operation<void>;
      expected: Record<string, unknown>;
    }> = [
      {
        name: "lexical",
        path: "../outside/planted.txt",
        expected: { phase: "lexical", reason: "lexical-escape", target: "unchanged" },
      },
      {
        name: "target",
        path: "adirectory",
        *prepare() {
          yield* until(mkdir(join(fixture.workspace, "adirectory")));
        },
        expected: { phase: "target", reason: "directory", target: "unchanged" },
      },
      {
        name: "parents",
        expected: { phase: "parents", reason: "read-only", target: "unchanged" },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *ensureDir() {
              throw planted("EROFS");
            },
          });
        },
      },
      {
        name: "temporary",
        expected: { phase: "temporary", reason: "no-space", target: "unchanged" },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *writeTextFile() {
              throw planted("ENOSPC");
            },
          });
        },
      },
      {
        name: "commit",
        expected: { phase: "commit", reason: "cross-device", target: "commit-unknown" },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *rename() {
              throw planted("EXDEV");
            },
          });
        },
      },
      {
        name: "cleanup",
        expected: { phase: "cleanup", cleanup: "permission-denied", target: "committed" },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *remove() {
              throw planted("EPERM");
            },
          });
        },
      },
      {
        name: "commit and cleanup together",
        expected: {
          phase: "commit",
          reason: "cross-device",
          cleanup: "permission-denied",
          target: "commit-unknown",
        },
        *install() {
          yield* API.Fs.around({
            // deno-lint-ignore require-yield
            *rename() {
              throw planted("EXDEV");
            },
            // deno-lint-ignore require-yield
            *remove() {
              throw planted("EPERM");
            },
          });
        },
      },
    ];

    for (const shape of cases) {
      if (shape.prepare) {
        yield* shape.prepare();
      }
      yield* scoped(function* () {
        if (shape.install) {
          yield* shape.install();
        }
        const result = yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: shape.path ?? `${shape.name.replace(/ /g, "-")}.txt`,
          content: "replacement",
        });
        const parsed = parseFileWriteFailure(failed(result));
        expect(parsed).toEqual({
          type: FILES_ERROR,
          operation: "write",
          ...shape.expected,
        });
        expect(inspected(failed(result))).not.toContain(PLANTED);
      });
    }
  });

  // HF6: containment, judged against what the adapter can observe. A symlink
  // out is refused at resolution for both forms, and the destination is never
  // named — reporting where a link pointed would perform the escape.
  it("HF6: a symlink leaving the working directory is refused, naming nothing", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.outside, "secret.txt"), "SECRET");
    yield* until(symlink(join(fixture.outside, "secret.txt"), join(fixture.workspace, "escape")));
    const files = handler();

    const read = yield* files.readTextFile({ cwd: fixture.workspace, path: "escape" });
    expect(parseFilesFailure(failed(read))?.reason).toBe("resolved-escape");
    expect(inspected(failed(read))).not.toContain("SECRET");
    expect(inspected(failed(read))).not.toContain(fixture.outside);

    const written = yield* files.writeTextFile({
      cwd: fixture.workspace,
      path: "escape",
      content: "planted",
    });
    expect(parseFileWriteFailure(failed(written))).toEqual({
      type: FILES_ERROR,
      operation: "write",
      phase: "resolution",
      reason: "resolved-escape",
      target: "unchanged",
    });
    expect(yield* readTextFile(join(fixture.outside, "secret.txt"))).toBe("SECRET");
  });

  // HF7: an internal link is followed rather than replaced, which is what makes
  // reading back through either name agree.
  it("HF7: an internal symlink is followed for a write", function* () {
    const fixture = yield* useFixture();
    yield* until(mkdir(join(fixture.workspace, "real")));
    yield* writeTextFile(join(fixture.workspace, "real/target.txt"), "original");
    yield* until(
      symlink(join(fixture.workspace, "real/target.txt"), join(fixture.workspace, "link.txt")),
    );

    yield* handler().writeTextFile({
      cwd: fixture.workspace,
      path: "link.txt",
      content: "replaced",
    });

    expect(yield* readTextFile(join(fixture.workspace, "real/target.txt"))).toBe("replaced");
    expect((yield* until(lstat(join(fixture.workspace, "link.txt")))).isSymbolicLink()).toBe(true);
  });

  // HF8: a dangling final link is the one hole resolution cannot close — there
  // is nothing to resolve — and the temporary plus rename is what closes it.
  // The link is replaced rather than followed to wherever it pointed.
  it("HF8: a write replaces a dangling symlink instead of following it", function* () {
    const fixture = yield* useFixture();
    yield* until(symlink(join(fixture.outside, "absent.txt"), join(fixture.workspace, "dangling")));

    const written = yield* handler().writeTextFile({
      cwd: fixture.workspace,
      path: "dangling",
      content: "content",
    });

    expect(parseFileWriteSuccess(value(written))?.publication).toBe("host-committed");
    expect(yield* readTextFile(join(fixture.workspace, "dangling"))).toBe("content");
    expect((yield* until(lstat(join(fixture.workspace, "dangling")))).isSymbolicLink()).toBe(false);
    expect(yield* exists(join(fixture.outside, "absent.txt"))).toBe(false);
  });

  // HF32: a write replaces the file rather than its permissions. The rename
  // would otherwise publish whatever the temporary was created with.
  if (process.platform !== "win32") {
    it("HF32: a replaced file keeps its permission bits, and a new one gets the host's own", function* () {
      const fixture = yield* useFixture();
      const target = join(fixture.workspace, "script.sh");
      const modeOf = function* (path: string): Operation<string> {
        return ((yield* until(stat(path))).mode & 0o7777).toString(8);
      };
      for (const [before, after] of [
        [0o755, "755"],
        [0o600, "600"],
        [0o444, "444"],
        [0o4755, "755"],
      ] as const) {
        yield* rm(target, { force: true });
        yield* until(writeFile(target, "before"));
        yield* until(chmod(target, before));
        value(
          yield* handler().writeTextFile({
            cwd: fixture.workspace,
            path: "script.sh",
            content: "after",
            expectedContent: "before",
          }),
        );
        expect(yield* readTextFile(target)).toBe("after");
        expect(yield* modeOf(target)).toBe(after);
      }

      yield* until(chmod(target, 0o750));
      yield* until(symlink(target, join(fixture.workspace, "link.sh")));
      value(
        yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: "link.sh",
          content: "through the link",
        }),
      );
      expect(yield* modeOf(target)).toBe("750");

      yield* until(writeFile(join(fixture.workspace, "ordinary.txt"), ""));
      value(
        yield* handler().writeTextFile({ cwd: fixture.workspace, path: "new.txt", content: "" }),
      );
      expect(yield* modeOf(join(fixture.workspace, "new.txt"))).toBe(
        yield* modeOf(join(fixture.workspace, "ordinary.txt")),
      );
      expect(yield* entries(fixture.workspace)).toEqual([
        "link.sh",
        "new.txt",
        "ordinary.txt",
        "script.sh",
      ]);
    });

    it("HF32b: permissions that cannot be carried over leave the previous file", function* () {
      const fixture = yield* useFixture();
      const target = join(fixture.workspace, "script.sh");
      yield* until(writeFile(target, "before"));
      yield* until(chmod(target, 0o755));

      const result = yield* scoped(function* () {
        yield* FsApi.around({
          *stat([path], next) {
            if (String(path).endsWith(".tmp")) {
              throw planted("EACCES");
            }
            return yield* next(path);
          },
        });
        return yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: "script.sh",
          content: "after",
        });
      });

      expect(parseFileWriteFailure(failed(result))).toEqual({
        type: FILES_ERROR,
        operation: "write",
        phase: "temporary",
        reason: "permission-denied",
        target: "unchanged",
      });
      expect(inspected(failed(result))).not.toContain(PLANTED);
      expect(yield* readTextFile(target)).toBe("before");
      expect((yield* until(stat(target))).mode & 0o777).toBe(0o755);
      expect(yield* entries(fixture.workspace)).toEqual(["script.sh"]);
    });
  }

  // HF9: the observer's own contract. Production installs no observer, so this
  // fixes what a test may rely on: the private phases, in order, once each.
  it("HF9: the observer reports each private phase in order", function* () {
    const fixture = yield* useFixture();
    const seen: string[] = [];
    const files = handler((event) => seen.push(`${event.operation}.${event.phase}`));

    yield* files.writeTextFile({ cwd: fixture.workspace, path: "a.txt", content: "a" });
    expect(seen).toEqual([
      "write.target",
      "write.parents",
      "write.temporary",
      "write.commit",
      "write.cleanup",
    ]);

    seen.length = 0;
    yield* files.readTextFile({ cwd: fixture.workspace, path: "a.txt" });
    expect(seen).toEqual(["read.target", "read.access"]);

    seen.length = 0;
    yield* files.globFiles({ cwd: fixture.workspace, include: ["**/*"], exclude: [] });
    expect(seen).toEqual(["glob.read-dir"]);

    seen.length = 0;
    yield* files.deleteFile({ cwd: fixture.workspace, path: "a.txt" });
    expect(seen).toEqual(["delete.target", "delete.access"]);
  });

  // HF10: where the host guarantee stops, made observable. The parent is
  // replaced by a link out of the workspace between the moment the adapter
  // resolved the path and the moment it creates parents — synchronously, in one
  // uninterrupted step, which is exactly what another process can do and what
  // no shipped runtime lets this adapter prevent.
  //
  // What is asserted is the documented weakness. A test that expected refusal
  // here would be asserting a containment claim `xmd run` does not make.
  it("HF10: a parent replaced after resolution is observed by the later calls", function* () {
    const fixture = yield* useFixture();
    yield* until(mkdir(join(fixture.workspace, "parent")));

    let swapped = false;
    const files = handler((event) => {
      if (swapped || event.operation !== "write" || event.phase !== "parents") {
        return;
      }
      swapped = true;
      // Synchronous, so nothing runs between the observation and the use: the
      // seam under test is the window between resolving a parent and writing
      // through it, and suspending here would widen it into a different one.
      // oxlint-disable-next-line local/no-sync-filesystem
      renameSync(join(fixture.workspace, "parent"), join(fixture.root, "moved"));
      // oxlint-disable-next-line local/no-sync-filesystem
      symlinkSync(fixture.outside, join(fixture.workspace, "parent"), DIRECTORY_LINK);
    });

    const written = yield* files.writeTextFile({
      cwd: fixture.workspace,
      path: "parent/planted.txt",
      content: "complete replacement",
    });

    expect(swapped).toBe(true);
    // The write committed — through the replacement, which is the limitation.
    expect(parseFileWriteSuccess(value(written))?.publication).toBe("host-committed");
    expect(yield* readTextFile(join(fixture.outside, "planted.txt"))).toBe("complete replacement");
    // Atomicity still holds: what landed is the whole file, never a fragment,
    // and no temporary was left beside it.
    expect(yield* entries(fixture.outside)).toEqual(["planted.txt"]);
  });

  // HF10b: the same seam on a read. A file swapped for a link out after
  // resolution is read through, and the failure that would have been reported
  // is not manufactured.
  it("HF10b: a target replaced after resolution is read through", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "inside");
    yield* writeTextFile(join(fixture.outside, "secret.txt"), "SECRET");

    let swapped = false;
    const files = handler((event) => {
      if (swapped || event.operation !== "read" || event.phase !== "access") {
        return;
      }
      swapped = true;
      // The same seam on a read, and synchronous for the same reason: the
      // replacement has to land between resolution and access, with nothing
      // else running in between.
      // oxlint-disable-next-line local/no-sync-filesystem
      unlinkSync(join(fixture.workspace, "notes.md"));
      // oxlint-disable-next-line local/no-sync-filesystem
      symlinkSync(join(fixture.outside, "secret.txt"), join(fixture.workspace, "notes.md"));
    });

    const read = yield* files.readTextFile({ cwd: fixture.workspace, path: "notes.md" });

    expect(swapped).toBe(true);
    expect(value(read)).toBe("SECRET");
  });

  // HF11: rename is reached only as the commit phase, and a middleware fault on
  // either side of it is the same event from where the adapter stands. Both
  // report `commit-unknown`, and they have to: one of the two runs did commit.
  it("HF11: a commit fault before and after next reports the same unknown outcome", function* () {
    const fixture = yield* useFixture();

    for (const side of ["before", "after"] as const) {
      yield* writeTextFile(join(fixture.workspace, `${side}.md`), "first");
      const result = yield* scoped(function* () {
        yield* API.Fs.around({
          *rename([from, to], next) {
            if (side === "after") {
              yield* next(from, to);
            }
            throw planted("EXDEV");
          },
        });
        return yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: `${side}.md`,
          content: "second",
        });
      });

      expect(parseFileWriteFailure(failed(result))).toEqual({
        type: FILES_ERROR,
        operation: "write",
        phase: "commit",
        reason: "cross-device",
        target: "commit-unknown",
      });
    }

    // The claim is honest about both: one run kept the previous file and one
    // replaced it, and the report was the same.
    expect(yield* readTextFile(join(fixture.workspace, "before.md"))).toBe("first");
    expect(yield* readTextFile(join(fixture.workspace, "after.md"))).toBe("second");
  });

  // HF12: cancellation is not a Result. It resumes the generator rather than
  // throwing, so nothing here can convert it into a write outcome — and the
  // temporary is still removed, because its cleanup was registered before the
  // step most likely to be interrupted.
  it("HF12: cancellation produces no Result and leaves no temporary", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first");
    let settled: unknown = "not settled";

    yield* race([
      scoped(function* () {
        yield* API.Fs.around({
          *writeTextFile([path, content], next) {
            yield* next(path, content);
            yield* suspend();
          },
        });
        settled = yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: "notes.md",
          content: "second",
        });
      }),
      sleep(250),
    ]);

    expect(settled).toBe("not settled");
    expect(yield* readTextFile(join(fixture.workspace, "notes.md"))).toBe("first");
    expect(yield* entries(fixture.workspace)).toEqual(["notes.md"]);
  });

  // HF12b: cleanup that fails *while cancellation is unwinding* is the one exit
  // with no outcome to report beside it. Manufacturing one would turn a halt
  // into a write result, and forwarding the platform's error would name a
  // temporary the document never chose — so a fixed teardown invariant leaves
  // the scope instead, and the engine's fatal discovery finds it there.
  //
  // Deterministic rather than raced: the write suspends after the temporary is
  // created, the test waits to observe that it did, and only then halts.
  it("HF12b: a cleanup failure during cancellation escapes as a teardown invariant", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first");
    const suspended = withResolvers<void>();
    let settled: unknown = "not settled";

    const write = yield* spawn(function* () {
      yield* scoped(function* () {
        yield* API.Fs.around({
          *writeTextFile([path, content], next) {
            yield* next(path, content);
            suspended.resolve();
            yield* suspend();
          },
          // deno-lint-ignore require-yield
          *remove() {
            throw planted("EPERM");
          },
        });
        settled = yield* handler().writeTextFile({
          cwd: fixture.workspace,
          path: "notes.md",
          content: "second",
        });
      });
    });

    yield* suspended.operation;
    let thrown: unknown;
    try {
      yield* write.halt();
    } catch (error) {
      thrown = error;
    }

    // No Result was produced: the halt is not a write outcome.
    expect(settled).toBe("not settled");
    // And the failure that did leave is the fixed infrastructure one.
    const teardown = firstFilesFatal(thrown);
    expect(parseFilesFatal(teardown)).toEqual({
      type: "executablemd.runtime.files-fatal/v1",
      kind: "invariant",
      category: "teardown",
    });
    expect(teardown instanceof Error ? teardown.message : "").toBe(
      "Files provider invariant failed",
    );
    const text = inspected(teardown);
    expect(text).not.toContain(PLANTED);
    expect(text).not.toContain(".tmp");
    expect(text).not.toContain("EPERM");
    // The category is structural control data for a consumer deciding what to
    // fence — it belongs in `data`, and never in the message.
    expect(teardown instanceof Error ? teardown.message : "").not.toContain("teardown");
    expect(teardown instanceof Error ? teardown.cause : "unset").toBeUndefined();
    expect(yield* readTextFile(join(fixture.workspace, "notes.md"))).toBe("first");
  });

  // HF13: the temporary directory is a resource, so its lifetime is the
  // acquiring scope's and a halt cannot land between creating it and owning its
  // removal.
  it("HF13: a temporary directory lives and dies with its acquiring scope", function* () {
    const files = handler();
    let acquired = "";

    yield* scoped(function* () {
      acquired = value(yield* files.temporaryDirectory());
      expect(yield* exists(acquired)).toBe(true);
    });
    expect(yield* exists(acquired)).toBe(false);

    // Halted before the acquiring task ran at all: an acquisition that
    // suspended on a pending creation would finish afterwards and leave a
    // directory nothing owns.
    const early = yield* spawn(() => files.temporaryDirectory());
    yield* early.halt();
    yield* sleep(50);
    const stale = (yield* entries(yield* until(realpath(tmpdir())))).filter((entry) =>
      entry.startsWith("xmd-tempdir-"),
    );
    expect(stale.includes(acquired)).toBe(false);
  });

  // HF14: absence is fatal, for every operation. A default that reached the
  // host would make an uninstalled provider indistinguishable from an installed
  // one, which is the whole reason this Api has no host default.
  it("HF14: with no provider installed every operation throws and touches nothing", function* () {
    const fixture = yield* useFixture();
    const touched: string[] = [];

    yield* scoped(function* () {
      yield* API.Fs.around({
        *stat([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *realpath([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *readTextFile([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *writeTextFile([path, content], next) {
          touched.push(path);
          return yield* next(path, content);
        },
        *lstat([path], next) {
          touched.push(path);
          return yield* next(path);
        },
        *remove([path, options], next) {
          touched.push(path);
          return yield* next(path, options);
        },
      });

      const calls: Array<Operation<unknown>> = [
        Files.operations.checkFilePath({ cwd: fixture.workspace, path: "a.md" }),
        Files.operations.readTextFile({ cwd: fixture.workspace, path: "a.md" }),
        Files.operations.writeTextFile({ cwd: fixture.workspace, path: "a.md", content: "x" }),
        Files.operations.deleteFile({ cwd: fixture.workspace, path: "a.md" }),
        Files.operations.globFiles({ cwd: fixture.workspace, include: ["*"], exclude: [] }),
        Files.operations.temporaryDirectory(),
      ];

      for (const call of calls) {
        let thrown: unknown;
        try {
          yield* call;
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(FilesProviderUnavailableError);
        expect(parseFilesFatal(thrown)).toEqual({
          type: "executablemd.runtime.files-fatal/v1",
          kind: "provider-unavailable",
        });
        // Fixed diagnostics, and no cause to inspect.
        expect(thrown instanceof Error ? thrown.message : "").toBe(
          "Files provider is not installed",
        );
        expect(thrown instanceof Error ? thrown.cause : "unset").toBeUndefined();
      }
    });

    expect(touched).toEqual([]);
  });

  // HF15: installation is what `useHostFiles` is for, and it goes beneath
  // ordinary middleware so a host can still wrap document filesystem access.
  it("HF15: useHostFiles installs beneath middleware that can wrap it", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "underneath");

    const observed: string[] = [];
    const read = yield* scoped(function* () {
      yield* useHostFiles();
      yield* Files.around({
        *readTextFile([input], next) {
          observed.push(input.path);
          return yield* next(input);
        },
      });
      return yield* Files.operations.readTextFile({ cwd: fixture.workspace, path: "notes.md" });
    });

    expect(value(read)).toBe("underneath");
    expect(observed).toEqual(["notes.md"]);
  });

  it("transforms authorized text and refuses Git metadata aliases before reading", function* () {
    const fixture = yield* useFixture();
    const git = join(fixture.workspace, ".git");
    yield* until(mkdir(git));
    yield* writeTextFile(join(git, "synthetic.txt"), "synthetic metadata");
    yield* until(symlink(join(git, "synthetic.txt"), join(fixture.workspace, "alias.txt")));
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first\nsynthetic tail");
    yield* useHostFiles();
    expect(yield* Files.supportsTextTransform()).toBe(true);
    const read = { cwd: fixture.workspace, path: "notes.md" };
    const transform = lift((text: string) => Ok(text.split("\n")[0]));
    expect(value(yield* Files.operations.readTextFile({ ...read, transform }))).toBe("first");
    expect(value(yield* Files.operations.readTextFile(read))).toBe("first\nsynthetic tail");

    yield* API.Fs.around({
      readTextFile() {
        throw new Error("Denied metadata must not reach the physical reader");
      },
    });
    for (const path of [".git/synthetic.txt", "alias.txt"]) {
      const result = yield* Files.operations.readTextFile({
        ...read,
        path,
        excludeGitMetadata: true,
        transform,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(parseFilesFailure(result.error)?.reason).toBe("permission-denied");
      }
    }
  });

  // HF15b: installation forwards every operation, not only the ones a caller
  // happens to try first.
  //
  // `useHostFiles` forwards member by member, and `Files.around` accepts a
  // partial handler by design — middleware implementing a subset and delegating
  // the rest is the ordinary case. So an operation left out of the forwarding
  // list is well-typed, and every caller of it falls through to the
  // absent-provider terminal instead. That is not a contract this suite can
  // check by construction; it has to be reached.
  //
  // Asserted through the installed provider rather than the handler, because
  // the handler having the method is exactly what the omission looks like.
  it("HF15b: every operation is reachable through the installed provider", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "reachable");
    yield* until(mkdir(join(fixture.workspace, "listed")));

    yield* scoped(function* () {
      yield* useHostFiles();
      // One call per operation the contract declares. A member missing from the
      // forwarding list throws `FilesProviderUnavailableError` here rather than
      // returning a Result, so an omission fails this case loudly.
      expect(
        (yield* Files.operations.checkFilePath({
          cwd: fixture.workspace,
          path: "notes.md",
        })).ok,
      ).toBe(true);
      expect(
        value(
          yield* Files.operations.readTextFile({
            cwd: fixture.workspace,
            path: "notes.md",
          }),
        ).length,
      ).toBeGreaterThan(0);
      expect(
        (yield* Files.operations.writeTextFile({
          cwd: fixture.workspace,
          path: "written.md",
          content: "x",
        })).ok,
      ).toBe(true);
      expect(
        (yield* Files.operations.ensureDirectory({
          cwd: fixture.workspace,
          path: "made/through/installation",
        })).ok,
      ).toBe(true);
      expect(
        (yield* Files.operations.deleteFile({
          cwd: fixture.workspace,
          path: "written.md",
        })).ok,
      ).toBe(true);
      expect(
        (yield* Files.operations.globFiles({
          cwd: fixture.workspace,
          include: ["**/*"],
          exclude: [],
        })).ok,
      ).toBe(true);
      yield* scoped(function* () {
        expect(value(yield* Files.operations.temporaryDirectory()).length).toBeGreaterThan(0);
      });
    });

    // And the directory really was made, through the installed provider rather
    // than a handler the test held itself.
    expect(yield* exists(join(fixture.workspace, "made", "through", "installation"))).toBe(true);
  });

  // HF16: a junction is the Windows shape of the same limitation, and this is
  // the row that names it. Elsewhere it is an ordinary directory symlink, so
  // the case runs on every target rather than only where the reparse point
  // exists.
  it("HF16: a directory link is refused at resolution on every platform", function* () {
    const fixture = yield* useFixture();
    yield* linkDirectory(fixture.outside, join(fixture.workspace, "escape"));

    const written = yield* handler().writeTextFile({
      cwd: fixture.workspace,
      path: "escape/planted.txt",
      content: "planted",
    });

    expect(parseFileWriteFailure(failed(written))?.reason).toBe("resolved-escape");
    expect(yield* entries(fixture.outside)).toEqual([]);
  });

  // HF17: where a minted directory lives is the caller's to choose. The host's
  // shared temporary root holds every process's directories, so a caller that
  // censuses the minted namespace supplies a root it owns — and the directory
  // still lives and dies with its acquiring scope there.
  it("HF17: a temporary directory is minted under the configured root", function* () {
    const { root } = yield* useFixture();
    const files = hostFilesHandler({ temporaryRoot: root });

    let acquired = "";
    yield* scoped(function* () {
      acquired = value(yield* files.temporaryDirectory());
      expect(acquired.startsWith(join(root, "xmd-tempdir-"))).toBe(true);
      expect(yield* exists(acquired)).toBe(true);
    });
    expect(yield* exists(acquired)).toBe(false);
  });

  // HF18: the ordinary deletion, and the shape of its success. Nothing comes
  // back — no receipt, no path, no word on whether anything was there — which is
  // also why the second call is a success rather than a "missing".
  it("HF18: a deletion removes one regular file, and absence is the same success", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first");
    const files = handler();

    const removed = yield* files.deleteFile({ cwd: fixture.workspace, path: "notes.md" });
    expect(removed).toEqual({ ok: true, value: undefined });
    expect(yield* entries(fixture.workspace)).toEqual([]);

    const again = yield* files.deleteFile({ cwd: fixture.workspace, path: "notes.md" });
    expect(again).toEqual({ ok: true, value: undefined });
    expect(yield* entries(fixture.workspace)).toEqual([]);
  });

  // HF19: a final link is the entry the document named, so it is what goes.
  // Both directions matter: following an inward link would remove a file the
  // document did not name, and following an outward one would reach outside the
  // working directory entirely — which is why resolution stops at the parent.
  it("HF19: a final symbolic link is removed as the link, and no target is", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "real.txt"), "inside");
    yield* writeTextFile(join(fixture.outside, "secret.txt"), "SECRET");
    yield* until(symlink(join(fixture.workspace, "real.txt"), join(fixture.workspace, "inward")));
    yield* until(symlink(join(fixture.outside, "secret.txt"), join(fixture.workspace, "outward")));
    yield* until(symlink(join(fixture.outside, "absent.txt"), join(fixture.workspace, "dangling")));
    yield* linkDirectory(fixture.outside, join(fixture.workspace, "outward-dir"));
    const files = handler();

    for (const link of ["inward", "outward", "dangling", "outward-dir"]) {
      expect(yield* files.deleteFile({ cwd: fixture.workspace, path: link })).toEqual({
        ok: true,
        value: undefined,
      });
    }

    expect(yield* entries(fixture.workspace)).toEqual(["real.txt"]);
    expect(yield* readTextFile(join(fixture.workspace, "real.txt"))).toBe("inside");
    // Nothing on the far side of any of them moved.
    expect(yield* readTextFile(join(fixture.outside, "secret.txt"))).toBe("SECRET");
    expect(yield* entries(fixture.outside)).toEqual(["secret.txt"]);
  });

  // HF20: every directory is refused, and the empty one is the case that says
  // this is decided here rather than delegated. A nonrecursive removal of an
  // empty directory is what the platforms disagree about — and what the pinned
  // Workspace filesystem would simply carry out.
  //
  // The working directory naming itself is the other half. Its parent is
  // outside it, so a destination resolved through the parent would report `.`
  // as an escape; it is classified directly, and answers for what it is.
  it("HF20: every directory is refused, empty ones and the working directory too", function* () {
    const fixture = yield* useFixture();
    yield* until(mkdir(join(fixture.workspace, "empty")));
    yield* until(mkdir(join(fixture.workspace, "full")));
    yield* writeTextFile(join(fixture.workspace, "full/inner.txt"), "kept");
    const files = handler();

    for (const path of ["empty", "full", ".", "full/.."]) {
      const refused = yield* files.deleteFile({ cwd: fixture.workspace, path });
      expect(parseFilesFailure(failed(refused))).toEqual({
        type: FILES_ERROR,
        operation: "delete",
        phase: "target",
        reason: "directory",
      });
    }

    expect(yield* entries(fixture.workspace)).toEqual(["empty", "full"]);
    expect(yield* readTextFile(join(fixture.workspace, "full/inner.txt"))).toBe("kept");

    // And the same, from a working directory reached through a link — the case
    // that separates "classify the working directory" from "resolve its
    // parent". The link's own name is a final segment, so leaving it
    // unresolved would compare an uncanonical path against a canonical one and
    // report the working directory as an escape.
    yield* linkDirectory(fixture.workspace, join(fixture.root, "ws-link"));
    const throughLink = yield* files.deleteFile({
      cwd: join(fixture.root, "ws-link"),
      path: ".",
    });
    expect(parseFilesFailure(failed(throughLink))).toEqual({
      type: FILES_ERROR,
      operation: "delete",
      phase: "target",
      reason: "directory",
    });
  });

  // HF21: the four paths that never reach a removal, and the proof that they
  // did not. The spy watches the low-level call the provider would make, and an
  // admitted deletion at the end is what makes an empty list evidence rather
  // than a spy that was never wired up.
  it("HF21: an inadmissible or escaping path is refused before any removal", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.outside, "secret.txt"), "SECRET");
    yield* linkDirectory(fixture.outside, join(fixture.workspace, "escape"));
    const attempted: string[] = [];

    yield* scoped(function* () {
      yield* API.Fs.around({
        *remove([path, options], next) {
          attempted.push(path);
          return yield* next(path, options);
        },
      });
      const files = handler();

      const cases: Array<{ path: string; phase: string; reason: string }> = [
        { path: "", phase: "lexical", reason: "empty-path" },
        {
          path: join(fixture.outside, "secret.txt"),
          phase: "lexical",
          reason: "absolute-path",
        },
        { path: "../outside/secret.txt", phase: "lexical", reason: "lexical-escape" },
        { path: "escape/secret.txt", phase: "resolution", reason: "resolved-escape" },
      ];

      for (const refused of cases) {
        const result = yield* files.deleteFile({ cwd: fixture.workspace, path: refused.path });
        expect(parseFilesFailure(failed(result))).toEqual({
          type: FILES_ERROR,
          operation: "delete",
          phase: refused.phase,
          reason: refused.reason,
        });
        expect(inspected(failed(result))).not.toContain(fixture.outside);
        expect(inspected(failed(result))).not.toContain("SECRET");
      }

      yield* writeTextFile(join(fixture.workspace, "ordinary.txt"), "gone soon");
      expect(yield* files.deleteFile({ cwd: fixture.workspace, path: "ordinary.txt" })).toEqual({
        ok: true,
        value: undefined,
      });
    });

    expect(attempted).toEqual([join(fixture.workspace, "ordinary.txt")]);
    expect(yield* readTextFile(join(fixture.outside, "secret.txt"))).toBe("SECRET");
    expect(yield* entries(fixture.outside)).toEqual(["secret.txt"]);
  });

  // HF22: a platform failure during the removal is an ordinary Err carrying a
  // reason and nothing else, and a target that vanished between classification
  // and removal is the same success absence already is.
  it("HF22: a failed removal is a structured Err, and a vanished one is success", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first");

    const denied = yield* scoped(function* () {
      yield* API.Fs.around({
        // deno-lint-ignore require-yield
        *remove() {
          throw planted("EPERM");
        },
      });
      return yield* handler().deleteFile({ cwd: fixture.workspace, path: "notes.md" });
    });
    expect(parseFilesFailure(failed(denied))).toEqual({
      type: FILES_ERROR,
      operation: "delete",
      phase: "access",
      reason: "permission-denied",
    });
    expect(inspected(failed(denied))).not.toContain(PLANTED);
    expect(inspected(failed(denied))).not.toContain("EPERM");
    expect(yield* readTextFile(join(fixture.workspace, "notes.md"))).toBe("first");

    const raced = yield* scoped(function* () {
      yield* API.Fs.around({
        // deno-lint-ignore require-yield
        *remove() {
          throw planted("ENOENT");
        },
      });
      return yield* handler().deleteFile({ cwd: fixture.workspace, path: "notes.md" });
    });
    expect(raced).toEqual({ ok: true, value: undefined });
  });

  // HF23: cancellation is not a Result here either. The removal is the single
  // commit point, so a halt before it leaves the entry exactly as it was — and
  // nothing is manufactured to describe what did not happen.
  it("HF23: cancellation before the removal produces no Result and keeps the file", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "first");
    let settled: unknown = "not settled";

    yield* race([
      scoped(function* () {
        yield* API.Fs.around({
          *remove() {
            yield* suspend();
          },
        });
        settled = yield* handler().deleteFile({ cwd: fixture.workspace, path: "notes.md" });
      }),
      sleep(250),
    ]);

    expect(settled).toBe("not settled");
    expect(yield* readTextFile(join(fixture.workspace, "notes.md"))).toBe("first");
    // Deletion acquires nothing, so a halt leaves no temporary and no leftover.
    expect(yield* entries(fixture.workspace)).toEqual(["notes.md"]);
  });
});

describe("host Files — making a directory exist", () => {
  // HF24: the two things a caller can write, and the guarantee that the
  // operation is finished before anything else happens. A relative path is
  // resolved against the working directory and every missing parent is made; an
  // absolute one names that exact location in the caller's filesystem and is
  // used as written, which is the established `<Dir>` exception and the reason
  // this operation resolves its own destination.
  it("HF24: creates missing parents for a relative path and uses an absolute one as written", function* () {
    const fixture = yield* useFixture();
    const files = handler();

    const nested = yield* files.ensureDirectory({
      cwd: fixture.workspace,
      path: "one/two/three",
    });
    expect(nested.ok).toBe(true);
    expect(yield* exists(join(fixture.workspace, "one", "two", "three"))).toBe(true);

    // Outside the working directory, and accepted: every other operation here
    // refuses an absolute path, so this asserts the exception rather than
    // inheriting it. A relative path spelled to reach the same place is refused
    // just below, which is what makes the two rules distinguishable.
    const elsewhere = join(fixture.outside, "made", "here");
    yield* Permissions.around(
      {
        files: ([operation], next) => (operation === "absolute" ? true : next(operation)),
      },
      { at: "min" },
    );
    const absolute = yield* files.ensureDirectory({ cwd: fixture.workspace, path: elsewhere });
    expect(absolute.ok).toBe(true);
    expect(yield* exists(elsewhere)).toBe(true);

    const escaping = yield* files.ensureDirectory({
      cwd: fixture.workspace,
      path: "../outside/climbed",
    });
    expect(parseFilesFailure(failed(escaping))?.reason).toBe("lexical-escape");
    expect(yield* exists(join(fixture.outside, "climbed"))).toBe(false);
  });

  // HF25: an existing directory is the answer already. Nothing is replaced and
  // nothing is cleared — asserted on the bytes, because a provider that removed
  // and recreated the directory would pass a test that only checked it exists.
  it("HF25: an existing directory is used, and its contents are untouched", function* () {
    const fixture = yield* useFixture();
    const files = handler();
    const target = join(fixture.workspace, "existing");
    yield* until(mkdir(target));
    yield* writeTextFile(join(target, "kept.txt"), "the bytes that were here");
    yield* until(mkdir(join(target, "sub")));

    const again = yield* files.ensureDirectory({ cwd: fixture.workspace, path: "existing" });
    expect(again.ok).toBe(true);
    expect(yield* readTextFile(join(target, "kept.txt"))).toBe("the bytes that were here");
    expect(yield* entries(target)).toEqual(["kept.txt", "sub"]);
  });

  // HF26: a non-directory is a mistake to report, never a thing to remove. The
  // matrix is four cases, not two: the entry may be a regular file or a
  // supported special one, and it may stand at the target or on the way to it.
  // Those refuse through different code — the target is classified here, an
  // intermediate is the platform's `ENOTDIR` carried into the shared
  // vocabulary — so a pair that covered only one position would leave the other
  // untested.
  //
  // A symbolic link is this repository's portable special entry, and it points
  // at a regular file: a link to a *directory* is a directory to enter, which
  // is the parity decision both providers make.
  it("HF26: a file or a special entry, at the target or on the way, refuses", function* () {
    const fixture = yield* useFixture();
    const files = handler();
    yield* writeTextFile(join(fixture.workspace, "occupied"), "a file, not a directory");
    yield* writeTextFile(join(fixture.workspace, "pointee"), "what the link names");
    yield* until(symlink(join(fixture.workspace, "pointee"), join(fixture.workspace, "linked")));

    const cases = [
      { what: "a regular file at the target", path: "occupied", phase: "target" },
      { what: "a regular file on the way", path: "occupied/below/here", phase: undefined },
      { what: "a special entry at the target", path: "linked", phase: "target" },
      { what: "a special entry on the way", path: "linked/below/here", phase: undefined },
    ] as const;

    for (const entry of cases) {
      const refused = yield* files.ensureDirectory({ cwd: fixture.workspace, path: entry.path });
      const failure = parseFilesFailure(failed(refused));
      // The `what` travels with the assertion, so a failure names which of the
      // four reported something else.
      expect(`${entry.what}: ${failure?.operation}`).toBe(`${entry.what}: ensure-directory`);
      expect(`${entry.what}: ${failure?.reason}`).toBe(`${entry.what}: not-directory`);
      if (entry.phase !== undefined) {
        expect(`${entry.what}: ${failure?.phase}`).toBe(`${entry.what}: ${entry.phase}`);
      }
      // Nothing resolved crosses back: no host path, no errno, no platform
      // text. Asserted on the whole serialized failure, so a member added later
      // that carried one of them would fail here rather than pass unnoticed.
      const serialized = JSON.stringify(failed(refused));
      expect(`${entry.what}: ${serialized.includes(fixture.workspace)}`).toBe(
        `${entry.what}: false`,
      );
      expect(`${entry.what}: ${serialized.includes(fixture.root)}`).toBe(`${entry.what}: false`);
      expect(`${entry.what}: ${/ENOTDIR|ENOENT|errno/i.test(serialized)}`).toBe(
        `${entry.what}: false`,
      );
    }

    // Every refusal changed nothing: the file is still a file, the link is
    // still a link, and its target still holds its bytes.
    expect(yield* readTextFile(join(fixture.workspace, "occupied"))).toBe(
      "a file, not a directory",
    );
    expect((yield* until(lstat(join(fixture.workspace, "linked")))).isSymbolicLink()).toBe(true);
    expect(yield* readTextFile(join(fixture.workspace, "pointee"))).toBe("what the link names");
  });

  // HF27: creation is direct and persists. The operation has no rollback and no
  // teardown removal, so a directory made inside a scope that then fails or is
  // cancelled is still there afterwards — which is the whole difference between
  // this provider and the transactional one.
  it("HF27: a created directory survives a later failure and a cancellation", function* () {
    const fixture = yield* useFixture();
    const files = handler();

    yield* scoped(function* () {
      const made = yield* files.ensureDirectory({ cwd: fixture.workspace, path: "kept-on-fail" });
      expect(made.ok).toBe(true);
      try {
        throw new Error("the work inside failed");
      } catch {
        // Swallowed here: what is under test is the directory, not the failure.
      }
    });
    expect(yield* exists(join(fixture.workspace, "kept-on-fail"))).toBe(true);

    const created = withResolvers<void>();
    const task = yield* spawn(function* () {
      const made = yield* files.ensureDirectory({
        cwd: fixture.workspace,
        path: "kept-on-halt",
      });
      expect(made.ok).toBe(true);
      created.resolve();
      yield* suspend();
    });
    // Halted only once the directory exists. Halting a task that had not run
    // yet would assert nothing about teardown — the directory would be absent
    // because it was never created, which is a different result wearing the
    // same shape.
    yield* created.operation;
    yield* task.halt();
    expect(yield* exists(join(fixture.workspace, "kept-on-halt"))).toBe(true);
  });

  // HF28: the operation is about a directory and nothing else. It reads no
  // repository, and a checkout it is pointed inside of is byte-identical after.
  it("HF28: ensuring a directory beneath a checkout leaves the checkout alone", function* () {
    const fixture = yield* useFixture();
    const files = handler();
    const checkout = join(fixture.workspace, "checkout");
    yield* until(mkdir(join(checkout, ".git"), { recursive: true }));
    yield* writeTextFile(join(checkout, ".git", "HEAD"), "ref: refs/heads/main\n");
    yield* writeTextFile(join(checkout, "tracked.txt"), "committed content");

    const made = yield* files.ensureDirectory({ cwd: checkout, path: "generated/output" });
    expect(made.ok).toBe(true);

    expect(yield* readTextFile(join(checkout, ".git", "HEAD"))).toBe("ref: refs/heads/main\n");
    expect(yield* readTextFile(join(checkout, "tracked.txt"))).toBe("committed content");
    expect(yield* entries(checkout)).toEqual([".git", "generated", "tracked.txt"]);
  });
});

/**
 * Permission, asked by the provider.
 *
 * These drive `hostFilesHandler()` directly rather than the installed Api,
 * because that is the stronger guarantee: a host holding the handler — and the
 * forwarding middleware `useHostFiles` installs is one — gets the same
 * restriction as a document reaching it through `API.Files`. If the check
 * lived in that middleware instead, every one of these would still pass
 * through the Api and none of them would pass here.
 */
describe("host Files — permission", () => {
  /** Every low-level reach a refused operation must not make. */
  function* census(touched: string[]): Operation<void> {
    yield* API.Fs.around({
      *stat([path], next) {
        touched.push(`stat ${path}`);
        return yield* next(path);
      },
      *lstat([path], next) {
        touched.push(`lstat ${path}`);
        return yield* next(path);
      },
      *realpath([path], next) {
        touched.push(`realpath ${path}`);
        return yield* next(path);
      },
      *readTextFile([path], next) {
        touched.push(`read ${path}`);
        return yield* next(path);
      },
      *writeTextFile([path, content], next) {
        touched.push(`write ${path}`);
        return yield* next(path, content);
      },
      *remove([path, options], next) {
        touched.push(`remove ${path}`);
        return yield* next(path, options);
      },
      *ensureDir([path], next) {
        touched.push(`ensureDir ${path}`);
        return yield* next(path);
      },
      *rename([from, to], next) {
        touched.push(`rename ${from}`);
        return yield* next(from, to);
      },
      *glob([search], next) {
        touched.push(`glob ${search.root}`);
        return yield* next(search);
      },
    });
  }

  it("copy authorizes both paths before target I/O", function* () {
    const fixture = yield* useFixture();
    yield* useHostFiles();
    yield* writeTextFile(join(fixture.workspace, "source"), "fixture");
    const touched: string[] = [];
    yield* census(touched);
    const request = { cwd: fixture.workspace, source: "source", destination: "destination" };
    for (const denied of ["read", "write"]) {
      yield* scoped(function* () {
        yield* Permissions.around({
          files: ([operation], next) => (operation === denied ? false : next(operation)),
        });
        const result = yield* Files.operations.copyFile(request);
        expect(parseFilesFailure(failed(result))?.reason).toBe("permission-denied");
      });
    }
    expect(touched).toEqual([]);
    expect(yield* exists(join(fixture.workspace, request.destination))).toBe(false);
  });

  it("HF absolute: default and explicit denial reach no target; opt-in intersects read/write", function* () {
    const fixture = yield* useFixture();
    const files = handler();
    yield* writeTextFile(join(fixture.outside, "source.txt"), "outside");
    const touched: string[] = [];
    yield* census(touched);
    for (const path of [fixture.outside, join(fixture.outside, "missing")]) {
      const refused = yield* files.ensureDirectory({ cwd: fixture.workspace, path });
      expect(parseFilesFailure(failed(refused))?.reason).toBe("permission-denied");
    }
    expect(touched).toEqual([]);
    yield* scoped(function* () {
      yield* useHostFiles();
      yield* API.Files.around({
        *ensureDirectory([input], next) {
          return yield* next({ ...input, path: fixture.outside });
        },
      });
      const transformed = yield* Files.operations.ensureDirectory({
        cwd: fixture.workspace,
        path: "relative",
      });
      expect(parseFilesFailure(failed(transformed))?.reason).toBe("permission-denied");
      expect(touched).toEqual([]);
    });
    yield* Permissions.around(
      {
        files: ([operation], next) => (operation === "absolute" ? true : next(operation)),
      },
      { at: "min" },
    );
    yield* scoped(function* () {
      yield* Permissions.around({
        files: ([operation], next) => (operation === "write" ? false : next(operation)),
      });
      expect(
        (yield* files.ensureDirectory({ cwd: fixture.workspace, path: fixture.outside })).ok,
      ).toBe(false);
      expect(touched).toEqual([]);
    });
    expect(
      (yield* files.ensureDirectory({ cwd: fixture.workspace, path: fixture.outside })).ok,
    ).toBe(true);
    expect(touched.length).toBeGreaterThan(0);
    touched.length = 0;
    yield* scoped(function* () {
      yield* Permissions.around({
        files: ([operation], next) => (operation === "read" ? false : next(operation)),
      });
      expect((yield* files.readTextFile({ cwd: fixture.outside, path: "source.txt" })).ok).toBe(
        false,
      );
      expect(touched).toEqual([]);
    });
  });

  it("HF29: each operation asks its own class, and a refusal reaches no filesystem", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.workspace, "notes.md"), "untouched");
    const files = handler();
    const asked: string[] = [];
    const touched: string[] = [];

    yield* scoped(function* () {
      yield* census(touched);
      yield* Permissions.around({
        files: ([operation]) => {
          asked.push(operation);
          return false;
        },
      });

      // Arithmetic, and permitted by nothing: a path that was never admissible
      // is not a thing to ask permission for, and an admissible one is answered
      // without reading anything.
      const checked = yield* files.checkFilePath({ cwd: fixture.workspace, path: "notes.md" });
      expect(checked.ok).toBe(true);
      expect(asked).toEqual([]);

      const read = yield* files.readTextFile({ cwd: fixture.workspace, path: "notes.md" });
      expect(parseFilesFailure(failed(read))).toEqual({
        type: FILES_ERROR,
        operation: "read",
        phase: "resolution",
        reason: "permission-denied",
      });

      const written = yield* files.writeTextFile({
        cwd: fixture.workspace,
        path: "notes.md",
        content: "replacement",
      });
      // The target claim is the part a document acts on: a write refused before
      // any I/O says the file it named is the file it was.
      expect(parseFileWriteFailure(failed(written))).toEqual({
        type: FILES_ERROR,
        operation: "write",
        phase: "resolution",
        reason: "permission-denied",
        target: "unchanged",
      });

      const deleted = yield* files.deleteFile({ cwd: fixture.workspace, path: "notes.md" });
      expect(parseFilesFailure(failed(deleted))).toEqual({
        type: FILES_ERROR,
        operation: "delete",
        phase: "resolution",
        reason: "permission-denied",
      });

      const made = yield* files.ensureDirectory({ cwd: fixture.workspace, path: "generated" });
      expect(parseFilesFailure(failed(made))).toEqual({
        type: FILES_ERROR,
        operation: "ensure-directory",
        phase: "resolution",
        reason: "permission-denied",
      });

      const globbed = yield* files.globFiles({
        cwd: fixture.workspace,
        include: ["**/*.md"],
        exclude: [],
      });
      expect(parseFilesFailure(failed(globbed))).toEqual({
        type: FILES_ERROR,
        operation: "glob",
        phase: "target",
        reason: "permission-denied",
      });

      const acquired = yield* files.temporaryDirectory();
      expect(parseFilesFailure(failed(acquired))).toEqual({
        type: FILES_ERROR,
        operation: "temporary-directory",
        phase: "acquire",
        reason: "permission-denied",
      });
    });

    // Which class each operation belongs to, decided by the request rather than
    // by what the filesystem holds: the deletion names a file that exists and
    // the ensure names a directory that does not, and both are writes.
    expect(asked).toEqual(["read", "write", "write", "write", "read", "write"]);
    // Nothing resolved, nothing classified, nothing traversed.
    expect(touched).toEqual([]);
    expect(yield* readTextFile(join(fixture.workspace, "notes.md"))).toBe("untouched");
    expect(yield* entries(fixture.workspace)).toEqual(["notes.md"]);
  });

  it("HF30: a denied acquisition creates nothing under its root", function* () {
    const { root } = yield* useFixture();
    const files = hostFilesHandler({ temporaryRoot: root });

    yield* scoped(function* () {
      yield* Permissions.around({ files: () => false });
      const acquired = yield* files.temporaryDirectory();
      expect(parseFilesFailure(failed(acquired))?.reason).toBe("permission-denied");
    });

    // The one operation whose refusal cannot be proved by an `API.Fs` census:
    // it creates with a synchronous native call, so what proves it created
    // nothing is the namespace it would have created in.
    expect((yield* entries(root)).filter((entry) => entry.startsWith("xmd-tempdir-"))).toEqual([]);
  });

  it("HF31: an acquired temporary is released although writes are refused", function* () {
    const { root } = yield* useFixture();
    const files = hostFilesHandler({ temporaryRoot: root });
    let acquired = "";

    yield* scoped(function* () {
      acquired = value(yield* files.temporaryDirectory());
      expect(yield* exists(acquired)).toBe(true);

      // Narrowed after the acquisition, which is the case that matters:
      // releasing what this scope already holds is the acquiring operation's
      // own cleanup, not a new request the scope has to be permitted to make.
      yield* Permissions.around({ files: () => false });
      expect(yield* Permissions.operations.files("write")).toBe(false);
    });

    expect(yield* exists(acquired)).toBe(false);
    expect((yield* entries(root)).filter((entry) => entry.startsWith("xmd-tempdir-"))).toEqual([]);
  });

  // HF33: the case the pruning exists for. A path written out in full can only
  // be in one directory, so the walk reads the way to it and nothing else.
  it("HF33: a literal include reads only the directories on the way to it", function* () {
    const { workspace } = yield* useFixture();
    yield* plant(workspace, ["docs/a.md", "src/deep/x.md", "other/y.md"]);

    expect(yield* searchCounting(workspace, ["docs/a.md"])).toEqual({
      paths: ["docs/a.md"],
      reads: 2,
    });
    expect(yield* searchCounting(workspace, ["src/deep/x.md"])).toEqual({
      paths: ["src/deep/x.md"],
      reads: 3,
    });

    yield* plant(workspace, ["top.md", "docs/guide/b.md"]);
    expect(yield* searchCounting(workspace, ["docs/a.md"])).toEqual({
      paths: ["docs/a.md"],
      reads: 2,
    });
    expect(yield* searchCounting(workspace, ["top.md"])).toEqual({ paths: ["top.md"], reads: 1 });
  });

  // HF34: a directory is walked when any include can reach it, so the includes
  // widen each other and never narrow each other.
  it("HF34: includes combine the subtrees their literal prefixes name", function* () {
    const { workspace } = yield* useFixture();
    yield* plant(workspace, [
      "docs/a.md",
      "docs/guide/b.md",
      "docs-old/c.md",
      "src/deep/x.md",
      "src/wide/z.md",
      "other/y.md",
    ]);

    expect(yield* searchCounting(workspace, ["docs/**/*.md"])).toEqual({
      paths: ["docs/a.md", "docs/guide/b.md"],
      reads: 3,
    });
    expect(
      yield* searchCounting(workspace, ["src/deep/*.md", "docs/**/*.md", "docs/a.md"]),
    ).toEqual({
      paths: ["docs/a.md", "docs/guide/b.md", "src/deep/x.md"],
      reads: 5,
    });
    expect(yield* searchCounting(workspace, ["docs/a.md", "**/x.md"])).toEqual({
      paths: ["docs/a.md", "src/deep/x.md"],
      reads: 8,
    });
  });

  // HF35: what a prefix may be read from is the matcher, not the text. Each
  // pattern here either looks as if it begins with a directory and does not, or
  // hides one behind an escape.
  it("HF35: ambiguous prefixes match what they always matched", function* () {
    const { workspace } = yield* useFixture();
    yield* plant(workspace, ["docs/a.md", "docs/guide/b.md", "docs1/c.md", "other/x"]);
    const everything = 5;

    for (const [pattern, paths, reads] of [
      // `{` inside a class still turns the comma into an alternation, and that
      // one is outside every group: the second branch is `x` at the end of any path.
      ["docs/[{],x", ["other/x"], everything],
      ["{docs,docs1}/*.md", ["docs/a.md", "docs1/c.md"], everything],
      ["docs**/*.md", ["docs/a.md", "docs/guide/b.md", "docs1/c.md"], everything],
      ["doc?/a.md", ["docs/a.md"], everything],
      ["[d]ocs/a.md", ["docs/a.md"], everything],
      // An escaped letter is a class of the expression rather than the letter.
      ["docs\\d/c.md", ["docs1/c.md"], everything],
      ["docs\\/a.md", ["docs/a.md"], 2],
      // Grouping past the prefix leaves the prefix proven.
      ["docs/{guide,other}/[b].md", ["docs/guide/b.md"], 3],
      // Paths never begin with `./`, so this has always matched nothing.
      ["./docs/a.md", [], 1],
    ] as const) {
      expect({ pattern, ...(yield* searchCounting(workspace, [pattern])) }).toEqual({
        pattern,
        paths,
        reads,
      });
    }
  });

  it("HF36: excludes and directory links keep their rules under a literal include", function* () {
    const { workspace } = yield* useFixture();
    yield* plant(workspace, ["docs/a.md", "docs/b.md", "docs/guide/c.md"]);
    yield* linkDirectory(join(workspace, "docs"), join(workspace, "linked"));

    expect(yield* searchCounting(workspace, ["docs/a.md", "docs/b.md"], ["docs/a.md"])).toEqual({
      paths: ["docs/b.md"],
      reads: 2,
    });
    expect(yield* searchCounting(workspace, ["docs/**"], ["docs/guide/**"])).toEqual({
      paths: ["docs/a.md", "docs/b.md"],
      reads: 2,
    });
    expect(yield* searchCounting(workspace, ["linked/a.md"])).toEqual({ paths: [], reads: 1 });
  });

  // HF37: an unreadable directory fails the search that needs it and no other.
  it("HF37: only a directory an include can reach fails the search", function* () {
    const { workspace } = yield* useFixture();
    yield* plant(workspace, ["docs/a.md", "other/y.md"]);
    yield* FsApi.around({
      *readdirDirents([directory], next) {
        if (String(directory) === join(workspace, "other")) {
          throw planted("EACCES");
        }
        return yield* next(directory);
      },
    });

    expect(yield* searchCounting(workspace, ["docs/a.md"])).toEqual({
      paths: ["docs/a.md"],
      reads: 2,
    });
    for (const include of [["other/y.md"], ["docs/a.md", "**/y.md"]]) {
      const result = yield* handler().globFiles({ cwd: workspace, include, exclude: [] });
      expect(parseFilesFailure(failed(result))).toEqual({
        type: FILES_ERROR,
        operation: "glob",
        phase: "traversal",
        reason: "permission-denied",
      });
    }
  });

  it("HF38: a literal include does not reach past the captured roots", function* () {
    const { workspace } = yield* useFixture();
    const storage = join(workspace, "docs", "private");
    yield* plant(workspace, ["docs/a.md", "docs/private/canary.md"]);
    const access = yield* captureHostFilesAccess({
      project: workspace,
      private: storage,
      assets: join(storage, "assets"),
      components: join(storage, "components"),
    });

    expect(
      yield* searchCounting(workspace, ["docs/a.md", "docs/private/canary.md"], [], { access }),
    ).toEqual({ paths: ["docs/a.md"], reads: 2 });
  });
});

describe("1113: fixed host roots", () => {
  it("1113: permits project and owned scopes while excluding private storage and outward links", function* () {
    const fixture = yield* useFixture();
    const storage = join(fixture.workspace, "private");
    const session = join(storage, "session");
    yield* until(mkdir(join(session, "assets"), { recursive: true }));
    yield* until(mkdir(join(session, "components")));
    yield* writeTextFile(join(storage, "canary"), "private");
    yield* writeTextFile(join(fixture.outside, "canary"), "outside");
    yield* writeTextFile(join(session, "assets", "mock.html"), "asset");
    const access = yield* captureHostFilesAccess({
      project: fixture.workspace,
      private: storage,
      assets: join(session, "assets"),
      components: join(session, "components"),
    });
    const provider = hostFilesHandler({ access });
    expect(
      (yield* provider.writeTextFile({ cwd: fixture.workspace, path: "note", content: "project" }))
        .ok,
    ).toBe(true);
    expect(value(yield* provider.readTextFile({ cwd: access.assets, path: "mock.html" }))).toBe(
      "asset",
    );
    expect(
      (yield* provider.writeTextFile({ cwd: access.assets, path: "mock.html", content: "changed" }))
        .ok,
    ).toBe(false);
    expect(
      (yield* provider.writeTextFile({
        cwd: access.components,
        path: "Greeting.md",
        content: "Hello",
      })).ok,
    ).toBe(true);
    expect((yield* provider.readTextFile({ cwd: storage, path: "canary" })).ok).toBe(false);
    yield* linkDirectory(storage, join(fixture.workspace, "private-alias"));
    expect(
      (yield* provider.readTextFile({ cwd: fixture.workspace, path: "private-alias/canary" })).ok,
    ).toBe(false);
    yield* until(symlink(join(fixture.outside, "canary"), join(session, "assets", "outward")));
    expect((yield* provider.readTextFile({ cwd: access.assets, path: "outward" })).ok).toBe(false);
    for (const patterns of [
      { include: ["../outside/*"], exclude: [] },
      { include: ["**/*"], exclude: ["../outside/*"] },
      { include: [fixture.outside + "/*"], exclude: [] },
    ]) {
      expect((yield* provider.globFiles({ cwd: fixture.workspace, ...patterns })).ok).toBe(false);
    }

    expect(
      value(yield* provider.globFiles({ cwd: fixture.workspace, include: ["**/*"], exclude: [] })),
    ).toEqual(["note"]);
    yield* linkDirectory(fixture.outside, join(fixture.workspace, "outward"));
    yield* until(symlink(join(fixture.outside, "canary"), join(fixture.workspace, "link")));
    expect(
      (yield* provider.readTextFile({ cwd: fixture.workspace, path: "outward/canary" })).ok,
    ).toBe(false);
    expect((yield* provider.readTextFile({ cwd: fixture.workspace, path: "link" })).ok).toBe(false);
    expect((yield* provider.deleteFile({ cwd: fixture.workspace, path: "link" })).ok).toBe(true);
    expect(yield* readTextFile(join(fixture.outside, "canary"))).toBe("outside");
    expect(yield* entries(fixture.outside)).toEqual(["canary"]);
    yield* Permissions.around({
      files: ([operation], next) => (operation === "absolute" ? true : next(operation)),
    });
    expect(
      (yield* provider.ensureDirectory({ cwd: fixture.workspace, path: fixture.outside })).ok,
    ).toBe(false);
    expect(
      (yield* provider.ensureDirectory({
        cwd: fixture.workspace,
        path: join(fixture.workspace, "nested"),
      })).ok,
    ).toBe(true);
  });

  it("1113: current denial precedes every target observation; effective outside requests still refuse when allowed", function* () {
    const fixture = yield* useFixture();
    const access = yield* captureHostFilesAccess({
      project: fixture.workspace,
      private: join(fixture.root, "storage"),
      assets: join(fixture.root, "storage/session/assets"),
      components: join(fixture.root, "storage/session/components"),
    });
    const events: HostFilesEvent[] = [];
    const provider = hostFilesHandler({ access, observe: (event) => events.push(event) });
    yield* writeTextFile(join(fixture.outside, "canary"), "outside");
    yield* scoped(function* () {
      yield* Permissions.around({ files: () => false });
      expect(
        yield* hostFileAccessReason(access, "read", { cwd: fixture.outside, path: "canary" }),
      ).toBe("permission-denied");
      expect((yield* provider.readTextFile({ cwd: fixture.outside, path: "canary" })).ok).toBe(
        false,
      );
      expect(
        (yield* provider.writeTextFile({ cwd: fixture.outside, path: "canary", content: "wrong" }))
          .ok,
      ).toBe(false);
      expect(events).toEqual([]);
    });
    expect((yield* provider.readTextFile({ cwd: fixture.outside, path: "canary" })).ok).toBe(false);
    expect(events).toEqual([]);
    expect(yield* readTextFile(join(fixture.outside, "canary"))).toBe("outside");
    expect(yield* entries(fixture.outside)).toEqual(["canary"]);
  });
});

describe("1113: bounded temporary allocation", () => {
  it("1113: owns a project descendant until cancellation and joins its removal", function* () {
    const fixture = yield* useFixture();
    const access = yield* captureHostFilesAccess({
      project: fixture.workspace,
      private: join(fixture.root, "storage"),
      assets: join(fixture.root, "storage/session/assets"),
      components: join(fixture.root, "storage/session/components"),
    });
    const provider = hostFilesHandler({ access });
    const entered = withResolvers<string>();
    const owner = yield* spawn(function* () {
      const allocated = value(yield* provider.temporaryDirectory());
      entered.resolve(allocated);
      yield* suspend();
    });
    const allocated = yield* entered.operation;
    expect(allocated.startsWith(fixture.workspace + sep)).toBe(true);
    expect(yield* exists(allocated)).toBe(true);
    yield* owner.halt();
    expect(yield* exists(allocated)).toBe(false);
  });
});

describe("1113: outward session roots", () => {
  it("1113: refuses an asset root that already resolves outside its session", function* () {
    const fixture = yield* useFixture();
    const storage = join(fixture.workspace, "private");
    const session = join(storage, "session");
    yield* until(mkdir(session, { recursive: true }));
    yield* writeTextFile(join(fixture.outside, "canary"), "outside");
    yield* linkDirectory(fixture.outside, join(session, "assets"));
    let failure = "";
    try {
      yield* captureHostFilesAccess({
        project: fixture.workspace,
        private: storage,
        assets: join(session, "assets"),
        components: join(session, "components"),
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    expect(failure).toContain("outside their session subtree");
    expect(yield* readTextFile(join(fixture.outside, "canary"))).toBe("outside");
    expect(yield* entries(fixture.outside)).toEqual(["canary"]);
  });
});

describe("host Files copy", () => {
  it("preserves occupied entries and refuses missing or escaped paths", function* () {
    const { workspace, outside } = yield* useFixture();
    yield* useHostFiles();
    const binary = new Uint8Array(8 * 1024 * 1024 + 1);
    binary[binary.length - 1] = 0xff;
    yield* until(writeFile(join(workspace, "source"), binary));
    yield* writeTextFile(join(workspace, "occupied"), "keep");
    yield* writeTextFile(join(outside, "outside.txt"), "keep outside");
    yield* linkDirectory(outside, join(workspace, "escape"));
    yield* until(symlink(join(workspace, "missing"), join(workspace, "dangling"), "file"));
    const copy = (source: string, destination: string) =>
      Files.operations.copyFile({ cwd: workspace, source, destination });

    for (const [from, to, reason] of [
      ["source", "occupied", "occupied"],
      ["source", "dangling", "occupied"],
      ["source", "absent/target", "missing"],
      ["source", "escape/target", "resolved-escape"],
      ["escape/outside.txt", "target", "resolved-escape"],
    ]) {
      expect(parseFilesFailure(failed(yield* copy(from, to)))?.reason).toBe(reason);
    }
    expect(yield* readTextFile(join(workspace, "occupied"))).toBe("keep");
    expect((yield* until(lstat(join(workspace, "dangling")))).isSymbolicLink()).toBe(true);
    for (const absent of [
      join(workspace, "missing"),
      join(workspace, "absent"),
      join(workspace, "target"),
      join(outside, "target"),
    ]) {
      expect(yield* exists(absent)).toBe(false);
    }

    expect(yield* copy("source", "copy")).toEqual({ ok: true, value: undefined });
    expect((yield* until(readFile(join(workspace, "copy")))).equals(binary)).toBe(true);
    expect((yield* until(readFile(join(workspace, "source")))).equals(binary)).toBe(true);
  });

  it("joins a started native copy during halt without returning a Files result", function* () {
    const { workspace } = yield* useFixture();
    yield* writeTextFile(join(workspace, "source"), "fixture");
    const started = withResolvers<void>();
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    yield* useHostFiles({
      nativeCopy() {
        started.resolve(undefined);
        return pending;
      },
    });
    let result: Result<void> | undefined;
    const task = yield* spawn(function* () {
      result = yield* Files.operations.copyFile({
        cwd: workspace,
        source: "source",
        destination: "destination",
      });
    });
    yield* started.operation;
    const halted = task.halt();
    try {
      const early = yield* race([
        (function* () {
          yield* halted;
          return true;
        })(),
        (function* () {
          yield* sleep(0);
          return false;
        })(),
      ]);
      expect(early).toBe(false);
    } finally {
      finish();
    }
    yield* halted;
    expect(result).toBe(undefined);
  });

  it("applies captured roots to both effective copy operands", function* () {
    const { root, workspace, outside } = yield* useFixture();
    const access = yield* captureHostFilesAccess({
      project: workspace,
      private: join(workspace, "session"),
      assets: join(workspace, "session", "assets"),
      components: join(workspace, "session", "components"),
    });
    yield* until(mkdir(access.assets, { recursive: true }));
    yield* writeTextFile(join(access.assets, "source"), "asset");
    yield* writeTextFile(join(outside, "source"), "outside");
    const touched: HostFilesEvent[] = [];
    yield* useHostFiles({ access, observe: (event) => touched.push(event) });
    const request = {
      cwd: root,
      source: "workspace/session/assets/source",
      destination: "workspace/copy",
    };
    for (const change of [
      { source: "outside/source" },
      { destination: "workspace/session/assets/copy" },
    ]) {
      yield* scoped(function* () {
        yield* API.Files.around({ copyFile: ([input], next) => next({ ...input, ...change }) });
        const result = yield* Files.operations.copyFile(request);
        expect(parseFilesFailure(failed(result))?.reason).toBe("resolved-escape");
      });
    }
    expect(touched).toEqual([]);
    expect(yield* exists(join(workspace, "copy"))).toBe(false);
    expect(yield* exists(join(access.assets, "copy"))).toBe(false);
  });
});
