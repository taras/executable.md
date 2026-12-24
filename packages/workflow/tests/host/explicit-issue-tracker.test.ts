/**
 * A workflow run files an `<Issue>` only where its document says (#1815).
 *
 * A REPL entry has a default tracker and a run has none. The run starts in a
 * checkout whose origin is a GitHub repository, with that repository authorized
 * and a credential present, so only the missing `<IssueTracker>` stops the first
 * filing. The second names the tracker and files there, which shows that the
 * first could have.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { runGit } from "../../../cli/tests/support/fixture-git.ts";
import {
  credential,
  useIssueTrackerServer,
} from "../../../git/tests/support/issue-tracker-server.ts";
import { runHost, workflow } from "../support/command.ts";

const TRACKER = "https://github.com/octo/project";
const BARE = '<Issue title="Bare" as="filed">what happened</Issue>\n';

describe("a workflow run files an Issue only in the tracker its document names (#1815)", () => {
  it("refuses a bare filing in a GitHub checkout, and files the wrapped one", function* () {
    const root = yield* useTempDirectory("explicit-tracker-run-");
    const checkout = join(root, "checkout");
    yield* ensureDir(checkout);
    yield* writeTextFile(join(checkout, "bare.md"), BARE);
    yield* writeTextFile(
      join(checkout, "wrapped.md"),
      `<IssueTracker url="${TRACKER}">\n${BARE}</IssueTracker>\n`,
    );
    for (const line of [
      ["init", "-q", "-b", "main"],
      ["add", "-A"],
      ["commit", "-q", "-m", "documents"],
      ["remote", "add", "origin", "git@github.com:octo/project.git"],
    ]) {
      yield* runGit(checkout, line, { home: root });
    }
    const server = yield* useIssueTrackerServer();
    const options = {
      cwd: checkout,
      env: {
        HOME: root,
        GH_TOKEN: credential(),
        XMD_WORKFLOW_RUNS: join(root, "runs"),
        XMD_WORKFLOW_GITHUB_ISSUES: JSON.stringify({ ceiling: [TRACKER], endpoint: server.url }),
      },
    };

    const bare = yield* runHost(workflow("start", { definition: "bare.md" }), options).join();
    expect(bare.code).not.toBe(0);
    expect(bare.stderr).toContain("Write <IssueTracker url=");
    expect(server.requests).toEqual([]);

    yield* runHost(workflow("start", { definition: "wrapped.md" }), options).expect();
    expect(server.issues.map((issue) => issue.title)).toEqual(["Bare"]);
  });
});
