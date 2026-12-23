/**
 * Running a document as a retained workflow run.
 *
 * `xmd run` executes against the caller's own filesystem and promises nothing
 * afterwards. `start`, `resume` and `fork` execute against a run: one implicit
 * logical Workspace, one filtered journal, both in one database that outlives
 * the process, so an interrupted procedure continues from its journal frontier
 * rather than from the beginning.
 *
 * `start` names a document and `resume` names a run. A document path locates a
 * definition and never selects a previous run, and a run id addresses a run
 * whose definition and props are already retained. Starting the same document
 * twice without an id therefore makes two runs.
 *
 * `fork` names both: the run it continues and the document it continues with.
 * Its journal begins as the source run's, and its first live effect happens at
 * the checkpoint the caller selected. Its props begin as the source's.
 *
 * What this module cannot do itself is reach storage or attach a Workspace. It
 * asks a `WorkflowHost` for both.
 */

import { Err, Ok, ensure, scoped } from "effection";
import type { Operation, Result } from "effection";
import type { DurableEvent, DurableStream, Json } from "@executablemd/durable-streams";
import { retainedSource, validateProps } from "@executablemd/core";
import { gitDirectorySelection } from "../git/directory-selection.ts";
import type { PropsSchema } from "@executablemd/core";
import type { RootDocumentSource } from "@executablemd/core";
import {
  retainedWorkflowInstallation,
  workflowBundleInstallation,
  WorkflowLifecycle,
} from "../../mod.ts";
import type { ExecutionInstallation } from "@executablemd/core/host";
import type {
  ExecutorLock,
  WorkflowRunDatabase,
  WorkflowRunStatus,
  WorkflowStopReason,
} from "../../mod.ts";
import type {
  WorkflowExecutionBegun,
  WorkflowExecutionTransitions,
  WorkflowRunCreation,
} from "../../deno.ts";
import type { SuspensionNotice } from "../../deno.ts";
import { createSuspensionController, useWorkflowGenerated } from "../../deno.ts";
import { SUSPENSION_REQUEST } from "../../mod.ts";
import { offering, useNoGeneratedEvaluation } from "./workflow-generated.ts";
import { preflightFork } from "./workflow-fork.ts";
import type { EstablishedDefinition, RetainedSources } from "./workflow-definition.ts";
import type { RetainedDefinitionSources } from "../../deno.ts";
import type { BundleComponent } from "@executablemd/core/host";
import { decodeSourceText } from "../../mod.ts";
import type { WorkflowRun, WorkflowRunRecord } from "../../mod.ts";

/**
 * What this module cannot do without knowing the host.
 *
 * Three operations, all of which reach a run's retained state. Everything else
 * about the lifecycle — the grammar, the definition, the props, the statuses,
 * the exit codes — is the same wherever a run lives.
 */
export interface WorkflowHost {
  /**
   * Install everything one run needs, and answer with its execution
   * transitions.
   *
   * Storage and lifecycle over one connection registry, because they write to
   * the same databases. The transitions are a closure rather than something
   * installed: beginning an execution answers with an open database, and a
   * contextual surface anything can reach is the wrong place for that.
   */
  useRunHost(): Operation<WorkflowExecutionTransitions>;
  /**
   * Install this host's run lifecycle for the current scope and its descendants.
   *
   * Separate from storage because a management command needs no writable
   * database: reading a run is not a weaker form of executing one.
   */
  useLifecycle(): Operation<void>;
  /**
   * Install this host's typed answer delivery for the current scope.
   *
   * Separate from lifecycle because delivery is neither reading a run nor
   * moving it: it retains one value for a wait, takes no executor lock, and a
   * host that can read runs is not thereby a host that may write into them.
   */
  useDelivery(): Operation<void>;
  /**
   * Attach one run's Workspace around a live or partial document execution.
   *
   * A completed run does not take this path: its root result is already
   * recorded, so there is nothing to give a filesystem to.
   */
  attach<T>(database: WorkflowRunDatabase, operation: Operation<T>): Operation<T>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A failure the host classified, rather than an exception message it retained. */
const HOST_FAILURE_CODE = "document-execution-failed";
const HOST_INTERRUPTED_CODE = "executor-interrupted";
const HOST_ORPHANED_CODE = "executor-disappeared";

/** What one execution invocation asks for. */
export interface WorkflowRequest {
  readonly action: "start" | "resume" | "fork";
  /** The definition a `start` runs, or the run every other action addresses. */
  readonly target: string;
  readonly id: string | undefined;
  readonly secretDetection: boolean;
  /** The retained event a fork continues from. Present exactly for `fork`. */
  readonly at?: string;
  /** The definition a fork runs. Present exactly for `fork`. */
  readonly definition?: string;
}

/**
 * What an inspection was pointed at.
 *
 * A discriminated value rather than two optional members, because exactly one
 * of them is ever right: a run id addresses live lifecycle ownership in this
 * host's run store, and a path addresses immutable evidence somebody is
 * holding. Two optional fields would let both, or neither, be written down and
 * leave every reader to re-derive the rule.
 */
export type WorkflowInspectionSource =
  | { readonly kind: "run"; readonly runId: string }
  | { readonly kind: "artifact"; readonly path: string };

/** What one management invocation asks for. It starts and resumes nothing. */
export type WorkflowManagementRequest =
  | { readonly action: "status"; readonly source: WorkflowInspectionSource }
  | {
      readonly action: "history";
      readonly source: WorkflowInspectionSource;
      /** Whether the rendered text carries the forkability columns. The value always does. */
      readonly forkable: boolean;
    }
  | { readonly action: "list"; readonly status: WorkflowRunStatus | undefined }
  | { readonly action: "cancel" | "delete"; readonly runId: string }
  | { readonly action: "export"; readonly runId: string; readonly output: string }
  | {
      readonly action: "answer";
      readonly runId: string;
      readonly suspensionId: string;
      readonly value: Json;
      readonly secretDetection: boolean;
    };

/** What the document machinery needs in order to execute this run's document. */
export interface WorkflowExecution {
  readonly root: RootDocumentSource;
  readonly props: Record<string, Json>;
  readonly stream: DurableStream;
  /**
   * What the trusted host attaches to this run's one execution.
   *
   * An `ExecutionInstallation` rather than something installed into a scope:
   * its retained-run admission is applied inside canonical core's own journal
   * read, before any middleware or document code exists, and its `prepare`
   * hook records the run inside the durable root before the root import.
   */
  readonly installations: readonly ExecutionInstallation[];
  /**
   * Whether what this execution renders is kept from the reader.
   *
   * A fork's compatibility replay re-renders history another run already
   * produced, and the fork's own execution renders it again a moment later.
   * Showing both would print the same document twice for one command.
   */
  readonly discardOutput?: boolean;
  /** Wraps the whole document execution, or passes it through on completed replay. */
  around<T>(operation: Operation<T>): Operation<T>;
}

/**
 * How one run stopped, once its settlement committed.
 *
 * Only these two statuses are an answer. A failed run, a refused request and a
 * settlement storage refused are errors, so a caller that reads nothing still
 * learns the run did not finish.
 */
export interface WorkflowOutcome {
  readonly runId: string;
  readonly status: "completed" | "suspended";
  /** The wait an answer names. Present exactly when the run is suspended. */
  readonly suspensionId?: string;
}

/**
 * The run id `start` uses when the caller named none.
 *
 * Opaque and cryptographically random, so two starts of one document are two
 * runs and neither id says anything about what it runs. A caller who wants a
 * stable id supplies one; the local caller is authorized to use any
 * storage-valid id, and hashing is what keeps that id from becoming a path.
 */
function generatedRunId(): string {
  return crypto.randomUUID();
}

function report(message: string): void {
  console.error(message);
}

function reportRun(runId: string): void {
  report(`workflow run: ${runId}`);
}

/**
 * The wait this run settled on, named so a caller can answer it.
 *
 * A suspended run is the one outcome whose continuation needs a second
 * identifier: an answer takes the run *and* the suspension, and
 * without this line the only way to learn the second one is to read the
 * journal. Reported after the settlement commits, for the same reason the
 * status line is — a wait nothing retained is not one to answer.
 */
function reportSuspension(suspensionId: string): void {
  report(`workflow suspension: ${suspensionId}`);
}

function reportStatus(status: WorkflowRunStatus): void {
  report(`workflow status: ${status}`);
}

/** Whether this journal already holds the root's terminal event. */
function* isCompleted(stream: DurableStream): Operation<boolean> {
  const events = yield* stream.readAll();
  return events.some((event) => event.type === "close" && event.coroutineId === "root");
}

/**
 * The stop reason a failure gets.
 *
 * A retained event that already crossed the secret filter is preferable to a
 * code, because it says which effect failed. Anything else becomes one
 * categorical host code: the alternative is retaining an exception message
 * beside the journal that filtered it, which is history nothing has filtered.
 */
function* failureReason(database: WorkflowRunDatabase): Operation<WorkflowStopReason> {
  const entries = yield* database.readJournalEntries();
  if (entries.ok) {
    for (let index = entries.value.length - 1; index >= 0; index -= 1) {
      const entry = entries.value[index];
      if (entry !== undefined && entry.event.result.status === "err") {
        return { kind: "journal", eventId: entry.eventId };
      }
    }
  }
  return { kind: "host", code: HOST_FAILURE_CODE };
}

/** What was established for a `start` or a `fork` before its run exists. */
export interface WorkflowStart {
  readonly established: EstablishedDefinition;
  /**
   * The properties this invocation supplied, and only those.
   *
   * A value a schema default would have filled in is not one of them: core
   * applies defaults when it validates, and a run retains what it was asked
   * for. That distinction is what lets a fork inherit a source's property
   * without a default quietly overwriting it.
   */
  readonly props: Record<string, Json>;
  /** What the candidate document declares, for validating merged properties. */
  readonly propsSchema: PropsSchema;
}

/**
 * Run one `start`, `resume` or `fork` until it stops, and answer with how.
 *
 * `execute` is the document machinery, handed everything this
 * run decided: the retained source, the retained props, the run's journal, the
 * installations that belong inside the execution scope, and the attachment that
 * wraps it.
 *
 * A fork runs the same way once it exists. What it does first is prove it can:
 * the compatibility replay happens before the executor lock is taken and before
 * any destination storage is opened, so a candidate that cannot carry the
 * inherited history leaves nothing behind at all.
 */
export function runWorkflow(
  request: WorkflowRequest,
  start: WorkflowStart | undefined,
  host: WorkflowHost,
  execute: (execution: WorkflowExecution) => Operation<Result<void>>,
): Operation<Result<WorkflowOutcome>> {
  return scoped(function* () {
    const transitions = yield* host.useRunHost();

    // The run id first, because everything else needs to be done under its
    // executor lock — and a generated one is this invocation's own run.
    const runId = request.action === "resume" ? request.target : (request.id ?? generatedRunId());

    // A fork begins from the properties the source retained, so the merged set
    // is decided before the creation that carries it — and therefore before
    // preflight replays under it, before it is admitted, and before it becomes
    // the identity a reused fork id is compared against.
    const inherited = yield* inheritedProps(request);
    if (!inherited.ok) {
      return inherited;
    }

    const creation = yield* startCreation(request, start, inherited.value);
    if (!creation.ok) {
      return creation;
    }

    // Before the executor lock, and before a destination exists: a fork that
    // cannot reproduce the prefix it asked to inherit is a request being
    // refused, not a run that failed.
    const inheritance = yield* forkInheritance(
      request,
      runId,
      start,
      creation.value,
      host,
      transitions,
      execute,
    );
    if (!inheritance.ok) {
      return inheritance;
    }

    // Acquired before storage is created or opened, before a retained
    // definition is fetched, before replay history is read, before a Workspace
    // is attached and before the root is imported. Nothing below this line
    // happens for a run somebody else is running.
    const acquired = yield* WorkflowLifecycle.operations.acquireExecutor(runId);
    if (!acquired.ok) {
      return acquired;
    }
    if (acquired.value.kind !== "acquired") {
      return Err(
        new Error(
          `workflow run ${runId} is already running: one workflow executor advances a run, and ` +
            "this host reports that executor rather than following it.",
        ),
      );
    }
    const { lock: executorLock } = acquired.value;

    // One transaction: whatever the previous workflow executor left is reconciled, this
    // action is admitted against what that left behind, and the execution is
    // recorded — or none of it is. A fork's one transaction is its whole
    // existence: the run, its lineage, the inherited prefix, the selected
    // Workspace root and the first execution commit together or not at all.
    const begun = yield* admit(
      transitions,
      executorLock,
      request,
      runId,
      creation.value,
      inheritance.value,
    );
    if (!begun.ok) {
      return begun;
    }

    const { database, record, execution, replay } = begun.value;

    // Before anything that can suspend. `admit()` handed back a committed
    // execution receipt, so the run is already durable and already `running`;
    // everything below — reporting the id, projecting the sources, importing
    // the Deno adapter — yields, and a cancellation landing in any of them has
    // to find this finalizer already registered rather than still to come. The
    // executor lock outlives it, so its settlement stays authorized.
    //
    // This is the reporting half of interruption. The begin transition installs
    // its own settlement on the executor hold, inside the transaction that
    // recorded the execution, which is what makes the durable outcome
    // guaranteed rather than merely early; this runs first, so that backstop
    // finds the execution already finished and leaves it alone.
    //
    // The phase, rather than a boolean: "the document produced an outcome" and
    // "this invocation is durably settled" are different facts, and collapsing
    // them is how a post-execution storage refusal would be republished as an
    // interruption. Teardown speaks only while the phase is still `running`.
    const phase: LifecyclePhase = { state: "running" };
    yield* ensure(function* () {
      if (phase.state !== "running") {
        return;
      }
      const retained = yield* transitions.settle(executorLock, {
        executionId: execution.executionId,
        status: "interrupted",
        reason: { kind: "host", code: HOST_INTERRUPTED_CODE },
      });
      if (!retained.ok) {
        // Never claim a status storage refused. What went wrong is reported,
        // and no `workflow status:` line is published.
        //
        // The process still leaves on the signal's terms. `main()` resolves its
        // exit continuation with 130 when SIGINT arrives, before teardown
        // begins, and that continuation is first-settlement-wins — so an
        // interrupted run exits 130 whether or not its last write landed. What
        // this run owes the caller is an accurate account, not a different exit
        // code.
        report(retained.error.message);
        return;
      }
      reportStatus("interrupted");
    });

    // Only after the creation transaction committed. A run id reported before
    // it would name something a failure could still leave absent.
    reportRun(record.runId);

    // What the transition authenticated, and nothing this command read.
    const source = executableSources(begun.value.sources);
    if (!source.ok) {
      return source;
    }

    const suspension = createSuspensionController({ database });

    const completed = yield* isCompleted(database.journal);
    const documentExecution: WorkflowExecution = {
      // The exact target the run retains, never a selector re-resolved now: a
      // resumed run continues the section it started, and nothing asks the
      // document layer that question a second time.
      root: retainedSource(rootDocumentName(record), source.value.source, {
        ...(record.definition.targetPath === undefined
          ? {}
          : { target: record.definition.targetPath }),
      }),
      props: record.props,
      stream: database.journal,
      // The run already exists: the begin transition created or found it before
      // anything executed, so this installation records exactly that value,
      // allocates nothing and never consults Git. Service denial is installed
      // beside it, through the same host-service slot `xmd run` fills with a
      // real adapter.
      installations: [
        retainedWorkflowInstallation(installedRun(record)),
        // The bundle this run is a run of, when it is a run of one. Both start
        // and resume install it, and a completed replay installs it too: the
        // retained history is held to the same components before its recorded
        // output is accepted.
        ...(source.value.components.length === 0
          ? []
          : [workflowBundleInstallation(source.value.components)]),
      ],
      around<T>(operation: Operation<T>): Operation<T> {
        // A completed run replays its retained output and result. Attaching a
        // Workspace for it would open a transaction and capture a root for
        // work that is not going to happen. A replayed terminal run keeps its
        // outcome either way — the begin transition preserved it.
        //
        // The suspension controller owns the scope *inside* the attachment, so
        // halting a suspended execution tears the Workspace down with it and
        // nothing survives the settlement.
        //
        // The generated selection is offered inside the attachment, in the
        // scope that executes the document: a completed replay restores its
        // retained output and expands nothing, so it is offered nothing — and
        // states that, because this command's ordinary default encloses it and
        // a run offered nothing is not a run that inherits a vocabulary.
        // `<Dir>`'s spelling comes from the Git Plugin, which decides that a
        // workflow run offers the name at all; the identity it runs under is
        // core's, from the declaration that owns the component.
        return completed || replay
          ? suspension.own(offering(operation, useNoGeneratedEvaluation))
          : host.attach(
              database,
              suspension.own(
                offering(operation, () =>
                  useWorkflowGenerated({ components: gitDirectorySelection() }),
                ),
              ),
            );
      },
    };

    // Suspension is a settlement candidate of its own, beside the document's
    // canonical outcome and foreground interruption. `race` is what makes it
    // one: whichever settles first halts the other, and a suspension winning
    // halts the execution — which is the structured teardown this run's
    // settlement is evidence of, not work done after the outcome was decided.
    // One outcome, from one place. The suspension controller ends a waiting
    // execution from inside the execution's own scope, so whatever a finalizer
    // raises on the way out — the Workspace attachment's, an Agent's, any
    // descendant's — arrives here as this attempt's failure rather than being
    // swallowed by a halt. An execution whose teardown failed did not reach a
    // durable wait, and `suspended` is never claimed for one.
    const attempted = yield* attempt(documentExecution, execute);
    const waiting = suspension.reported() && !attempted.ok && suspension.entered(attempted.error);
    const settlement: Settlement = waiting
      ? { kind: "suspension", notice: yield* suspension.notice }
      : { kind: "document", result: attempted };

    // The document is over, whatever storage does next — so teardown must not
    // relabel this run interrupted, even if what follows refuses.
    phase.state = "executed";

    if (settlement.kind === "suspension") {
      // The executor lock is still held, and stays held until this invocation
      // returns: teardown finished above, and only then may the run claim a
      // status. The stop reason names the retained request event rather than
      // repeating anything the request said.
      const requested = yield* suspensionEvent(database, settlement.notice.suspensionId);
      const suspended = yield* transitions.settle(executorLock, {
        executionId: execution.executionId,
        status: "suspended",
        ...(requested === undefined ? {} : { reason: requested }),
      });
      if (!suspended.ok) {
        return suspended;
      }
      phase.state = "settled";
      // Before the status line, which stays the closing word on every outcome.
      reportSuspension(settlement.notice.suspensionId);
      reportStatus("suspended");
      return Ok({
        runId: record.runId,
        status: "suspended",
        suspensionId: settlement.notice.suspensionId,
      });
    }

    const result = settlement.result;
    const status: WorkflowRunStatus = result.ok ? "completed" : "failed";
    const reason = result.ok ? undefined : yield* failureReason(database);
    const retained = yield* transitions.settle(executorLock, {
      executionId: execution.executionId,
      status,
      ...(reason === undefined ? {} : { reason }),
    });

    if (!retained.ok) {
      // The status was not retained, so it is not published. The document's own
      // failure is still the one worth raising, so storage's is reported beside
      // it rather than in its place.
      if (result.ok) {
        return retained;
      }
      report(retained.error.message);
      return result;
    }
    phase.state = "settled";
    reportStatus(status);
    return result.ok ? Ok({ runId: record.runId, status: "completed" }) : result;
  });
}

/**
 * Begin this action's one document execution, however the run comes to exist.
 *
 * A fork carries the selection its preflight proved, so the transition writes
 * exactly the prefix that was checked rather than reading the source a second
 * time and hoping it agrees.
 */
function* admit(
  transitions: WorkflowExecutionTransitions,
  executorLock: ExecutorLock,
  request: WorkflowRequest,
  runId: string,
  creation: WorkflowRunCreation | undefined,
  inheritance: ForkInheritance | undefined,
): Operation<Result<WorkflowExecutionBegun>> {
  if (request.action !== "fork") {
    return yield* transitions.begin(executorLock, {
      runId,
      action: request.action,
      ...(creation === undefined ? {} : { creation }),
    });
  }
  if (creation === undefined || inheritance === undefined) {
    return Err(new Error("a workflow fork has no definition to run"));
  }
  return yield* transitions.fork(executorLock, {
    runId,
    selection: {
      sourceRunId: inheritance.sourceRunId,
      checkpointEventId: inheritance.checkpointEventId,
    },
    creation,
    rootImport: inheritance.rootImport,
  });
}

/** What a fork proved it may inherit, or nothing when this is not a fork. */
interface ForkInheritance {
  readonly sourceRunId: string;
  readonly checkpointEventId: string;
  readonly rootImport: DurableEvent;
}

/**
 * Prove a fork's candidate before anything of the fork exists.
 *
 * Answers with nothing for every other action, which is what lets the one
 * lifecycle path below stay the same for all three.
 */
function* forkInheritance(
  request: WorkflowRequest,
  runId: string,
  start: WorkflowStart | undefined,
  creation: WorkflowRunCreation | undefined,
  host: WorkflowHost,
  transitions: WorkflowExecutionTransitions,
  execute: (execution: WorkflowExecution) => Operation<Result<void>>,
): Operation<Result<ForkInheritance | undefined>> {
  if (request.action !== "fork") {
    return Ok(undefined);
  }
  if (start === undefined || creation === undefined) {
    return Err(new Error("a workflow fork has no definition to run"));
  }
  const at = request.at;
  if (at === undefined) {
    return Err(new Error("a workflow fork has no checkpoint to continue from"));
  }
  const checked = yield* preflightFork(
    {
      runId,
      sourceRunId: request.target,
      checkpointEventId: at,
      established: start.established,
      creation,
    },
    { transitions, attach: (database, operation) => host.attach(database, operation) },
    execute,
  );
  if (!checked.ok) {
    return checked;
  }
  return Ok({
    sourceRunId: request.target,
    checkpointEventId: at,
    rootImport: checked.value.rootImport,
  });
}

/**
 * What a `start` or a `fork` creates its run from, or nothing when a resume
 * names one.
 *
 * Checked before the executor lock is taken, because a definition that cannot
 * be a root document is this invocation's mistake rather than something to
 * hold a run for.
 */
function* startCreation(
  request: WorkflowRequest,
  start: WorkflowStart | undefined,
  inherited: Record<string, Json> | undefined,
): Operation<Result<WorkflowRunCreation | undefined>> {
  if (request.action === "resume") {
    return Ok(undefined);
  }
  if (start === undefined) {
    return Err(new Error(`a workflow ${request.action} has no definition to run`));
  }
  const props = yield* forkProps(start, inherited);
  if (!props.ok) {
    return props;
  }
  // The descriptor and the bytes together. They were established from one read
  // of each file before the lock was taken, and the transition copies them
  // again before it validates — so what becomes durable is what was read.
  return Ok({
    definition: start.established.definition,
    sourceSnapshot: start.established.sourceSnapshot,
    props: props.value,
    ...(start.established.retrieval === undefined
      ? {}
      : { retrieval: start.established.retrieval }),
  });
}

/**
 * The properties this run is created with.
 *
 * A `start` supplies its own and nothing else. A fork begins from what the
 * source retained: a corrected definition is still a run of the same procedure,
 * and restating every property the original was started with would make
 * forking a transcription exercise. Whatever the fork itself was given
 * takes precedence, property by property — that is what "add or override"
 * means — and a property the source retained under a name the fork also wrote
 * is the fork's.
 *
 * The result is held to the *candidate* document, because that is the document
 * that will run: a property the source declared and this one does not is a
 * property this run cannot carry, and saying so here is better than letting the
 * compatibility replay report it as divergence.
 */
function* forkProps(
  start: WorkflowStart,
  inherited: Record<string, Json> | undefined,
): Operation<Result<Record<string, Json>>> {
  if (inherited === undefined) {
    return Ok(start.props);
  }
  const merged = { ...inherited, ...start.props };
  try {
    // Validated, not replaced: `validateProps` answers with a copy core has
    // filled defaults into, and a run retains what it was asked for. A `start`
    // retains no default either.
    yield* validateProps("__root__", merged, start.propsSchema);
    return Ok(merged);
  } catch (error) {
    return Err(
      new Error(
        "the properties this fork inherits do not satisfy the definition it runs: " +
          `${describeError(error)}. Supply the differing properties with the fork, ` +
          "or fork a definition that declares them.",
      ),
    );
  }
}

/**
 * What the source run retained, for a fork to begin from.
 *
 * Read through the ordinary read-only inspection surface, before the fork's
 * executor lock and before anything of the fork exists. Every other action
 * answers with nothing: a `start` has no source, and a `resume` already has the
 * properties its own run retained.
 */
function* inheritedProps(
  request: WorkflowRequest,
): Operation<Result<Record<string, Json> | undefined>> {
  if (request.action !== "fork") {
    return Ok(undefined);
  }
  const snapshot = yield* WorkflowLifecycle.operations.inspect(request.target);
  if (!snapshot.ok) {
    return snapshot;
  }
  return Ok(snapshot.value.record.props);
}

/**
 * The document this run executes, as the lifecycle authenticated it.
 *
 * Not re-read, not re-fetched, and never the file the caller pointed at. The
 * begin transition proved the source under the executor lock before it wrote
 * anything, and what it answered with is the only thing that may import: a
 * second read here would be a second source of truth about what the run is a
 * run of, and the two could differ.
 */
function executableSources(sources: RetainedDefinitionSources): Result<RetainedSources> {
  const byPath = new Map(sources.sources.map((source) => [source.path, source.bytes]));
  const entry = byPath.get(sources.definition.entrypoint);
  if (entry === undefined) {
    return Err(new Error("this run's retained source holds no entrypoint"));
  }
  const source = decodeSourceText(entry);
  if (!source.ok) {
    return source;
  }

  const components: BundleComponent[] = [];
  for (const declared of sources.definition.components ?? []) {
    const bytes = byPath.get(declared.path);
    const retained = sources.definition.sources.find((each) => each.path === declared.path);
    if (bytes === undefined || retained === undefined) {
      return Err(new Error(`this run's retained source holds no ${declared.name}`));
    }
    const content = decodeSourceText(bytes);
    if (!content.ok) {
      return content;
    }
    components.push({
      name: declared.name,
      path: declared.path,
      sourceHash: retained.sourceHash,
      content: content.value,
    });
  }
  return Ok({ source: source.value, components: Object.freeze(components) });
}

/**
 * The run value this execution is installed under.
 *
 * The run records its bundle hash and exact target; it invents no base or
 * pinned commit for a repository it never had.
 */
function installedRun(record: WorkflowRunRecord): WorkflowRun {
  const { bundleHash, targetPath } = record.definition;
  return {
    runId: record.runId,
    bundleHash,
    ...(targetPath === undefined ? {} : { targetPath }),
  };
}

/** The logical path a run's own definition names its root document by. */
function rootDocumentName(record: WorkflowRunRecord): string {
  return record.definition.entrypoint;
}

/**
 * How far this invocation has durably got.
 *
 * `running` — the document may still be running, and a torn-down scope is an
 * interruption to retain. `executed` — the document produced an outcome, so
 * teardown has nothing left to say about it whatever storage does next.
 * `settled` — the settlement committed and the status was published.
 */
interface LifecyclePhase {
  state: "running" | "executed" | "settled";
}

/**
 * Run the document, converting a failure the shared machinery did not catch.
 *
 * Whatever escapes is still this execution's outcome rather than an
 * interruption, so it is published as a failure and the interruption finalizer
 * stays out of the way.
 */
function* attempt(
  execution: WorkflowExecution,
  execute: (execution: WorkflowExecution) => Operation<Result<void>>,
): Operation<Result<void>> {
  try {
    return yield* execute(execution);
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Which candidate settled this execution. */
type Settlement =
  | { readonly kind: "document"; readonly result: Result<void> }
  | { readonly kind: "suspension"; readonly notice: SuspensionNotice };

/**
 * The retained request event one suspension published, as a stop reason.
 *
 * A reference rather than a copy. The request already crossed the secret gate
 * on its way into the journal and already carries this run's Workspace root;
 * repeating its text into lifecycle state would retain the same words twice,
 * under a column no gate reads.
 */
function* suspensionEvent(
  database: WorkflowRunDatabase,
  suspensionId: string,
): Operation<WorkflowStopReason | undefined> {
  const entries = yield* database.readJournalEntries();
  if (!entries.ok) {
    return undefined;
  }
  for (let index = entries.value.length - 1; index >= 0; index -= 1) {
    const entry = entries.value[index];
    const description = entry?.event.type === "yield" ? entry.event.description : undefined;
    if (description?.type === SUSPENSION_REQUEST && description.name === suspensionId) {
      return { kind: "journal", eventId: entry?.eventId ?? "" };
    }
  }
  return undefined;
}
