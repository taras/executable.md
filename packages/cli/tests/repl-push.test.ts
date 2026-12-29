import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation, Result } from "effection";
import { writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { GIT_HOST_EFFECT, ISSUE_EFFECT } from "@executablemd/git";
import type { DurableEvent } from "@executablemd/durable-streams";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import type { ReplExecution } from "../src/repl/journal.ts";
import { PULL_REQUEST_READ } from "@executablemd/git/deno";
import { MOUNT_FILE } from "../src/repl/mount-records.ts";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { selectReplEntryHost } from "../src/deno-repositories.ts";
import { assembleReplProfile } from "../src/repl-profile.ts";
import type { ReplExecutionProfile } from "../src/repl-profile.ts";
import { resolveAgentStack } from "../src/agent-stack.ts";
import { NO_PLUGINS } from "../src/plugin-host.ts";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { INLINE_SOURCE_PATH } from "@executablemd/core";
import { REPL_REPOSITORY_PUSH_REQUEST } from "../src/repl/repositories/push-records.ts";
import { counted, PUBLISHING, submit, types, useFixture } from "./support/repl-push-harness.ts";
import type { Fixture } from "./support/repl-push-harness.ts";

const OWNER = "packages/cli/tests/repl-push.test.ts";
const SUITE_HELPER: HelperAssembly = Object.freeze({
  runtime: "source",
  platform: "unix",
  execPath: "/nonexistent/xmd",
});

describe("how a REPL entry gets its publication capability", () => {
  it("C4: with no entry capability selected, publishing reaches the ordinary refusal", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "C4: with no entry capability selected, publishing reaches the ordinary refusal",
      },
      "execution-cli-4",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const seen = counted();
        const run = entry;

        // What Node and Bun leave: the components are declared by the Plugin for
        // this command, and reaching one is the missing-provider refusal.
        const ran = yield* submit(fixture, PUBLISHING(fixture), run, seen, { host: false });
        expect(ran.outcome?.ok).toBe(false);
        expect(seen.owners).toEqual([]);
        expect(types(ran.events)).not.toContain(REPL_REPOSITORY_PUSH_REQUEST);
        expect(types(ran.events)).not.toContain(GIT_HOST_EFFECT);
      },
    ));

  it("C5: an entry with no managed root declares the component and publishes nothing", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "C5: an entry with no managed root declares the component and publishes nothing",
      },
      "execution-cli-5",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const seen = counted();
        const run = entry;

        const ran = yield* submit(
          fixture,
          [
            `<Repository name="project" url=${JSON.stringify(fixture.origin)}>`,
            `  <Git.Push />`,
            `</Repository>`,
            "",
          ].join("\n"),
          run,
          seen,
          { root: undefined },
        );
        expect(ran.outcome?.ok).toBe(false);
        // It initialized — an entry with no managed root still records its file
        // work — and no publication exists to retain.
        expect(seen.initialized).toBe(1);
        expect(types(ran.events)).not.toContain(REPL_REPOSITORY_PUSH_REQUEST);
      },
    ));

  it("C6: the production selector carries one factory for every retained capability", function* () {
    const fixture = yield* useFixture();
    const flags = {
      agentProvider: "acpx",
      defaultAgent: "claude",
      approveAll: false,
      approveReads: false,
      denyAll: true,
    };

    const selected = yield* scoped(function* (): Operation<ReplExecutionProfile> {
      const stack = yield* resolveAgentStack(flags, undefined);
      if (!stack.ok) {
        throw stack.error;
      }
      yield* selectReplEntryHost(SUITE_HELPER, fixture.managed);
      return yield* (yield* assembleReplProfile(stack.value, NO_PLUGINS, {
        planWriterRoot: fixture.root,
      })).finalize();
    });

    const factory = selected.entryInstallation;
    expect(typeof factory).toBe("function");
    if (factory === undefined) {
      throw new Error("the production selector selected no entry capability");
    }

    // Building one reaches nothing — no directory, no `git`, no credential, no
    // managed root and no pull-request session — and what it declares is the six
    // operations this entry retains, under names the command's scope has
    // already registered. The three evidence reads are named after their own
    // occurrences, which is why each is declared rather than left to the
    // registered default.
    const built = yield* scoped(function* (): Operation<ExecutionInstallation> {
      return yield* factory('["executablemd.repl.issue-owner",1,"execution-cli-6","1"]');
    });
    expect([...(built.components ?? [])].map((component) => component.name).sort()).toEqual([
      "Git.Push",
      "Issue",
      "PullRequest",
      "PullRequest.Checks",
      "PullRequest.Comments",
      "PullRequest.Reviews",
    ]);
    expect(typeof built.filesystem).toBe("function");
    const admissions = built.admissions ?? [];
    for (const admit of admissions) {
      yield* admit([]);
    }
    const owners = new Set<number>();
    const records: readonly (readonly [string, string])[] = [
      [ISSUE_EFFECT, "ReplIssueHistoryError"],
      [REPL_REPOSITORY_PUSH_REQUEST, "ReplPushHistoryError"],
      [PULL_REQUEST_READ, "ReplPullRequestReadHistoryError"],
      [MOUNT_FILE, "MountRecordError"],
      ["repl_mount_file/v999", "MountRecordError"],
    ];
    for (const [type, errorName] of records) {
      const event: DurableEvent = {
        type: "yield",
        coroutineId: "root",
        description: { type, name: "malformed" },
        result: { status: "ok", value: null },
      };
      const refusals: number[] = [];
      for (const [index, admit] of admissions.entries()) {
        try {
          yield* admit([event]);
        } catch (error) {
          expect(error instanceof Error && error.name).toBe(errorName);
          refusals.push(index);
        }
      }
      expect(refusals).toHaveLength(1);
      for (const index of refusals) {
        owners.add(index);
      }
    }
    expect(owners.size).toBe(admissions.length);
    expect(yield* nothingUnder(fixture.managed)).toBe(true);
  });
});

/** Whether this path still holds nothing, which is what inertness looks like. */
function* nothingUnder(path: string): Operation<boolean> {
  try {
    yield* writeTextFile(join(path, "probe"), "probe");
    return false;
  } catch {
    // The directory does not exist, which is the answer: nothing created it.
    return true;
  }
}
