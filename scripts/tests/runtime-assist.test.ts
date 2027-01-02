import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The runtime acceptance helper exactly as `ci.yml` runs it, against a scripted
 * `gh api --include` and a virtual clock (specs/testing-spec.md, "Shared
 * runtime batches").
 */

const CI_WORKFLOW = new URL("../../.github/workflows/ci.yml", import.meta.url);
const DOUBLE = fileURLToPath(new URL("./fixtures/github-status-double.py", import.meta.url));

const REPO = "taras/executable.md";
const RUN = "42";
const SHA = "a".repeat(40);
const ANCHOR = "63948e79c6bccf020240d5dce0330fcbc659e2b5";
const CONTEXT = `xmd-assist/v1/${RUN}/1/deno-3`;
const RUN_URL = `https://github.com/${REPO}/actions/runs/${RUN}`;
const STATUSES = `repos/${REPO}/commits/${SHA}/statuses?per_page=100`;
const HEARTBEATS = `repos/${REPO}/commits/${ANCHOR}/statuses?per_page=100`;
const CLAIM = "0123456789abcdef0123456789abcdef";
const EPOCH = "fedcba9876543210";
const OWNER = 74687;
/** 2027-01-02T04:00:00Z, the virtual clock's start. */
const START = 1798862400;

type Row = Record<string, unknown>;
type Response = {
  status?: number;
  headers?: Record<string, string | null>;
  body?: unknown;
  raw?: string;
  stall?: number;
  date_at?: number;
};
type Routes = Record<string, Response[]>;

interface Outcome {
  code: number | undefined;
  modes: string[];
  stdout: string;
  requests: string[];
  slept: number;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

function* helperStep(job: string): Operation<Record<string, unknown>> {
  const source = yield* readTextFile(CI_WORKFLOW);
  const jobs = object(object(matter(`---\n${source}\n---`).data, "workflow").jobs, "jobs");
  const steps = object(jobs[job], job).steps;
  if (!Array.isArray(steps)) {
    throw new Error(`${job} has no steps`);
  }
  return object(
    steps.find((step) => object(step, "step").name === "Accept a private runtime batch"),
    `${job} acceptance step`,
  );
}

function record(kind: string, privateRun: number | null = null, changes: Row = {}): Row {
  const state = kind === "claim" ? "pending" : kind === "failure" ? "failure" : "success";
  const description = JSON.stringify({ v: 1, c: CLAIM, e: EPOCH, k: kind, p: privateRun });
  return {
    context: CONTEXT,
    creator: { id: OWNER },
    state,
    description,
    target_url: RUN_URL,
    ...changes,
  };
}

function heartbeat(age: number, changes: Row = {}): Row {
  return {
    context: "xmd-assist/v1/alive/{hour}",
    creator: { id: OWNER },
    state: "success",
    description: JSON.stringify({ v: 1, e: EPOCH }),
    target_url: `https://github.com/${REPO}`,
    age,
    ...changes,
  };
}

function page(rows: Row[], headers: Record<string, string | null> = {}): Response {
  return { body: rows, headers };
}

function quota(remaining: unknown, limit: unknown = 5000): Response {
  return { body: { resources: { core: { limit, remaining } } } };
}

const live = { [HEARTBEATS]: [page([heartbeat(30)])] };

function accept(routes: Routes, env: Record<string, string> = {}): Operation<Outcome> {
  return scoped(function* () {
    const step = yield* helperStep("test-deno");
    expect(step.shell).toBe("python3 -I {0}");
    const directory = yield* useTempDirectory("runtime-assist-");
    const bin = join(directory, "bin");
    yield* ensureDir(bin);
    for (const command of ["gh", "sleep"]) {
      yield* writeTextFile(
        join(bin, command),
        `#!/bin/sh\nexec python3 -I "${DOUBLE}" ${command} "$@"\n`,
      );
      yield* exec("chmod", { arguments: ["+x", join(bin, command)] }).expect();
    }
    const helper = join(directory, "helper.py");
    const scenario = join(directory, "scenario.json");
    const output = join(directory, "output");
    const trace = join(directory, "trace");
    yield* writeTextFile(helper, String(step.run));
    yield* writeTextFile(scenario, JSON.stringify({ clock: START, routes }));
    yield* writeTextFile(trace, "");
    yield* Stdio.around({ *stdout() {}, *stderr() {} });
    const result = yield* exec("python3", {
      cwd: directory,
      arguments: ["-I", helper],
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        GH_DOUBLE: scenario,
        GH_TRACE: trace,
        GH_TOKEN: "job-token",
        GITHUB_OUTPUT: output,
        GITHUB_JOB: "test-deno",
        GITHUB_REPOSITORY: REPO,
        GITHUB_RUN_ID: RUN,
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_SHA: SHA,
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_API_URL: "https://api.github.com",
        ELIGIBLE: "true",
        SHARD: "3",
        ...env,
      },
    }).join();
    const lines = (yield* readTextFile(trace)).split("\n").filter(Boolean);
    const written = (yield* exists(output)) ? yield* readTextFile(output) : "";
    return {
      code: result.code,
      modes: written.split("\n").filter(Boolean),
      stdout: result.stdout + result.stderr,
      requests: lines.filter((line) => line.startsWith("GET ")).map((line) => line.slice(4)),
      slept: lines
        .filter((line) => line.startsWith("sleep "))
        .reduce((total, line) => total + Number(line.slice(6)), 0),
    };
  });
}

function expectMode(outcome: Outcome, mode: string, reason: string): void {
  const observed = { modes: outcome.modes, code: outcome.code, stdout: outcome.stdout };
  expect(observed.modes).toEqual([`mode=${mode}`]);
  expect({ code: observed.code, stdout: observed.stdout }).toEqual({
    code: mode === "private-failure" ? 1 : 0,
    stdout: expect.stringContaining(reason),
  });
}

describe("the runtime acceptance helper", () => {
  it("is the same action-free step in every runtime matrix", function* () {
    const deno = yield* helperStep("test-deno");
    expect(deno.uses).toBeUndefined();
    expect(yield* helperStep("test-node")).toEqual(deno);
    expect(yield* helperStep("test-bun")).toEqual(deno);
  });

  it("runs cloud without a request when assistance is ineligible", function* () {
    const cases: Record<string, string>[] = [
      { ELIGIBLE: "false" },
      { ELIGIBLE: "" },
      { GITHUB_RUN_ATTEMPT: "2" },
    ];
    for (const env of cases) {
      const outcome = yield* accept({}, env);
      expectMode(outcome, "cloud", "not available");
      expect(outcome.requests).toEqual([]);
    }
  });

  it("runs cloud immediately when no owner claim exists", function* () {
    const foreign = record("success", 7, { creator: { id: 1 } });
    for (const rows of [[], [foreign], [record("claim", null, { context: `${CONTEXT}0` })]]) {
      const outcome = yield* accept({ [STATUSES]: [page(rows)] });
      expectMode(outcome, "cloud", `no owner claim for ${CONTEXT}`);
      expect(outcome.requests).toEqual(["rate_limit", STATUSES]);
    }
  });

  it("accepts an old exact owner success without reading the heartbeat", function* () {
    const foreign = record("failure", 9, { creator: { id: 1 } });
    const outcome = yield* accept({
      [STATUSES]: [page([foreign, record("success", 7), record("claim")])],
    });
    expectMode(outcome, "private-success", "private run 7 passed");
    expect(outcome.requests).toEqual(["rate_limit", STATUSES]);
  });

  it("fails on an exact owner failure and never runs cloud", function* () {
    const outcome = yield* accept({ [STATUSES]: [page([record("failure", 7), record("claim")])] });
    expectMode(outcome, "private-failure", "::error::private run 7 failed");
  });

  it("deduplicates byte-identical replays", function* () {
    const rows = [record("success", 7), record("success", 7), record("claim"), record("claim")];
    expectMode(yield* accept({ [STATUSES]: [page(rows)] }), "private-success", "passed");
  });

  it("runs cloud on a release and reports an unselected private run", function* () {
    const outcome = yield* accept({ [STATUSES]: [page([record("release", 7), record("claim")])] });
    expectMode(outcome, "cloud", "private run 7 did not succeed");
    const bare = yield* accept({ [STATUSES]: [page([record("release"), record("claim")])] });
    expectMode(bare, "cloud", `the broker released ${CONTEXT}`);
  });

  it("rejects malformed, unsupported or disagreeing owner records", function* () {
    const claim = record("claim");
    const description = (fields: unknown) => ({ description: JSON.stringify(fields) });
    const base = { v: 1, c: CLAIM, e: EPOCH, k: "success", p: 7 };
    const cases: [string, Row][] = [
      ["not json", { description: "success" }],
      ["too long", { description: JSON.stringify({ ...base, c: "a".repeat(140) }) }],
      ["version 2", description({ ...base, v: 2 })],
      ["boolean version", description({ ...base, v: true })],
      ["uppercase claim", description({ ...base, c: CLAIM.toUpperCase() })],
      ["short epoch", description({ ...base, e: "abc" })],
      ["unknown kind", description({ ...base, k: "done" })],
      ["zero run", description({ ...base, p: 0 })],
      ["string run", description({ ...base, p: "7" })],
      ["boolean run", description({ ...base, p: true })],
      ["success without run", description({ ...base, p: null })],
      ["extra field", description({ ...base, x: 1 })],
      ["missing field", description({ v: 1, c: CLAIM, e: EPOCH, k: "success" })],
      ["reordered", description({ c: CLAIM, v: 1, e: EPOCH, k: "success", p: 7 })],
      ["spaced", { description: JSON.stringify(base, null, 1) }],
      ["repeated key", { description: JSON.stringify(base).replace('"v":1', '"v":1,"v":1') }],
      ["other run URL", { target_url: `https://github.com/${REPO}/actions/runs/43` }],
      ["wrong state", { state: "failure" }],
      ["null description", { description: null }],
    ];
    for (const [label, changes] of cases) {
      const outcome = yield* accept({ [STATUSES]: [page([record("success", 7, changes), claim])] });
      expect({ label, modes: outcome.modes }).toEqual({ label, modes: ["mode=cloud"] });
      expect({ label, code: outcome.code }).toEqual({ label, code: 0 });
    }
    const claimed = yield* accept({
      [STATUSES]: [page([record("claim", 7)])],
    });
    expectMode(claimed, "cloud", "does not agree");
  });

  it("rejects duplicate claims, conflicting terminals and terminals without a claim", function* () {
    const other = JSON.stringify({ v: 1, c: "f".repeat(32), e: EPOCH, k: "claim", p: null });
    const cases: [Row[], string][] = [
      [[record("claim"), record("claim", null, { description: other })], "more than one claim"],
      [[record("success", 7)], "terminal record without a claim"],
      [[record("success", 7), record("failure", 7), record("claim")], "conflicting terminal"],
      [[record("success", 7), record("release"), record("claim")], "conflicting terminal"],
      [[record("success", 7), record("success", 8), record("claim")], "conflicting terminal"],
    ];
    // A terminal written for another reservation or another broker epoch never
    // decides this one, even when it is the only terminal on the context.
    for (const field of ["c", "e"] as const) {
      for (const kind of ["success", "failure"]) {
        const foreign = JSON.parse(String(record(kind, 7).description));
        foreign[field] = field === "c" ? "f".repeat(32) : "0".repeat(16);
        const terminal = record(kind, 7, { description: JSON.stringify(foreign) });
        cases.push([[terminal, record("claim")], "more than one claim identity"]);
      }
    }
    for (const [rows, reason] of cases) {
      expectMode(yield* accept({ [STATUSES]: [page(rows)] }), "cloud", reason);
    }
  });

  it("waits on a live claim and takes the later terminal", function* () {
    const claimed = page([record("claim")]);
    const passed = yield* accept({
      [STATUSES]: [claimed, claimed, page([record("success", 8), record("claim")])],
      ...live,
    });
    expectMode(passed, "private-success", "private run 8 passed");
    expect(passed.slept).toBe(240);
    expect(passed.requests).toEqual([
      ...["rate_limit", STATUSES, "rate_limit", HEARTBEATS],
      ...["rate_limit", STATUSES, "rate_limit", HEARTBEATS],
      ...["rate_limit", STATUSES],
    ]);
    const released = yield* accept({
      [STATUSES]: [claimed, page([record("release", 8), record("claim")])],
      ...live,
    });
    expectMode(released, "cloud", "private run 8 did not succeed");
    expect(released.slept).toBe(120);
  });

  it("runs cloud when the heartbeat cannot keep the claim alive", function* () {
    const claimed = { [STATUSES]: [page([record("claim")])] };
    const other = JSON.stringify({ v: 1, e: "0".repeat(16) });
    const cases: [Response, string][] = [
      [page([heartbeat(181)]), "181s old"],
      [page([heartbeat(-5)]), "in GitHub's future"],
      [page([heartbeat(30, { description: other })]), "epoch changed"],
      [page([heartbeat(10, { description: other }), heartbeat(30)]), "epoch changed"],
      [page([heartbeat(30, { context: "xmd-assist/v1/alive/2027010205" })]), "no valid"],
      [page([heartbeat(30, { creator: { id: 1 } })]), "no valid"],
      [page([heartbeat(30, { state: "pending" })]), "no valid"],
      [page([heartbeat(30, { target_url: RUN_URL })]), "no valid"],
      [page([heartbeat(30, { description: '{"v":1,"e":"fedcba9876543210","x":1}' })]), "no valid"],
      [page([]), "no valid"],
      [{ status: 404, body: { message: "Not Found" } }, "answered"],
    ];
    for (const [beats, reason] of cases) {
      const outcome = yield* accept({ ...claimed, [HEARTBEATS]: [beats] });
      expectMode(outcome, "cloud", reason);
      expect(outcome.slept).toBe(0);
    }
    const edge = yield* accept({
      [STATUSES]: [page([record("claim")]), page([record("release"), record("claim")])],
      [HEARTBEATS]: [page([heartbeat(180)])],
    });
    expectMode(edge, "cloud", "the broker released");
    expect(edge.slept).toBe(120);
  });

  it("runs cloud when GitHub's response clock moves backwards", function* () {
    const outcome = yield* accept({
      [STATUSES]: [{ ...page([record("claim")]), date_at: START - 1 }],
      ...live,
    });
    expectMode(outcome, "cloud", "moved backwards");
  });

  it("stops waiting 55 minutes after the first server response", function* () {
    const outcome = yield* accept({ [STATUSES]: [page([record("claim")])], ...live });
    expectMode(outcome, "cloud", "stayed pending for 55 minutes");
    expect(outcome.slept).toBe(55 * 60);
  });

  it("stops waiting at 55 minutes even when the server clock stalls", function* () {
    const at = START - 10;
    const hour = new Date(at * 1000).toISOString().slice(0, 13).replace(/[-T]/g, "");
    const created = new Date(at * 1000).toISOString().replace(".000", "");
    const frozen = (response: Response) => ({ ...response, date_at: START });
    const outcome = yield* accept({
      rate_limit: [frozen(quota(4990))],
      [STATUSES]: [frozen(page([record("claim")]))],
      [HEARTBEATS]: [
        frozen(
          page([
            {
              context: `xmd-assist/v1/alive/${hour}`,
              creator: { id: OWNER },
              state: "success",
              description: JSON.stringify({ v: 1, e: EPOCH }),
              target_url: `https://github.com/${REPO}`,
              created_at: created,
            },
          ]),
        ),
      ],
    });
    expectMode(outcome, "cloud", "stayed pending for 55 minutes");
    expect(outcome.slept).toBe(55 * 60);
  });

  it("checks the core reserve before every paid read and never spends it", function* () {
    const empty = { [STATUSES]: [page([])] };
    const refused: [Response, string][] = [
      [quota(2500), "2500/5000 is at or below the reserve"],
      [quota(400, 600), "400/600 is at or below the reserve"],
      [quota("4990"), "no usable core quota"],
      [{ body: { resources: {} } }, "unreadable evidence"],
      [{ status: 403, headers: { "Retry-After": "60" }, body: {} }, "retry after 60"],
      [{ status: 429, body: {} }, "answered"],
      [{ raw: "not json" }, "unreadable evidence"],
    ];
    for (const [limit, reason] of refused) {
      const outcome = yield* accept({ ...empty, rate_limit: [limit] });
      expectMode(outcome, "cloud", reason);
      expect(outcome.requests).toEqual(["rate_limit"]);
    }
    const permitted = yield* accept({ ...empty, rate_limit: [quota(401, 600)] });
    expectMode(permitted, "cloud", "no owner claim");
    for (const status of [403, 429]) {
      const limited = yield* accept({ [STATUSES]: [{ status, body: {} }] });
      expectMode(limited, "cloud", "answered");
    }
  });

  it("lets a low-quota response decide only what it already proved", function* () {
    const low = { "X-Ratelimit-Remaining": "2500" };
    const next = `<https://api.github.com/repositories/1175970750/commits/${SHA}/statuses?per_page=100&page=2>; rel="next"`;
    const paged = yield* accept({ [STATUSES]: [page([], { ...low, Link: next })] });
    expectMode(paged, "cloud", "no API reserve");
    expect(paged.requests).toEqual(["rate_limit", STATUSES]);
    const decided = yield* accept({
      [STATUSES]: [page([record("success", 7), record("claim")], low)],
    });
    expectMode(decided, "private-success", "passed");
    const waiting = yield* accept({ [STATUSES]: [page([record("claim")], low)], ...live });
    expectMode(waiting, "cloud", "no API reserve");
    expect(waiting.requests).toEqual(["rate_limit", STATUSES]);
    const unlabeled = yield* accept({
      [STATUSES]: [page([record("claim")], { "X-Ratelimit-Remaining": null })],
      ...live,
    });
    expectMode(unlabeled, "cloud", "no API reserve");
  });

  it("follows at most three status pages and refuses an incomplete view", function* () {
    const link = (number: number) =>
      `<https://api.github.com/repositories/1175970750/commits/${SHA}/statuses?per_page=100&page=${number}>; rel="next"`;
    const second = `repositories/1175970750/commits/${SHA}/statuses?per_page=100&page=2`;
    const third = `repositories/1175970750/commits/${SHA}/statuses?per_page=100&page=3`;
    const found = yield* accept({
      [STATUSES]: [page([record("claim")], { Link: link(2) })],
      [second]: [page([record("success", 7)])],
    });
    expectMode(found, "private-success", "passed");
    expect(found.requests).toEqual(["rate_limit", STATUSES, "rate_limit", second]);
    const exhausted = yield* accept({
      [STATUSES]: [page([], { Link: link(2) })],
      [second]: [page([], { Link: link(3) })],
      [third]: [page([record("success", 7), record("claim")], { Link: link(4) })],
    });
    expectMode(exhausted, "cloud", "more than 3 pages");
    const elsewhere = yield* accept({
      [STATUSES]: [
        page([], { Link: '<https://api.github.com/repos/x/y/issues?page=2>; rel="next"' }),
      ],
    });
    expectMode(elsewhere, "cloud", "unexpected status page link");
    const failed = yield* accept({
      [STATUSES]: [page([record("claim")], { Link: link(2) })],
      [second]: [{ status: 502, body: {} }],
    });
    expectMode(failed, "cloud", "answered");
  });

  it("runs cloud when a read outlasts its timeout", function* () {
    const outcome = yield* accept({ [STATUSES]: [{ ...page([]), stall: 16 }] });
    expectMode(outcome, "cloud", "longer than 15s");
  });

  it("runs cloud on an unreadable status history", function* () {
    for (const response of [{ body: { message: "x" } }, { raw: "[" }, { body: ["row"] }]) {
      expectMode(yield* accept({ [STATUSES]: [response] }), "cloud", "");
    }
  });
});
