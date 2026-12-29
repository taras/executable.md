/**
 * How a REPL entry gets its repository behavior, and who never gets any.
 *
 * This setup is the one thing in this command prepared per *entry* rather than
 * per command, and what follows from it are what this suite holds. An
 * entry that mutates files in the checkout the person is standing in records
 * them in its own segment of the history, so a later entry doing identical work
 * does that work rather than answering from the earlier entry's records. A view
 * that is only reading — a settled history, a frozen position — prepares
 * nothing at all, so it discovers nothing and takes no lease. And a host that
 * installs no setup runs ordinary file work with nothing retained.
 *
 * The generated half is here rather than beside the provider because a
 * generated fragment's operations cross the same one Files route an authored
 * one does: there is no second instance to wrap, and what proves it is a
 * fragment's read, write and delete being retained exactly as an authored
 * one's are.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { Err, scoped, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, rm } from "@effectionx/fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { API, filesFailure, Permissions, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import {
  parseReplLocalRecord,
  REPL_REPOSITORY_LOCAL,
  REPL_REPOSITORY_SELECTION,
} from "../src/repl/repositories/records.ts";
import { Execution } from "@executablemd/core/api";
import { collect, INLINE_SOURCE_PATH, inlineSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { useCompositionComponents } from "@executablemd/git";
import { useReplFileRecorder } from "../src/repl/repositories/deno/files.ts";
import { workspaceMountInstallation } from "../src/repl/workspace-mount-installation.ts";
import { ordinaryGeneratedSelection } from "../src/evaluation-profile.ts";
import { useReplRepositoryRecording } from "../src/repl/repositories/deno/provider.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { runGit } from "./support/fixture-git.ts";
import {
  initialState,
  reduceRepl,
  selectedWorkLines,
  stateFor,
  viewFor,
} from "../src/repl/application.ts";
import { encodeLocation } from "../src/repl/route.ts";
import { roundSteps } from "../src/repl/model.ts";
import { openReplSession, submitReplEntry } from "../src/repl/session.ts";
import { entryInitialBindings } from "../src/repl/model.ts";
import {
  createExecutionFile,
  executionPath,
  openExecutionFile,
  readRecords,
} from "../src/repl/journal.ts";
import { useDenoRepositoryOperations } from "@executablemd/git/deno";
import type { DenoRepositoryOperations } from "@executablemd/git/deno";
import type { ReplExecution } from "../src/repl/journal.ts";

const OWNER = "packages/cli/tests/repl-repositories.test.ts";

const SETTLED_ENTRY = '<File path="settled.md">settled</File>';

import {
  captureReplEntry,
  execution,
  opened,
  projected,
  recordsOf,
  recordedText,
  replInstallations,
  submit,
  useCountedRecording,
  useFixture,
  useNodeReplHost,
  useWorkingDirectory,
  value,
  waitForQuestion,
  managedRoot,
  SUITE_HELPER,
} from "./support/repl-repository-fixture.ts";
import type { Counted, Fixture } from "./support/repl-repository-fixture.ts";

describe("how a REPL entry gets its repository behavior", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("retains an admitted fragment's write and delete, and replays them", function* () {
    const fixture = yield* useFixture();
    const counted: Counted = { initialized: 0 };
    // A fragment that writes, a fragment that deletes, and a question nobody
    // answers — which is what leaves the entry unfinished, so reopening it is a
    // continuation rather than a reading of a settled history.
    const source = [
      `<Evaluate text={${JSON.stringify('<File path="generated.md">from a fragment</File>\n')}} allow={["write"]} />`,
      `<Evaluate text={${JSON.stringify('<File.Delete path="seed.md" />\n')}} allow={["write"]} />`,
      '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>',
    ].join("\n");
    const run = { id: "execution-1", stream: yield* useJournalStream(INLINE_SOURCE_PATH) };

    const events = yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* useCountedRecording(counted, managedRoot(fixture));
      const session = opened(
        yield* submitReplEntry({
          execution: run,
          source,
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      yield* waitForQuestion(session);
      // Left at the question: this scope's teardown halts the entry, which is
      // what leaving through Exit REPL does.
      return yield* run.stream.readAll();
    });

    // The fragment's work happened, on the one Files route an authored
    // operation uses.
    expect(yield* readTextFile(join(fixture.checkout, "generated.md"))).toBe("from a fragment");
    expect(yield* exists(join(fixture.checkout, "seed.md"))).toBe(false);
    // And it is this entry's, recorded exactly as an authored mutation is.
    expect(recordsOf(events, REPL_REPOSITORY_LOCAL).length).toBe(2);
    expect(counted.initialized).toBe(1);

    // The checkout changes behind the records, and the entry is reopened at the
    // live head. A completed operation is answered from its record before any
    // of this execution's middleware is reached, so a provider that refuses
    // everything changes nothing about what it answers.
    yield* until(writeFile(join(fixture.checkout, "seed.md"), "put back\n"));
    yield* until(writeFile(join(fixture.checkout, "generated.md"), "edited by somebody else"));
    const again: Counted = { initialized: 0 };
    yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      // The document filesystem now refuses every mutation. A completed
      // operation is answered from its record without reaching a provider at
      // all, authored and generated alike.
      yield* API.Files.around(
        {
          // deno-lint-ignore require-yield
          *writeTextFile() {
            throw new Error("the provider must not be reached by a replay");
          },
          // deno-lint-ignore require-yield
          *deleteFile() {
            throw new Error("the provider must not be reached by a replay");
          },
        },
        // The implementation slot, which is what "the provider" means: the
        // recording stands above it, so a completed operation answers from the
        // journal without delegating this far.
        { at: "min" },
      );
      yield* useCountedRecording(again, managedRoot(fixture));
      const session = opened(
        yield* openReplSession({
          execution: { id: "execution-1", stream: new InMemoryStream([...events]) },
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      // The unfinished entry started once, and is holding its question again.
      yield* waitForQuestion(session);
      expect(again.initialized).toBe(1);
    });

    // Both external changes survive, which is what says neither completed
    // operation ran again: a replayed delete would have removed the file
    // somebody put back, and a replayed write would have overwritten their edit.
    expect(yield* readTextFile(join(fixture.checkout, "seed.md"))).toBe("put back\n");
    expect(yield* readTextFile(join(fixture.checkout, "generated.md"))).toBe(
      "edited by somebody else",
    );
  });

  it("denies a generated Dir, and performs nothing when access is denied", () =>
    captureReplEntry(
      { owner: OWNER, name: "denies a generated Dir, and performs nothing when access is denied" },
      "execution-1",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const counted: Counted = { initialized: 0 };
        const run = entry;

        const source = [
          `<Evaluate text={${JSON.stringify('<Dir path="made">\n</Dir>\n')}} allow={["write"]} />`,
          `<Evaluate text={${JSON.stringify('<File path="refused.md">x</File>\n')}} allow={["read"]} />`,
        ].join("\n");

        const events = yield* submit(fixture, source, run, counted);

        // The write table is unchanged: carrying an ensure on the captured access
        // admits no generated `<Dir>`.
        expect(yield* exists(join(fixture.checkout, "made"))).toBe(false);
        // And a fragment admitted for reads performs no write at all.
        expect(yield* exists(join(fixture.checkout, "refused.md"))).toBe(false);
        expect(recordsOf(events, REPL_REPOSITORY_LOCAL)).toEqual([]);
      },
    ));

  it("uses both placement slots from a mounted cwd", function* () {
    const fixture = yield* useFixture();
    const destination = join(fixture.root, "destination");
    yield* ensureDir(destination);
    const calls: string[] = [];
    yield* useHostFiles({
      observe(event) {
        if (event.operation === "copy") {
          calls.push(event.phase);
        }
      },
    });
    let delegated = 0;
    yield* API.Files.around(
      {
        *copyFile([input], next) {
          if (input.destination !== "uncovered.md") {
            return yield* next(input);
          }
          delegated++;
          const copied = yield* next({ ...input, destination: "destination/rewritten.md" });
          expect(copied.ok).toBe(true);
          return Err(filesFailure({ operation: "copy", phase: "target", reason: "occupied" }));
        },
      },
      { at: "min" },
    );
    yield* useCompositionComponents();
    yield* useWorkingDirectory(fixture.root);
    yield* Permissions.around({
      files: ([op], next) => (op === "absolute" ? true : next(op)),
    });
    const mounts = [{ source: fixture.root, target: "/reference" }];
    function* runCopy(stream: InMemoryStream) {
      const files = yield* useReplFileRecorder(
        {
          *selection() {
            return undefined;
          },
          placements() {
            return [
              {
                checkoutRoot: fixture.checkout,
                *own() {
                  calls.push("source slot");
                },
              },
              {
                checkoutRoot: destination,
                *own() {
                  calls.push("destination slot");
                },
              },
            ];
          },
        },
        undefined,
        mounts,
        fixture.root,
      );
      const source = [
        '<Dir path="/reference">',
        '<File.Copy from="checkout/seed.md" to="destination/..notes.md" />',
        "</Dir>",
        '<File.Copy from="checkout/seed.md" to="uncovered.md" />',
      ].join("\n");
      return String(
        yield* collect(
          yield* executeInstalled({ ...inlineSource(source), stream }, [
            workspaceMountInstallation(mounts, () => files),
          ]),
        ),
      );
    }
    const stream = new InMemoryStream();
    const first = yield* scoped(() => runCopy(stream));
    expect(calls).toEqual([
      "source slot",
      "destination slot",
      "target",
      "access",
      "source slot",
      "destination slot",
      "target",
      "access",
    ]);
    const records = recordsOf(yield* stream.readAll(), REPL_REPOSITORY_LOCAL);
    const copy = records.flatMap((event) => {
      const parsed = parseReplLocalRecord(
        event.type === "yield" && event.result.status === "ok" ? event.result.value : undefined,
      );
      return parsed?.operation === "file-copy" ? [parsed] : [];
    });
    expect(copy).toHaveLength(2);
    expect(copy[0]?.request.cwd).toBe(fixture.root);
    expect(copy[1]?.request.path).toBe("uncovered.md");
    expect(copy[1]?.outcome.ok).toBe(false);
    expect(first).toContain("already exists");
    expect(yield* readTextFile(join(destination, "..notes.md"))).toBe("seed\n");
    expect(yield* readTextFile(join(destination, "rewritten.md"))).toBe("seed\n");
    const prefix = (yield* stream.readAll()).filter((event) => event.type !== "close");
    calls.length = 0;
    const restored = yield* scoped(() => runCopy(new InMemoryStream(prefix)));
    expect(restored).toBe(first);
    expect(calls).toEqual([]);
    expect(delegated).toBe(1);
  });

  it("E7: keeps two entries' equal records in their own segments", function* () {
    const fixture = yield* useFixture();
    const counted: Counted = { initialized: 0 };
    const source = '<File path="same.md">same</File>';
    const run = { id: "execution-1", stream: yield* useJournalStream(INLINE_SOURCE_PATH) };

    yield* submit(fixture, source, run, counted);
    // Removed between the two entries, so whether the second one performed its
    // write is a question the filesystem answers rather than a counter.
    yield* rm(join(fixture.checkout, "same.md"));
    const events = yield* submit(fixture, source, run, counted);

    // One setup call per entry, prepared inside that entry rather than cached.
    expect(counted.initialized).toBe(2);
    const records = recordsOf(events, REPL_REPOSITORY_LOCAL);
    expect(records.length).toBe(2);
    const names = records.map((event) => (event.type === "yield" ? event.description.name : ""));
    // Equal work in two entries is one name, and that is allowed: nothing in a
    // record says which entry wrote it.
    expect(names[0]).toBe(names[1]);
    // What keeps them apart is the segment. The second entry replayed nothing
    // of the first entry's — it performed its own write, which is why the file
    // removed between them is back.
    expect(yield* exists(join(fixture.checkout, "same.md"))).toBe(true);
    expect(yield* readTextFile(join(fixture.checkout, "same.md"))).toBe("same");
  });

  it("E6: retains a generated read's text, and answers it after the file changes", function* () {
    const fixture = yield* useFixture();
    const counted: Counted = { initialized: 0 };
    // A fragment reads a file in the checkout, then the entry stops at a
    // question — so the read is completed and the entry is not. The fragment
    // binds the text rather than interpolating it: a generated fragment may not
    // read a binding, which is the ceiling's own rule and not this feature's.
    const source = [
      `<Evaluate text={${JSON.stringify('<File path="seed.md" as="held" />\n')}} allow={["read"]} />`,
      '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>',
    ].join("\n");
    const run = { id: "execution-1", stream: yield* useJournalStream(INLINE_SOURCE_PATH) };

    const events = yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* useCountedRecording(counted, managedRoot(fixture));
      const session = opened(
        yield* submitReplEntry({
          execution: run,
          source,
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      yield* waitForQuestion(session);
      const events = yield* run.stream.readAll();
      const model = projected(events);
      const entry = model.entries[0];
      const live = {
        output: session.overlay.output,
        question: session.overlay.question,
        expansion: session.expansion.state,
        pausable: true,
        running: session.live,
        agent: session.agent,
        lifecycle: session.lifecycle,
      };
      const selected = reduceRepl(
        initialState(session.execution),
        { kind: "history-round", entry: entry.key, order: entry.order },
        model,
        live,
      );
      const size = { columns: 160, rows: 36 };
      const before = viewFor(selected.state, model, live, size);
      expect(before.ok && before.value.roundDocument?.source).toBe(source);
      // The File read comes after the source step and every nested occurrence,
      // which is the ordinal its heading names.
      const steps = roundSteps(entry);
      expect(steps.map((one) => one.label)).toEqual(["source", "generated", "File"]);
      const step = steps[2];
      const addressed = stateFor(
        encodeLocation({ ...selected.state.route, tab: undefined, step: step.marker }),
      );
      if (!addressed.ok) {
        throw addressed.error;
      }
      const shown = viewFor(addressed.value, model, live, size);
      if (!shown.ok) {
        throw shown.error;
      }
      expect(selectedWorkLines(shown.value).map((line) => line.text)).toEqual([
        "Step 3 · File",
        step.text,
      ]);
      return events;
    });

    // One record, for the read a fragment performed on the one Files route,
    // carrying the exact text it answered with.
    const records = recordsOf(events, REPL_REPOSITORY_LOCAL);
    expect(records.length).toBe(1);
    expect(recordedText(records[0])).toBe("seed\n");

    // The file now says something else. A completed read is answered from what
    // it answered with the first time, so the binding a continuation offers is
    // the recorded one rather than the current text — and this execution's own
    // provider is never asked.
    yield* until(writeFile(join(fixture.checkout, "seed.md"), "changed by somebody else\n"));
    const again: Counted = { initialized: 0 };
    const continued: ReplExecution = {
      id: "execution-1",
      stream: new InMemoryStream([...events]),
    };
    const output = yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* API.Files.around(
        {
          // deno-lint-ignore require-yield
          *readTextFile() {
            throw new Error("a completed read must not reach a provider");
          },
        },
        { at: "min" },
      );
      yield* useCountedRecording(again, managedRoot(fixture));
      const session = opened(
        yield* openReplSession({
          execution: continued,
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      // Reaching the question again is the rule: the completed read was
      // answered from its record, because a provider that was asked would have
      // thrown instead.
      yield* waitForQuestion(session);
      return yield* continued.stream.readAll();
    });

    expect(again.initialized).toBe(1);
    // Nothing was appended for the read a second time.
    expect(recordsOf(output, REPL_REPOSITORY_LOCAL).length).toBe(1);
  });

  it("E9: retains nothing for a host that installs no setup", () =>
    captureReplEntry(
      { owner: OWNER, name: "E9: retains nothing for a host that installs no setup" },
      "execution-1",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const run = entry;

        const events = yield* submit(fixture, '<File path="plain.md">plain</File>', run);

        // The ordinary Files provider did the work, and nothing was recorded.
        expect(yield* readTextFile(join(fixture.checkout, "plain.md"))).toBe("plain");
        expect(recordsOf(events, REPL_REPOSITORY_LOCAL)).toEqual([]);
        expect(recordsOf(events, REPL_REPOSITORY_SELECTION)).toEqual([]);
      },
    ));

  it("prepares nothing for a settled history nobody is continuing", function* () {
    const fixture = yield* useFixture();
    const counted: Counted = { initialized: 0 };
    const run = { id: "execution-1", stream: yield* useJournalStream(INLINE_SOURCE_PATH) };
    const events = yield* submit(fixture, SETTLED_ENTRY, run, counted);
    expect(counted.initialized).toBe(1);

    // Reopened as a reader, with every entry already settled.
    const reading: Counted = { initialized: 0 };
    yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* useCountedRecording(reading, managedRoot(fixture));
      const session = opened(
        yield* openReplSession({
          execution: { id: "execution-1", stream: new InMemoryStream([...events]) },
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      // Nothing is running, so there is nothing to join and nothing was prepared.
      expect(session.live).toBe(false);
    });
    expect(reading.initialized).toBe(0);
  });

  it("E7: refuses a history whose own record it cannot read, before new work", function* () {
    const fixture = yield* useFixture();
    const counted: Counted = { initialized: 0 };
    const source = [
      '<File path="recorded.md">recorded</File>',
      '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>',
      '<File path="after.md">after</File>',
    ].join("\n");
    const run = { id: "execution-1", stream: yield* useJournalStream(INLINE_SOURCE_PATH) };

    const events = yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* useCountedRecording(counted, managedRoot(fixture));
      const session = opened(
        yield* submitReplEntry({
          execution: run,
          source,
          installations,
          generated: ordinaryGeneratedSelection(),
        }),
      );
      yield* waitForQuestion(session);
      return yield* run.stream.readAll();
    });

    // A record of this feature's type that this version never wrote, standing
    // *past* where the entry stopped. Nothing replays it, so the operation-level
    // reader never looks at it: what refuses it is the admission the Git Plugin
    // contributes for this command, which reads the whole retained segment
    // before any of it is replayed.
    const tampered: readonly DurableEvent[] = [
      ...events,
      {
        type: "yield",
        coroutineId: "root",
        description: { type: REPL_REPOSITORY_LOCAL, name: "beyond-the-cursor" },
        result: { status: "ok", value: { version: 1, operation: "file-write" } },
      },
    ];

    const again: Counted = { initialized: 0 };
    const refusal = yield* scoped(function* (): Operation<string | undefined> {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(fixture.checkout);
      const installations = yield* replInstallations();
      yield* useCountedRecording(again, managedRoot(fixture));
      try {
        const session = opened(
          yield* openReplSession({
            execution: { id: "execution-1", stream: new InMemoryStream([...tampered]) },
            installations,
            generated: ordinaryGeneratedSelection(),
          }),
        );
        if (session.live) {
          yield* session.join();
        }
        return undefined;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });

    // Raised rather than answered, and in this feature's own words.
    expect(refusal).toContain("is not one this host can read");
    // And refused before the work after the question: the suffix never ran.
    expect(yield* exists(join(fixture.checkout, "after.md"))).toBe(false);
  });

  it("records the entry's routing once, and no operation outside the checkout", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "records the entry's routing once, and no operation outside the checkout",
      },
      "execution-1",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const counted: Counted = { initialized: 0 };
        const run = entry;

        const events = yield* submit(fixture, '<File path="note.md">first</File>', run, counted);
        expect(recordsOf(events, REPL_REPOSITORY_SELECTION).length).toBe(1);
        expect(recordsOf(events, REPL_REPOSITORY_LOCAL).length).toBe(1);
      },
    ));
});

/**
 * Who this suite's entries commit under.
 *
 * `<Git.Commit>` borrows the invoking person's identity, read with `git var`
 * from the environment the command started in. A continuous-integration runner
 * commonly has none, so the row would fail for a reason about the runner. This
 * states one instead, through the seam the host reads it with.
 */
const STATED_IDENTITY: Readonly<Record<string, string | undefined>> = Object.freeze({
  GIT_AUTHOR_IDENT: "Suite Author <suite-author@example.test> 1700000000 +0000",
  GIT_COMMITTER_IDENT: "Suite Author <suite-author@example.test> 1700000000 +0000",
});

/** That identity, as the host reads one. */
// deno-lint-ignore require-yield
function* statedIdentity(variable: string): Operation<string | undefined> {
  return STATED_IDENTITY[variable];
}

/** How many commits this suite's repository host was actually asked to make. */
interface Committed {
  commits: number;
}

/**
 * The real repository handle, with each `commit` it is asked to perform counted.
 *
 * Counted below the `Git` Api rather than at it: the provider's own
 * implementation of `commit` consults the journal, so it is entered on a replay
 * and answers from the record. What a replay must not do is reach the
 * repository, and this method is where reaching it happens. The real one is
 * delegated to unchanged, so the commit and the refs it writes are real.
 */
function countingCommits(
  committed: Committed,
  helper: HelperAssembly,
): () => Operation<DenoRepositoryOperations> {
  return function* (): Operation<DenoRepositoryOperations> {
    const operations = yield* useDenoRepositoryOperations(helper);
    const wrapped: DenoRepositoryOperations = {
      ...operations,
      *commit(checkout, workingDirectory, message, messageSource, identity) {
        committed.commits += 1;
        return yield* operations.commit(
          checkout,
          workingDirectory,
          message,
          messageSource,
          identity,
        );
      },
    };
    return wrapped;
  };
}

/** The production REPL recording over that counted host. */
function* useCountedCommits(committed: Committed, fixture: Fixture): Operation<void> {
  yield* Execution.around({
    *init(_args, next): Operation<void> {
      yield* useReplRepositoryRecording({
        root: managedRoot(fixture),
        identity: statedIdentity,
        operations: countingCommits(committed, SUITE_HELPER),
      });
      yield* next();
    },
  });
}

/**
 * A checkout with a commit already in it, and one file left to stage.
 *
 * Its own rather than the shared fixture's: discovering the ambient repository
 * reads its head, so a checkout with no commit in it has no ambient owner for
 * a root `<Git.Commit>` to belong to.
 */
function* useCommittedCheckout(fixture: Fixture): Operation<string> {
  const checkout = join(fixture.root, "committed");
  yield* runGit(fixture.root, ["init", "-b", "main", checkout], { home: fixture.root });
  yield* until(writeFile(join(checkout, "seed.md"), "seed\n"));
  yield* runGit(checkout, ["add", "seed.md"], { home: fixture.root });
  yield* runGit(checkout, ["commit", "-m", "first"], { home: fixture.root });
  yield* until(writeFile(join(checkout, "note.md"), "note\n"));
  return checkout;
}

/** One entry that commits at its root and captures the object id. */
const COMMITS_AT_ROOT = [
  '<Git.Commit message="Record the note" as="proofCommit">',
  '<Git.Add paths="note.md" />',
  "</Git.Commit>",
  "",
  "Committed {proofCommit}.",
  "",
].join("\n");

/** One entry that consumes the object id the entry before it captured. */
const CONSUMES_THE_COMMIT = ["Earlier commit: {proofCommit}", ""].join("\n");

/** The same entry, held at a question after the commit it captured. */
const COMMITS_THEN_ASKS = [
  '<Git.Commit message="Record the note" as="proofCommit">',
  '<Git.Add paths="note.md" />',
  "</Git.Commit>",
  "",
  '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>',
  "",
  "Committed {proofCommit}, answered {answer.decision}.",
  "",
].join("\n");

describe("a root capture a REPL entry commits (#939)", () => {
  it("P7: the commit id survives a cold reopen, and the commit is never made twice", function* () {
    const fixture = yield* useFixture();
    const checkout = yield* useCommittedCheckout(fixture);
    const committed: Committed = { commits: 0 };
    const journals = join(fixture.root, "journals");

    // One real commit, through a root `<Git.Commit as>` capture, over a journal
    // that is a file on disk.
    const first = yield* scoped(function* (): Operation<{ id: string; path: string }> {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(checkout);
      yield* useCountedCommits(committed, fixture);
      const created = yield* createExecutionFile(journals, "execution-1");
      const session = opened(
        yield* submitReplEntry({
          execution: created,
          source: COMMITS_AT_ROOT,
          installations: yield* replInstallations(),
          generated: ordinaryGeneratedSelection(),
        }),
      );
      const outcome = yield* session.join();
      if (!outcome.ok) {
        throw outcome.error;
      }
      const published = entryInitialBindings(session.model)["proofCommit"];
      if (typeof published !== "string") {
        throw new Error("the entry published no commit id");
      }
      return { id: published, path: executionPath(journals, "execution-1") };
    });

    expect(first.id).toMatch(/^[0-9a-f]{40}$/);
    expect(committed.commits).toBe(1);

    // Reopened from the bytes on disk, by a session and a model this process has
    // not held before: nothing of the first run's event graph, projection or
    // live handles is reused.
    const reread = yield* readRecords(first.path);
    expect(reread.length).toBeGreaterThan(0);

    const consumed = yield* scoped(function* (): Operation<string> {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(checkout);
      yield* useCountedCommits(committed, fixture);
      const reopened = yield* openExecutionFile(journals, "execution-1");
      const session = opened(
        yield* openReplSession({
          execution: reopened,
          installations: yield* replInstallations(),
          generated: ordinaryGeneratedSelection(),
        }),
      );
      // A settled history is read, never resumed, so the capture is in the
      // record this reading derives rather than in anything that ran.
      expect(session.live).toBe(false);
      expect(entryInitialBindings(session.model)["proofCommit"]).toBe(first.id);
      const submitted = yield* session.submit(CONSUMES_THE_COMMIT);
      if (!submitted.ok) {
        throw submitted.error;
      }
      const outcome = yield* session.join();
      if (!outcome.ok) {
        throw outcome.error;
      }
      return session.model.entries[1]?.terminal?.output ?? "";
    });

    expect(consumed).toContain(`Earlier commit: ${first.id}`);
    // Reopening and consuming added no commit at all: the value came from the
    // record, and the repository was not asked to do the work again.
    expect(committed.commits).toBe(1);
  });

  it("P7: an unfinished entry resumes its suffix, repeats no commit, and settles it", function* () {
    const fixture = yield* useFixture();
    const checkout = yield* useCommittedCheckout(fixture);
    const committed: Committed = { commits: 0 };
    const run = execution();

    // Left at the question, which is what leaves the entry unfinished: the
    // commit before it is retained and the suffix after it is not.
    yield* scoped(function* () {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(checkout);
      yield* useCountedCommits(committed, fixture);
      const session = opened(
        yield* submitReplEntry({
          execution: run,
          source: COMMITS_THEN_ASKS,
          installations: yield* replInstallations(),
          generated: ordinaryGeneratedSelection(),
        }),
      );
      yield* waitForQuestion(session);
    });

    const retained = yield* run.stream.readAll();
    // The commit really happened and its own record is retained. The capture
    // has no record of its own — the commit's effect record is what the resume
    // restores it from — and the entry has settled nothing.
    expect(committed.commits).toBe(1);
    expect(retained.some((event) => event.type === "close")).toBe(false);
    expect(recordsOf(retained, "root_binding").length).toBe(0);

    // Resumed by a fresh session, which replays the retained prefix.
    const settled = yield* scoped(function* (): Operation<string> {
      yield* useNodeReplHost("execution-1");
      yield* useHostFiles();
      yield* useWorkingDirectory(checkout);
      yield* useCountedCommits(committed, fixture);
      const session = opened(
        yield* openReplSession({
          execution: run,
          installations: yield* replInstallations(),
          generated: ordinaryGeneratedSelection(),
        }),
      );
      yield* waitForQuestion(session);
      session.elicitation.pending?.submit({ decision: "go" });
      const outcome = yield* session.join();
      if (!outcome.ok) {
        throw outcome.error;
      }
      return session.model.entries[0]?.terminal?.output ?? "";
    });

    // The suffix ran and the commit did not: the capture came back from the
    // commit's own retained record, and the repository was asked for nothing a
    // second time.
    expect(settled).toContain("answered go");
    expect(committed.commits).toBe(1);
    const after = yield* run.stream.readAll();
    expect(after.slice(0, retained.length)).toEqual(retained);
    // Still no record of its own for the capture, at any point: what the
    // resumed entry hands on is in its ordinary settled result, which carries
    // the reconstructed commit id and the answer it went on to receive.
    expect(recordsOf(after, "root_binding").length).toBe(0);
    const projection = projected(after);
    const outcome = projection.entries[0]?.terminal;
    expect(outcome?.status).toBe("ok");
    expect(value(outcome?.bindings ?? [], "proofCommit")).toBe(
      entryInitialBindings(projection)["proofCommit"],
    );
    expect(value(outcome?.bindings ?? [], "answer")).toEqual({ decision: "go" });
  });
});
