import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";
import {
  ensure,
  race,
  resource,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import { rm, writeTextFile } from "@effectionx/fs";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import type { FilePathInput, FilesHandler, FileWriteInput } from "@executablemd/runtime";
import { API, hostFilesHandler } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, DurableStream, Json } from "@executablemd/durable-streams";
import { Execution } from "@executablemd/core/api";
import { executeInstalled } from "@executablemd/core/host";
import { collect, Elicitation } from "@executablemd/core";
import { useDenoRepositoryOperations } from "@executablemd/git/deno";
import type { DenoRepositoryOperations } from "@executablemd/git/deno";
import { useReplRepositoryRecording } from "../../src/repl/repositories/deno/provider.ts";
import { admitReplRepositoryHistory } from "../../src/repl/repositories/admission.ts";
import {
  parseReplGitRecord,
  REPL_REPOSITORY_GIT,
} from "../../src/repl/repositories/git-records.ts";
import type { ReplGitRecord } from "../../src/repl/repositories/git-records.ts";
import { useCompositionComponents } from "@executablemd/git";
import { runGit } from "./fixture-git.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Fixture {
  /** The scenario's own directory: checkouts, managed root and HOME. */
  readonly root: string;
  /** An ordinary checkout with one commit, which entries are opened in. */
  readonly checkout: string;
  /** The repository a `<Repository url=..>` row clones from. */
  readonly origin: string;
  /** Where this scenario's managed checkouts live. */
  readonly managed: string;
  /**
   * A symbolic link an entry is opened through.
   *
   * Pointed at {@link Fixture.checkout}.
   */
  readonly link: string;
}

/** One seeded checkout with a commit in it, plus this scenario's own root. */
export function useFixture(): Operation<Fixture> {
  return resource<Fixture>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-git-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const made: string[] = [];
    for (const name of ["checkout", "origin"]) {
      const directory = join(root, name);
      yield* until(mkdir(directory, { recursive: true }));
      yield* runGit(root, ["init", "-b", "main", directory], { home: root });
      yield* until(writeFile(join(directory, "seed.md"), "seed\n"));
      // Committed, because a Repository identity is pinned at the commit HEAD
      // named when the entry opened, and a Commit needs a parent to be a commit
      // of the index rather than a root commit.
      yield* runGit(directory, ["add", "seed.md"], { home: root });
      yield* runGit(directory, ["commit", "-m", "seed"], { home: root });
      made.push(directory);
    }
    const link = join(root, "entered");
    yield* until(symlink(made[0] ?? "", link));
    yield* provide({
      root,
      checkout: made[0] ?? "",
      origin: made[1] ?? "",
      managed: join(root, "repositories"),
      link,
    });
  });
}
/** What the handle and the composition beneath the recorder were asked to do. */
export interface Counters {
  /** Every repository-handle method this entry called, by name, in order. */
  methods: string[];
  /** Every identity variable this entry asked the host for. */
  identity: string[];
  writes: string[];
  reads: string[];
}

export function counters(): Counters {
  return { methods: [], identity: [], writes: [], reads: [] };
}

/** The handle methods one entry called, in order. */
export function methodsCalled(counted: Counters): string[] {
  return [...counted.methods];
}

/** The host filesystem, with the document's own writes and reads counted. */
function countingFiles(counted: Counters): FilesHandler {
  const host = hostFilesHandler();
  return {
    checkFilePath: (input) => host.checkFilePath(input),
    copyFile: (input) => host.copyFile(input),
    *readTextFile(input: FilePathInput) {
      counted.reads.push(input.path);
      return yield* host.readTextFile(input);
    },
    globFiles: (input) => host.globFiles(input),
    temporaryDirectory: () => host.temporaryDirectory(),
    *writeTextFile(input: FileWriteInput) {
      counted.writes.push(input.path);
      return yield* host.writeTextFile(input);
    },
    deleteFile: (input) => host.deleteFile(input),
    ensureDirectory: (input) => host.ensureDirectory(input),
  };
}

/** What a row may do to one handle method before the real one runs. */
export type MethodBarrier = (method: string) => Operation<void>;

/** What a row may make one handle method do instead of its real work. */
export type MethodRefusal = (method: string) => Error | undefined;

/**
 * The production handle, counted, and interruptible at a named method.
 *
 * Every method is wrapped rather than replaced: what these rows need to know is
 * whether a performer ran at all, and the only honest way to answer is to let
 * the real `switch`, the real `add` and the real `commit` happen and watch. A
 * barrier runs *before* the real method is delegated to, so a row that halts
 * there halts with the work still to come.
 *
 * The real handle is acquired through its own public constructor, inside the
 * factory the recording calls, so its resources have the owner production
 * gives them rather than this suite's.
 */
export function countingOperations(
  counted: Counters,
  barrier?: MethodBarrier,
  refuse?: MethodRefusal,
): () => Operation<DenoRepositoryOperations> {
  return function* (): Operation<DenoRepositoryOperations> {
    const operations = yield* useDenoRepositoryOperations();
    function* note(method: string): Operation<void> {
      counted.methods.push(method);
      if (barrier !== undefined) {
        yield* barrier(method);
      }
      const refusal = refuse?.(method);
      if (refusal !== undefined) {
        throw refusal;
      }
    }
    const wrapped: DenoRepositoryOperations = {
      *ambientCheckout(from) {
        yield* note("ambientCheckout");
        return yield* operations.ambientCheckout(from);
      },
      *ambientRepository(from) {
        yield* note("ambientRepository");
        return yield* operations.ambientRepository(from);
      },
      *selectRepository(slot, request) {
        yield* note("selectRepository");
        return yield* operations.selectRepository(slot, request);
      },
      *selectWorktree(slot, creation) {
        yield* note("selectWorktree");
        return yield* operations.selectWorktree(slot, creation);
      },
      *createWorktree(repositoryDirectory, checkoutDirectory, branch, base) {
        yield* note("createWorktree");
        return yield* operations.createWorktree(
          repositoryDirectory,
          checkoutDirectory,
          branch,
          base,
        );
      },
      *switch(checkout, workingDirectory, branch, base) {
        yield* note("switch");
        return yield* operations.switch(checkout, workingDirectory, branch, base);
      },
      *add(checkout, workingDirectory, paths) {
        yield* note("add");
        return yield* operations.add(checkout, workingDirectory, paths);
      },
      *commit(checkout, workingDirectory, message, messageSource, identity) {
        yield* note("commit");
        return yield* operations.commit(
          checkout,
          workingDirectory,
          message,
          messageSource,
          identity,
        );
      },
      *currentBranch(directory) {
        yield* note("currentBranch");
        return yield* operations.currentBranch(directory);
      },
      *resolveCommit(directory, revision) {
        yield* note("resolveCommit");
        return yield* operations.resolveCommit(directory, revision);
      },
      *commitPresent(directory, commit) {
        yield* note("commitPresent");
        return yield* operations.commitPresent(directory, commit);
      },
      *inspectRepository(directory) {
        yield* note("inspectRepository");
        return yield* operations.inspectRepository(directory);
      },
      *observe(element, request, place, verifier) {
        yield* note("observe");
        return yield* operations.observe(element, request, place, verifier);
      },
      *pushProvider(commonDirectory, origin, inputs) {
        yield* note("pushProvider");
        return yield* operations.pushProvider(commonDirectory, origin, inputs);
      },
    };
    return wrapped;
  };
}

/**
 * The identity reader these rows substitute.
 *
 * Counted, so "a completed Commit reads no identity" and "a live one reads it
 * once" are both positive facts, and answerable with nothing so the
 * missing-identity refusal is reachable without touching anybody's real Git
 * configuration.
 */
function identityReader(
  counted: Counters,
  known: Record<string, string> | undefined,
): (variable: string) => Operation<string | undefined> {
  // deno-lint-ignore require-yield
  return function* (variable: string): Operation<string | undefined> {
    counted.identity.push(variable);
    return known?.[variable];
  };
}

/** The author and committer this suite's host states by default. */
const STATED_IDENTITY: Record<string, string> = {
  GIT_AUTHOR_IDENT: "Entry Author <author@example.test> 1700000000 +0000",
  GIT_COMMITTER_IDENT: "Entry Committer <committer@example.test> 1700000000 +0000",
};

interface Run {
  readonly output: string;
  readonly events: readonly DurableEvent[];
  /** What ended the entry, when something did. */
  readonly refusal: string | undefined;
}

interface RunOptions {
  /** The directory the entry is opened in. Defaults to the fixture's link. */
  readonly cwd?: string;
  /** What this row installs between the host and the recording. */
  readonly between?: () => Operation<void>;
  /** A barrier inside one handle method. */
  readonly barrier?: MethodBarrier;
  /** What this row makes one handle method raise instead of its real work. */
  readonly refuse?: MethodRefusal;
  /** Whether this entry installs a managed root at all. */
  readonly root?: string | undefined;
  /** What this host says about who a commit is by. Absent states the usual pair. */
  readonly identity?: Record<string, string> | undefined;
}

/** One entry, over one journal, in one checkout. */
export function run(
  fixture: Fixture,
  source: string,
  stream: DurableStream,
  counted: Counters,
  options: RunOptions = {},
): Operation<Run> {
  return scoped(function* () {
    const path = join(fixture.root, "entry.md");
    yield* writeTextFile(path, source);
    const working = options.cwd ?? fixture.link;
    yield* API.Env.around(
      {
        // deno-lint-ignore require-yield
        *cwd() {
          return working;
        },
      },
      { at: "min" },
    );
    const files = countingFiles(counted);
    yield* API.Files.around(
      {
        checkFilePath: ([input]) => files.checkFilePath(input),
        readTextFile: ([input]) => files.readTextFile(input),
        globFiles: ([input]) => files.globFiles(input),
        temporaryDirectory: () => files.temporaryDirectory(),
        writeTextFile: ([input]) => files.writeTextFile(input),
        copyFile: ([input]) => files.copyFile(input),
        deleteFile: ([input]) => files.deleteFile(input),
        ensureDirectory: ([input]) => files.ensureDirectory(input),
      },
      { at: "min" },
    );
    yield* useCompositionComponents();
    if (options.between !== undefined) {
      yield* options.between();
    }
    const managed = "root" in options ? options.root : fixture.managed;
    // Registered the way the REPL host registers it: core initialization is
    // what establishes the recording and the handlers, inside the scope the
    // invocation owns.
    yield* Execution.around({
      *init(_args, next): Operation<void> {
        yield* useReplRepositoryRecording({
          ...testManagedGitLockOptions(),
          operations: countingOperations(counted, options.barrier, options.refuse),
          identity: identityReader(
            counted,
            "identity" in options ? options.identity : STATED_IDENTITY,
          ),
          ...(managed === undefined ? {} : { root: managed }),
        });
        yield* next();
      },
    });
    let refusal: string | undefined;
    let output = "";
    try {
      output = String(
        yield* collect(
          yield* executeInstalled({ path, stream, includes: [fixture.root] }, [
            // What the Git Plugin contributes for `repl`, attached directly:
            // this suite assembles no command Plugins.
            { admissions: [(retained) => admitReplRepositoryHistory(retained)] },
          ]),
        ),
      );
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    return { output, events: yield* stream.readAll(), refusal };
  });
}

/**
 * The prefix an entry left behind when it was left at a question.
 *
 * A *real* unfinished history, not a complete one with its closes removed: a
 * journal whose run finished replays every position it holds and runs no
 * component, so a continuation with a new suffix would never reach the suffix.
 * What these rows are about is the other case — somebody answered nothing, the
 * entry is still standing there, and the work after the question has never run.
 */
export function left(
  fixture: Fixture,
  source: string,
  counted: Counters,
  options: RunOptions = {},
): Operation<readonly DurableEvent[]> {
  return scoped(function* () {
    const stream = new InMemoryStream();
    const reached = withResolvers<void>();
    const task = yield* spawn(() =>
      run(fixture, source, stream, counted, {
        ...options,
        *between(): Operation<void> {
          if (options.between !== undefined) {
            yield* options.between();
          }
          yield* Elicitation.around({
            *elicit(): Operation<unknown> {
              reached.resolve();
              // Nobody answers, so this is where the entry is when it is left.
              return yield* suspend();
            },
          });
        },
      }),
    );
    yield* race([
      reached.operation,
      (function* (): Operation<never> {
        yield* sleep(30_000);
        throw new Error("the entry never reached its question");
      })(),
    ]);
    const prefix = [...(yield* stream.readAll())];
    yield* task.halt();
    return prefix;
  });
}

/** An elicitation that answers at once, for a continuation past a question. */
export function answered(count: { asked: number } = { asked: 0 }): Operation<void> {
  return Elicitation.around({
    // deno-lint-ignore require-yield
    *elicit(): Operation<unknown> {
      count.asked += 1;
      return {};
    },
  });
}

/** Every payload of one record type, in journal order. */
export function recordsOf(events: readonly DurableEvent[], type: string): readonly Json[] {
  const held: Json[] = [];
  for (const event of events) {
    if (event.type === "yield" && event.description.type === type && event.result.status === "ok") {
      held.push(event.result.value ?? null);
    }
  }
  return held;
}

/** What each local Git record says about the operation it describes. */
export function gitRecords(events: readonly DurableEvent[]): ReplGitRecord[] {
  return recordsOf(events, REPL_REPOSITORY_GIT).map((payload) => {
    const parsed = parseReplGitRecord(payload);
    if (parsed === undefined) {
      throw new Error("a recorded local Git operation is not readable");
    }
    return parsed;
  });
}

/** The object id a recorded commit names, for the rows about a saved binding. */
export function committed(record: ReplGitRecord | undefined): string | undefined {
  if (record?.outcome.ok !== true) {
    return undefined;
  }
  const value = record.outcome.value;
  return "commit" in value ? value.commit : undefined;
}

/** Run one fixture command outside the entry, in this scenario's own home. */
export function fixtureGit(fixture: Fixture, args: string[], cwd: string): Operation<string> {
  return runGit(cwd, args, { home: fixture.root });
}

/** The question an entry is left at, never answered. */
export const QUESTION =
  '<Elicit as="answer"><Form.Input name="note" label="Note" />Continue?</Elicit>';
