import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, sleep, spawn } from "effection";
import type { Operation } from "effection";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { delimiter, join } from "node:path";
import { env } from "node:process";
import { fileURLToPath } from "node:url";

import { exec, Stdio } from "@effectionx/process";

import {
  awaitRerun,
  Gh,
  githubReads,
  quietPayloads,
  RERUN_POLL_MILLISECONDS,
  RERUN_WAIT_MILLISECONDS,
  RETRY_JOB_TIMEOUT_MINUTES,
  retryFailedJobs,
} from "../lib/github.ts";
import type { GhCommand } from "../lib/github.ts";
import {
  CI_WORKFLOW,
  decide,
  INSTALL_STEP,
  Issues,
  lostNpmDownload,
  mainHealth,
  parseMarker,
  Reads,
  renderBody,
  renderComment,
  renderMarker,
  renderTitle,
  renderUnknownRetry,
  selectAuthoritative,
  selectMarker,
  TRUSTED_AUTHOR,
} from "../lib/main-health.ts";
import type {
  Authored,
  GitHubReads,
  IssueOperations,
  Job,
  ReportHandle,
  Run,
} from "../lib/main-health.ts";

const HEAD = "209bf218aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER = "511776efbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 900,
    runNumber: 40,
    attempt: 1,
    status: "completed",
    conclusion: "failure",
    headSha: HEAD,
    headBranch: "main",
    event: "push",
    workflow: "CI",
    url: "https://github.com/taras/executable.md/actions/runs/900",
    actor: "taras",
    ...overrides,
  };
}

function report(
  overrides: Partial<{
    number: number;
    assignees: string[];
    candidates: Authored[];
  }> = {},
) {
  return {
    number: 7,
    assignees: ["taras"],
    candidates: [],
    ...overrides,
  };
}

function marked(source: Run, author = TRUSTED_AUTHOR): Authored {
  return { author, text: `some prose\n\n${renderMarker(source)}` };
}

interface Recorded {
  calls: string[];
  warnings: string[];
}

function recorder(
  failures: Record<string, number> = {},
  opened = 7,
): { ops: IssueOperations; log: Recorded } {
  const log: Recorded = { calls: [], warnings: [] };
  const attempts: Record<string, number> = {};

  function fails(key: string): boolean {
    attempts[key] = (attempts[key] ?? 0) + 1;
    return attempts[key] <= (failures[key] ?? 0);
  }

  const ops: IssueOperations = {
    // deno-lint-ignore require-yield
    *ensureLabel(): Operation<void> {
      log.calls.push("ensureLabel");
    },
    // deno-lint-ignore require-yield
    *open(): Operation<number> {
      log.calls.push("open");
      return opened;
    },
    // deno-lint-ignore require-yield
    *comment(): Operation<void> {
      log.calls.push("comment");
    },
    // deno-lint-ignore require-yield
    *close(): Operation<void> {
      log.calls.push("close");
    },
    // deno-lint-ignore require-yield
    *assign(_issue, assignee): Operation<void> {
      log.calls.push(`assign:${assignee}`);
      if (fails(`assign:${assignee}`)) {
        throw new Error(`cannot assign ${assignee}`);
      }
    },
    warn(message: string): void {
      log.warnings.push(message);
    },
  };

  return { ops, log };
}

interface World {
  head?: string;
  runs?: Run[];
  handle?: ReportHandle;
  comments?: Authored[];
  jobs?: Job[];
  logs?: Record<number, string>;
  broken?: "head" | "runs" | "findReport" | "comments" | "jobs";
}

function world(input: World): GitHubReads {
  function refuse(name: World["broken"]): void {
    if (input.broken === name) {
      throw new Error(`${name} read failed`);
    }
  }

  return {
    // deno-lint-ignore require-yield
    *head(): Operation<string> {
      refuse("head");
      return input.head ?? HEAD;
    },
    // deno-lint-ignore require-yield
    *runs(): Operation<Run[]> {
      refuse("runs");
      return input.runs ?? [];
    },
    // deno-lint-ignore require-yield
    *findReport(): Operation<ReportHandle | undefined> {
      refuse("findReport");
      return input.handle;
    },
    // deno-lint-ignore require-yield
    *comments(): Operation<Authored[]> {
      refuse("comments");
      return input.comments ?? [];
    },
    // deno-lint-ignore require-yield
    *jobs(): Operation<Job[]> {
      refuse("jobs");
      return input.jobs ?? [];
    },
    // deno-lint-ignore require-yield
    *log(id: number): Operation<string> {
      return input.logs?.[id] ?? "";
    },
  };
}

function drive(input: World, ops: IssueOperations): Operation<unknown> {
  return Reads.with(world(input), () => Issues.with(ops, () => mainHealth()));
}

function handleOf(body: Authored, assignees: string[] = ["taras"]): ReportHandle {
  return { number: 7, assignees, body };
}

describe("selectAuthoritative", () => {
  it("takes the highest run number for the current head", function* () {
    const older = run({ id: 1, runNumber: 39 });
    const newest = run({ id: 2, runNumber: 41 });

    expect(selectAuthoritative(HEAD, [older, newest, run({ id: 3, runNumber: 40 })])).toEqual(
      newest,
    );
  });

  it("takes the highest attempt within that run number", function* () {
    const first = run({ id: 4, runNumber: 41, attempt: 1 });
    const rerun = run({ id: 4, runNumber: 41, attempt: 3 });

    expect(selectAuthoritative(HEAD, [first, rerun])?.attempt).toEqual(3);
  });

  it("ignores runs for another head, another branch, and another workflow", function* () {
    const wrong = [
      run({ id: 5, runNumber: 99, headSha: OTHER }),
      run({ id: 6, runNumber: 99, headBranch: "feat/x" }),
      run({ id: 7, runNumber: 99, workflow: "Deploy" }),
    ];

    expect(selectAuthoritative(HEAD, [...wrong, run({ id: 8, runNumber: 1 })])?.id).toEqual(8);
  });

  /** A pull request run is about a merge ref, not about `main`. */
  it("ignores pull request runs for the same sha", function* () {
    const pull = run({ id: 9, runNumber: 99, event: "pull_request" });

    expect(selectAuthoritative(HEAD, [pull])).toEqual(undefined);
  });

  it("finds nothing when no run matches", function* () {
    expect(selectAuthoritative(HEAD, [])).toEqual(undefined);
  });
});

describe("markers", () => {
  it("round-trips a run", function* () {
    expect(parseMarker(renderMarker(run({ id: 12, runNumber: 44, attempt: 2 })))).toEqual({
      runId: 12,
      runNumber: 44,
      attempt: 2,
    });
  });

  it("takes the newest by value, not by position", function* () {
    const candidates = [
      marked(run({ id: 20, runNumber: 50, attempt: 1 })),
      marked(run({ id: 21, runNumber: 52, attempt: 1 })),
      marked(run({ id: 22, runNumber: 51, attempt: 9 })),
    ];

    expect(selectMarker(candidates)?.runId).toEqual(21);
  });

  /**
   * Issue comments are public. A marker is authority only because the workflow
   * wrote it, so one pasted by anyone else must not be readable as the
   * mechanism's own state.
   */
  it("ignores a forged marker whatever it names", function* () {
    const forged = marked(run({ id: 99, runNumber: 999, attempt: 9 }), "impostor");

    expect(selectMarker([forged])).toEqual(undefined);
  });

  it("lets a genuine older marker outrank a forged newer one", function* () {
    const genuine = marked(run({ id: 30, runNumber: 60, attempt: 1 }));
    const forged = marked(run({ id: 31, runNumber: 61, attempt: 1 }), "impostor");

    expect(selectMarker([genuine, forged])?.runId).toEqual(30);
  });

  it("reads nothing out of malformed or absent text", function* () {
    expect(parseMarker("<!-- main-health run=x -->")).toEqual(undefined);
    expect(selectMarker([{ author: TRUSTED_AUTHOR, text: "no marker here" }])).toEqual(undefined);
  });
});

describe("decide", () => {
  it("opens and assigns the pusher when main is red with no report", function* () {
    expect(decide({ authoritative: run({ actor: "pusher" }), report: undefined })).toEqual({
      report: "open",
      assignment: "pusher",
    });
  });

  it("comments rather than opening a second report", function* () {
    const authoritative = run({ id: 900, attempt: 1 });
    const stale = report({ candidates: [marked(run({ id: 800, runNumber: 39 }))] });

    expect(decide({ authoritative, report: stale }).report).toEqual("comment");
  });

  it("writes nothing for a run its own marker already reported", function* () {
    const authoritative = run({ id: 900, attempt: 1 });
    const current = report({ candidates: [marked(authoritative)] });

    expect(decide({ authoritative, report: current }).report).toEqual("none");
  });

  it("comments again for a newer attempt of the same run", function* () {
    const first = run({ id: 900, attempt: 1 });
    const rerun = run({ id: 900, attempt: 2 });
    const current = report({ candidates: [marked(first)] });

    expect(decide({ authoritative: rerun, report: current }).report).toEqual("comment");
  });

  /** Silence is the unsafe direction, so an unreadable marker reports. */
  it("comments when the marker is forged, malformed, or absent", function* () {
    const authoritative = run();
    const cases = [
      report({ candidates: [marked(authoritative, "impostor")] }),
      report({ candidates: [{ author: TRUSTED_AUTHOR, text: "<!-- main-health run=? -->" }] }),
      report({ candidates: [] }),
    ];

    for (const open of cases) {
      expect(decide({ authoritative, report: open }).report).toEqual("comment");
    }
  });

  it("still ensures the assignee on a reconciliation that writes nothing", function* () {
    const authoritative = run({ id: 900, attempt: 1, actor: "pusher" });
    const current = report({ assignees: [], candidates: [marked(authoritative)] });

    expect(decide({ authoritative, report: current })).toEqual({
      report: "none",
      assignment: "pusher",
    });
  });

  it("asks for no assignment when the pusher already has it", function* () {
    const authoritative = run({ actor: "pusher" });
    const current = report({ assignees: ["pusher"], candidates: [] });

    expect(decide({ authoritative, report: current }).assignment).toEqual(undefined);
  });

  it("follows a newer failure to a different pusher", function* () {
    const authoritative = run({ id: 901, runNumber: 41, actor: "someone-else" });
    const current = report({ assignees: ["taras"], candidates: [marked(run())] });

    expect(decide({ authoritative, report: current }).assignment).toEqual("someone-else");
  });

  it("closes the report when main recovers, and does nothing when none is open", function* () {
    const green = run({ conclusion: "success" });

    expect(decide({ authoritative: green, report: report() }).report).toEqual("comment-then-close");
    expect(decide({ authoritative: green, report: undefined }).report).toEqual("none");
  });

  it("stays silent for a cancelled run, an in-flight run, and no run at all", function* () {
    const open = report();

    expect(
      decide({ authoritative: run({ conclusion: "cancelled" }), report: open }).report,
    ).toEqual("none");
    expect(
      decide({
        authoritative: run({ status: "in_progress", conclusion: undefined }),
        report: open,
      }).report,
    ).toEqual("none");
    expect(decide({ authoritative: undefined, report: open }).report).toEqual("none");
  });
});

describe("reconciliation", () => {
  it("opens before it assigns", function* () {
    const { ops, log } = recorder();

    yield* drive({ runs: [run({ actor: "pusher" })] }, ops);

    expect(log.calls).toEqual(["ensureLabel", "open", "assign:pusher"]);
  });

  it("skips the fallback when the pusher is assignable", function* () {
    const { ops, log } = recorder();

    yield* drive({ runs: [run({ actor: "pusher" })] }, ops);

    expect(log.calls.filter((call) => call.startsWith("assign:"))).toEqual(["assign:pusher"]);
  });

  it("falls back to a person when the pusher cannot be assigned", function* () {
    const { ops, log } = recorder({ "assign:robot[bot]": 99 });

    yield* drive({ runs: [run({ actor: "robot[bot]" })] }, ops);

    expect(log.calls).toEqual(["ensureLabel", "open", "assign:robot[bot]", "assign:taras"]);
    expect(log.warnings.length).toEqual(1);
  });

  it("keeps the opened report when both assignments fail", function* () {
    const { ops, log } = recorder({ "assign:robot[bot]": 99, "assign:taras": 99 });

    const decision = yield* drive({ runs: [run({ actor: "robot[bot]" })] }, ops);

    expect(log.calls).toEqual(["ensureLabel", "open", "assign:robot[bot]", "assign:taras"]);
    expect(log.warnings.length).toEqual(2);
    expect(decision).toEqual({
      decision: { report: "open", assignment: "robot[bot]" },
      triage: { run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 },
    });
  });

  /**
   * The marker is written by `open`, so a failed assignment must not be the
   * thing that stops the next reconciliation from retrying it.
   */
  it("retries a temporary assignment failure on the next reconciliation", function* () {
    const failing = recorder({ "assign:pusher": 1 });
    const red = run({ actor: "pusher" });

    yield* drive({ runs: [red] }, failing.ops);
    expect(failing.log.calls).toEqual(["ensureLabel", "open", "assign:pusher", "assign:taras"]);

    const retry = recorder();
    yield* drive(
      {
        runs: [red],
        handle: handleOf(marked(red), ["taras"]),
      },
      retry.ops,
    );

    expect(retry.log.calls).toEqual(["assign:pusher"]);
  });

  it("writes no second comment for a repeated wake-up at the same attempt", function* () {
    const red = run({ actor: "pusher" });
    const { ops, log } = recorder();

    yield* drive({ runs: [red], handle: handleOf(marked(red), ["pusher"]) }, ops);

    expect(log.calls).toEqual([]);
  });

  it("comments before it closes", function* () {
    const green = run({ conclusion: "success" });
    const { ops, log } = recorder();

    yield* drive({ runs: [green], handle: handleOf(marked(run())) }, ops);

    expect(log.calls).toEqual(["comment", "close"]);
  });

  it("hands triage the selected recovery attempt and the earlier incident attempt", function* () {
    const red = run({ attempt: 2 });
    const green = run({ attempt: 3, conclusion: "success" });
    const { ops, log } = recorder();

    const result = yield* drive({ runs: [red, green], handle: handleOf(marked(red)) }, ops);

    expect(result).toEqual({
      decision: { report: "comment-then-close", assignment: undefined },
      triage: { run: 900, attempt: 3, sha: HEAD, incident: 7, first: 2 },
    });
    expect(log.calls).toEqual(["comment", "close"]);
  });

  it("reads a marker out of a comment, not only the body", function* () {
    const red = run({ actor: "pusher" });
    const { ops, log } = recorder();

    yield* drive(
      {
        runs: [red],
        handle: handleOf({ author: TRUSTED_AUTHOR, text: "opened for an older run" }, ["pusher"]),
        comments: [marked(red)],
      },
      ops,
    );

    expect(log.calls).toEqual([]);
  });
});

describe("failed reads", () => {
  it("fail the run before any mutation, whichever read fails", function* () {
    const reads: World["broken"][] = ["head", "runs", "findReport", "comments"];

    for (const broken of reads) {
      const { ops, log } = recorder();
      let raised: unknown;

      try {
        yield* drive(
          {
            broken,
            runs: [run()],
            handle: handleOf(marked(run())),
          },
          ops,
        );
      } catch (error) {
        raised = error;
      }

      expect({ broken, raised: raised instanceof Error, calls: log.calls }).toEqual({
        broken,
        raised: true,
        calls: [],
      });
    }
  });
});

describe("the Main Health workflow", () => {
  const workflow = new URL("../../.github/workflows/main-health.yml", import.meta.url);
  const ci = new URL("../../.github/workflows/ci.yml", import.meta.url);

  /**
   * Three places name the same workflow, and a `workflow_run` trigger that
   * matches nothing is silence rather than an error: renaming CI would stop
   * Main Health waking, or leave it waking and selecting no run at all.
   */
  it("agrees with CI's name, in the trigger and in the selector", function* () {
    const name = /^name: (.+)$/m.exec(yield* readTextFile(ci))?.[1];

    expect(name).toBeDefined();
    expect(yield* readTextFile(workflow)).toContain(`workflows: [${name}]`);
    expect(CI_WORKFLOW).toEqual(name);
  });

  it("declares every permission its reads and writes need", function* () {
    const source = yield* readTextFile(workflow);

    for (const permission of ["actions: read", "contents: read", "issues: write"]) {
      expect(source).toContain(permission);
    }
  });

  /**
   * Filtering deliveries by conclusion looks like an optimization and is a
   * hole: a filtered delivery still replaces the group's one pending wake-up
   * and then reconciles nothing.
   */
  it("never consults the delivery's own verdict", function* () {
    expect(yield* readTextFile(workflow)).not.toContain("workflow_run.conclusion");
  });

  /** Dropping a pending wake-up is safe; interrupting a mutation is not. */
  it("keeps one repository-wide lane that is not interruptible", function* () {
    const source = yield* readTextFile(workflow);

    expect(source).toContain("group: main-health\n");
    expect(source).not.toContain("cancel-in-progress: true");
  });

  /** The job holds `issues: write`, so it must only ever run trusted code. */
  it("checks out main rather than whatever woke it", function* () {
    expect(yield* readTextFile(workflow)).toContain("ref: main");
  });

  /**
   * The lockfile is frozen repository-wide (AGENTS.md), and `--no-lock` opts
   * out of it silently — a workflow that resolves outside the lock could run
   * a dependency version nothing here pins.
   */
  it("serializes a separate trusted publisher without granting the analyzer issue writes", function* () {
    const text = yield* readTextFile(workflow);
    const triage = text.split("\n  triage:")[1].split("\n  publish-triage:")[0];
    const publisher = text.split("\n  publish-triage:")[1];
    expect(triage).not.toContain("issues: write");
    expect(publisher).toContain("needs: triage");
    expect(publisher).toContain("SOURCE: ${{ needs.triage.outputs.source }}");
    expect(publisher).toContain("issues: write");
    expect(publisher).toContain("github.workflow_sha");
    expect(publisher).toContain(".first }}");
    expect(publisher).not.toContain("OPENAI_API_KEY");
    expect(publisher).not.toContain("download-artifact");
  });

  it("runs under the frozen lock rather than opting out of it", function* () {
    const source = yield* readTextFile(workflow);

    expect(source).not.toContain("--no-lock");
    expect(source).toContain("deno run --frozen");
  });
});

describe("rendered reports", () => {
  it("carry the marker that makes the next reconciliation idempotent", function* () {
    const red = run();

    expect(parseMarker(renderBody(red))?.runId).toEqual(red.id);
    expect(parseMarker(renderComment(red))?.runId).toEqual(red.id);
  });

  /**
   * A hand-closed report is the one way a reader breaks this: the next failure
   * opens a second issue rather than commenting. The warning has to lead, so
   * it is asserted on the opening lines rather than on the body as a whole.
   */
  it("open with the warning against closing by hand", function* () {
    const opening = renderBody(run()).split("\n").slice(0, 3).join(" ");

    expect(opening).toContain("Do not close this issue by hand");
    expect(opening).toContain("closes itself");
  });
});

function commentPage(count: number, marker?: Run): unknown[] {
  const page: unknown[] = [];
  for (let index = 0; index < count; index += 1) {
    page.push({ user: { login: TRUSTED_AUTHOR }, body: `chatter ${index}` });
  }
  if (marker !== undefined) {
    page.push({ user: { login: TRUSTED_AUTHOR }, body: renderMarker(marker) });
  }
  return page;
}

/** A `gh` that answers from canned payloads, keyed by a fragment of the path. */
function cannedGh(routes: Record<string, unknown[] | unknown>): GhCommand {
  return {
    // deno-lint-ignore require-yield
    *run(args: string[]): Operation<string> {
      const path = args[1] ?? "";
      for (const [fragment, answer] of Object.entries(routes)) {
        if (!path.includes(fragment)) {
          continue;
        }
        if (Array.isArray(answer) && answer.length > 0 && Array.isArray(answer[0])) {
          const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? "1");
          return JSON.stringify(answer[page - 1] ?? []);
        }
        return typeof answer === "string" ? answer : JSON.stringify(answer);
      }
      throw new Error(`no canned answer for ${path}`);
    },
  };
}

function runRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 900,
    run_number: 40,
    run_attempt: 1,
    status: "completed",
    conclusion: "failure",
    head_sha: HEAD,
    head_branch: "main",
    event: "push",
    name: "CI",
    html_url: "https://github.com/taras/executable.md/actions/runs/900",
    actor: { login: "pusher" },
    ...overrides,
  };
}

function issueRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: 7,
    assignees: [{ login: "pusher" }],
    user: { login: TRUSTED_AUTHOR },
    body: "opened for an older run",
    ...overrides,
  };
}

function driveAdapter(routes: Record<string, unknown>, ops: IssueOperations): Operation<unknown> {
  return Gh.with(cannedGh(routes), () =>
    Reads.with(githubReads("taras/executable.md"), () => Issues.with(ops, () => mainHealth())),
  );
}

describe("the gh adapter", () => {
  /**
   * One page of comments is 100. The marker that says a run was already
   * reported lands on the newest page, so a single-page read reports every
   * wake-up again, forever, as soon as a report passes 100 comments.
   */
  it("reads every page of comments, not only the first", function* () {
    const red = run({ id: 900, attempt: 1, actor: "pusher" });
    const { ops, log } = recorder();

    const decision = yield* driveAdapter(
      {
        "commits/main": { sha: HEAD },
        "actions/runs": { workflow_runs: [runRecord()] },
        "issues?labels": [[issueRecord()], []],
        "issues/7/comments": [commentPage(100), commentPage(0, red)],
      },
      ops,
    );

    expect(decision).toEqual({
      decision: { report: "none", assignment: undefined },
      triage: { run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 },
    });
    expect(log.calls).toEqual([]);
  });

  it("provisions the label before the first report", function* () {
    const { ops, log } = recorder();

    yield* driveAdapter(
      {
        "commits/main": { sha: HEAD },
        "actions/runs": { workflow_runs: [runRecord()] },
        "issues?labels": [[]],
      },
      ops,
    );

    expect(log.calls).toEqual(["ensureLabel", "open", "assign:pusher"]);
  });

  /**
   * A successful response missing a field is malformed, not empty. Reading
   * `""` or `0` out of it would put a wrong report on a real issue.
   */
  it("raises on a malformed response instead of coercing it, before any mutation", function* () {
    const malformed: Record<string, Record<string, unknown>> = {
      "a head with no sha": { "commits/main": {} },
      "a run with no head_sha": {
        "actions/runs": { workflow_runs: [runRecord({ head_sha: undefined })] },
      },
      "a run with a non-numeric attempt": {
        "actions/runs": { workflow_runs: [runRecord({ run_attempt: "two" })] },
      },
      "an issue with no number": { "issues?labels": [[issueRecord({ number: undefined })]] },
      "an author with no login": { "issues?labels": [[issueRecord({ user: {} })]] },
      "an assignee with no login": { "issues?labels": [[issueRecord({ assignees: [{}] })]] },
      "a comment with no body": {
        "issues/7/comments": [[{ user: { login: TRUSTED_AUTHOR } }]],
      },
    };

    for (const [name, override] of Object.entries(malformed)) {
      const { ops, log } = recorder();
      let raised: unknown;

      try {
        yield* driveAdapter(
          {
            "commits/main": { sha: HEAD },
            "actions/runs": { workflow_runs: [runRecord()] },
            "issues?labels": [[issueRecord()], []],
            "issues/7/comments": [[]],
            ...override,
          },
          ops,
        );
      } catch (error) {
        raised = error;
      }

      expect({ name, raised: raised instanceof Error, calls: log.calls }).toEqual({
        name,
        raised: true,
        calls: [],
      });
    }
  });

  /** `null` is how GitHub spells an empty body, and is not malformed. */
  it("accepts a null body as empty", function* () {
    const { ops, log } = recorder();

    yield* driveAdapter(
      {
        "commits/main": { sha: HEAD },
        "actions/runs": { workflow_runs: [runRecord()] },
        "issues?labels": [[issueRecord({ body: null })], []],
        "issues/7/comments": [[]],
      },
      ops,
    );

    expect(log.calls).toEqual(["comment"]);
  });
});

describe("payload logging", () => {
  /**
   * The reconciliation summary and its warnings are the point of the Actions
   * log. Before this, one read of a commit alone printed hundreds of kilobytes
   * of JSON ahead of them.
   */
  it("captures a payload for parsing without forwarding it to the log", function* () {
    const payload = '{"sha":"' + HEAD + '"}';
    const forwarded: string[] = [];

    yield* quietPayloads();

    const captured = yield* scoped(function* () {
      // Stdio middleware runs in installation order, so this stands where the
      // host's own streams would: anything the suppression above lets through
      // arrives here, and that is what the Actions log would show.
      yield* Stdio.around({
        *stdout(bytes, next) {
          forwarded.push(new TextDecoder().decode(bytes[0]));
          return yield* next(...bytes);
        },
      });
      return (yield* exec("echo", { arguments: [payload] }).expect()).stdout;
    });

    expect(captured).toContain(payload);
    expect(forwarded.join("")).toEqual("");
  });
});

/**
 * The tail of the `Install dependencies` step in job 151678274218, attempt 1
 * of CI run 49296812982 (incident #1681), as `gh api` returns the job log:
 * timestamped, with the colors Deno printed.
 */
const LOST_DOWNLOAD_LOG = [
  "2026-12-14T13:39:50.7595852Z ##[group]Run deno task deps",
  "2026-12-14T13:39:50.7596148Z \x1b[36;1mdeno task deps\x1b[0m",
  "2026-12-14T13:39:51.9201654Z \x1b[0m\x1b[32mInitialize\x1b[0m zod@4.6.7",
  "2026-12-14T13:39:52.0760620Z \x1b[0m\x1b[32mInitialize\x1b[0m @resvg/resvg-js-linux-x64-musl@2.6.2",
  "2026-12-14T13:39:52.1900402Z \x1b[0m\x1b[1m\x1b[31merror\x1b[0m: Failed caching npm package '@oxlint/binding-linux-x64-musl@1.74.0'",
  "2026-12-14T13:39:52.1901384Z ",
  "2026-12-14T13:39:52.1901512Z Caused by:",
  "2026-12-14T13:39:52.1901790Z     error reading a body from connection",
  "2026-12-14T13:39:52.2026921Z ##[error]Process completed with exit code 1.",
  "2026-12-14T13:39:52.2101742Z ##[group]Run actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a",
  "",
].join("\n");

const OTHER_INSTALL_LOG = [
  "2026-12-14T13:39:52.1900402Z \x1b[0m\x1b[1m\x1b[31merror\x1b[0m: Failed caching npm package 'zod@4.6.7'",
  "2026-12-14T13:39:52.1901384Z ",
  "2026-12-14T13:39:52.1901512Z Caused by:",
  "2026-12-14T13:39:52.1901790Z     integrity check failed",
  "2026-12-14T13:39:52.2026921Z ##[error]Process completed with exit code 1.",
].join("\n");

const BUN_LOST_DOWNLOAD_LOG = [
  "2026-12-21T22:36:47.2746054Z ##[group]Run deno task deps",
  "2026-12-21T22:36:47.2746280Z \x1b[36;1mdeno task deps\x1b[0m",
  "2026-12-21T22:36:48.6207090Z \x1b[0m\x1b[32mInitialize\x1b[0m zod@4.6.7",
  "2026-12-21T22:36:48.6323232Z \x1b[0m\x1b[1m\x1b[31merror\x1b[0m: Failed caching npm package '@oxlint-tsgolint/linux-x64@0.25.0'",
  "2026-12-21T22:36:48.6323530Z ",
  "2026-12-21T22:36:48.6323610Z Caused by:",
  "2026-12-21T22:36:48.6323762Z     error reading a body from connection",
  "2026-12-21T22:36:48.8161966Z ##[error]Process completed with exit code 1.",
].join("\n");

const NUMBERED_CAUSE_LOST_DOWNLOAD_LOG = [
  "2026-12-14T13:39:52.1900402Z \x1b[0m\x1b[1m\x1b[31merror\x1b[0m: Failed caching npm package '@oxlint/binding-darwin-x64@1.74.0'",
  "2026-12-14T13:39:52.1901384Z ",
  "2026-12-14T13:39:52.1901512Z Caused by:",
  "2026-12-14T13:39:52.1901790Z     0: error reading a body from connection",
  "2026-12-14T13:39:52.2026921Z ##[error]Process completed with exit code 1.",
].join("\n");

interface WorkflowStep {
  name?: string;
  run?: string;
}

function* parsedCiStep(jobId: string, command: string): Operation<WorkflowStep> {
  const source = yield* readTextFile(new URL("../../.github/workflows/ci.yml", import.meta.url));
  const parsed: unknown = matter(`---\n${source}\n---`).data;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("ci.yml did not parse to an object");
  }
  const jobs = Object.fromEntries(Object.entries(parsed)).jobs;
  if (jobs === null || typeof jobs !== "object" || Array.isArray(jobs)) {
    throw new Error("ci.yml jobs is not an object");
  }
  const entry = Object.fromEntries(Object.entries(jobs))[jobId];
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`ci.yml job ${jobId} is missing`);
  }
  const rawSteps = Object.fromEntries(Object.entries(entry)).steps;
  if (!Array.isArray(rawSteps)) {
    throw new Error(`ci.yml job ${jobId} steps is not an array`);
  }
  const matched = rawSteps
    .map((step, index) => {
      if (step === null || typeof step !== "object" || Array.isArray(step)) {
        throw new Error(`ci.yml job ${jobId} step[${index}] is not an object`);
      }
      const record = Object.fromEntries(Object.entries(step));
      return {
        name: typeof record.name === "string" ? record.name : undefined,
        run: typeof record.run === "string" ? record.run : undefined,
      };
    })
    .filter((step) => step.run?.trim() === command);
  if (matched.length !== 1 || matched[0] === undefined) {
    throw new Error(`ci.yml job ${jobId} expected 1 step running ${JSON.stringify(command)}`);
  }
  return matched[0];
}

/** GitHub reports an unnamed `run:` step as `Run <first line>`. */
function reportedStepName(step: WorkflowStep): string {
  if (step.name !== undefined) {
    return step.name;
  }
  const command = step.run?.trim().split(/\r?\n/)[0] ?? "";
  return `Run ${command}`;
}

const CI_STEPS = ["Set up job", "Install dependencies", "Test", "Complete job"];

function stepConclusion(step: string, conclusion: string, failedStep?: string): string {
  if (failedStep === undefined) {
    return conclusion === "skipped" ? "skipped" : "success";
  }
  if (step === failedStep) {
    return "failure";
  }
  return CI_STEPS.indexOf(step) < CI_STEPS.indexOf(failedStep) ? "success" : "skipped";
}

/** A job record in the shape of `actions/runs/{id}/attempts/{n}/jobs`. */
function jobRecord(
  id: number,
  name: string,
  conclusion: string,
  failedStep?: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    run_id: 900,
    run_attempt: 1,
    head_sha: HEAD,
    name,
    status: "completed",
    conclusion,
    steps: CI_STEPS.map((step, index) => ({
      name: step,
      status: "completed",
      conclusion: stepConclusion(step, conclusion, failedStep),
      number: index + 1,
    })),
    ...overrides,
  };
}

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: 21,
    name: "test-deno (21/22)",
    runId: 900,
    attempt: 1,
    headSha: HEAD,
    conclusion: "failure",
    failedSteps: ["Install dependencies"],
    ...overrides,
  };
}

const AGGREGATE = job({
  id: 99,
  name: "green",
  failedSteps: ["Every CI job produced the result this event requires"],
});

const LINT = job({ id: 1, name: "lint", conclusion: "success", failedSteps: [] });

function lostDownload(): Pick<World, "jobs" | "logs"> {
  return { jobs: [LINT, job(), AGGREGATE], logs: { 21: LOST_DOWNLOAD_LOG } };
}

const OPENED = {
  decision: { report: "open", assignment: "pusher" },
  triage: { run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 },
};

describe("a lost npm download", () => {
  it("is recognized in the real log of incident #1681", function* () {
    expect(lostNpmDownload(LOST_DOWNLOAD_LOG)).toEqual(true);
  });

  it("needs the dropped body inside the cache error's own cause chain", function* () {
    const unrelated = [
      "2026-12-14T13:39:51.0000000Z warning: retrying after error reading a body from connection",
      "2026-12-14T13:39:52.1900402Z error: Failed caching npm package 'zod@4.6.7'",
      "2026-12-14T13:39:52.2026921Z ##[error]Process completed with exit code 1.",
      "2026-12-14T13:39:53.0000000Z Caused by:",
      "2026-12-14T13:39:53.0000001Z     error reading a body from connection",
    ].join("\n");

    expect(lostNpmDownload(unrelated)).toEqual(false);
    expect(lostNpmDownload(OTHER_INSTALL_LOG)).toEqual(false);
    expect(lostNpmDownload("")).toEqual(false);
  });

  it("asks for no report and no assignment, even with an incident already open", function* () {
    expect(decide({ authoritative: run(), report: undefined, recoverable: true })).toEqual({
      report: "none",
      assignment: undefined,
    });
    expect(
      decide({ authoritative: run({ actor: "pusher" }), report: report(), recoverable: true }),
    ).toEqual({ report: "none", assignment: undefined });
  });

  it("hands the first attempt to the retry job instead of opening an incident", function* () {
    const { ops, log } = recorder();

    const result = yield* drive({ runs: [run()], ...lostDownload() }, ops);

    expect(result).toEqual({
      decision: { report: "none", assignment: undefined },
      retry: { run: 900, attempt: 1, sha: HEAD },
    });
    expect(log).toEqual({ calls: [], warnings: [] });
  });

  it("reports a failed rerun as an ordinary red main", function* () {
    const { ops, log } = recorder();

    const result = yield* drive(
      {
        runs: [run({ attempt: 2, actor: "pusher" })],
        jobs: [LINT, job(), AGGREGATE].map((entry) => ({ ...entry, attempt: 2 })),
        logs: { 21: LOST_DOWNLOAD_LOG },
      },
      ops,
    );

    expect(result).toEqual({
      decision: { report: "open", assignment: "pusher" },
      triage: { run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 },
    });
    expect(log.calls).toEqual(["ensureLabel", "open", "assign:pusher"]);
  });

  it("reports a recovered rerun nowhere", function* () {
    const { ops, log } = recorder();

    const result = yield* drive(
      { runs: [run({ attempt: 2, conclusion: "success" })], ...lostDownload() },
      ops,
    );

    expect(result).toEqual({ decision: { report: "none", assignment: undefined } });
    expect(log.calls).toEqual([]);
  });

  it("reports mixed, unknown and unprovable failures as usual", function* () {
    const logs = { 21: LOST_DOWNLOAD_LOG };
    const cases: Record<string, World> = {
      "another failed job": {
        jobs: [LINT, job(), AGGREGATE, job({ id: 5, name: "lint", failedSteps: ["Lint"] })],
        logs,
      },
      "another failed step in the same job": {
        jobs: [job({ failedSteps: ["Install dependencies", "Test"] }), AGGREGATE],
        logs,
      },
      "a test failure": { jobs: [job({ failedSteps: ["Test"] }), AGGREGATE], logs },
      "a cancelled job": {
        jobs: [job(), AGGREGATE, job({ id: 6, conclusion: "cancelled", failedSteps: [] })],
        logs,
      },
      "another install error": { jobs: [job(), AGGREGATE], logs: { 21: OTHER_INSTALL_LOG } },
      "only the aggregate": { jobs: [AGGREGATE] },
      "a job from another attempt": { jobs: [job({ attempt: 2 }), AGGREGATE], logs },
      "a job from another commit": { jobs: [job({ headSha: OTHER }), AGGREGATE], logs },
    };

    for (const [name, input] of Object.entries(cases)) {
      const { ops, log } = recorder();

      const result = yield* drive({ runs: [run({ actor: "pusher" })], ...input }, ops);

      expect({ name, result, calls: log.calls }).toEqual({
        name,
        result: OPENED,
        calls: ["ensureLabel", "open", "assign:pusher"],
      });
    }
  });

  it("retries a main push when any covered parsed CI install step loses an npm download", function* () {
    const covered = [
      { id: "lint", jobName: "lint", command: "deno task deps", log: LOST_DOWNLOAD_LOG },
      {
        id: "test-deno",
        jobName: "test-deno (2/22)",
        command: "deno task deps",
        log: LOST_DOWNLOAD_LOG,
      },
      { id: "jsr", jobName: "jsr", command: "deno task deps", log: LOST_DOWNLOAD_LOG },
      {
        id: "composability",
        jobName: "composability",
        command: "deno task deps",
        log: LOST_DOWNLOAD_LOG,
      },
      {
        id: "test-node",
        jobName: "test-node (1/14)",
        command: "deno task deps",
        log: LOST_DOWNLOAD_LOG,
      },
      {
        id: "test-bun",
        jobName: "test-bun (7/14)",
        command: "deno task deps",
        log: BUN_LOST_DOWNLOAD_LOG,
      },
      {
        id: "filesystem-contract",
        jobName: "filesystem-contract (macos-15-intel, x86_64-apple-darwin)",
        command: "deno install --entrypoint --frozen packages/runtime/tests/host-files.test.ts",
        log: NUMBERED_CAUSE_LOST_DOWNLOAD_LOG,
      },
    ];

    for (const entry of covered) {
      const step = yield* parsedCiStep(entry.id, entry.command);
      const stepName = reportedStepName(step);
      const { ops, log } = recorder();
      const result = yield* drive(
        {
          runs: [run()],
          jobs: [LINT, job({ id: 42, name: entry.jobName, failedSteps: [stepName] }), AGGREGATE],
          logs: { 42: entry.log },
        },
        ops,
      );

      expect({ id: entry.id, stepName, result, log }).toEqual({
        id: entry.id,
        stepName: INSTALL_STEP,
        result: {
          decision: { report: "none", assignment: undefined },
          retry: { run: 900, attempt: 1, sha: HEAD },
        },
        log: { calls: [], warnings: [] },
      });
    }
  });

  it("reports instead of retrying when an uncovered parsed compound CI step loses an npm download", function* () {
    const uncovered = [
      { id: "smoke", jobName: "smoke", command: "deno task setup" },
      {
        id: "repl-bench",
        jobName: "REPL bench (ubuntu-latest, product)",
        command: "deno task setup",
      },
      { id: "composability", jobName: "composability", command: "deno task verify:clean" },
    ];

    for (const entry of uncovered) {
      const step = yield* parsedCiStep(entry.id, entry.command);
      const stepName = reportedStepName(step);
      const { ops, log } = recorder();
      const result = yield* drive(
        {
          runs: [run({ actor: "pusher" })],
          jobs: [LINT, job({ id: 42, name: entry.jobName, failedSteps: [stepName] }), AGGREGATE],
          logs: { 42: LOST_DOWNLOAD_LOG },
        },
        ops,
      );

      expect({ id: entry.id, stepName, result, calls: log.calls }).toEqual({
        id: entry.id,
        stepName,
        result: OPENED,
        calls: ["ensureLabel", "open", "assign:pusher"],
      });
      expect(stepName).not.toBe(INSTALL_STEP);
    }
  });

  it("reports other install errors and mixed failures in aligned CI jobs", function* () {
    const bunStep = reportedStepName(yield* parsedCiStep("test-bun", "deno task deps"));
    const lintStep = reportedStepName(yield* parsedCiStep("lint", "deno task deps"));
    const composabilityStep = reportedStepName(
      yield* parsedCiStep("composability", "deno task deps"),
    );
    const smokeSetupStep = reportedStepName(yield* parsedCiStep("smoke", "deno task setup"));

    const cases: Record<string, World> = {
      "other install error in test-bun": {
        jobs: [job({ id: 42, name: "test-bun (7/14)", failedSteps: [bunStep] }), AGGREGATE],
        logs: { 42: OTHER_INSTALL_LOG },
      },
      "other install error in lint": {
        jobs: [job({ id: 42, name: "lint", failedSteps: [lintStep] }), AGGREGATE],
        logs: { 42: OTHER_INSTALL_LOG },
      },
      "other install error in composability": {
        jobs: [job({ id: 42, name: "composability", failedSteps: [composabilityStep] }), AGGREGATE],
        logs: { 42: OTHER_INSTALL_LOG },
      },
      "mixed failure with another failed job": {
        jobs: [
          job({ id: 42, name: "test-bun (7/14)", failedSteps: [bunStep] }),
          job({ id: 43, name: "lint", failedSteps: ["Lint + Format + dead code"] }),
          AGGREGATE,
        ],
        logs: { 42: BUN_LOST_DOWNLOAD_LOG },
      },
      "mixed failure with another step in the same job": {
        jobs: [job({ id: 42, name: "test-bun (7/14)", failedSteps: [bunStep, "Test"] }), AGGREGATE],
        logs: { 42: BUN_LOST_DOWNLOAD_LOG },
      },
      "mixed failure with an uncovered compound setup step": {
        jobs: [
          job({ id: 42, name: "test-bun (7/14)", failedSteps: [bunStep] }),
          job({ id: 43, name: "smoke", failedSteps: [smokeSetupStep] }),
          AGGREGATE,
        ],
        logs: { 42: BUN_LOST_DOWNLOAD_LOG, 43: LOST_DOWNLOAD_LOG },
      },
    };

    for (const [name, input] of Object.entries(cases)) {
      const { ops, log } = recorder();
      const result = yield* drive({ runs: [run({ actor: "pusher" })], ...input }, ops);

      expect({ name, result, calls: log.calls }).toEqual({
        name,
        result: OPENED,
        calls: ["ensureLabel", "open", "assign:pusher"],
      });
    }
  });

  it("ignores pull request runs even when a covered CI install step loses an npm download", function* () {
    const bunStep = reportedStepName(yield* parsedCiStep("test-bun", "deno task deps"));
    const { ops, log } = recorder();
    const result = yield* drive(
      {
        runs: [run({ event: "pull_request" })],
        jobs: [job({ id: 42, name: "test-bun (7/14)", failedSteps: [bunStep] }), AGGREGATE],
        logs: { 42: BUN_LOST_DOWNLOAD_LOG },
      },
      ops,
    );

    expect(result).toEqual({ decision: { report: "none", assignment: undefined } });
    expect(log).toEqual({ calls: [], warnings: [] });
  });

  function fallback(input: World, ops: IssueOperations): Operation<unknown> {
    return Reads.with(world({ broken: "jobs", ...input }), () =>
      Issues.with(ops, () => mainHealth("disabled")),
    );
  }

  it("reports the attempt a retry could not rerun, without classifying it again", function* () {
    const { ops, log } = recorder();

    const result = yield* fallback({ runs: [run({ actor: "pusher" })] }, ops);

    expect(result).toEqual(OPENED);
    expect(log).toEqual({ calls: ["ensureLabel", "open", "assign:pusher"], warnings: [] });
  });

  /**
   * The fallback can displace a newer report job in its lane, so it must not
   * leave a newer red to that job, and must not retry it either.
   */
  it("reports a newer red that raced the fallback, even a lost download", function* () {
    const raced: Record<string, { runs: Run[]; triage: object }> = {
      "a failed rerun": {
        runs: [run({ attempt: 2, actor: "pusher" })],
        triage: { run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 },
      },
      "a newer head that lost a download": {
        runs: [run({ id: 901, runNumber: 41, headSha: OTHER, actor: "pusher" })],
        triage: { run: 901, attempt: 1, sha: OTHER, incident: 7, first: 1 },
      },
    };

    for (const [name, { runs, triage }] of Object.entries(raced)) {
      const { ops, log } = recorder();

      const result = yield* fallback({ head: runs[0].headSha, runs, ...lostDownload() }, ops);

      expect({ name, result, log }).toEqual({
        name,
        result: { decision: { report: "open", assignment: "pusher" }, triage },
        log: { calls: ["ensureLabel", "open", "assign:pusher"], warnings: [] },
      });
    }
  });

  it("closes an open incident when a newer attempt is green", function* () {
    const { ops, log } = recorder();

    const result = yield* fallback(
      {
        head: OTHER,
        runs: [run({ id: 901, runNumber: 41, headSha: OTHER, conclusion: "success" })],
        handle: handleOf(marked(run())),
      },
      ops,
    );

    expect(result).toEqual({ decision: { report: "comment-then-close", assignment: undefined } });
    expect(log).toEqual({ calls: ["comment", "close"], warnings: [] });
  });

  it("writes nothing while a newer attempt is pending", function* () {
    const pending: Record<string, Run[]> = {
      "a rerun in progress": [run({ attempt: 2, status: "in_progress", conclusion: undefined })],
      "a newer head queued": [
        run({ id: 901, runNumber: 41, headSha: OTHER, status: "queued", conclusion: undefined }),
      ],
    };

    for (const [name, runs] of Object.entries(pending)) {
      const { ops, log } = recorder();

      const result = yield* fallback(
        { head: runs[0].headSha, runs, handle: handleOf(marked(run())) },
        ops,
      );

      expect({ name, result, log }).toEqual({
        name,
        result: { decision: { report: "none", assignment: undefined } },
        log: { calls: [], warnings: [] },
      });
    }
  });

  const RETRIED = { run: 900, attempt: 1, sha: HEAD };

  /** The reconciliation after a retry job that did not see its rerun complete. */
  function unseen(input: World, ops: IssueOperations): Operation<unknown> {
    return Reads.with(world({ broken: "jobs", ...input }), () =>
      Issues.with(ops, () => mainHealth("disabled", RETRIED)),
    );
  }

  const pendingRerun = run({
    attempt: 2,
    status: "queued",
    conclusion: undefined,
    actor: "pusher",
  });

  it("reports the first attempt's failure while its unobserved rerun is pending", function* () {
    const opened: { title: string; body: string; label: string }[] = [];
    const { ops, log } = recorder();
    const capture: IssueOperations = {
      ...ops,
      *open(input) {
        opened.push(input);
        return yield* ops.open(input);
      },
    };

    const result = yield* unseen({ runs: [pendingRerun] }, capture);

    expect(result).toEqual({
      decision: { report: "open", assignment: "pusher" },
      triage: { run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 },
    });
    expect(log).toEqual({ calls: ["ensureLabel", "open", "assign:pusher"], warnings: [] });
    const first = run({ actor: "pusher" });
    expect(opened).toEqual([
      {
        title: renderTitle(first),
        body: renderBody(first, renderUnknownRetry(first)),
        label: "ci-main-red",
      },
    ]);
    expect(parseMarker(opened[0].body)).toEqual({ runId: 900, runNumber: 40, attempt: 1 });
    expect(opened[0].body).toContain("the retry's outcome is unknown");
  });

  it("writes nothing again for a first attempt already reported that way", function* () {
    const { ops, log } = recorder();
    const first = run({ actor: "pusher" });

    const result = yield* unseen(
      {
        runs: [pendingRerun],
        handle: handleOf(
          { author: TRUSTED_AUTHOR, text: renderBody(first, renderUnknownRetry(first)) },
          ["pusher"],
        ),
      },
      ops,
    );

    expect(result).toEqual({
      decision: { report: "none", assignment: undefined },
      triage: { run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 },
    });
    expect(log).toEqual({ calls: [], warnings: [] });
  });

  it("comments on an older open incident with the unknown retry", function* () {
    const comments: string[] = [];
    const { ops, log } = recorder();
    const older = run({ id: 899, runNumber: 39, headSha: OTHER });

    yield* unseen(
      { runs: [pendingRerun], handle: handleOf(marked(older), ["pusher"]) },
      {
        ...ops,
        *comment(issue, body) {
          comments.push(body);
          yield* ops.comment(issue, body);
        },
      },
    );

    expect(log.calls).toEqual(["comment"]);
    expect(comments).toEqual([
      renderComment(run({ actor: "pusher" }), renderUnknownRetry(run({ actor: "pusher" }))),
    ]);
  });

  it("reconciles a completed rerun as usual, even one the retry job never saw", function* () {
    const completed: Record<string, { conclusion: string; result: object; calls: string[] }> = {
      red: {
        conclusion: "failure",
        result: {
          decision: { report: "open", assignment: "pusher" },
          triage: { run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 },
        },
        calls: ["ensureLabel", "open", "assign:pusher"],
      },
      green: {
        conclusion: "success",
        result: { decision: { report: "none", assignment: undefined } },
        calls: [],
      },
    };

    for (const [name, { conclusion, result, calls }] of Object.entries(completed)) {
      const { ops, log } = recorder();

      const reconciled = yield* unseen(
        { runs: [run({ attempt: 2, conclusion, actor: "pusher" })] },
        ops,
      );

      expect({ name, reconciled, calls: log.calls }).toEqual({ name, reconciled: result, calls });
    }
  });

  it("never reports the old failure once another run is authoritative", function* () {
    const stale: Record<string, { head: string; runs: Run[]; calls: string[] }> = {
      "a newer head pending": {
        head: OTHER,
        runs: [
          pendingRerun,
          run({ id: 901, runNumber: 41, headSha: OTHER, status: "queued", conclusion: undefined }),
        ],
        calls: [],
      },
      "a newer head red": {
        head: OTHER,
        runs: [pendingRerun, run({ id: 901, runNumber: 41, headSha: OTHER, actor: "other" })],
        calls: ["ensureLabel", "open", "assign:other"],
      },
      "a newer run of the same commit pending": {
        head: HEAD,
        runs: [
          pendingRerun,
          run({ id: 901, runNumber: 41, status: "in_progress", conclusion: undefined }),
        ],
        calls: [],
      },
      "a later manual attempt pending": {
        head: HEAD,
        runs: [run({ attempt: 3, status: "in_progress", conclusion: undefined })],
        calls: [],
      },
    };

    for (const [name, { head, runs, calls }] of Object.entries(stale)) {
      const opened: string[] = [];
      const { ops, log } = recorder();

      yield* unseen(
        { head, runs },
        {
          ...ops,
          *open(input) {
            opened.push(input.body);
            return yield* ops.open(input);
          },
        },
      );

      expect({
        name,
        calls: log.calls,
        unknown: opened.some((b) => b.includes("unknown")),
      }).toEqual({ name, calls, unknown: false });
    }
  });

  /**
   * After the unknown-outcome incident, a rerun completion that a later
   * reconciliation does see lands on the same incident and keeps the first
   * attempt as the one the incident began with.
   */
  it("lets a later completion of the rerun close or extend that same incident", function* () {
    const first = run({ actor: "pusher" });
    const handle = handleOf(
      { author: TRUSTED_AUTHOR, text: renderBody(first, renderUnknownRetry(first)) },
      ["pusher"],
    );
    const later: Record<string, { conclusion: string; result: object; calls: string[] }> = {
      green: {
        conclusion: "success",
        result: {
          decision: { report: "comment-then-close", assignment: undefined },
          triage: { run: 900, attempt: 2, sha: HEAD, incident: 7, first: 1 },
        },
        calls: ["comment", "close"],
      },
      red: {
        conclusion: "failure",
        result: {
          decision: { report: "comment", assignment: undefined },
          triage: { run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 },
        },
        calls: ["comment"],
      },
    };

    for (const [name, { conclusion, result, calls }] of Object.entries(later)) {
      const { ops, log } = recorder();

      const reconciled = yield* drive(
        { runs: [run({ attempt: 2, conclusion, actor: "pusher" })], handle },
        ops,
      );

      expect({ name, reconciled, calls: log.calls }).toEqual({ name, reconciled: result, calls });
    }
  });

  it("reports a timed out attempt without reading its jobs", function* () {
    const { ops, log } = recorder();

    const result = yield* drive(
      { runs: [run({ actor: "pusher", conclusion: "timed_out" })], broken: "jobs" },
      ops,
    );

    expect(result).toEqual(OPENED);
    expect(log.warnings).toEqual([]);
  });

  it("reports, with a warning, when the attempt's jobs cannot be read", function* () {
    const { ops, log } = recorder();

    const result = yield* drive(
      { runs: [run({ actor: "pusher" })], broken: "jobs", ...lostDownload() },
      ops,
    );

    expect(result).toEqual(OPENED);
    expect(log.calls).toEqual(["ensureLabel", "open", "assign:pusher"]);
    expect(log.warnings).toEqual(["could not classify CI run 900 attempt 1: jobs read failed"]);
  });

  it("reads the attempt's jobs and logs through the gh adapter", function* () {
    const { ops, log } = recorder();
    const asked: string[][] = [];
    const routes = cannedGh({
      "commits/main": { sha: HEAD },
      "actions/runs?": { workflow_runs: [runRecord()] },
      "issues?labels": [[]],
      "actions/runs/900/attempts/1/jobs": {
        total_count: 3,
        jobs: [
          jobRecord(1, "lint", "success"),
          jobRecord(21, "test-deno (21/22)", "failure", "Install dependencies"),
          jobRecord(99, "green", "failure", "Test"),
        ],
      },
      "actions/jobs/21/logs": LOST_DOWNLOAD_LOG,
    });

    const result = yield* Gh.with(
      {
        *run(args) {
          asked.push(args);
          return yield* routes.run(args);
        },
      },
      () =>
        Reads.with(githubReads("taras/executable.md"), () => Issues.with(ops, () => mainHealth())),
    );

    expect(result).toEqual({
      decision: { report: "none", assignment: undefined },
      retry: { run: 900, attempt: 1, sha: HEAD },
    });
    expect(asked).toContainEqual([
      "api",
      "repos/taras/executable.md/actions/jobs/21/logs",
      "--allow-escape-sequences",
    ]);
    expect(log).toEqual({ calls: [], warnings: [] });
  });
});

/** A `gh` that answers the retried run and records every command it is given. */
function retryGh(record: Record<string, unknown>): { gh: GhCommand; commands: string[][] } {
  const commands: string[][] = [];
  return {
    commands,
    gh: {
      // deno-lint-ignore require-yield
      *run(args: string[]): Operation<string> {
        commands.push(args);
        if (args[0] === "api" && args[1] === "repos/taras/executable.md/actions/runs/900") {
          return JSON.stringify(record);
        }
        if (args[0] === "run" && args[1] === "rerun") {
          return "";
        }
        throw new Error(`unexpected gh ${args.join(" ")}`);
      },
    },
  };
}

function retriedRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return runRecord({
    path: ".github/workflows/ci.yml",
    repository: { full_name: "taras/executable.md" },
    head_repository: { full_name: "taras/executable.md" },
    ...overrides,
  });
}

const SOURCE = JSON.stringify({ run: 900, attempt: 1, sha: HEAD });

function reruns(commands: string[][]): string[][] {
  return commands.filter((args) => args[0] === "run");
}

/** Every `gh` command that is not a read, by its first two words. */
function writes(commands: string[][]): string[][] {
  return commands.filter((args) => args[0] !== "api").map((args) => args.slice(0, 2));
}

describe("the retry", () => {
  it("reruns the failed jobs of the exact classified CI push", function* () {
    const { gh, commands } = retryGh(retriedRun());

    const outcome = yield* Gh.with(gh, () => retryFailedJobs("taras/executable.md", SOURCE));

    expect(outcome).toEqual("rerun");
    expect(commands).toEqual([
      ["api", "repos/taras/executable.md/actions/runs/900"],
      ["run", "rerun", "900", "--failed", "--repo", "taras/executable.md"],
    ]);
  });

  it("does nothing when the run was already rerun", function* () {
    const { gh, commands } = retryGh(retriedRun({ run_attempt: 2, status: "in_progress" }));

    const outcome = yield* Gh.with(gh, () => retryFailedJobs("taras/executable.md", SOURCE));

    expect(outcome).toEqual("already-rerun");
    expect(reruns(commands)).toEqual([]);
  });

  it("refuses any run that is not the classified CI push", function* () {
    const second = JSON.stringify({ run: 900, attempt: 2, sha: HEAD });
    const refused: Record<string, [Record<string, unknown>, string]> = {
      "another workflow name": [{ name: "Deploy" }, SOURCE],
      "another workflow file": [{ path: ".github/workflows/deploy.yml" }, SOURCE],
      "another repository": [{ head_repository: { full_name: "fork/executable.md" } }, SOURCE],
      "a pull request run": [{ event: "pull_request" }, SOURCE],
      "another branch": [{ head_branch: "feat/x" }, SOURCE],
      "another commit": [{ head_sha: OTHER }, SOURCE],
      "a successful attempt": [{ conclusion: "success" }, SOURCE],
      "an attempt still running": [{ status: "in_progress", conclusion: null }, SOURCE],
      "a second attempt as the source": [{ run_attempt: 2 }, second],
    };

    for (const [name, [overrides, source]] of Object.entries(refused)) {
      const { gh, commands } = retryGh(retriedRun(overrides));
      let raised: unknown;

      try {
        yield* Gh.with(gh, () => retryFailedJobs("taras/executable.md", source));
      } catch (error) {
        raised = error;
      }

      expect({ name, raised: raised instanceof Error, reruns: reruns(commands) }).toEqual({
        name,
        raised: true,
        reruns: [],
      });
    }
  });
});

const ATTEMPT_2 = "repos/taras/executable.md/actions/runs/900/attempts/2";

/**
 * A `gh` whose answers for the second attempt are played in order, one per
 * read, the last repeating. An `Error` answer is a failed `gh api` call. The
 * run itself keeps describing its completed first attempt throughout, which
 * is what GitHub can return right after a rerun is requested.
 */
function rerunGh(answers: (Record<string, unknown> | Error)[]): {
  gh: GhCommand;
  reads: () => number;
} {
  let reads = 0;
  return {
    reads: () => reads,
    gh: {
      // deno-lint-ignore require-yield
      *run(args: string[]): Operation<string> {
        if (args[0] === "api" && args[1] === "repos/taras/executable.md/actions/runs/900") {
          return JSON.stringify(retriedRun());
        }
        if (args[0] === "api" && args[1] === ATTEMPT_2) {
          const answer = answers[Math.min(reads, answers.length - 1)];
          reads += 1;
          if (answer instanceof Error) {
            throw answer;
          }
          return JSON.stringify(answer);
        }
        throw new Error(`unexpected gh ${args.join(" ")}`);
      },
    },
  };
}

function attempt2(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return retriedRun({ run_attempt: 2, ...overrides });
}

const FAST = { interval: 1, timeout: 2000 };

describe("waiting for the rerun", () => {
  it("returns the completed second attempt, never the completed first", function* () {
    const notes: string[] = [];
    const { gh, reads } = rerunGh([
      new Error("HTTP 404: Not Found"),
      attempt2({ status: "queued", conclusion: null }),
      attempt2({ status: "in_progress", conclusion: null }),
      attempt2({ status: "in_progress", conclusion: null }),
      attempt2({ conclusion: "success" }),
    ]);

    const rerun = yield* Gh.with(gh, () =>
      awaitRerun("taras/executable.md", SOURCE, { ...FAST, note: (line) => notes.push(line) }),
    );

    expect({ attempt: rerun.attempt, conclusion: rerun.conclusion, reads: reads() }).toEqual({
      attempt: 2,
      conclusion: "success",
      reads: 5,
    });
    const url = "https://github.com/taras/executable.md/actions/runs/900";
    expect(notes).toEqual([
      "waiting for run 900 attempt 2: HTTP 404: Not Found",
      `waiting for run 900 attempt 2: queued (${url})`,
      `waiting for run 900 attempt 2: in_progress (${url})`,
    ]);
  });

  it("waits through failed reads and returns a failed rerun as an answer", function* () {
    const { gh } = rerunGh([
      new Error("HTTP 502: Bad Gateway"),
      new Error("HTTP 502: Bad Gateway"),
      attempt2({ conclusion: "failure" }),
    ]);

    const rerun = yield* Gh.with(gh, () =>
      awaitRerun("taras/executable.md", SOURCE, { ...FAST, note: () => {} }),
    );

    expect(rerun.conclusion).toEqual("failure");
  });

  it("gives up within its bound and says what it last saw", function* () {
    const cases: Record<string, (Record<string, unknown> | Error)[]> = {
      "a rerun that never completes": [attempt2({ status: "in_progress", conclusion: null })],
      "an API that keeps failing": [new Error("HTTP 503: Service Unavailable")],
    };

    for (const [name, answers] of Object.entries(cases)) {
      const { gh } = rerunGh(answers);
      let raised = "";

      try {
        yield* Gh.with(gh, () =>
          awaitRerun("taras/executable.md", SOURCE, { interval: 1, timeout: 30, note: () => {} }),
        );
      } catch (error) {
        raised = error instanceof Error ? error.message : String(error);
      }

      const last =
        name === "an API that keeps failing"
          ? "HTTP 503: Service Unavailable"
          : "in_progress (https://github.com/taras/executable.md/actions/runs/900)";
      expect({ name, raised }).toEqual({
        name,
        raised: `no completed rerun within 30ms — still waiting for run 900 attempt 2: ${last}`,
      });
    }
  });

  /**
   * The production interval and budget, with a pause that only advances a
   * virtual clock — so hours of queueing run in milliseconds.
   */
  function* virtually(answers: (Record<string, unknown> | Error)[]): Operation<{
    reads: number;
    minutes: number;
    rerun?: { attempt: number; conclusion?: string };
    raised?: string;
  }> {
    const { gh, reads } = rerunGh(answers);
    let elapsed = 0;
    // deno-lint-ignore require-yield
    function* pause(milliseconds: number): Operation<void> {
      elapsed += milliseconds;
    }
    try {
      const rerun = yield* Gh.with(gh, () =>
        awaitRerun("taras/executable.md", SOURCE, { note: () => {}, pause }),
      );
      return {
        reads: reads(),
        minutes: elapsed / 60_000,
        rerun: { attempt: rerun.attempt, conclusion: rerun.conclusion },
      };
    } catch (error) {
      return {
        reads: reads(),
        minutes: elapsed / 60_000,
        raised: error instanceof Error ? error.message : String(error),
      };
    }
  }

  it("outwaits an hour queued and hours running, and returns the red rerun", function* () {
    const queued = Array.from({ length: 30 }, () =>
      attempt2({ status: "queued", conclusion: null }),
    );
    const running = Array.from({ length: 80 }, () =>
      attempt2({ status: "in_progress", conclusion: null }),
    );

    const waited = yield* virtually([...queued, ...running, attempt2({ conclusion: "failure" })]);

    expect(waited).toEqual({
      reads: 111,
      minutes: 220,
      rerun: { attempt: 2, conclusion: "failure" },
    });
  });

  it("expires after its whole budget with one read every interval", function* () {
    const waited = yield* virtually([attempt2({ status: "queued", conclusion: null })]);

    expect(waited).toEqual({
      reads: RERUN_WAIT_MILLISECONDS / RERUN_POLL_MILLISECONDS + 1,
      minutes: 320,
      raised:
        `no completed rerun within ${RERUN_WAIT_MILLISECONDS}ms — still waiting for run 900 ` +
        "attempt 2: queued (https://github.com/taras/executable.md/actions/runs/900)",
    });
  });

  it("stops at once on an attempt of another run or commit", function* () {
    const cases: Record<string, Record<string, unknown>> = {
      "another commit": attempt2({ head_sha: OTHER }),
      "another run": attempt2({ id: 901 }),
      "another attempt": attempt2({ run_attempt: 1 }),
    };

    for (const [name, answer] of Object.entries(cases)) {
      const { gh, reads } = rerunGh([answer, attempt2({ conclusion: "success" })]);
      let raised = false;

      try {
        yield* Gh.with(gh, () => awaitRerun("taras/executable.md", SOURCE, FAST));
      } catch {
        raised = true;
      }

      expect({ name, raised, reads: reads() }).toEqual({ name, raised: true, reads: 1 });
    }
  });

  it("is halted with the scope that waits on it", function* () {
    const { gh, reads } = rerunGh([attempt2({ status: "in_progress", conclusion: null })]);

    yield* scoped(function* () {
      yield* spawn(() =>
        Gh.with(gh, () =>
          awaitRerun("taras/executable.md", SOURCE, {
            interval: 1,
            timeout: 60_000,
            note: () => {},
          }),
        ),
      );
      yield* sleep(20);
    });
    const halted = reads();
    yield* sleep(20);

    expect(halted).toBeGreaterThan(0);
    expect(reads()).toEqual(halted);
  });

  it("is bounded inside the retry job's timeout", function* () {
    const text = yield* readTextFile(
      new URL("../../.github/workflows/main-health.yml", import.meta.url),
    );
    const retry = text.split("\n  retry:")[1].split("\n  after-retry:")[0];

    expect(retry).toContain(`timeout-minutes: ${RETRY_JOB_TIMEOUT_MINUTES}`);
    // GitHub-hosted runners stop a job at 360 minutes whatever it asks for.
    expect(RETRY_JOB_TIMEOUT_MINUTES).toBeLessThanOrEqual(360);
    // Room for one ten-second read per poll on top of the pauses.
    const reads = RERUN_WAIT_MILLISECONDS / RERUN_POLL_MILLISECONDS + 1;
    expect(RERUN_WAIT_MILLISECONDS + reads * 10_000).toBeLessThan(
      RETRY_JOB_TIMEOUT_MINUTES * 60 * 1000,
    );
    // Long enough for the observed queues: an hour queued, over 200 minutes total.
    expect(RERUN_WAIT_MILLISECONDS).toBeGreaterThanOrEqual(240 * 60 * 1000);
    expect(RERUN_POLL_MILLISECONDS).toBeGreaterThanOrEqual(60 * 1000);
  });
});

const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const directory = path.dirname(process.argv[1]);
const args = process.argv.slice(2);
fs.appendFileSync(path.join(directory, "commands.log"), JSON.stringify(args) + "\\n");
const routes = JSON.parse(fs.readFileSync(path.join(directory, "routes.json"), "utf8"));
if (args[0] === "api") {
  const url = new URL(args[1], "https://api.invalid/");
  const page = Number(url.searchParams.get("page") ?? "1");
  url.searchParams.delete("page");
  url.searchParams.delete("per_page");
  const key = url.pathname.slice(1) + url.search;
  let answer = routes[key];
  if (answer === undefined) {
    process.stderr.write("no route for " + key);
    process.exit(1);
  }
  if (answer !== null && typeof answer === "object" && Array.isArray(answer.pages)) {
    answer = answer.pages[page - 1] ?? [];
  }
  process.stdout.write(typeof answer === "string" ? answer : JSON.stringify(answer));
} else if (args[0] === "run" && args[1] === "rerun" && routes.rerun === "rejected") {
  process.stderr.write("HTTP 403: Resource not accessible by integration");
  process.exit(1);
} else if (args[0] === "issue" && args[1] === "create") {
  process.stdout.write("https://github.com/taras/executable.md/issues/7\\n");
}
`;

describe("the Main Health workflow retry path", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));

  /**
   * A `gh` on PATH that answers from `routes.json` and appends each command to
   * `commands.log`, so the production entry points run unmodified.
   */
  function* fakeGh(directory: string, answers: Record<string, unknown>): Operation<void> {
    yield* writeTextFile(join(directory, "routes.json"), JSON.stringify(answers));
    yield* writeTextFile(join(directory, "gh"), FAKE_GH);
    yield* exec("chmod", { arguments: ["+x", join(directory, "gh")] }).expect();
  }

  function* entry(
    directory: string,
    script: string,
    extra: Record<string, string> = {},
    code = 0,
  ): Operation<{ output: string; stdout: string; commands: string[][] }> {
    const output = join(directory, "github-output");
    yield* writeTextFile(output, "");
    yield* writeTextFile(join(directory, "commands.log"), "");
    const result = yield* exec("deno", {
      cwd: root,
      env: {
        ...env,
        PATH: [directory, env.PATH].join(delimiter),
        GH_TOKEN: "unused",
        GITHUB_REPOSITORY: "taras/executable.md",
        GITHUB_OUTPUT: output,
        ...extra,
      },
      arguments: [
        "run",
        "--frozen",
        "--allow-env",
        "--allow-run=gh",
        `--allow-read=${output}`,
        `--allow-write=${output}`,
        script,
      ],
    }).join();
    const commands: string[][] = [];
    for (const line of (yield* readTextFile(join(directory, "commands.log"))).split("\n")) {
      if (line !== "") {
        commands.push(JSON.parse(line));
      }
    }
    expect({
      script,
      code: result.code,
      stderr: result.code === code ? "" : result.stderr,
    }).toEqual({ script, code, stderr: "" });
    return { output: yield* readTextFile(output), stdout: result.stdout, commands };
  }

  /**
   * `main` and run 900 at `attempt`, and the second attempt's own record
   * concluded `rerun`. Before a rerun the run record still describes the
   * completed first attempt, which the retry entry must not mistake for it.
   */
  function routes(
    attempt: number,
    conclusion: string,
    rerun = conclusion,
  ): Record<string, unknown> {
    const ours = { run_attempt: attempt };
    return {
      "repos/taras/executable.md/commits/main": { sha: HEAD },
      "repos/taras/executable.md/actions/runs?branch=main&event=push": {
        workflow_runs: [runRecord({ run_attempt: attempt, conclusion })],
      },
      "repos/taras/executable.md/issues?labels=ci-main-red&state=open": { pages: [[]] },
      [`repos/taras/executable.md/actions/runs/900/attempts/${attempt}/jobs`]: {
        pages: [
          {
            total_count: 3,
            jobs: [
              jobRecord(1, "lint", "success", undefined, ours),
              jobRecord(21, "test-deno (21/22)", "failure", "Install dependencies", ours),
              jobRecord(99, "green", "failure", "Test", ours),
            ],
          },
        ],
      },
      "repos/taras/executable.md/actions/jobs/21/logs": LOST_DOWNLOAD_LOG,
      "repos/taras/executable.md/actions/runs/900": retriedRun({
        run_attempt: attempt,
        conclusion,
      }),
      [ATTEMPT_2]: attempt2({ conclusion: rerun }),
    };
  }

  it("skips the incident, reruns the failed jobs once and waits for attempt 2", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, routes(1, "failure", "success"));

    const reconciled = yield* entry(directory, "scripts/main-health.ts");

    expect(reconciled.output).toEqual(`retry=${SOURCE}\n`);
    expect(reconciled.commands.filter((args) => args[0] !== "api")).toEqual([]);
    expect(reconciled.commands).toContainEqual([
      "api",
      "repos/taras/executable.md/actions/jobs/21/logs",
      "--allow-escape-sequences",
    ]);

    const retry = yield* entry(directory, "scripts/retry-main-health.ts", {
      RETRY: reconciled.output.slice("retry=".length).trim(),
    });

    expect(retry.commands).toEqual([
      ["api", "repos/taras/executable.md/actions/runs/900"],
      ["run", "rerun", "900", "--failed", "--repo", "taras/executable.md"],
      ["api", ATTEMPT_2],
    ]);
    expect(retry.stdout).toContain("run 900 attempt 2 concluded success");
  });

  it("leaves a run another wake-up already reran, and waits for the same attempt", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, routes(2, "failure"));

    const retry = yield* entry(directory, "scripts/retry-main-health.ts", { RETRY: SOURCE });

    expect(retry.commands).toEqual([
      ["api", "repos/taras/executable.md/actions/runs/900"],
      ["api", ATTEMPT_2],
    ]);
  });

  it("fails the retry job, without waiting, when the rerun request is rejected", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, { ...routes(1, "failure"), rerun: "rejected" });

    const retry = yield* entry(directory, "scripts/retry-main-health.ts", { RETRY: SOURCE }, 1);

    expect(retry.commands).toEqual([
      ["api", "repos/taras/executable.md/actions/runs/900"],
      ["run", "rerun", "900", "--failed", "--repo", "taras/executable.md"],
    ]);
  });

  /**
   * The rerun's own completion event, when GitHub delivers one, wakes the
   * report job in the same lane as the reconciliation after the retry. Either
   * order opens one incident and writes nothing the second time.
   */
  it("opens one incident when the rerun's completion event also reconciles", function* () {
    for (const order of [
      ["enabled", "disabled"],
      ["disabled", "enabled"],
    ]) {
      const directory = yield* useTempDirectory("main-health-retry-");
      const answers = routes(2, "failure");
      yield* fakeGh(directory, answers);

      const first = yield* entry(directory, "scripts/main-health.ts", { RECOVERY: order[0] });
      const opened = issueRecord({ body: renderBody(run({ attempt: 2, actor: "pusher" })) });
      yield* fakeGh(directory, {
        ...answers,
        "repos/taras/executable.md/issues?labels=ci-main-red&state=open": { pages: [[opened]] },
        "repos/taras/executable.md/issues/7/comments": { pages: [[]] },
      });
      const second = yield* entry(directory, "scripts/main-health.ts", { RECOVERY: order[1] });

      expect({
        order,
        first: writes(first.commands),
        second: writes(second.commands),
      }).toEqual({
        order,
        first: [
          ["label", "create"],
          ["issue", "create"],
          ["issue", "edit"],
        ],
        second: [],
      });
    }
  });

  it("opens an ordinary incident and triage when the rerun fails the same way", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, routes(2, "failure"));

    const reconciled = yield* entry(directory, "scripts/main-health.ts");

    expect(reconciled.output).toEqual(
      `triage=${JSON.stringify({ run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 })}\n`,
    );
    expect(
      reconciled.commands.filter((args) => args[0] !== "api").map((args) => args.slice(0, 2)),
    ).toEqual([
      ["label", "create"],
      ["issue", "create"],
      ["issue", "edit"],
    ]);
  });

  it("opens an incident with triage when the retry was rejected", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, routes(1, "failure"));

    const fallback = yield* entry(directory, "scripts/main-health.ts", { RECOVERY: "disabled" });

    expect(fallback.output).toEqual(
      `triage=${JSON.stringify({ run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 })}\n`,
    );
    expect(
      fallback.commands.filter((args) => args[0] !== "api").map((args) => args.slice(0, 2)),
    ).toEqual([
      ["label", "create"],
      ["issue", "create"],
      ["issue", "edit"],
    ]);
  });

  it("reconciles a rerun that happened after all like any other attempt", function* () {
    const outcomes = {
      success: { output: "", writes: [] },
      failure: {
        output: `triage=${JSON.stringify({ run: 900, attempt: 2, sha: HEAD, incident: 7, first: 2 })}\n`,
        writes: [
          ["label", "create"],
          ["issue", "create"],
          ["issue", "edit"],
        ],
      },
    };

    for (const [conclusion, expected] of Object.entries(outcomes)) {
      const directory = yield* useTempDirectory("main-health-retry-");
      yield* fakeGh(directory, routes(2, conclusion));

      const fallback = yield* entry(directory, "scripts/main-health.ts", { RECOVERY: "disabled" });

      expect({
        conclusion,
        output: fallback.output,
        writes: fallback.commands
          .filter((args) => args[0] !== "api")
          .map((args) => args.slice(0, 2)),
      }).toEqual({ conclusion, ...expected });
    }
  });

  /**
   * The retry job's wait expired with attempt 2 still queued, and nothing else
   * will report it: the first attempt is reported once, however often the
   * reconciliation repeats, and only while that rerun is still authoritative.
   */
  it("reports the known failure once when the retry job's wait expired", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    const queued = {
      ...routes(2, "failure"),
      "repos/taras/executable.md/actions/runs?branch=main&event=push": {
        workflow_runs: [runRecord({ run_attempt: 2, status: "queued", conclusion: null })],
      },
    };
    yield* fakeGh(directory, queued);
    const expired = { RECOVERY: "disabled", UNOBSERVED_RETRY: SOURCE };

    const first = yield* entry(directory, "scripts/main-health.ts", expired);

    expect(first.output).toEqual(
      `triage=${JSON.stringify({ run: 900, attempt: 1, sha: HEAD, incident: 7, first: 1 })}\n`,
    );
    expect(writes(first.commands)).toEqual([
      ["label", "create"],
      ["issue", "create"],
      ["issue", "edit"],
    ]);
    const create = first.commands.find((args) => args[0] === "issue" && args[1] === "create");
    expect(create?.join(" ")).toContain("the retry's outcome is unknown");

    const opened = issueRecord({ body: renderBody(run(), renderUnknownRetry(run())) });
    yield* fakeGh(directory, {
      ...queued,
      "repos/taras/executable.md/issues?labels=ci-main-red&state=open": { pages: [[opened]] },
      "repos/taras/executable.md/issues/7/comments": { pages: [[]] },
    });
    const again = yield* entry(directory, "scripts/main-health.ts", expired);

    expect(writes(again.commands)).toEqual([]);

    yield* fakeGh(directory, {
      ...queued,
      "repos/taras/executable.md/commits/main": { sha: OTHER },
      "repos/taras/executable.md/actions/runs?branch=main&event=push": {
        workflow_runs: [
          runRecord({ run_attempt: 2, status: "queued", conclusion: null }),
          runRecord({
            id: 901,
            run_number: 41,
            head_sha: OTHER,
            status: "queued",
            conclusion: null,
          }),
        ],
      },
    });
    const stale = yield* entry(directory, "scripts/main-health.ts", expired);

    expect({ output: stale.output, writes: writes(stale.commands) }).toEqual({
      output: "",
      writes: [],
    });
  });

  it("refuses an unobserved retry outside the reconciliation after the retry", function* () {
    const directory = yield* useTempDirectory("main-health-retry-");
    yield* fakeGh(directory, routes(1, "failure"));

    const refused = yield* entry(
      directory,
      "scripts/main-health.ts",
      { UNOBSERVED_RETRY: SOURCE },
      1,
    );

    expect(refused.commands).toEqual([]);
  });

  /**
   * A retry job that fails at checkout never reaches its script, so the
   * fallback keys on the job's result rather than on anything the script says.
   */
  it("reconciles in the issue lane however the retry job ended", function* () {
    const text = yield* readTextFile(
      new URL("../../.github/workflows/main-health.yml", import.meta.url),
    );
    const after = text.split("\n  after-retry:")[1].split("\n  triage:")[0];
    const triage = text.split("\n  triage:")[1].split("\n  publish-triage:")[0];

    expect(after).toContain("needs: [report, retry]");
    expect(after).toContain("if: always() && needs.report.outputs.retry != ''\n");
    expect(after).toContain("group: main-health\n");
    expect(after).toContain("issues: write");
    expect(after).not.toContain("actions: write");
    expect(after).toContain("ref: main");
    expect(after).toContain("RECOVERY: disabled");
    expect(after).toContain(
      "UNOBSERVED_RETRY: ${{ needs.retry.result != 'success' && needs.report.outputs.retry || '' }}",
    );
    expect(after).toContain("source: ${{ steps.reconcile.outputs.triage }}");
    expect(triage).toContain("needs: [report, after-retry]");
    expect(triage).toContain("needs['after-retry'].outputs.source != ''");
    expect(triage).toContain(
      "SOURCE: ${{ needs.report.outputs.source || needs['after-retry'].outputs.source }}",
    );
  });

  it("grants the rerun to a separate job that holds nothing else", function* () {
    const text = yield* readTextFile(
      new URL("../../.github/workflows/main-health.yml", import.meta.url),
    );
    const reporter = text.split("\n  report:")[1].split("\n  retry:")[0];
    const retry = text.split("\n  retry:")[1].split("\n  after-retry:")[0];
    const permissions = /permissions:\n((?: {6}.+\n)+)/.exec(retry)?.[1];

    expect(reporter).not.toContain("actions: write");
    expect(reporter).toContain("retry: ${{ steps.reconcile.outputs.retry }}");
    expect(permissions).toEqual("      actions: write\n      contents: read\n");
    expect(retry).toContain("ref: main");
    expect(retry).toContain("persist-credentials: false");
    expect(retry).toContain(
      "deno run --frozen --allow-env --allow-run=gh scripts/retry-main-health.ts",
    );
    expect(retry).not.toContain("cancel-in-progress");
    expect(retry).not.toContain("group: main-health\n");
  });
});
