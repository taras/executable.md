import { Permissions } from "@executablemd/runtime";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { exists } from "@effectionx/fs";
import { gitHubSource } from "../src/deno/composition/github.ts";
import { useBareRemote } from "./support/git-remotes.ts";
import {
  commonDirectoryOf,
  countingOrdinaryHost,
  haltAtGate,
  raised,
  recordingAccess,
  runOrdinaryDocument,
  statedIdentity,
  subcommands,
  useHostCheckout,
  useManagedRoot,
  useOrdinaryDocumentRunner,
  useOriginlessCheckout,
  worktreeSlotOf,
} from "./support/run-composition.ts";
import { GITHUB_LOCATOR, REMOTE } from "./support/run-composition-tier.ts";

const OWNER = "packages/git/tests/run-composition-ambient-lock.test.ts";

describe("ORC5 — origin is not local admission", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("does local work with no origin, and refuses to publish before reaching anything", function* () {
    yield* Permissions.around(
      { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
      { at: "min" },
    );
    const root = yield* useManagedRoot();
    const solo = yield* useOriginlessCheckout();

    // Worktree, Switch, Add and Commit all work without an origin: none of them
    // has anywhere to go.
    const bound = yield* runOrdinaryDocument(
      [
        `<Worktree name="feature" branch="feature" as="worktree" />`,
        "<Dir path={worktree}>",
        `<Git.Switch branch="feature-two" />`,
        `<File path="local.md">no remote</File>`,
        `<Git.Add paths="local.md" />`,
        `<Git.Commit message="Local only" as="commit" />`,
        "</Dir>",
      ].join("\n"),
      { root, cwd: solo.root },
    );
    expect(typeof bound).toBe("string");
    expect(solo.run("log", "-1", "--pretty=%s", "feature-two")).toBe("Local only");

    // Push and PullRequest each refuse, and each refuses before a credential is
    // read, a session is opened or a byte leaves for a Git host.
    for (const source of [`<Git.Push />`, `<PullRequest title="t" as="pr"></PullRequest>`]) {
      const counting = countingOrdinaryHost();
      const github = recordingAccess({});
      const failure = yield* raised(
        runOrdinaryDocument(source, {
          root,
          cwd: solo.root,
          host: counting.host,
          gitHubPullRequests: { access: gitHubSource(github.access) },
          gitHubIssues: {
            access: gitHubSource(github.access),
            configuration: { ceiling: [GITHUB_LOCATOR] },
          },
        }),
      );
      expect(`${source} ${String(failure)}`).toContain("no usable origin");
      // No authentication session was opened for any locator.
      expect(counting.counters.sessions).toEqual([]);
      // No transport ran: neither observation nor publication.
      expect(subcommands(counting.counters)).not.toContain("ls-remote");
      expect(subcommands(counting.counters)).not.toContain("push");
      // And nothing was asked of a Git host — no credential, no request.
      expect(github.credentials).toBe(0);
      expect(github.requests).toEqual([]);
    }
  });
});

describe("ORC6 — lexical working directories", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("restores the enclosing directory after a Worktree body and a Dir body", function* () {
    const runFresh = yield* useOrdinaryDocumentRunner();
    yield* Permissions.around(
      { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
      { at: "min" },
    );
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useManagedRoot();
    const checkout = yield* useHostCheckout(remote.locator);

    // A relative `<File>` path resolves against the contextual working
    // directory, so where each one lands is where the document was standing.
    const common = commonDirectoryOf(checkout);
    yield* runFresh(
      [
        `<File path="outer.md">outer</File>`,
        `<Worktree name="inner" branch="inner" as="worktree" />`,
        `<Worktree name="lexical" branch="lexical">`,
        `<File path="within.md">within</File>`,
        "</Worktree>",
        "<Dir path={worktree}>",
        `<File path="bound.md">bound</File>`,
        "</Dir>",
        `<File path="after.md">after</File>`,
      ].join("\n"),
      { root, cwd: checkout.root },
    );

    const lexical = worktreeSlotOf(root, common, "lexical");
    const bound = worktreeSlotOf(root, common, "inner");
    expect(yield* exists(`${checkout.root}/outer.md`)).toBe(true);
    // Each body observed its own checkout.
    expect(yield* exists(`${lexical.checkout}/within.md`)).toBe(true);
    expect(yield* exists(`${bound.checkout}/bound.md`)).toBe(true);
    // Restored: the sibling after both is back in the enclosing directory.
    expect(yield* exists(`${checkout.root}/after.md`)).toBe(true);
    expect(yield* exists(`${lexical.checkout}/after.md`)).toBe(false);
    expect(yield* exists(`${bound.checkout}/after.md`)).toBe(false);
  });

  it("restores the enclosing directory when the body is cancelled", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useManagedRoot();
    const checkout = yield* useHostCheckout(remote.locator);
    const slot = worktreeSlotOf(root, commonDirectoryOf(checkout), "halted");

    // The document is torn down from outside with `<Gate />` still in flight,
    // inside the Worktree body. The installation lives on the invocation's own
    // scope, so unwinding it is what restores the enclosing directory.
    yield* haltAtGate(
      [
        `<Worktree name="halted" branch="halted">`,
        `<File path="written.md">written before the halt</File>`,
        "<Gate />",
        "</Worktree>",
      ].join("\n"),
      { root, cwd: checkout.root },
    );

    // The Worktree's own file is where the body was standing, and the enclosing
    // checkout never received it.
    expect(yield* exists(`${slot.checkout}/written.md`)).toBe(true);
    expect(yield* exists(`${checkout.root}/written.md`)).toBe(false);

    // And the enclosing directory is usable again: a later execution writes at
    // the ambient checkout, not inside the Worktree.
    yield* runOrdinaryDocument(`<File path="after.md">after</File>`, {
      root,
      cwd: checkout.root,
    });
    expect(yield* exists(`${checkout.root}/after.md`)).toBe(true);
    expect(yield* exists(`${slot.checkout}/after.md`)).toBe(false);
  });
});

describe("ORC13 — live local Git", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("leaves every other component usable when no identity resolves", function* () {
    const runFresh = yield* useOrdinaryDocumentRunner();
    yield* Permissions.around(
      { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
      { at: "min" },
    );
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useManagedRoot();
    const checkout = yield* useHostCheckout(remote.locator);

    // Repository, Worktree, Dir, Switch and Add all work: none of them writes a
    // commit object, so none of them needs to know who anybody is.
    const rendered = yield* runFresh(
      [
        `<Repository name="project" url="${remote.locator}" as="repository" />`,
        `<Worktree name="usable" branch="usable" as="worktree" />`,
        "<Dir path={worktree}>",
        `<Git.Switch branch="usable-two" />`,
        `<File path="fine.md">fine</File>`,
        `<Git.Add paths="fine.md" />`,
        "</Dir>",
        "",
        "ran",
      ].join("\n"),
      { root, cwd: checkout.root, identity: statedIdentity(undefined) },
    );
    expect(String(rendered)).toContain("ran");
  });

  it("refuses a branch another checkout of the same repository holds", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useManagedRoot();
    const checkout = yield* useHostCheckout(remote.locator);

    yield* runOrdinaryDocument(`<Worktree name="held" branch="held" as="w" />`, {
      root,
      cwd: checkout.root,
    });

    const failure = yield* raised(
      runOrdinaryDocument(`<Git.Switch branch="held" />`, { root, cwd: checkout.root }),
    );
    expect(String(failure)).toContain("branch-checked-out-elsewhere");
  });
});
