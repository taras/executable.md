import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { join } from "node:path";
import { ISSUE_EFFECT } from "@executablemd/git";
import {
  BARE,
  DIAGNOSTIC,
  execution,
  failure,
  LAUNCH_ORIGIN,
  submit,
  useCheckout,
  useRoot,
  useTracker,
} from "./support/repl-default-issue-tracker-fixture.ts";

const OWNER = "packages/cli/tests/repl-default-issue-tracker-lock.test.ts";

describe("lexical Repository issue tracker selection (#1815)", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("T4: a lexical Repository's own GitHub repository is where its content files", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const upstream = yield* useCheckout(root, join(root, "upstream"));
    const locator = "https://github.com/lexical/repository.git";
    const tracker = yield* useTracker();

    const ran = yield* submit(
      { root, launch, clones: new Map([[locator, upstream]]) },
      [`<Repository name="lexical" url="${locator}">`, BARE, "</Repository>"].join("\n"),
      execution("t4-lexical"),
    );

    expect(ran.outcome?.ok).toBe(true);
    expect(tracker.upserts.map((one) => one.target)).toEqual([
      "https://github.com/lexical/repository",
    ]);
  });

  it("T4: a lexical Repository decides, and one with no GitHub repository files nothing", function* () {
    const root = yield* useRoot();
    const launch = yield* useCheckout(root, join(root, "launch"), LAUNCH_ORIGIN);
    const upstream = yield* useCheckout(root, join(root, "upstream"));
    const tracker = yield* useTracker();

    const ran = yield* submit(
      { root, launch },
      [`<Repository name="local" url="${upstream}">`, BARE, "</Repository>"].join("\n"),
      execution("t4-repository"),
    );

    expect(failure(ran)).toContain(DIAGNOSTIC);
    expect(tracker.upserts).toEqual([]);
  });
});
