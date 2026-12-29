/**
 * Where a REPL entry files an `<Issue>` written outside any `<IssueTracker>`
 * (#1815).
 *
 * The destination is the GitHub repository the selected checkout records as its
 * origin, chosen once and written down before the tracker is asked anything.
 * The mounted rows type the entry and have the Sidekick submit it, through the
 * production entry capability and native Git. The recovery rows stand in the
 * window an interrupted filing leaves, and move the checkout's origin while the
 * entry is away.
 *
 * The tracker is a double installed over the whole `IssueApi` chain. It answers
 * every request itself and never delegates, so no adapter below it is reached,
 * and it recognizes an idempotency key the way a real tracker recognizes its
 * own mark.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { rm } from "@effectionx/fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { API } from "@executablemd/runtime";
import { ISSUE_EFFECT } from "@executablemd/git";
import {
  BARE,
  DIAGNOSTIC,
  execution,
  failure,
  git,
  LAUNCH_ORIGIN,
  LAUNCH_TRACKER,
  OTHER_TRACKER,
  QUESTION,
  records,
  reopen,
  submit,
  TRACKER_RECORD,
  useCheckout,
  useRoot,
  useTracker,
} from "./support/repl-default-issue-tracker-fixture.ts";
import type { Place } from "./support/repl-default-issue-tracker-fixture.ts";
import { BUNDLED_PLUGIN } from "../src/run-profile.ts";
import { replRepositoryInstallation } from "../src/repl/repositories/deno/provider.ts";
import { awaited, useMountedHost } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import {
  entrySettles,
  pasteDraft,
  saidBySidekick,
  sendMessage,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-default-issue-tracker.test.ts";

/** The Sidekick reply that submits this source as an entry. */
function submission(source: string): string {
  return (
    `<Let as="code" value={${JSON.stringify(source)}} />` +
    "<REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />"
  );
}

/** The mounted command, started in `launch` with the production entry capability. */
function* useLaunched(root: string, launch: string): Operation<ReplPage> {
  // Unreachable, so a request that somehow passed the double goes nowhere.
  yield* API.Env.around({
    env: ([name], next) =>
      name === "XMD_REPL_GITHUB_BASE_URL"
        ? (function* () {
            return "http://127.0.0.1:9";
          })()
        : next(name),
  });
  const host = yield* useMountedHost({
    projectCwd: launch,
    hostFiles: true,
    plugins: [BUNDLED_PLUGIN],
    entryInstallation: (owner, placement) =>
      replRepositoryInstallation(owner, {
        ...placement,
        root: join(root, "repositories"),
      }),
  });
  return yield* useReplPage({ host });
}

function* submitByHand(page: ReplPage, source: string, status: "ok" | "err"): Operation<void> {
  yield* pasteDraft(page, source);
  yield* page.key("Tab");
  yield* page.key("Tab");
  yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
  yield* page.key("Enter");
  yield* entrySettles(page, 1, status);
}

function* submitBySidekick(page: ReplPage, source: string): Operation<void> {
  page.repl.fake.script({ reply: submission(source) });
  page.repl.fake.script({ reply: "<Output>1815 done</Output>" });
  yield* sendMessage(page, "file it");
  yield* page.until("the Sidekick's submission settled", (one) => saidBySidekick(one, "1815 done"));
}

function* leave(page: ReplPage): Operation<void> {
  page.repl.terminal.end();
  yield* awaited("command exit", () => page.repl.outcome() !== undefined);
}

describe("where a REPL entry files a bare Issue (#1815)", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("T1: typed and Sidekick-submitted filings reach the launch checkout's repository, and an explicit tracker wins", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const tracker = yield* useTracker();
    const page = yield* useLaunched(root, launch);
    const source = [
      BARE,
      `<IssueTracker url="${OTHER_TRACKER}"><Issue title="Wrapped" as="wrapped">elsewhere</Issue></IssueTracker>`,
      '<Issue url="https://github.com/third/party/issues/9" as="found" />',
      "<Output>{filed.url} {wrapped.url} {found.url}</Output>",
    ].join("\n");

    yield* submitByHand(page, source, "ok");
    yield* submitBySidekick(page, source);

    const entries = (yield* settledReading(page.repl)).model.entries;
    expect(entries.map((entry) => entry.terminal?.status)).toEqual(["ok", "ok"]);
    expect(entries.map((entry) => entry.terminal?.output.trim())).toEqual([
      `${LAUNCH_TRACKER}/issues/1 ${OTHER_TRACKER}/issues/2 https://github.com/third/party/issues/9`,
      `${LAUNCH_TRACKER}/issues/3 ${OTHER_TRACKER}/issues/4 https://github.com/third/party/issues/9`,
    ]);
    expect(tracker.upserts.map((one) => [one.title, one.target, one.provider])).toEqual([
      ["Bare", LAUNCH_TRACKER, undefined],
      ["Wrapped", OTHER_TRACKER, undefined],
      ["Bare", LAUNCH_TRACKER, undefined],
      ["Wrapped", OTHER_TRACKER, undefined],
    ]);
    // Four filings, four identities: a default names no filing by its target.
    expect(tracker.issues.size).toBe(4);
    expect(tracker.reads).toEqual([
      "https://github.com/third/party/issues/9",
      "https://github.com/third/party/issues/9",
    ]);
    yield* leave(page);
  });

  it("T2: outside a repository both submissions ask for an explicit tracker, and one still works", function* () {
    const root = yield* useRoot();
    const launch = join(root, "plain");
    yield* until(mkdir(launch));
    const tracker = yield* useTracker();
    const page = yield* useLaunched(root, launch);

    yield* submitByHand(page, BARE, "err");
    yield* submitBySidekick(page, BARE);

    const entries = (yield* settledReading(page.repl)).model.entries;
    expect(entries.map((entry) => entry.terminal?.status)).toEqual(["err", "err"]);
    for (const entry of entries) {
      expect(JSON.stringify(entry.terminal)).toContain("Write <IssueTracker url=");
    }
    expect(tracker.upserts).toEqual([]);

    page.repl.fake.script({
      reply: submission(`<IssueTracker url="${OTHER_TRACKER}">${BARE}</IssueTracker>`),
    });
    page.repl.fake.script({ reply: "<Output>1815 explicit done</Output>" });
    yield* sendMessage(page, "name the tracker");
    yield* page.until("the explicit filing", (one) => saidBySidekick(one, "1815 explicit done"));
    expect(tracker.upserts.map((one) => one.target)).toEqual([OTHER_TRACKER]);
    yield* leave(page);
  });

  for (const [what, origin] of [
    ["records no origin", undefined],
    ["has an origin on another host", "https://gitlab.com/octo/project.git"],
    ["has a local path for an origin", "/srv/git/project.git"],
    ["carries a credential in its origin", "https://someone:secret@github.com/octo/project.git"],
    ["names no single GitHub repository", "https://github.com/octo"],
  ] as const) {
    it(`T3: a checkout that ${what} files nothing and asks for an explicit tracker`, function* () {
      const root = yield* useRoot();
      const launch = yield* useCheckout(root, join(root, "launch"), origin);
      const tracker = yield* useTracker();

      const ran = yield* submit({ root, launch }, BARE, execution("t3"));

      expect(failure(ran)).toContain(DIAGNOSTIC);
      expect(tracker.upserts).toEqual([]);
      expect(records(ran.events, ISSUE_EFFECT)).toEqual([]);
      // What the origin said stays out of the history, the credential above all.
      expect(JSON.stringify(ran.events)).not.toContain("secret");
    });
  }

  it("T4: a filing follows the checkout its directory is in, never the launch checkout instead", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    yield* useCheckout(root, join(launch, "vendor"), "https://github.com/vendor/tool");
    yield* useCheckout(root, join(launch, "scratch"));
    const tracker = yield* useTracker();

    const ran = yield* submit(
      { root, launch },
      ['<Dir path="vendor">', BARE, "</Dir>", BARE].join("\n"),
      execution("t4"),
    );
    expect(ran.outcome?.ok).toBe(true);
    expect(tracker.upserts.map((one) => one.target)).toEqual([
      "https://github.com/vendor/tool",
      LAUNCH_TRACKER,
    ]);

    const scratch = yield* submit(
      { root, launch },
      ['<Dir path="scratch">', BARE, "</Dir>"].join("\n"),
      execution("t4-scratch"),
    );
    expect(failure(scratch)).toContain(DIAGNOSTIC);
    expect(tracker.upserts).toHaveLength(2);
  });

  it("T5: an interrupted filing continues to its original destination after the origin moved", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const accepted = withResolvers<void>();
    let interrupted = false;
    const tracker = yield* useTracker(function* () {
      if (!interrupted) {
        interrupted = true;
        accepted.resolve();
        yield* suspend();
      }
    });

    const left = yield* submit(
      { root, launch },
      `${BARE}\n<Output>{filed.url}</Output>`,
      execution("t5"),
      accepted.operation,
    );
    expect(records(left.events, TRACKER_RECORD)).toHaveLength(1);
    expect(records(left.events, ISSUE_EFFECT)).toEqual([]);

    yield* git(root, launch, "remote", "set-url", "origin", "https://github.com/moved/away");
    const asked: string[] = [];
    const ran = yield* reopen({ root, launch, asked }, execution("t5", left.events));

    expect(ran.outcome?.ok).toBe(true);
    expect(tracker.upserts).toHaveLength(2);
    expect(tracker.upserts[1]).toEqual(tracker.upserts[0]);
    expect(tracker.upserts[0]?.target).toBe(LAUNCH_TRACKER);
    expect([...tracker.issues.values()]).toEqual([`${LAUNCH_TRACKER}/issues/1`]);
    // The destination came from the history: nothing asked the checkout again.
    expect(asked).toEqual([]);
  });

  it("T5: a filing whose checkout is gone continues to its original destination", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const accepted = withResolvers<void>();
    let interrupted = false;
    const tracker = yield* useTracker(function* () {
      if (!interrupted) {
        interrupted = true;
        accepted.resolve();
        yield* suspend();
      }
    });
    const left = yield* submit({ root, launch }, BARE, execution("t5-gone"), accepted.operation);

    yield* rm(join(launch, ".git"), { recursive: true });
    const ran = yield* reopen({ root, launch }, execution("t5-gone", left.events));

    expect(ran.outcome?.ok).toBe(true);
    expect(tracker.upserts[1]).toEqual(tracker.upserts[0]);
    expect(tracker.issues.size).toBe(1);
  });

  it("T6: an acknowledged filing replays without the checkout or the tracker", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const tracker = yield* useTracker();
    const left = yield* submit(
      { root, launch },
      `${BARE}\n${QUESTION}`,
      execution("t6"),
      "question",
    );
    expect(tracker.upserts).toHaveLength(1);

    yield* git(root, launch, "remote", "remove", "origin");
    const asked: string[] = [];
    yield* reopen({ root, launch, asked }, execution("t6", left.events), "question");

    expect(tracker.upserts).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it("T7: a filing that was refused stays refused when an origin appears later", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"));
    const tracker = yield* useTracker();
    const left = yield* submit(
      { root, launch },
      `<PrintErrors>${BARE}</PrintErrors>\n${QUESTION}`,
      execution("t7"),
      "question",
    );
    expect(tracker.upserts).toEqual([]);

    yield* git(root, launch, "remote", "add", "origin", LAUNCH_ORIGIN);
    const again = yield* reopen({ root, launch }, execution("t7", left.events), "question");

    expect(tracker.upserts).toEqual([]);
    expect(records(again.events, ISSUE_EFFECT)).toEqual([]);
  });

  it("T8: an explicit tracker and a read look for no checkout and write no destination", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const tracker = yield* useTracker();
    const asked: string[] = [];

    const ran = yield* submit(
      { root, launch, asked },
      [
        `<IssueTracker url="${OTHER_TRACKER}">${BARE}</IssueTracker>`,
        '<Issue url="https://github.com/third/party/issues/9" as="found" />',
      ].join("\n"),
      execution("t8"),
    );

    expect(ran.outcome?.ok).toBe(true);
    expect(tracker.upserts.map((one) => one.target)).toEqual([OTHER_TRACKER]);
    expect(asked).toEqual([]);
    expect(records(ran.events, TRACKER_RECORD)).toEqual([]);
  });

  it("T8: an explicit tracker nobody can use is refused rather than replaced by the default", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const tracker = yield* useTracker();

    const ran = yield* submit(
      { root, launch },
      `<IssueTracker url="not a url">${BARE}</IssueTracker>`,
      execution("t8-unusable"),
    );

    expect(failure(ran)).toContain("does not carry an http or https URL");
    expect(tracker.upserts).toEqual([]);
    expect(records(ran.events, TRACKER_RECORD)).toEqual([]);
  });

  for (const [what, change] of [
    ["another entry's", { owner: "someone-else" }],
    [
      "an unreadable",
      {
        tracker: "https://user:secret@github.com/octo/project",
      },
    ],
  ] as const) {
    it(`T9: a history holding ${what} destination is refused before anything is filed`, function* () {
      const root = yield* useRoot();
      const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
      const accepted = withResolvers<void>();
      const tracker = yield* useTracker(function* () {
        accepted.resolve();
        yield* suspend();
      });
      const left = yield* submit({ root, launch }, BARE, execution("t9"), accepted.operation);
      const edited = left.events.map((event) =>
        event.type === "yield" &&
        event.description.type === TRACKER_RECORD &&
        event.result.status === "ok"
          ? {
              ...event,
              result: {
                ...event.result,
                value: { ...Object(event.result.value), ...change },
              },
            }
          : event,
      );
      expect(edited).not.toEqual(left.events);

      // Refused where the history is read, so the session never opens.
      let refused = "";
      try {
        yield* reopen({ root, launch }, execution("t9", edited));
      } catch (error) {
        refused = error instanceof Error ? error.message : String(error);
      }

      expect(refused).toContain("the saved destination of an issue");
      expect(tracker.upserts).toHaveLength(1);
    });
  }
});
