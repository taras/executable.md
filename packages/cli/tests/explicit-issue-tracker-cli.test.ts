/**
 * `xmd run` and `xmd workflow start` file an `<Issue>` only where its document
 * says (#1815).
 *
 * A REPL entry has a default tracker and these two commands have none. Each row
 * runs the real command in a checkout whose origin is a GitHub repository, with
 * that repository authorized and a credential present, so nothing but the
 * missing `<IssueTracker>` stands between the document and a filed issue. The
 * tracker is listening on loopback, and the second half of each row files there
 * with the tracker written, which is what shows the first half could have.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { credential, useIssueTrackerServer } from "../../git/tests/support/issue-tracker-server.ts";
import { runGit } from "./support/fixture-git.ts";

const TRACKER = "https://github.com/octo/project";
const BARE = '<Issue title="Bare" as="filed">what happened</Issue>\n';

for (const [command, args] of [
  ["xmd run", ["run"]],
  ["xmd workflow start", ["workflow", "start"]],
] as const) {
  describe(`${command} files an Issue only in the tracker its document names (#1815)`, () => {
    it("refuses a bare filing in a GitHub checkout, and files the wrapped one", function* () {
      const root = yield* useTempDirectory("explicit-tracker-");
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
          XMD_EXPERIMENTAL_WORKFLOW: "1",
          XMD_WORKFLOW_RUNS: join(root, "runs"),
          XMD_WORKFLOW_GITHUB_ISSUES: JSON.stringify({ ceiling: [TRACKER], endpoint: server.url }),
        },
      };

      const bare = yield* runCli([...args, "bare.md"], options).join();
      expect(bare.code).not.toBe(0);
      expect(bare.stderr).toContain("Write <IssueTracker url=");
      expect(server.requests).toEqual([]);

      const wrapped = yield* runCli([...args, "wrapped.md"], options).join();
      expect({ code: wrapped.code, stderr: wrapped.code === 0 ? "" : wrapped.stderr }).toEqual({
        code: 0,
        stderr: "",
      });
      expect(server.issues.map((issue) => issue.title)).toEqual(["Bare"]);
    });
  });
}
