import { Stdio } from "@effectionx/process";
import { useProtectedInputObserver } from "../../../../packages/core/tests/support/protected-input.ts";
import {
  protectedInputPlugin,
  protectedInputChild,
} from "../../../../packages/cli/tests/support/protected-input.ts";
/**
 * Tier WFS — what a suspended run leaves, and what a resume finds.
 *
 * `runWorkflow()` takes its document machinery as a parameter, so the executor
 * here is the same observation point the shared CLI fills — no subprocess is
 * needed to hold the executor lock, tear an execution down or report an exit
 * code, and every barrier is a value rather than a wait.
 *
 * The suspension itself is real. The document body calls `suspendFor()`, which
 * publishes its request and then does not return; the settlement that follows
 * is the production path, including the halt that tears the execution down.
 *
 * `<Workflow.Answer>` runs through the same module the CLI dispatches to, so
 * what is observed of a delivery is what a caller sees: one stdout line, no
 * status line, and a run whose lifecycle the delivery did not touch.
 *
 * Tier CKX below drives the same executor with the wait a *document* reaches:
 * an ordinary `<Elicit>`, resolved to the workflow host's registration and
 * answered by the suspending provider. It runs a real `start` — the definition
 * is established through the command's own module and the attachment is
 * `withWorkflowWorkspace` itself — so nothing it depends on is installed by
 * this suite. Only the agent is a stand-in, in the slot the real agent profile
 * fills, because what is under test is that a turn is retained once rather than
 * what an agent says.
 *
 * One case below is a process after all, and says why: which provider answers
 * `<Elicit>` is decided by the assembly the entrypoint builds around the
 * document, and no in-process caller — this suite's included — builds that
 * assembly. It is the only observation here that a value cannot stand in for.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { workflow } from "../support/plugin.ts";
import { runCli } from "@executablemd/test-support/launch";
import { call, ensure, Err, Ok, resource, scoped } from "effection";
import type { Operation, Result } from "effection";
import { exists, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { mkdtemp, readFile } from "node:fs/promises";
import { until } from "effection";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { collect, execute, inlineSource, registerComponents } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { durableCall } from "@executablemd/durable-streams";
import { useWorkflowInputDelivery, useWorkflowLifecycle, useWorkflowRunHost } from "../../deno.ts";
import type { WorkflowExecutionTransitions } from "../../deno.ts";
import { SUSPENSION_REQUEST, suspendFor, WorkflowLifecycle } from "../../mod.ts";
import { GitQuery } from "@executablemd/git/api";
import type { WorkflowRunDatabase } from "../../mod.ts";
import { workflowRunPath } from "../../deno.ts";
import { withWorkflowWorkspace, WORKSPACE_FILE } from "../../deno.ts";
import { Agent, sessionOf } from "@executablemd/agent/api";
import { installAgentComponents } from "@executablemd/agent/host";
import type { Json as CoreJson } from "@executablemd/core";
import type { AgentPromptEvent, PromptOptions, Session } from "@executablemd/agent/api";
import type { Stream } from "effection";
import { createHash } from "node:crypto";
import { establishDefinition } from "../../src/host/workflow-definition.ts";
import { runWorkflow } from "../../src/host/workflow.ts";
import type {
  WorkflowExecution,
  WorkflowHost,
  WorkflowManagementRequest,
  WorkflowOutcome,
  WorkflowRequest,
  WorkflowStart,
} from "../../src/host/workflow.ts";
import { runWorkflowManagement } from "../../src/host/workflow-management.ts";
import type { WorkflowReport } from "../../src/host/workflow-management.ts";
import { retainedSource } from "../support/storage.ts";

const OWNER = "packages/cli/tests/workflow-suspension.test.ts";

const SCHEMA = { type: "object", properties: { approved: { type: "boolean" } } };

const REQUEST: WorkflowRequest = {
  action: "start",
  target: "workflow.md",
  id: undefined,
  secretDetection: false,
};

function* git(repository: string, args: string[]): Operation<string> {
  const result = yield* exec("git", { arguments: args, cwd: repository }).expect();
  if (result.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function useRunStore(): Operation<string> {
  return resource<string>(function* (provide) {
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd-wfs-")));
    yield* ensure(function* () {
      yield* rm(root, { recursive: true, force: true });
    });
    yield* provide(root);
  });
}

/**
 * A host whose attachment is a real scoped resource.
 *
 * "No attachment remains" is only observable if something was actually
 * attached, so this opens and closes for real and records both. A no-op wrapper
 * could not tell a released attachment from one still holding the execution.
 */
function host(root: string, events: string[] = []): WorkflowHost {
  return {
    useRunHost(): Operation<WorkflowExecutionTransitions> {
      return useWorkflowRunHost({ root });
    },
    useLifecycle(): Operation<void> {
      return useWorkflowLifecycle({ root });
    },
    useDelivery(): Operation<void> {
      return useWorkflowInputDelivery({ root });
    },
    attach<T>(_database: WorkflowRunDatabase, operation: Operation<T>): Operation<T> {
      return scoped(function* () {
        events.push("attached");
        yield* ensure(function* () {
          events.push("released");
        });
        return yield* operation;
      });
    },
  };
}

interface Fixture {
  readonly repository: string;
  readonly objectId: string;
  readonly contents: string;
}

function useFixture(): Operation<Fixture> {
  return resource<Fixture>(function* (provide) {
    const repository = yield* until(mkdtemp(join(tmpdir(), "xmd-wfs-repo-")));
    yield* ensure(function* () {
      yield* rm(repository, { recursive: true, force: true });
    });
    yield* git(repository, ["init", "--quiet"]);
    yield* git(repository, ["config", "user.email", "wfs@example.test"]);
    yield* git(repository, ["config", "user.name", "WFS"]);
    yield* writeTextFile(join(repository, "workflow.md"), "recorded\n");
    yield* git(repository, ["add", "workflow.md"]);
    // The fixture is not the developer's repository: whatever signing their own
    // configuration asks for is not this commit's business.
    yield* git(repository, ["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "definition"]);
    const objectId = (yield* git(repository, ["rev-parse", "HEAD:workflow.md"])).trim();
    yield* provide({ repository, objectId, contents: "recorded\n" });
  });
}

function useGit(fixture: Fixture): Operation<void> {
  return GitQuery.around(
    {
      // deno-lint-ignore require-yield
      *root(): Operation<string> {
        return fixture.repository;
      },
      // deno-lint-ignore require-yield
      *resolve(): Operation<string> {
        return fixture.objectId;
      },
      // deno-lint-ignore require-yield
      *read(): Operation<string> {
        return fixture.contents;
      },
      // deno-lint-ignore require-yield
      *format(): Operation<"sha1" | "sha256"> {
        return "sha1";
      },
    },
    { at: "min" },
  );
}

/** Everything a second connection can see of one run. */
interface Retained {
  readonly status: string;
  readonly executions: { status: string | undefined; reasonEventId: string | undefined }[];
  readonly requests: string[];
  readonly requestEventId: string | undefined;
  readonly priorEffects: number;
  readonly rootCloses: number;
}

/** Every journal record, as stored. */
function readRecords(path: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return database
      .prepare("SELECT record FROM journal_events ORDER BY sequence")
      .all()
      .map((row) => String(row["record"]));
  } finally {
    database.close();
  }
}

/**
 * Rewrite every retained record through `edit`.
 *
 * A continuation admitted under a previous release cannot be produced by
 * running this one, so the retained history is edited into the shape that
 * release left behind. Nothing else about the run changes — the same source,
 * roots and selection — so the identity is the only thing a resume can
 * disagree about.
 */
function rewriteRecords(path: string, edit: (record: string) => string): void {
  const database = new DatabaseSync(path);
  try {
    const rows = database
      .prepare("SELECT event_id AS id, record FROM journal_events")
      .all()
      .map((row) => ({ id: String(row["id"]), record: String(row["record"]) }));
    const update = database.prepare("UPDATE journal_events SET record = ? WHERE event_id = ?");
    for (const row of rows) {
      const edited = edit(row.record);
      if (edited !== row.record) {
        update.run(edited, row.id);
      }
    }
  } finally {
    database.close();
  }
}

function retained(path: string): Retained {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const status = String(
      database.prepare("SELECT status FROM workflow_run WHERE id = 1").get()?.["status"],
    );
    const executions = database
      .prepare(
        "SELECT stop_status AS status, stop_reason_event_id AS reason FROM document_executions " +
          "ORDER BY sequence",
      )
      .all()
      .map((row) => ({
        status: row["status"] === null ? undefined : String(row["status"]),
        reasonEventId: row["reason"] === null ? undefined : String(row["reason"]),
      }));

    const requests: string[] = [];
    let requestEventId: string | undefined;
    let priorEffects = 0;
    let rootCloses = 0;
    for (const row of database
      .prepare("SELECT event_id AS id, record FROM journal_events ORDER BY sequence")
      .all()) {
      const parsed = JSON.parse(String(row["record"]));
      if (parsed?.type === "close" && parsed?.coroutineId === "root") {
        rootCloses += 1;
      }
      if (parsed?.type !== "yield") {
        continue;
      }
      if (parsed.description?.type === SUSPENSION_REQUEST) {
        requests.push(String(parsed.description.name));
        requestEventId = String(row["id"]);
      }
      if (parsed.description?.type === "call" && parsed.description?.name === "prior") {
        priorEffects += 1;
      }
    }
    return { status, executions, requests, requestEventId, priorEffects, rootCloses };
  } finally {
    database.close();
  }
}

/**
 * A run with its definition recorded and nothing executed yet.
 *
 * Created through the same transitions production uses, so what the executions
 * below resume is an ordinary retained run rather than a fixture shape.
 */
function* createRun(root: string, fixture: Fixture): Operation<string> {
  const retained = yield* retainedSource("workflow.md", fixture.contents);

  return yield* scoped(function* () {
    const transitions = yield* useWorkflowRunHost({
      root,
    });
    const runId = crypto.randomUUID();
    const acquired = yield* WorkflowLifecycle.operations.acquireExecutor(runId);
    if (!acquired.ok) {
      throw acquired.error;
    }
    if (acquired.value.kind !== "acquired") {
      throw new Error(`${runId} already has a live workflow executor`);
    }
    const begun = yield* transitions.begin(acquired.value.lock, {
      runId,
      action: "start",
      creation: {
        definition: retained.definition,
        sourceSnapshot: retained.sourceSnapshot,
        props: {},
        retrieval: { kind: "local-checkout", checkout: fixture.repository },
      },
    });
    if (!begun.ok) {
      throw begun.error;
    }
    const settled = yield* transitions.settle(acquired.value.lock, {
      executionId: begun.value.execution.executionId,
      status: "interrupted",
      reason: { kind: "host", code: "executor-interrupted" },
    });
    if (!settled.ok) {
      throw settled.error;
    }
    return runId;
  });
}

/**
 * One durable effect, then one durable wait — as a real document.
 *
 * Run through `execution.around`, which is where the Workspace attachment and
 * the suspension controller are installed, and through `executeInstalled` with
 * the run's own installations. Anything less would call `suspendFor()` outside
 * the contexts it depends on and prove nothing about a suspended run.
 */
function useWaitingDocument(performed: string[]): Operation<void> {
  return registerComponents([
    {
      name: "Wait",
      origin: "tier-wfs",
      props: { type: "object", properties: {}, additionalProperties: false },
      *fn() {
        yield* durableCall("prior", function* () {
          performed.push("performed-prior-effect");
          return "done";
        });
        performed.push("reached-the-wait");
        yield* suspendFor({ request: { kind: "approval" }, responseSchema: SCHEMA });
        performed.push("continued-past-the-wait");
        return "";
      },
    },
  ]);
}

/**
 * What one management invocation wrote, on each stream separately.
 *
 * The distinction is the point: a delivery reports itself on standard output
 * and publishes no `workflow status:` line at all, and a test reading only exit
 * codes cannot tell that from a status published beside a zero.
 */
interface Written {
  readonly out: string[];
  readonly err: string[];
}

/** What a request that was refused, or a run that failed, says about itself. */
function refusal(outcome: Result<unknown>): string {
  return outcome.ok ? "" : outcome.error.message;
}

function manage(
  request: WorkflowManagementRequest,
  workflowHost: WorkflowHost,
): Operation<{ outcome: Result<WorkflowReport>; text: string; written: Written }> {
  return scoped(function* () {
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    yield* ensure(() => {
      console.log = log;
      console.error = error;
    });
    console.log = (...parts: unknown[]) => {
      out.push(parts.map((part) => String(part)).join(" "));
    };
    console.error = (...parts: unknown[]) => {
      err.push(parts.map((part) => String(part)).join(" "));
    };
    const outcome = yield* runWorkflowManagement(request, workflowHost);
    return { outcome, text: outcome.ok ? outcome.value.text : "", written: { out, err } };
  });
}

/** The retained answers this run holds, read the way something outside XMD would. */
function answers(path: string): { suspensionId: string; state: string; answer: string }[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return database
      .prepare("SELECT suspension_id, state, answer FROM workflow_suspension_answers")
      .all()
      .map((row) => ({
        suspensionId: String(row["suspension_id"]),
        state: String(row["state"]),
        answer: String(row["answer"]),
      }));
  } finally {
    database.close();
  }
}

/**
 * The same waiting document, recording what the wait handed back.
 *
 * The value is what proves delivery reached the document rather than merely
 * reaching its journal: an answered wait returns, and the step after it runs
 * with the value in hand.
 */
function useAnsweredDocument(performed: string[]): Operation<void> {
  return registerComponents([
    {
      name: "Wait",
      origin: "tier-wfs",
      props: { type: "object", properties: {}, additionalProperties: false },
      *fn() {
        yield* durableCall("prior", function* () {
          performed.push("performed-prior-effect");
          return "done";
        });
        performed.push("reached-the-wait");
        const answer = yield* suspendFor({
          request: { kind: "approval" },
          responseSchema: SCHEMA,
        });
        performed.push(`continued-with-${JSON.stringify(answer)}`);
        return "";
      },
    },
  ]);
}

function body(): (execution: WorkflowExecution) => Operation<Result<void>> {
  return function* (execution): Operation<Result<void>> {
    return yield* execution.around(
      call(function* (): Operation<Result<void>> {
        try {
          yield* collect(
            yield* executeInstalled(
              { ...inlineSource("<Wait />\n"), stream: execution.stream },
              execution.installations,
            ),
          );
          return Ok(undefined);
        } catch (error) {
          return Err(error instanceof Error ? error : new Error(String(error)));
        }
      }),
    );
  };
}

describe("Tier WFS — a suspended run and its no-input resumes", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("WFS1: suspends, releases the lock, and resumes into the same wait", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useFixture();
    yield* useGit(fixture);

    const runId = yield* createRun(root, fixture);
    const performed: string[] = [];
    const attachments: string[] = [];
    yield* useWaitingDocument(performed);

    const first = yield* runWorkflow(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      host(root, attachments),
      body(),
    );

    const path = workflowRunPath(root, runId);

    // Suspension is its own outcome, and it is the exit code a caller reads.
    expect(first).toMatchObject({ ok: true, value: { status: "suspended" } });

    const afterFirst = retained(path);
    expect(afterFirst.status).toBe("suspended");

    // The run was created and left resumable before this suite ran, so its
    // own execution is the first row; every row after it belongs to an
    // invocation here.
    const firstSuspended = afterFirst.executions.filter(
      (execution) => execution.status === "suspended",
    );
    expect(firstSuspended).toHaveLength(1);

    // The stop reason names the retained request event rather than repeating
    // anything the request said.
    expect(firstSuspended[0]?.reasonEventId).toBe(afterFirst.requestEventId);

    // No Close: the halt left the root open, which is what makes the run
    // resumable at all.
    expect(afterFirst.rootCloses).toBe(0);
    expect(afterFirst.requests).toHaveLength(1);

    // The document performed its effect, reached the wait and stopped there.
    expect(performed).toEqual(["performed-prior-effect", "reached-the-wait"]);

    // The lock is free. Acquisition refuses outright while an executor holds
    // it, so acquiring at all is the proof it was released.
    yield* scoped(function* () {
      yield* useWorkflowLifecycle({ root });
      const acquired = yield* WorkflowLifecycle.operations.acquireExecutor(runId);
      expect(acquired.ok).toBe(true);
      expect(acquired.ok && acquired.value.kind).toBe("acquired");
    });

    // Two no-input resumes, each reaching the same wait.
    for (const attempt of [1, 2]) {
      const resumed = yield* runWorkflow(
        { ...REQUEST, action: "resume", target: runId },
        undefined,
        host(root, attachments),
        body(),
      );
      expect(resumed).toMatchObject({ ok: true, value: { status: "suspended" } });

      const after = retained(path);
      expect(after.status).toBe("suspended");

      // One prior effect and one request across every execution: a resume
      // restores them rather than performing or publishing them again.
      expect(after.requests).toHaveLength(1);
      expect(after.requests[0]).toBe(afterFirst.requests[0]);
      expect(after.rootCloses).toBe(0);

      // One more execution record per attempt, every one settled `suspended`,
      // each naming the one retained request.
      const suspended = after.executions.filter((execution) => execution.status === "suspended");
      expect(suspended).toHaveLength(attempt + 1);
      expect(suspended.every((execution) => execution.reasonEventId === after.requestEventId)).toBe(
        true,
      );
    }

    // Every attachment this run opened was released before its settlement: an
    // attached/released pair per execution, and nothing left open.
    expect(attachments).toEqual([
      "attached",
      "released",
      "attached",
      "released",
      "attached",
      "released",
    ]);

    // Three executions reached the wait and none continued past it, and the
    // prior effect was performed exactly once — the resumes restored it.
    expect(performed.filter((step) => step === "performed-prior-effect")).toHaveLength(1);
    expect(performed.filter((step) => step === "reached-the-wait")).toHaveLength(3);
    expect(performed).not.toContain("continued-past-the-wait");
  });

  it("WFS2: a run that never waits is unchanged by the suspension controller", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useFixture();
    yield* useGit(fixture);

    const runId = yield* createRun(root, fixture);
    const attachments: string[] = [];
    yield* registerComponents([
      {
        name: "Wait",
        origin: "tier-wfs",
        props: { type: "object", properties: {}, additionalProperties: false },
        *fn() {
          yield* durableCall("prior", function* () {
            return "done";
          });
          return "";
        },
      },
    ]);

    // The controller is installed for this execution exactly as it is for one
    // that waits. A document that never suspends must not notice.
    const completed = yield* runWorkflow(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      host(root, attachments),
      body(),
    );

    expect(completed).toMatchObject({ ok: true, value: { status: "completed" } });
    const path = workflowRunPath(root, runId);
    const after = retained(path);
    expect(after.status).toBe("completed");
    expect(after.requests).toHaveLength(0);
    expect(after.rootCloses).toBe(1);
    expect(attachments).toEqual(["attached", "released"]);

    // And replaying that completed run stays a replay: no second effect, no
    // request, and the same terminal outcome.
    const replayed = yield* runWorkflow(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      host(root, attachments),
      body(),
    );
    expect(replayed).toMatchObject({ ok: true, value: { status: "completed" } });
    const afterReplay = retained(path);
    expect(afterReplay.status).toBe("completed");
    expect(afterReplay.priorEffects).toBe(after.priorEffects);
    expect(afterReplay.requests).toHaveLength(0);
  });

  it("WFS4: a delivery retains a value, changes nothing else, and a resume spends it", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useFixture();
    yield* useGit(fixture);

    const runId = yield* createRun(root, fixture);
    const performed: string[] = [];
    yield* useAnsweredDocument(performed);

    expect(
      yield* runWorkflow(
        { ...REQUEST, action: "resume", target: runId },
        undefined,
        host(root),
        body(),
      ),
    ).toMatchObject({ ok: true, value: { status: "suspended" } });

    const path = workflowRunPath(root, runId);
    const suspended = retained(path);
    const suspensionId = suspended.requests[0] ?? "";
    expect(suspensionId).not.toBe("");

    const delivered = yield* manage(
      {
        action: "answer",
        runId,
        suspensionId,
        value: { approved: true },
        secretDetection: true,
      },
      host(root),
    );

    expect(delivered.outcome.ok).toBe(true);
    // The delivery, on standard output, and nothing else anywhere. A status
    // line here would say the run moved, and it did not.
    expect(delivered.text).toBe(`workflow answer: ${runId} (${suspensionId})`);
    expect(delivered.written.out).toEqual([]);
    expect(delivered.written.err).toEqual([]);

    // The run is exactly where the suspension left it: same status, same stop
    // reason, same executions, same history.
    const afterDelivery = retained(path);
    expect(afterDelivery).toEqual(suspended);
    expect(answers(path)).toEqual([
      { suspensionId, state: "pending", answer: JSON.stringify({ approved: true }) },
    ]);

    // Nothing executed, so the document is still where it stopped.
    expect(performed).toEqual(["performed-prior-effect", "reached-the-wait"]);

    // The resume is what spends it: the wait returns the delivered value, the
    // document continues past it, and the run completes.
    const resumed = yield* runWorkflow(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      host(root),
      body(),
    );

    expect(resumed).toMatchObject({ ok: true, value: { status: "completed" } });
    expect(performed).toEqual([
      "performed-prior-effect",
      "reached-the-wait",
      "reached-the-wait",
      `continued-with-${JSON.stringify({ approved: true })}`,
    ]);

    const afterResume = retained(path);
    expect(afterResume.status).toBe("completed");
    expect(afterResume.rootCloses).toBe(1);
    // One request across every execution, and the delivery is spent.
    expect(afterResume.requests).toHaveLength(1);
    expect(answers(path)[0]?.state).toBe("consumed");
  });

  it("WFS5: a delivery does not take the executor lock, and a wrong wait is refused", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useFixture();
    yield* useGit(fixture);

    const runId = yield* createRun(root, fixture);
    yield* useAnsweredDocument([]);

    yield* runWorkflow(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      host(root),
      body(),
    );

    const path = workflowRunPath(root, runId);
    const suspensionId = retained(path).requests[0] ?? "";
    expect(suspensionId).not.toBe("");

    // A wait this run is not at, refused without writing anything.
    const wrong = yield* manage(
      {
        action: "answer",
        runId,
        suspensionId: `${suspensionId}0`,
        value: {},
        secretDetection: true,
      },
      host(root),
    );
    expect(wrong.outcome.ok).toBe(false);
    expect(wrong.written.out).toEqual([]);
    expect(refusal(wrong.outcome)).toContain("is not waiting at");
    expect(answers(path)).toEqual([]);

    // And the real wait, answered while a live workflow executor holds the
    // lock. Delivery never asks for it, so holding it changes nothing.
    const delivered = yield* scoped(function* () {
      yield* useWorkflowLifecycle({ root });
      const acquired = yield* WorkflowLifecycle.operations.acquireExecutor(runId);
      expect(acquired.ok && acquired.value.kind).toBe("acquired");
      return yield* manage(
        {
          action: "answer",
          runId,
          suspensionId,
          value: { approved: false },
          secretDetection: true,
        },
        host(root),
      );
    });

    expect(delivered.outcome.ok).toBe(true);
    expect(answers(path)[0]?.state).toBe("pending");
  });

  it("WFS3: an ordinary execution outside a workflow run is unaffected", function* () {
    const stream = yield* useJournalStream("<eval>");
    // No workflow host, no run, no controller: `suspendFor()` has no run to
    // derive an identity from, so it refuses rather than reaching for one.
    yield* registerComponents([
      {
        name: "Wait",
        origin: "tier-wfs",
        props: { type: "object", properties: {}, additionalProperties: false },
        *fn() {
          yield* suspendFor({ request: { kind: "approval" }, responseSchema: SCHEMA });
          return "";
        },
      },
    ]);

    let thrown: unknown;
    try {
      yield* collect(yield* execute({ ...inlineSource("<Wait />\n"), stream }));
    } catch (error) {
      thrown = error;
    }

    expect(String(thrown)).toContain("workflow run");

    // Nothing was published: an ordinary run's journal is untouched by a
    // suspension it could not have.
    const events = yield* stream.readAll();
    expect(
      events.filter(
        (event) => event.type === "yield" && event.description.type === SUSPENSION_REQUEST,
      ),
    ).toHaveLength(0);
  });
});

/**
 * The checkpoint document, and the three effects that must survive a resume.
 *
 * One real `<Prompt>` turn, one real generated-XMD observation and one real
 * file mutation, all before the question. Each is an ordinary durable effect
 * with its own journal entry, which is what makes "the resume repeated none of
 * them" an assertion about the journal rather than about a counter this suite kept.
 */
const CHECKPOINT_SCHEMA = `{"type":"object","properties":{"proceed":{"type":"boolean"}},"required":["proceed"]}`;

const CHECKPOINT = `<File path="notes.md">
the change is ready
</File>

<Evaluate text={"<File path=\\"notes.md\\" />"} allow={["read"]} as="observed" />

<Agent name="codex">
  <Prompt as="verdict" throwOnError>
    Is it ready?
  </Prompt>
</Agent>

<Elicit schema={${CHECKPOINT_SCHEMA}} as="decision">
Proceed with the change?
</Elicit>

decision: {decision.proceed}
`;

/**
 * What each of the three effects is called in the journal.
 *
 * Two of the names are module-private to the package that writes them, so they
 * are stated here with their source. They are not taken on trust: CK3/CK4
 * asserts all three appear among the effect types the run actually journaled,
 * so a renamed effect fails the case rather than silently counting zero.
 */
const PROMPT_EFFECT = "agent_prompt"; // packages/agent/src/journal.ts
const EVALUATION_EFFECT = "generated_xmd"; // packages/core/src/generated-xmd.ts
const FILE_EFFECT = WORKSPACE_FILE;

/**
 * What core's own declaration offers the paired `<Dir>` as.
 *
 * Spelled here rather than imported, because a case about what a retained
 * admission holds has to name the string the journal holds: reading it from the
 * component the resume also reads would agree with itself after a rename.
 */
const DIR_ENSURE = "https://executable.md/components/dir/ensure";

/** Every prompt this run's agent was actually asked. */
interface AgentCalls {
  readonly prompts: string[];
}

/**
 * A root Agent provider that answers without a process.
 *
 * Test-only, and the smallest thing that makes `<Prompt>` a real durable turn:
 * what is under test is that the turn is retained once, not what an agent says.
 */
function* useStubAgent(calls: AgentCalls): Operation<void> {
  // Installed on the caller's scope, not a nested one: a `scoped()` here would
  // close before the document runs and take the registration with it.
  yield* installAgentComponents();
  yield* Agent.around(
    {
      // deno-lint-ignore require-yield
      *agent([name]) {
        return name ?? "codex";
      },
      // deno-lint-ignore require-yield
      *session([name]) {
        return { sessionKey: `s:${name ?? "default"}`, cwd: "/" };
      },
      // deno-lint-ignore require-yield
      *prompt([content, options]): Operation<Stream<AgentPromptEvent, string>> {
        calls.prompts.push(content);
        const session: Session = sessionOf(options?.session) ?? { sessionKey: "s", cwd: "/" };
        const events: AgentPromptEvent[] = [
          { type: "started", agent: options?.agent ?? "codex", session },
          { type: "text_delta", text: "ready" },
          { type: "terminal", status: "completed" },
        ];
        return {
          *[Symbol.iterator]() {
            let index = 0;
            return {
              // deno-lint-ignore require-yield
              *next() {
                if (index < events.length) {
                  return { done: false, value: events[index++]! };
                }
                return { done: true, value: "ready" };
              },
            };
          },
        };
      },
    },
    { at: "min" },
  );
}

/**
 * The production host, with a stub agent in the slot the real profile fills.
 *
 * `attach` is `withWorkflowWorkspace` itself, so the elicitation pair these
 * cases depend on is installed by the code that installs it in production
 * rather than by this suite.
 */
function productionHost(root: string, calls: AgentCalls, events: string[] = []): WorkflowHost {
  return {
    useRunHost(): Operation<WorkflowExecutionTransitions> {
      return useWorkflowRunHost({ root });
    },
    useLifecycle(): Operation<void> {
      return useWorkflowLifecycle({ root });
    },
    useDelivery(): Operation<void> {
      return useWorkflowInputDelivery({ root });
    },
    attach<T>(database: WorkflowRunDatabase, operation: Operation<T>): Operation<T> {
      return scoped(function* () {
        events.push("attached");
        yield* ensure(function* () {
          events.push("released");
        });
        return yield* withWorkflowWorkspace(database, operation, {
          agent: () => useStubAgent(calls),
        });
      });
    },
  };
}

/**
 * A committed definition whose root document is `source`, beside any bundled
 * Markdown components the root declares — every file from the same commit.
 */
function useCheckpointFixture(
  source: string,
  components: Record<string, string> = {},
): Operation<Fixture> {
  return resource<Fixture>(function* (provide) {
    const repository = yield* until(mkdtemp(join(tmpdir(), "xmd-ckx-repo-")));
    yield* ensure(function* () {
      yield* rm(repository, { recursive: true, force: true });
    });
    yield* git(repository, ["init", "--quiet"]);
    yield* git(repository, ["config", "user.email", "ckx@example.test"]);
    yield* git(repository, ["config", "user.name", "CKX"]);
    yield* writeTextFile(join(repository, "workflow.md"), source);
    yield* git(repository, ["add", "workflow.md"]);
    for (const [name, content] of Object.entries(components)) {
      yield* writeTextFile(join(repository, `${name}.md`), content);
      yield* git(repository, ["add", `${name}.md`]);
    }
    yield* git(repository, ["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "definition"]);
    const objectId = (yield* git(repository, ["rev-parse", "HEAD:workflow.md"])).trim();
    yield* provide({ repository, objectId, contents: source });
  });
}

/**
 * The Git capability answered from the fixture repository itself.
 *
 * A bundled definition reads more than one object — the root and each declared
 * component, each pinned by its own blob id — so the single-object `useGit`
 * stub cannot answer for it. Every question shells to the fixture repository,
 * which is what the production capability does from the run's own directory.
 */
function useRepositoryGit(repository: string): Operation<void> {
  return GitQuery.around(
    {
      // deno-lint-ignore require-yield
      *root(): Operation<string> {
        return repository;
      },
      *resolve([revision]): Operation<string> {
        return (yield* git(repository, [
          "rev-parse",
          "--verify",
          "--end-of-options",
          revision,
        ])).trim();
      },
      *read([commit, path]): Operation<string> {
        return yield* git(repository, ["cat-file", "blob", `${commit}:${path}`]);
      },
      // deno-lint-ignore require-yield
      *format(): Operation<"sha1" | "sha256"> {
        return "sha1";
      },
    },
    { at: "min" },
  );
}

/** What `<Workflow.Start>` establishes, through the command's own module. */
function* startFor(fixture: Fixture): Operation<WorkflowStart> {
  const established = yield* establishDefinition(join(fixture.repository, "workflow.md"));
  if (!established.ok) {
    throw established.error;
  }
  return { established: established.value, props: {}, propsSchema: {} };
}

/** The document this run pinned, executed as its root. */
function pinnedBody(rendered: string[]): (execution: WorkflowExecution) => Operation<Result<void>> {
  return function* (execution): Operation<Result<void>> {
    return yield* execution.around(
      call(function* (): Operation<Result<void>> {
        try {
          rendered.push(
            String(
              yield* collect(
                yield* executeInstalled(
                  { ...execution.root, stream: execution.stream, props: execution.props },
                  execution.installations,
                ),
              ),
            ),
          );
          return Ok(undefined);
        } catch (error) {
          return Err(error instanceof Error ? error : new Error(String(error)));
        }
      }),
    );
  };
}

/** One `runWorkflow` invocation, with what it reported on each stream. */
function invoke(
  request: WorkflowRequest,
  start: WorkflowStart | undefined,
  workflowHost: WorkflowHost,
  execute: (execution: WorkflowExecution) => Operation<Result<void>>,
): Operation<{ outcome: Result<WorkflowOutcome>; written: Written }> {
  return scoped(function* () {
    const out: string[] = [];
    const err: string[] = [];
    const log = console.log;
    const error = console.error;
    yield* ensure(() => {
      console.log = log;
      console.error = error;
    });
    console.log = (...parts: unknown[]) => out.push(parts.map((part) => String(part)).join(" "));
    console.error = (...parts: unknown[]) => err.push(parts.map((part) => String(part)).join(" "));
    const outcome = yield* runWorkflow(request, start, workflowHost, execute);
    return { outcome, written: { out, err } };
  });
}

/**
 * Every byte of this run's storage, main database and sidecars alike.
 *
 * A refusal is specified to leave the database byte-identical, so this compares
 * bytes rather than the rows a query would select — a write a query does not
 * look at is exactly what a refusal must not make.
 */
function* storageDigest(path: string): Operation<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const file = `${path}${suffix}`;
    digests[suffix === "" ? "db" : suffix] = (yield* exists(file))
      ? createHash("sha256")
          .update(yield* until(readFile(file)))
          .digest("hex")
      : "absent";
  }
  return digests;
}

/**
 * The three effects, counted.
 *
 * `workspace_file` is two, and deliberately: the mutation writes one file and
 * the admitted observation reads one, and both are ordinary Workspace file
 * effects. Pinning the shape rather than asserting "one each" is what makes a
 * repeat visible — a resume that re-ran the read would make it three.
 */
function counts(path: string): Record<string, number> {
  return {
    [PROMPT_EFFECT]: journalled(path, PROMPT_EFFECT),
    [EVALUATION_EFFECT]: journalled(path, EVALUATION_EFFECT),
    [FILE_EFFECT]: journalled(path, FILE_EFFECT),
  };
}

/** Every durable yield of one description type this run retained. */
function journalled(path: string, type: string): number {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    let count = 0;
    for (const row of database
      .prepare("SELECT record FROM journal_events ORDER BY sequence")
      .all()) {
      const parsed = JSON.parse(String(row["record"]));
      if (parsed?.type === "yield" && parsed.description?.type === type) {
        count += 1;
      }
    }
    return count;
  } finally {
    database.close();
  }
}

/** The Workspace roots this run has published, and the one it stands on. */
function workspaceRootState(path: string): { retained: number; current: string } {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const retained = Number(
      database.prepare("SELECT COUNT(*) AS count FROM workspace_roots").get()?.["count"],
    );
    const current = String(
      database
        .prepare("SELECT current_root_id FROM workspace_state WHERE singleton_id = 1")
        .get()?.["current_root_id"],
    );
    return { retained, current };
  } finally {
    database.close();
  }
}

/** Every durable yield this run retained, in journal order, as type and name. */
function orderedEffects(path: string): { type: string; name: string }[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const effects: { type: string; name: string }[] = [];
    for (const row of database
      .prepare("SELECT record FROM journal_events ORDER BY sequence")
      .all()) {
      const parsed = JSON.parse(String(row["record"]));
      if (parsed?.type === "yield") {
        effects.push({
          type: String(parsed.description?.type),
          name: String(parsed.description?.name),
        });
      }
    }
    return effects;
  } finally {
    database.close();
  }
}

/** Every distinct effect type this run journaled, for naming what it performed. */
function effectTypes(path: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const seen = new Set<string>();
    for (const row of database
      .prepare("SELECT record FROM journal_events ORDER BY sequence")
      .all()) {
      const parsed = JSON.parse(String(row["record"]));
      if (parsed?.type === "yield") {
        seen.add(String(parsed.description?.type));
      }
    }
    return [...seen].sort();
  } finally {
    database.close();
  }
}

describe("Tier CKX — a checkpoint a document asked for", () => {
  it("CK1: a real start suspends, reports its identifiers, and releases the lock", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useCheckpointFixture(CHECKPOINT);
    yield* useGit(fixture);

    const calls: AgentCalls = { prompts: [] };
    const attachments: string[] = [];
    const started = yield* invoke(
      { ...REQUEST, action: "start" },
      yield* startFor(fixture),
      productionHost(root, calls, attachments),
      pinnedBody([]),
    );

    // The process return a caller reads: suspension is its own outcome.
    expect(started.outcome).toMatchObject({ ok: true, value: { status: "suspended" } });

    // Every identifier reaches standard error, in the order the contract gives
    // them: the run, the wait, then the status as the closing word.
    const runLine = started.written.err.find((line) => line.startsWith("workflow run: "));
    expect(runLine).toBeDefined();
    const runId = String(runLine).slice("workflow run: ".length).trim();

    const suspensionLine = started.written.err.find((line) =>
      line.startsWith("workflow suspension: "),
    );
    expect(suspensionLine).toBeDefined();
    const reported = String(suspensionLine).slice("workflow suspension: ".length).trim();

    // Exactly these three, and nothing else: a caller reads the pair it needs
    // for `<Workflow.Answer>` without parsing past anything.
    expect(started.written.err).toEqual([
      `workflow run: ${runId}`,
      `workflow suspension: ${reported}`,
      "workflow status: suspended",
    ]);

    const path = workflowRunPath(root, runId);
    const suspended = retained(path);
    expect(suspended.status).toBe("suspended");
    expect(suspended.requests).toHaveLength(1);
    expect(suspended.rootCloses).toBe(0);

    // The wait the caller was told to answer is the wait the run retained —
    // read back from the journal rather than from the line that announced it.
    expect(reported).toBe(suspended.requests[0]);

    // The stop reason names the retained request rather than repeating it.
    const settled = suspended.executions.filter((execution) => execution.status === "suspended");
    expect(settled).toHaveLength(1);
    expect(settled[0]?.reasonEventId).toBe(suspended.requestEventId);

    // The lock is free: acquisition refuses outright while an executor holds
    // it, so acquiring at all is the proof it was released.
    yield* scoped(function* () {
      yield* useWorkflowLifecycle({ root });
      const acquired = yield* WorkflowLifecycle.operations.acquireExecutor(runId);
      expect(acquired.ok).toBe(true);
      expect(acquired.ok && acquired.value.kind).toBe("acquired");
    });

    // The attachment opened and closed: nothing is left holding the execution.
    expect(attachments).toEqual(["attached", "released"]);
  });

  it("CK3/CK4: a delivery executes nothing, and a resume repeats no committed effect", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useCheckpointFixture(CHECKPOINT);
    yield* useGit(fixture);

    const calls: AgentCalls = { prompts: [] };
    const rendered: string[] = [];
    const started = yield* invoke(
      { ...REQUEST, action: "start" },
      yield* startFor(fixture),
      productionHost(root, calls),
      pinnedBody(rendered),
    );
    expect(started.outcome).toMatchObject({ ok: true, value: { status: "suspended" } });

    const runId = String(started.written.err.find((line) => line.startsWith("workflow run: ")))
      .slice("workflow run: ".length)
      .trim();
    const path = workflowRunPath(root, runId);

    // The three effects ahead of the question ran, once each, and the document
    // stopped at the wait rather than rendering its end.
    // Named rather than assumed: a renamed effect fails here instead of
    // silently counting zero for the rest of the case.
    const performed = effectTypes(path);
    expect(performed).toContain(PROMPT_EFFECT);
    expect(performed).toContain(EVALUATION_EFFECT);
    expect(performed).toContain(FILE_EFFECT);

    const atSuspension = counts(path);
    expect(atSuspension).toEqual({
      [PROMPT_EFFECT]: 1,
      [EVALUATION_EFFECT]: 1,
      [FILE_EFFECT]: 2,
    });
    expect(calls.prompts).toHaveLength(1);
    expect(rendered).toEqual([]);

    // CK3 — the delivery retains a value and moves nothing.
    const suspended = retained(path);
    const suspensionId = suspended.requests[0] ?? "";
    const delivered = yield* manage(
      { action: "answer", runId, suspensionId, value: { proceed: true }, secretDetection: true },
      productionHost(root, calls),
    );
    expect(delivered.outcome.ok).toBe(true);
    expect(delivered.text).toBe(`workflow answer: ${runId} (${suspensionId})`);
    expect(delivered.written.out).toEqual([]);
    expect(delivered.written.err).toEqual([]);
    expect(retained(path)).toEqual(suspended);
    expect(calls.prompts).toHaveLength(1);

    // CK4 — the resume spends the answer, and repeats none of the three.
    const resumed = yield* invoke(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      productionHost(root, calls),
      pinnedBody(rendered),
    );
    expect(resumed.outcome).toMatchObject({ ok: true, value: { status: "completed" } });

    const completed = retained(path);
    expect(completed.status).toBe("completed");
    expect(completed.requests).toHaveLength(1);
    expect(completed.requests[0]).toBe(suspended.requests[0]);

    // Not one more of anything: the resume restored every committed effect.
    expect(counts(path)).toEqual(atSuspension);

    // The agent was asked once across both executions: the resume restored the
    // turn rather than taking it again.
    expect(calls.prompts).toHaveLength(1);

    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toContain("decision: true");
    expect(answers(path)[0]?.state).toBe("consumed");
  });

  it("CK5: an invalid and a duplicate delivery are refused, byte for byte", function* () {
    const root = yield* useRunStore();
    const fixture = yield* useCheckpointFixture(CHECKPOINT);
    yield* useGit(fixture);

    const calls: AgentCalls = { prompts: [] };
    const started = yield* invoke(
      { ...REQUEST, action: "start" },
      yield* startFor(fixture),
      productionHost(root, calls),
      pinnedBody([]),
    );
    const runId = String(started.written.err.find((line) => line.startsWith("workflow run: ")))
      .slice("workflow run: ".length)
      .trim();
    const path = workflowRunPath(root, runId);
    const suspensionId = retained(path).requests[0] ?? "";
    expect(suspensionId).not.toBe("");

    // An answer the retained response schema rejects. `proceed` is the field
    // `<Elicit>` declared, and this is the shape its schema gives it — so the
    // refusal is by the schema the document compiled, not one delivery guessed.
    const before = yield* storageDigest(path);
    const invalid = yield* manage(
      { action: "answer", runId, suspensionId, value: { proceed: "yes" }, secretDetection: true },
      productionHost(root, calls),
    );
    expect(invalid.outcome.ok).toBe(false);
    expect(refusal(invalid.outcome)).toContain("does not satisfy the response schema");
    expect(refusal(invalid.outcome)).toContain("/proceed must be boolean");
    expect(yield* storageDigest(path)).toEqual(before);

    const accepted = yield* manage(
      { action: "answer", runId, suspensionId, value: { proceed: true }, secretDetection: true },
      productionHost(root, calls),
    );
    expect(accepted.outcome.ok).toBe(true);

    // The digest is sensitive to what a delivery writes: a delivery that was
    // accepted moved bytes, so the two comparisons above and below are not
    // comparing something that could never change.
    const afterAccepted = yield* storageDigest(path);
    expect(afterAccepted).not.toEqual(before);

    // The wait is no longer pending, so a second delivery has nothing to
    // answer — and leaves every byte the first one wrote exactly as it was.
    const duplicate = yield* manage(
      { action: "answer", runId, suspensionId, value: { proceed: false }, secretDetection: true },
      productionHost(root, calls),
    );
    expect(duplicate.outcome.ok).toBe(false);
    expect(refusal(duplicate.outcome)).toContain("already has an answer waiting");
    expect(yield* storageDigest(path)).toEqual(afterAccepted);
  });
});

/**
 * Tier WGAC — a generated effect inside a bundled component resumes through a
 * later wait (specs/workflow-workspace-spec.md §§8.4, 9).
 *
 * The extracted equivalent of PR #181's AC4: `<Evaluate>` sits inside a
 * committed bundled Markdown component, and a later parent durable effect and
 * the real workflow `<Elicit>` follow outside it. The admission and every
 * durable effect the admitted fragment performs belong to the owning document
 * expansion's sequence, so a resume offers them in authored order and restores
 * each completed one without another live execution or root publication —
 * which the existing root-level checkpoint above does not discriminate.
 *
 * The once-only proof here is stability: the exact journal counts, the ordered
 * durable subsequence, the Workspace root-publication count, and the
 * authoritative current root are captured at suspension and must survive
 * answer delivery and the completed resume unchanged. An `API.Files` call is
 * deliberately not evidence — document re-expansion legitimately enters that
 * boundary again before the durable `workspace_file` effect underneath
 * restores, so a call count there sits above the live/restore decision.
 */
describe("Tier WGAC — generated effects in a bundled component resume through a later wait", () => {
  /** One root declaring one bundled component, with the wait after both. */
  function bundledRoot(setup: string, componentName: string): string {
    return `---
workflow:
  components:
    ${componentName}: ./${componentName}.md
---
${setup}
<${componentName} />

<File path="after.md">
parent marker
</File>

<Elicit schema={${CHECKPOINT_SCHEMA}} as="decision">
Proceed with the change?
</Elicit>

decision: {decision.proceed}
`;
  }

  const CASES = [
    {
      what: "read",
      componentName: "Observe",
      component: `<Evaluate text={"<File path=\\"notes.md\\" />"} allow={["read"]} as="observed" />\n`,
      setup: `
<File path="notes.md">
the retained note
</File>
`,
      nested: [{ operation: "read", target: "notes.md" }],
      files: 3,
    },
    {
      what: "write",
      componentName: "Propose",
      component: `<Evaluate text={"<File path=\\"proposed.md\\">a generated proposal</File>"} allow={["write"]} as="observed" />\n`,
      setup: "",
      nested: [{ operation: "write", target: "proposed.md" }],
      files: 2,
    },
  ] as const;

  for (const bundled of CASES) {
    it(`WGAC16: a generated ${bundled.what} inside a bundled component resumes through the later wait`, function* () {
      const store = yield* useRunStore();
      const fixture = yield* useCheckpointFixture(
        bundledRoot(bundled.setup, bundled.componentName),
        { [bundled.componentName]: bundled.component },
      );
      yield* useRepositoryGit(fixture.repository);

      const calls: AgentCalls = { prompts: [] };
      const rendered: string[] = [];
      const started = yield* invoke(
        { ...REQUEST, action: "start" },
        yield* startFor(fixture),
        productionHost(store, calls),
        pinnedBody(rendered),
      );
      expect(started.outcome).toMatchObject({ ok: true, value: { status: "suspended" } });

      const runId = String(started.written.err.find((line) => line.startsWith("workflow run: ")))
        .slice("workflow run: ".length)
        .trim();
      const path = workflowRunPath(store, runId);

      // The start settled suspended, with the nested effect and the later
      // parent effect committed ahead of the wait. The journal counts and the
      // Workspace root publications captured here are the once-only baseline
      // everything after the suspension is held to.
      const suspended = retained(path);
      expect(suspended.status).toBe("suspended");
      expect(suspended.requests).toHaveLength(1);
      expect(rendered).toEqual([]);
      const atSuspension = counts(path);
      expect(atSuspension).toEqual({
        [PROMPT_EFFECT]: 0,
        [EVALUATION_EFFECT]: 1,
        [FILE_EFFECT]: bundled.files,
      });
      const rootsAtSuspension = workspaceRootState(path);

      // The relevant ordered subsequence, exactly: the admission, the nested
      // generated effect in authored order, the later parent effect, then the
      // suspension request. Component imports journal beside these and are not
      // part of the ordering under test.
      const relevant = new Set([PROMPT_EFFECT, EVALUATION_EFFECT, FILE_EFFECT, SUSPENSION_REQUEST]);
      const effects = orderedEffects(path).filter((effect) => relevant.has(effect.type));
      const admission = effects.findIndex((effect) => effect.type === EVALUATION_EFFECT);
      expect(admission).toBeGreaterThanOrEqual(0);
      const sequence = effects.slice(admission);
      expect(sequence.map((effect) => effect.type)).toEqual([
        EVALUATION_EFFECT,
        FILE_EFFECT,
        FILE_EFFECT,
        SUSPENSION_REQUEST,
      ]);
      for (const [index, expected] of bundled.nested.entries()) {
        expect(sequence[1 + index]?.name.startsWith(`${expected.operation}:`)).toBe(true);
        expect(sequence[1 + index]?.name.endsWith(`:/${expected.target}`)).toBe(true);
      }
      const parent = sequence[1 + bundled.nested.length];
      expect(parent?.name.startsWith("write:")).toBe(true);
      expect(parent?.name.endsWith(":/after.md")).toBe(true);

      // The delivery retains the answer and executes nothing.
      const suspensionId = suspended.requests[0] ?? "";
      const delivered = yield* manage(
        { action: "answer", runId, suspensionId, value: { proceed: true }, secretDetection: true },
        productionHost(store, calls),
      );
      expect(delivered.outcome.ok).toBe(true);
      expect(retained(path)).toEqual(suspended);
      expect(counts(path)).toEqual(atSuspension);
      expect(workspaceRootState(path)).toEqual(rootsAtSuspension);

      // The resume completes and restores every committed effect: the same
      // journal counts, the same ordered durable subsequence, the same root
      // publications, and the same authoritative current root.
      const resumed = yield* invoke(
        { ...REQUEST, action: "resume", target: runId },
        undefined,
        productionHost(store, calls),
        pinnedBody(rendered),
      );
      expect(resumed.outcome).toMatchObject({ ok: true, value: { status: "completed" } });

      const completed = retained(path);
      expect(completed.status).toBe("completed");
      expect(counts(path)).toEqual(atSuspension);
      expect(workspaceRootState(path)).toEqual(rootsAtSuspension);
      expect(
        orderedEffects(path)
          .filter((effect) => relevant.has(effect.type))
          .slice(admission, admission + sequence.length),
      ).toEqual(sequence);

      // The delivered value reaches the document after the wait.
      expect(rendered).toHaveLength(1);
      expect(rendered[0]).toContain("decision: true");
      expect(answers(path)[0]?.state).toBe("consumed");
    });
  }

  // WGAC17: `allow={["write"]}` admits the paired `<Dir>`, which authorizes
  // persistent recursive creation. A run admitted under a different identity
  // for that spelling was granted something else, so it must not silently
  // receive this permission on resume.
  //
  // Two halves, and neither is evidence alone. The control shows the current
  // admission really does execute its generated `<Dir>` and really does resume
  // — without it, the refusal below could be a run that was broken for some
  // other reason. The refusal shows the former identity is what stops it.
  function* wgac17(
    store: string,
  ): Operation<{ runId: string; path: string; rendered: string[]; calls: AgentCalls }> {
    const fixture = yield* useCheckpointFixture(bundledRoot("", "Propose"), {
      Propose: `<Evaluate text={"<Dir path=\\"generated\\">\\n\\n<File path=\\"inside.md\\">from the fragment</File>\\n\\n</Dir>"} allow={["write"]} as="observed" />\n`,
    });
    yield* useRepositoryGit(fixture.repository);

    const calls: AgentCalls = { prompts: [] };
    const rendered: string[] = [];
    const started = yield* invoke(
      { ...REQUEST, action: "start" },
      yield* startFor(fixture),
      productionHost(store, calls),
      pinnedBody(rendered),
    );
    expect(started.outcome).toMatchObject({ ok: true, value: { status: "suspended" } });
    const runId = String(started.written.err.find((line) => line.startsWith("workflow run: ")))
      .slice("workflow run: ".length)
      .trim();
    const path = workflowRunPath(store, runId);

    const suspended = retained(path);
    expect(suspended.status).toBe("suspended");
    // The admission carries the identity core's own declaration offers the
    // paired spelling as, in the write table that admitted it — so that is what
    // this reads, and what the refusal below moves.
    expect(
      readRecords(path).some(
        (record) =>
          record.includes(`"name":"Dir","form":"paired","identity":"${DIR_ENSURE}"`) &&
          record.includes(`"effect":"write"`),
      ),
    ).toBe(true);

    // And the generated `<Dir>` really executed before the run suspended: the
    // retained file effects hold an ensure for `/generated` ahead of the nested
    // write beneath it. Read from the committed order rather than from the
    // fragment's text, because the text says what was asked for and the order
    // says what happened.
    const files = orderedEffects(path)
      .filter((effect) => effect.type === FILE_EFFECT)
      .map((effect) => effect.name);
    const ensured = files.findIndex(
      (name) => name.startsWith("ensure-directory:") && name.endsWith(":/generated"),
    );
    const wrote = files.findIndex(
      (name) => name.startsWith("write:") && name.endsWith(":/generated/inside.md"),
    );
    expect(ensured).toBeGreaterThanOrEqual(0);
    expect(wrote).toBeGreaterThan(ensured);

    yield* manage(
      {
        action: "answer",
        runId,
        suspensionId: suspended.requests[0] ?? "",
        value: { proceed: true },
        secretDetection: true,
      },
      productionHost(store, calls),
    );
    return { runId, path, rendered, calls };
  }

  it("WGAC17: the current admission executes Dir, resumes, and publishes nothing further", function* () {
    const store = yield* useRunStore();
    const { runId, path, rendered, calls } = yield* wgac17(store);
    const atSuspension = counts(path);
    const rootsAtSuspension = workspaceRootState(path);

    const resumed = yield* invoke(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      productionHost(store, calls),
      pinnedBody(rendered),
    );

    // It really resumes.
    expect(resumed.outcome).toMatchObject({ ok: true, value: { status: "completed" } });
    expect(retained(path).status).toBe("completed");
    expect(rendered).toHaveLength(1);
    // And the resume publishes nothing further: no additional effect, and no
    // new Workspace root.
    //
    // That is exactly what these two observables support, and no more. Root
    // invariance does not prove that no low-level ensure ran — an ensure
    // finding the directory already there would publish no root either. The
    // low-level call count is WF26's, which decorates `mkdir` and counts it
    // directly; it is not reachable from this harness, because the CLI host
    // fixes the private workspace options to `{}` (`run-host.ts`) and threading
    // a decorator through would mean changing a production signature for a
    // test.
    //
    // What this case establishes is the pair WF26 cannot: that the generated
    // `<Dir>` effect occurred under the current admission, and that resuming
    // that admission publishes no further effect or root.
    expect(workspaceRootState(path)).toEqual(rootsAtSuspension);
    expect(counts(path)).toEqual(atSuspension);
  });

  it("WGAC17: a continuation retaining another Dir identity refuses before generated execution and mutation", function* () {
    const store = yield* useRunStore();
    const { runId, path, rendered, calls } = yield* wgac17(store);

    // The run becomes one admitted under a different identity for the same
    // spelling of the same name. Nothing else changes — same source, roots and
    // selection — so the identity is the only thing the resume can disagree
    // about, and it is still a URL this engine can read: the refusal is the
    // grant comparison rather than an unreadable record.
    rewriteRecords(path, (record) =>
      record.replaceAll(DIR_ENSURE, "https://executable.md/components/dir/placement"),
    );
    const beforeResume = counts(path);
    const rootsBeforeResume = workspaceRootState(path);

    const resumed = yield* invoke(
      { ...REQUEST, action: "resume", target: runId },
      undefined,
      productionHost(store, calls),
      pinnedBody(rendered),
    );

    // Refused, and before anything generated ran: no further effect of any kind
    // was committed and no Workspace root was published.
    expect(resumed.outcome.ok).toBe(false);
    expect(counts(path)).toEqual(beforeResume);
    expect(workspaceRootState(path)).toEqual(rootsBeforeResume);
    // Nothing after the wait reached the document either.
    expect(rendered).toEqual([]);
    // And the refusal does not publish which identity moved: neither the one
    // the admission holds nor the one the rewrite put there.
    const reported = [refusal(resumed.outcome), ...resumed.written.err].join("\n");
    expect(reported).not.toContain(DIR_ENSURE);
    expect(reported).not.toContain("/components/dir/placement");
  });
});

describe("marked workflow input in the foreground CLI assembly", () => {
  it("asks live on start and partial resume while unmarked delivery suspends and commits once", function* () {
    yield* Stdio.around({ *stdout() {}, *stderr() {} }, { at: "min" });
    const store = yield* useRunStore();
    const observer = yield* useProtectedInputObserver();
    const provider = join(store, "provider.ts");
    const child = join(store, "child.cjs");
    yield* writeTextFile(provider, protectedInputPlugin(observer.url, true));
    yield* writeTextFile(child, protectedInputChild(observer.url));
    const source = [
      '<Elicit schema={{type:"object",properties:{code:{type:"string",writeOnly:true},public:{type:"string"}},required:["code","public"],additionalProperties:false}} as="otp">Enter code.</Elicit>',
      "```ts eval",
      "const alias = otp.code;",
      "```",
      "```bash exec",
      `npm_config_otp={alias} node '${child}'`,
      "```",
      '<Elicit schema={{type:"object",properties:{proceed:{type:"boolean"}},required:["proceed"],additionalProperties:false}} as="checkpoint">Continue?</Elicit>',
      "```bash exec",
      `npm_config_otp={alias} node '${child}' # second`,
      "```",
      "<Json value={otp} />",
    ].join("\n\n");
    const fixture = yield* useCheckpointFixture(source);
    const options = {
      cwd: fixture.repository,
      env: { XMD_WORKFLOW_RUNS: store },
    };
    const started = yield* runCli(
      workflow("start", { id: "protected-run", definition: "workflow.md" }, [provider]),
      options,
    ).join();
    if (started.code !== 0) {
      throw new Error(
        observer.contains(started.stderr) ? "Unsafe workflow failure withheld." : started.stderr,
      );
    }
    expect(started.code).toBe(0);
    expect(started.stderr).toContain("workflow status: suspended");
    expect(observer.answers).toBe(1);
    expect(observer.commands).toBe(1);
    const suspension = started.stderr
      .split("\n")
      .find((line) => line.startsWith("workflow suspension: "))
      ?.slice("workflow suspension: ".length)
      .trim();
    if (suspension === undefined) {
      throw new Error("The public question did not suspend.");
    }
    const path = workflowRunPath(store, "protected-run");
    expect(journalled(path, "elicit")).toBe(1);
    expect(journalled(path, SUSPENSION_REQUEST)).toBe(1);
    const delivered = yield* runCli(
      workflow("answer", { id: "protected-run", suspension, value: { proceed: true } }),
      options,
    ).join();
    expect(delivered.code).toBe(0);
    const resumed = yield* runCli(
      workflow("resume", { id: "protected-run" }, [provider]),
      options,
    ).join();
    if (resumed.code !== 0) {
      throw new Error(
        observer.contains(resumed.stderr) ? "Unsafe workflow failure withheld." : resumed.stderr,
      );
    }
    expect(resumed.code).toBe(0);
    expect(observer.answers).toBe(2);
    expect(observer.commands).toBe(2);
    expect(observer.exact).toBe(true);
    expect(journalled(path, "exec")).toBe(2);
    expect(journalled(path, "suspension_answer")).toBe(1);
    expect(
      observer.contains(started.stdout + started.stderr + resumed.stdout + resumed.stderr),
    ).toBe(false);
    const effects = orderedEffects(path);
    const completed = yield* runCli(
      workflow("resume", { id: "protected-run" }, [provider]),
      options,
    ).join();
    expect(completed.code).toBe(0);
    expect(observer.answers).toBe(2);
    expect(observer.commands).toBe(2);
    expect(orderedEffects(path)).toEqual(effects);
  });
});
