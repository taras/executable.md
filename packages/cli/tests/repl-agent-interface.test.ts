/**
 * Presenting Agent work in the REPL (#854 U1, U2, U3).
 *
 * Every row drives one real `ReplSession` over a real Journal, with a real
 * Freedom tree mounted from the real descriptions. What is under test is what a
 * person can see and reach: the order turns appear in while some are live and
 * some are recorded, what a conversation filter changes, who owns a pending
 * permission request, and which nodes a frame mounts at each accepted size.
 *
 * The document is the Story's own shape — one `<All>` with `<Spawn>` children
 * each holding an ordinary `<Session><Prompt /></Session>` — because concurrent
 * turns are the whole difficulty. Nothing here substitutes a shaped object for a
 * session, a screenshot for a frame, or a bare `<Prompt>` for a conversation.
 */

import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { race, scoped, sleep, until as untilResolved, useScope, withResolvers } from "effection";
import type { Operation, Result, Stream } from "effection";
import { DurableContext, InMemoryStream } from "@executablemd/durable-streams";
import { DEFAULT_AGENT_NAME } from "@executablemd/acp";
import { INLINE_SOURCE_PATH, useTempFileCompiler } from "@executablemd/core";
import { Agent } from "@executablemd/agent/api";
import { agentIdentityComponents, installAgentComponents } from "@executablemd/agent/host";
import type {
  AgentPromptEvent,
  AgentProviderFactory,
  PermissionMode,
  PermissionOption,
  PermissionOutcome,
  PermissionRequest,
  PromptOptions,
  Session,
} from "@executablemd/agent/api";
import type { ExecutionInstallation } from "@executablemd/core/host";

import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { ordinaryGeneratedSelection } from "../src/evaluation-profile.ts";
import { agentReferenceEvents } from "./fixtures/repl/reference.ts";
import { ENTRIES_FILE, PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { openReplSession, submitReplEntry } from "../src/repl/session.ts";
import type { ReplSession } from "../src/repl/session.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import { projectRepl } from "../src/repl/model.ts";
import { readRecords } from "../src/repl/journal.ts";
import { readdir } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import type { ReplModel } from "../src/repl/model.ts";
import {
  focusClaim,
  focusSettled,
  initialState,
  permissionSettled,
  reduceRepl,
  presentationFor,
  viewFor,
  withWorkspace,
  workspaceOf,
  SESSIONS_WINDOW,
} from "../src/repl/application.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type {
  ReplAction,
  ReplIntent,
  ReplLive,
  ReplState,
  ReplView,
} from "../src/repl/application.ts";
import { flatten, inspectionWidth, NARROW, sidebarWidth } from "../src/repl/layout.ts";
import type { ReplBounds, ReplRegion } from "../src/repl/layout.ts";
import type { ReplAdmission } from "../src/repl/layout-admission.ts";
import type { ReplPresentationContext } from "../src/repl/application.ts";
import { commitReplFrame } from "../src/repl/program.ts";
import type { ReplCommitted } from "../src/repl/program.ts";
import { useGrid, committedContext } from "./fixtures/repl/presentation.ts";
import { decodeLocation, encodeLocation, NO_LIVE, resolveLocation } from "../src/repl/route.ts";
import type { ReplRoute } from "../src/repl/route.ts";
import { installReplHost } from "../src/repl-assembly.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { ReplClock } from "../src/repl/frame.ts";
import { entryVocabulary } from "../src/repl-profile.ts";
import type { ReplExecutionProfile } from "../src/repl-profile.ts";
import { NO_PLUGINS } from "../src/plugin-host.ts";
import type { ReplOutcome } from "../src/repl/program.ts";
import { appendFile, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fields, readDescription } from "../src/repl/description.ts";
import type { ReplDescription } from "../src/repl/description.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { ReplKey } from "../src/repl/description.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import type { ReplRenderer } from "../src/repl/renderer.ts";
import { useReplTree } from "../src/repl/reconcile.ts";
import type { ReplTree } from "../src/repl/reconcile.ts";
import { sidekickAssembly } from "../src/repl/sidekick/assembly.ts";
import { pairedReplRepository } from "../src/repl/sidekick/repository.ts";
import { REPL_DIRECTORY } from "../src/repl/storage.ts";
import { createFakeAcp } from "./support/fake-acp.ts";
import { awaited } from "./support/mounted-repl.ts";
import type { MountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading, ScreenScope } from "./support/repl-page.ts";
import {
  closeDrawer,
  DRAFT,
  draftShows,
  draftText,
  drawerOpen,
  intoDraft,
  pasteDraft,
  RAIL,
  railMark,
} from "./support/screen-journeys.ts";
import { readScreen } from "./support/terminal-screen.ts";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";

const OWNER = "packages/cli/tests/repl-agent-interface.test.ts";

/** The widest accepted frame, stated here because layout keeps it private. */
const WIDE = { columns: 160, rows: 36 };
const MEDIUM = { columns: 120, rows: 30 };

/** The Story's shape: three spawned children, each its own conversation. */
const THREE_SPAWNS = [
  "<All>",
  '<Spawn><Session name="reviewer"><Prompt text="review" /></Session></Spawn>',
  '<Spawn><Session name="builder"><Prompt text="build" /></Session></Spawn>',
  '<Spawn><Session name="checker"><Prompt text="check" /></Session></Spawn>',
  "</All>",
].join("\n");

/** The child coroutine each `<Spawn>` runs on, in source order. */
const REVIEWER = "root.0";
const BUILDER = "root.1";
const CHECKER = "root.2";

/** Two conversations named after the suffixes a turn's own facts are keyed with. */
const SPAWNS_NAMED_LIKE_FACTS = [
  "<All>",
  '<Spawn><Session name="text"><Prompt text="review" /></Session></Spawn>',
  '<Spawn><Session name="stop"><Prompt text="build" /></Session></Spawn>',
  "</All>",
].join("\n");

/** More choices than the smallest accepted drawer can place at once. */
const MANY_CHOICES: readonly PermissionOption[] = [
  { optionId: "once", name: "Allow once", kind: "allow_once" },
  { optionId: "always", name: "Allow for this session", kind: "allow_always" },
  { optionId: "conversation", name: "Allow for this conversation", kind: "allow_always" },
  { optionId: "reads", name: "Allow reads only", kind: "allow_once" },
  { optionId: "no", name: "Deny once", kind: "reject_once" },
  { optionId: "never", name: "Deny for this session", kind: "reject_always" },
  { optionId: "halt", name: "Deny and stop", kind: "reject_always" },
  ...Array.from(
    { length: 30 },
    (_, at): PermissionOption => ({
      optionId: `extra-${at}`,
      name: `Additional choice ${at}`,
      kind: "allow_once",
    }),
  ),
];

/** Options named after a turn's own read-only facts. */
const NAMED_LIKE_FACTS: readonly PermissionOption[] = [
  { optionId: "text", name: "Allow the write", kind: "allow_once" },
  { optionId: "stop", name: "Stop here", kind: "reject_once" },
  { optionId: "failed", name: "Report it failed", kind: "reject_once" },
  { optionId: "whose", name: "Ask whose this is", kind: "allow_once" },
];

/** The permission drawer's own read-only rows, which are never targets. */
const drawerContentKeys = [
  "drawer:reading:anchor",
  // The call line, which is also where an arriving request puts focus.
  "drawer:permission:anchor",
  "drawer:permission:turn",
];

/** Every option kind a provider can offer, for the permission rows. */
const ALL_KINDS: readonly PermissionOption[] = [
  { optionId: "once", name: "Allow once", kind: "allow_once" },
  { optionId: "always", name: "Allow for this session", kind: "allow_always" },
  { optionId: "no", name: "Deny once", kind: "reject_once" },
  { optionId: "never", name: "Deny for this session", kind: "reject_always" },
];

/**
 * How long a step a correct engine completes immediately may go uncompleted
 * before the wait is called a deadlock.
 *
 * Never reached by a passing run: every step below is completed by the turn it
 * names. It bounds only the failure mode, so a defect that stops one turn says
 * which step it stopped at instead of hanging the suite.
 */
const DEADLOCK_MS = 10_000;

interface Signal {
  publish(): void;
  readonly published: Operation<boolean>;
}

function signal(): Signal {
  const resolvers = withResolvers<boolean>();
  let settled = false;
  return {
    publish() {
      if (!settled) {
        settled = true;
        resolvers.resolve(true);
      }
    },
    published: resolvers.operation,
  };
}

function awaiting(what: string, reached: Operation<boolean>): Operation<void> {
  return (function* () {
    const arrived = yield* race([
      reached,
      (function* (): Operation<boolean> {
        yield* sleep(DEADLOCK_MS);
        return false;
      })(),
    ]);
    if (!arrived) {
      throw new Error(`${what} never happened`);
    }
  })();
}

/** What one turn does, and where it waits while doing it. */
interface Script {
  readonly contextCompactions?: number;
  /** Hold before producing anything, which is a turn that stays queued. */
  readonly queued?: true;
  /** Hold after the first delta, which is a turn that stays streaming. */
  readonly streaming?: true;
  /**
   * Hold after the terminal event and before returning the stream's value.
   *
   * The one hold that separates finishing from recording: everything this turn
   * will ever produce has gone past, so it is terminal as far as anything
   * watching can see, while a sibling can still settle and append first.
   */
  readonly unrecorded?: true;
  /** Ask for one permission before producing anything. */
  readonly permission?: {
    readonly toolCallId: string;
    readonly title?: string;
    readonly kind?: string;
    readonly rawInput?: { command: string };
    readonly options?: readonly PermissionOption[];
  };
  readonly status?: "completed" | "failed" | "cancelled";
}

/** The provider these rows drive, and the gates that hold its turns. */
interface Stub {
  readonly factory: AgentProviderFactory;
  /** The outcome each permission request settled with, by tool call id. */
  readonly outcomes: Map<string, PermissionOutcome>;
  /** How many times each request was answered, by tool call id. */
  readonly answers: Map<string, number>;
  /** Wait for the turn on this child coroutine to reach the provider. */
  reached(coroutine: string): Operation<void>;
  /** Wait for the turn on this child coroutine to emit its terminal event. */
  finished(coroutine: string): Operation<void>;
  /** Let the turn on this child coroutine start. */
  start(coroutine: string): void;
  /** Let the turn on this child coroutine produce the rest of its deltas. */
  stream(coroutine: string): void;
  /** Let the turn on this child coroutine return, which records it. */
  record(coroutine: string): void;
}

function createStub(script: Record<string, Script> = {}): Stub {
  const signals = new Map<string, Signal>();
  const slot = (name: string): Signal => {
    const existing = signals.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const created = signal();
    signals.set(name, created);
    return created;
  };

  const stub: Stub = {
    outcomes: new Map(),
    answers: new Map(),
    reached(coroutine) {
      return awaiting(
        `the turn on ${coroutine} reaching the provider`,
        slot(`@${coroutine}`).published,
      );
    },
    finished(coroutine) {
      return awaiting(
        `the turn on ${coroutine} reaching its terminal event`,
        slot(`~${coroutine}`).published,
      );
    },
    start(coroutine) {
      slot(`>${coroutine}`).publish();
    },
    stream(coroutine) {
      slot(`#${coroutine}`).publish();
    },
    record(coroutine) {
      slot(`!${coroutine}`).publish();
    },
    factory: function* (options) {
      yield* Agent.around(
        {
          // deno-lint-ignore require-yield
          *agent([name]) {
            return name ?? options.defaultAgent ?? "stub-agent";
          },
          // deno-lint-ignore require-yield
          *session([routed]) {
            const name = typeof routed === "string" ? routed : routed?.name;
            return { sessionKey: `stub:${name ?? "default"}`, cwd: "/stub" };
          },
          // deno-lint-ignore require-yield
          *prompt([content, promptOptions]) {
            return one(
              stub,
              script[content] ?? {},
              slot,
              content,
              promptOptions,
              options.defaultAgent,
            );
          },
        },
        { at: "min" },
      );
    },
  };
  return stub;
}

/** One turn's cold stream, held at whichever gates its script asks for. */
function one(
  stub: Stub,
  script: Script,
  slot: (name: string) => Signal,
  content: string,
  options: PromptOptions | undefined,
  defaultAgent: string | undefined,
): Stream<AgentPromptEvent, string> {
  return {
    *[Symbol.iterator]() {
      const routed = options?.session;
      const session: Session =
        typeof routed === "object" && routed !== null && "sessionKey" in routed
          ? routed
          : { sessionKey: "stub:default", cwd: "/stub" };
      const agent =
        typeof options?.agent === "string" ? options.agent : (defaultAgent ?? "stub-agent");
      let stage = 0;
      let compactions = script.contextCompactions ?? 0;
      let announced = false;
      let asked = false;
      // Which turn this is. Two spawns may be written identically and may reach
      // the provider in either order, so the child coroutine its `<Spawn>` was
      // given in source order is the only stable way to name one.
      let where = "";
      let held = false;
      return {
        *next() {
          if (!announced) {
            announced = true;
            where = (yield* useScope()).get(DurableContext)?.coroutineId ?? "";
            slot(`@${where}`).publish();
            if (script.queued === true) {
              yield* awaiting(`the turn on ${where} being started`, slot(`>${where}`).published);
            }
          }
          if (stage === 0) {
            stage = 1;
            return { done: false, value: { type: "started", agent, session } };
          }
          if (!asked) {
            asked = true;
            // Asked after `started`, which is when a provider knows which
            // conversation it is in — so the request belongs to a turn that can
            // say whose it is.
            const wanted = script.permission;
            if (wanted !== undefined) {
              const request: PermissionRequest = {
                session,
                toolCall: {
                  toolCallId: wanted.toolCallId,
                  rawInput: wanted.rawInput,
                  ...(wanted.title === undefined ? {} : { title: wanted.title }),
                  ...(wanted.kind === undefined ? {} : { kind: wanted.kind }),
                },
                options: wanted.options ?? ALL_KINDS,
              };
              const outcome = yield* Agent.operations.requestPermission(request);
              stub.outcomes.set(wanted.toolCallId, outcome);
              stub.answers.set(wanted.toolCallId, (stub.answers.get(wanted.toolCallId) ?? 0) + 1);
            }
          }
          if (stage === 1 && compactions > 0) {
            compactions--;
            return { done: false, value: { type: "context_compacted" } };
          }
          if (stage === 1) {
            stage = 2;
            return { done: false, value: { type: "text_delta", text: `${content} ` } };
          }
          if (stage === 2) {
            stage = 3;
            if (script.streaming === true) {
              yield* awaiting(
                `the turn on ${where} being allowed to finish streaming`,
                slot(`#${where}`).published,
              );
            }
            return { done: false, value: { type: "text_delta", text: "done" } };
          }
          if (stage === 3) {
            stage = 4;
            slot(`~${where}`).publish();
            return {
              done: false,
              value: { type: "terminal", status: script.status ?? "completed" },
            };
          }
          if (script.unrecorded === true && !held) {
            held = true;
            yield* awaiting(
              `the turn on ${where} being allowed to record`,
              slot(`!${where}`).published,
            );
          }
          return { done: true, value: `${content} done` };
        },
      };
    },
  };
}

/** Install the provider on this scope, the way a host installs one. */
function* useStub(stub: Stub): Operation<void> {
  yield* installAgentComponents({
    defaultAgent: "stub-agent",
    rootProvider: {
      factory: stub.factory,
      options: { defaultAgent: "stub-agent", permissionMode: "deny-all" },
    },
  });
}

/**
 * The profile these rows' program runs under.
 *
 * `approve-reads` is the mode that leaves a non-read decision to a person, which
 * is the only way a request reaches this screen at all.
 */
const PROFILE: ReplExecutionProfile = {
  includes: [],
  installations: [{ components: agentIdentityComponents() }],
  generated: ordinaryGeneratedSelection(),
  permissionMode: "approve-reads",
  // No row here opens a Sidekick conversation, so the selection is the one an
  // unconfigured command settles.
  sidekickAgent: DEFAULT_AGENT_NAME,
  // Declared because a profile carries one, and never installed: no row here
  // opens a Sidekick conversation.
  sidekickAssembly: sidekickAssembly(DEFAULT_AGENT_NAME, {}),
  plugins: NO_PLUGINS.plugins.map((plugin) => plugin.name),
  vocabulary: entryVocabulary([]),
};

function installations(): readonly ExecutionInstallation[] {
  return [{ components: agentIdentityComponents() }];
}

function execution(stream: InMemoryStream): ReplExecution {
  return { id: "agent-interface", stream };
}

/** The session, or the refusal that means there is nothing to drive. */
function granted(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/** This process's overlay, exactly as the program reads it into a view. */
function liveReading(session: ReplSession): ReplLive {
  return {
    output: session.overlay.output,
    question: session.overlay.question,
    expansion: session.expansion.state,
    pausable: session.controller !== undefined,
    running: session.live,
    agent: session.agent,
    lifecycle: NO_LIFECYCLE,
  };
}

/** The view this state reads as, or the failure that stopped it. */
function reading(
  state: ReplState,
  session: ReplSession,
  size = WIDE,
  focused?: string,
  model: ReplModel = session.model,
): ReplView {
  const resolved = viewFor(state, model, liveReading(session), size, focused);
  if (!resolved.ok) {
    throw resolved.error;
  }
  return resolved.value;
}

/** This journal, projected at the position a frozen route names. */
function* projectedAt(holder: ReplExecution, marker: string): Operation<ReplModel> {
  const projected = projectRepl(yield* holder.stream.readAll(), marker);
  if (!projected.ok) {
    throw projected.error;
  }
  return projected.value;
}

/** Every described row, flattened, with its key and label. */
function rowsOf(descriptions: readonly ReplDescription<ReplAction>[]): Array<{
  key: string;
  label: string;
}> {
  const found: Array<{ key: string; label: string }> = [];
  const walk = (description: ReplDescription<ReplAction>): void => {
    const read = readDescription(description);
    const named = fields(read.input);
    const label = named?.["label"] ?? named?.["text"] ?? "";
    found.push({ key: read.key, label: typeof label === "string" ? label : "" });
    for (const child of read.children ?? []) {
      walk(child);
    }
  };
  for (const description of descriptions) {
    walk(description);
  }
  return found;
}

/**
 * Measure one view with a real engine pair, as the product does.
 *
 * A window's rows are the rows the measurement left room for, so a test asking
 * what a view describes has to measure it.
 */
function* measuring<T>(
  size: ReplTerminalSize,
  engine: ReplRenderer | undefined,
  body: (renderer: ReplRenderer) => Operation<T>,
): Operation<T> {
  if (engine !== undefined) {
    return yield* body(engine);
  }
  return yield* scoped(function* (): Operation<T> {
    return yield* body(yield* useReplRenderer(size));
  });
}

/** What one view's frame settled on: its measured widths and its admission. */
function* contextOf(view: ReplView, engine?: ReplRenderer): Operation<ReplPresentationContext> {
  return yield* measuring(view.size, engine, (renderer) => committedContext(renderer, view));
}

/** The described rows of one view, measured. */
function* describedBy(view: ReplView, engine?: ReplRenderer) {
  return rowsOf(presentationFor(view, yield* contextOf(view, engine)).descriptions);
}

/**
 * What this state admits at this size, which is what a scroll moves within.
 *
 * Measured for the state the action is answered at, which is what the program
 * does before it reduces: a window moves within the capacity the screen is
 * showing, not one left over from an earlier size or reading.
 */
function* admissionOf(
  state: ReplState,
  session: ReplSession,
  size = NARROW,
  model: ReplModel = session.model,
  engine?: ReplRenderer,
): Operation<ReplAdmission> {
  const view = reading(state, session, size, undefined, model);
  return (yield* contextOf(view, engine)).admission;
}

/** The keys this state describes, in order. */
function* keysOf(view: ReplView, engine?: ReplRenderer): Operation<string[]> {
  return (yield* describedBy(view, engine)).map((one) => one.key);
}

/**
 * One committed frame, as a test reads it back.
 *
 * Everything here comes from the frame that was drawn: which boxes the manifest
 * placed, which of them mounted a live node, the geometry the engine gave each
 * one, and the bytes it wrote.
 */
interface Frame {
  readonly committed: ReplCommitted;
  /** The bytes this frame presented. */
  readonly bytes: Uint8Array;
  /** The live node one placed key mounted, or none. */
  node(key: string): string | undefined;
  /** Whether this frame placed that key and offered it to a pointer. */
  targetable(key: string): boolean;
  /** The cell one placed row contributed. */
  cell(key: string): string | undefined;
  /** Where one placed row's own cell landed. */
  boundsOf(key: string): ReplBounds | undefined;
  /** The keys this frame placed in one region, in layout order. */
  inRegion(name: ReplRegion): string[];
  /** Where one named region landed. */
  region(name: ReplRegion): ReplBounds | undefined;
  /** Every key this frame placed. */
  readonly keys: readonly string[];
}

/** Mount one view and draw it, exactly the way the program does. */
function* drawn(
  tree: ReplTree<ReplAction>,
  view: ReplView,
  engine?: ReplRenderer,
): Operation<Frame> {
  const committed = yield* measuring(view.size, engine, (renderer) =>
    commitReplFrame(tree, renderer, view, 0, undefined),
  );
  if (!committed.ok) {
    throw committed.error;
  }
  const mounted = new Set(tree.mounted());
  const nodeByKey = new Map<string, string>();
  for (const node of mounted) {
    const key = tree.keyOf(node);
    if (key !== undefined) {
      nodeByKey.set(key, node);
    }
  }
  const placed: Array<{ key: string; node: string; control: boolean; region?: ReplRegion }> = [];
  for (const box of flatten(committed.value.manifest.root)) {
    if (box.key === undefined) {
      continue;
    }
    const node = nodeByKey.get(box.key);
    if (node !== undefined) {
      placed.push({ key: box.key, node, control: box.control, region: box.region });
    }
  }
  const byKey = new Map(placed.map((one) => [one.key, one]));
  const { map } = committed.value.rendered;
  return {
    committed: committed.value,
    bytes: committed.value.rendered.output,
    node: (key: string) => byKey.get(key)?.node,
    targetable: (key: string) => byKey.get(key)?.control === true,
    cell(key: string) {
      const node = byKey.get(key)?.node;
      if (node === undefined) {
        return undefined;
      }
      return tree.frame().cells.find((one) => one.node === node)?.cell;
    },
    boundsOf(key: string) {
      const node = byKey.get(key)?.node;
      return node === undefined ? undefined : map.boundsOf(node);
    },
    inRegion: (name: ReplRegion) =>
      placed.filter((one) => one.region === name).map((one) => one.key),
    region(name: ReplRegion) {
      const found = committed.value.manifest.regions.find((one) => one.region === name);
      return found === undefined ? undefined : map.regionOf(found.id);
    },
    keys: Object.freeze(placed.map((one) => one.key)),
  };
}

/** Commit one view into the real tree, refusing to assert past a rejected set. */
function* applied(
  tree: ReplTree<ReplAction>,
  view: ReplView,
  engine?: ReplRenderer,
): Operation<void> {
  yield* drawn(tree, view, engine);
}

/** The key of whatever holds focus now, as the root reads it. */
function keyed(tree: ReplTree<ReplAction>): string | undefined {
  const node = tree.focused();
  return node === undefined ? undefined : tree.keyOf(node);
}

/** Every mounted node's key, in canonical order. */
function mountedKeys(tree: ReplTree<ReplAction>): string[] {
  return tree.mounted().map((id) => tree.keyOf(id) ?? "");
}

/**
 * Point at one key the way the renderer's map resolves a pointer.
 *
 * Through the frame rather than through the tree: a row the frame did not place,
 * or placed and did not offer, is not in the map at all, so reaching for the
 * node directly would prove something no pointer can do.
 */
function* pointed(tree: ReplTree<ReplAction>, frame: Frame, key: string): Operation<ReplAction> {
  const node = frame.node(key);
  if (node === undefined) {
    throw new Error(`this frame placed no cell for ${key}`);
  }
  if (!frame.targetable(key)) {
    throw new Error(`${key} is placed but is in no target map`);
  }
  const dispatched = yield* tree.dispatch({
    kind: "pointer",
    target: node,
    frame: tree.frame().id,
  });
  if (!dispatched.ok || dispatched.value.outcome !== "action") {
    throw new Error(`the pointer on ${key} produced no action`);
  }
  return dispatched.value.action;
}

/** One action, reduced at one size, refusing to carry a refusal forward. */
function* acted(
  state: ReplState,
  action: ReplAction,
  session: ReplSession,
  size = NARROW,
  engine?: ReplRenderer,
): Operation<ReplState> {
  // Measured for the state this action is answered at, which is what the program
  // does before it reduces.
  const view = reading(state, session, size);
  const next = reduceRepl(
    state,
    action,
    session.model,
    liveReading(session),
    (yield* contextOf(view, engine)).admission,
  );
  if (next.state.refusal !== undefined) {
    throw new Error(`${action.kind} was refused: ${next.state.refusal}`);
  }
  return next.state;
}

/** The Sessions rows this view describes, in order. */
function* sessionKeysOf(view: ReplView, engine?: ReplRenderer): Operation<string[]> {
  return (yield* keysOf(view, engine)).filter(
    (key) => key.startsWith("sessions:") && key !== "sessions:heading",
  );
}

/** The permission choices this view's drawer describes, in order. */
function* drawerKeysOf(view: ReplView, engine?: ReplRenderer): Operation<string[]> {
  return (yield* keysOf(view, engine)).filter((key) => key.startsWith("drawer:permission:choice:"));
}

/** The same state carrying one draft, which is where a location gets long. */
function withDraft(state: ReplState, draft: string): ReplState {
  return Object.freeze({
    ...state,
    draft,
    route: Object.freeze({ ...state.route, draft }),
  });
}

/**
 * Commit one view through this renderer and keep the bytes it wrote.
 *
 * The same engine across calls, so the display-diff state between two frames is
 * the product's own: what a later frame writes is the difference from the frame
 * before it, which is the whole point of asking.
 */
function* painted(
  renderer: ReplRenderer,
  tree: ReplTree<ReplAction>,
  view: ReplView,
): Operation<Uint8Array> {
  return (yield* drawn(tree, view, renderer)).bytes;
}

/** The keys this view describes with one `select`, which is what a row asks for. */
function* keysSelecting(view: ReplView, select: string): Operation<string[]> {
  const found: string[] = [];
  const walk = (description: ReplDescription<ReplAction>): void => {
    const read = readDescription(description);
    if (fields(read.input)?.["select"] === select) {
      found.push(read.key);
    }
    for (const child of read.children) {
      walk(child);
    }
  };
  for (const description of presentationFor(view, yield* contextOf(view)).descriptions) {
    walk(description);
  }
  return found;
}

/** Everything inside the drawer's window, which is what moving it changes. */
function* drawerWindowOf(view: ReplView): Operation<string[]> {
  return (yield* keysOf(view)).filter((key) => key.startsWith("drawer:permission:"));
}

/** Scroll the Sessions window until it is showing this row, or say it never did. */
function* scrolledTo(state: ReplState, session: ReplSession, key: string): Operation<ReplState> {
  let at = state;
  for (let press = 0; press < 60; press += 1) {
    if ((yield* sessionKeysOf(reading(at, session, NARROW))).includes(key)) {
      return at;
    }
    const next = yield* acted(at, { kind: "scroll-sessions", delta: 1 }, session);
    if (next.viewports.sessions === at.viewports.sessions) {
      break;
    }
    at = next;
  }
  throw new Error(`the Sessions window never reached ${key}`);
}

/** The mounted node this key names, or none. */
function nodeOf(tree: ReplTree<ReplAction>, key: string): string | undefined {
  return tree.mounted().find((id) => tree.keyOf(id) === key);
}

/** Activate the focused control, and answer what it asked for. */
function* activate(tree: ReplTree<ReplAction>): Operation<ReplAction> {
  const dispatched = yield* tree.dispatch({ kind: "key", key: "Enter" });
  if (!dispatched.ok || dispatched.value.outcome !== "action") {
    throw new Error("the focused control produced no action");
  }
  return dispatched.value.action;
}

/** Activate the control this key names with a pointer, against the drawn frame. */
function* clicked(tree: ReplTree<ReplAction>, key: string): Operation<ReplAction> {
  const node = nodeOf(tree, key);
  if (node === undefined) {
    throw new Error(`no mounted node is keyed ${key}`);
  }
  const dispatched = yield* tree.dispatch({
    kind: "pointer",
    target: node,
    frame: tree.frame().id,
  });
  if (!dispatched.ok || dispatched.value.outcome !== "action") {
    throw new Error(`the pointer on ${key} produced no action`);
  }
  return dispatched.value.action;
}

/** Every turn control this view draws, in the order it draws them. */
/**
 * A turn's own key may hold colons — a recorded one is keyed by its marker — so
 * its detail lines are told apart by what they end with rather than by counting
 * separators.
 */
const DETAILS = [":whose", ":text", ":stop", ":failed"];

function* turnRows(view: ReplView): Operation<Array<{ key: string; label: string }>> {
  return (yield* describedBy(view)).filter(
    (one) =>
      one.key.startsWith("sessions:turn:") && !DETAILS.some((suffix) => one.key.endsWith(suffix)),
  );
}

/** Every conversation control this view offers, sorted so order is its own row. */
function* conversationRows(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter((one) => one.key.startsWith("sessions:conversation:"))
    .map((one) => one.key)
    .sort();
}

/**
 * Whether this row's label shows this prompt, whole or shortened to fit.
 *
 * A row is fitted to the width the frame measured for it, and a sidebar is
 * thirty-two columns: a turn whose state takes twenty-seven of them leaves the
 * prompt a couple, marked where it was cut. So a lookup by prompt asks whether
 * the row shows that prompt rather than whether it holds every letter of it.
 */
function showsPrompt(label: string, prompt: string): boolean {
  if (label.includes(prompt)) {
    return true;
  }
  for (let kept = prompt.length - 1; kept >= 1; kept -= 1) {
    if (label.includes(`${prompt.slice(0, kept)}…`)) {
      return true;
    }
  }
  return false;
}

/** The label of the turn control showing this prompt. */
function* labelOf(view: ReplView, prompt: string): Operation<string> {
  const row = (yield* turnRows(view)).find((one) => showsPrompt(one.label, prompt));
  if (row === undefined) {
    throw new Error(`no turn row shows the prompt "${prompt}"`);
  }
  return row.label;
}

/** One of a turn's own detail lines, by suffix, or none when it has none. */
function* detailOf(view: ReplView, prompt: string, suffix: string): Operation<string | undefined> {
  const key = yield* turnKeyed(view, prompt);
  return (yield* describedBy(view)).find((one) => one.key === `${key}:${suffix}`)?.label;
}

/** One turn row's key, by the prompt text its label starts with. */
function* turnKeyed(view: ReplView, prompt: string): Operation<string> {
  const row = (yield* turnRows(view)).find((one) => showsPrompt(one.label, prompt));
  if (row === undefined) {
    throw new Error(`no turn row shows the prompt "${prompt}"`);
  }
  return row.key;
}

/**
 * Start the three-spawn document with this script, and hand back its session.
 *
 * `approve-reads` by default, because that is the mode that leaves a decision to
 * a person: `approve-all` and `deny-all` answer everything themselves, so a
 * request would never be published and there would be nothing to present.
 */
function* asking(
  script: Record<string, Script>,
  permissionMode: PermissionMode = "approve-reads",
  source: string = THREE_SPAWNS,
  holder?: ReplExecution,
): Operation<{
  readonly session: ReplSession;
  readonly stub: Stub;
  readonly holder: ReplExecution;
}> {
  const actualHolder = holder ?? execution(yield* useJournalStream(INLINE_SOURCE_PATH));
  const stub = createStub(script);
  yield* useStub(stub);
  const session = granted(
    yield* submitReplEntry({
      execution: actualHolder,
      installations: installations(),
      generated: ordinaryGeneratedSelection(),
      permissionMode,
      source,
    }),
  );
  return { session, stub, holder: actualHolder };
}

describe("U1 — one chronology, filtered, undisturbed by the background", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("U1: retained, streaming and queued turns show together, in scheduling order", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U1: retained, streaming and queued turns show together, in scheduling order",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: {},
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        // Every turn reaches the provider before any of them is let go, so the order
        // they were scheduled in is this test's to decide rather than the
        // scheduler's.
        yield* stub.reached(REVIEWER);
        yield* stub.reached(BUILDER);
        yield* stub.reached(CHECKER);
        // The reviewer runs to its record; the builder stops mid-stream; the checker
        // never starts.
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(session, "the reviewer's turn being recorded", () => recorded(session) === 1);

        const view = reading(initialState("agents"), session);
        // Three slots, one screen: a recorded turn, a turn still streaming and a turn
        // that has not started, all present at once.
        expect(yield* turnRows(view)).toHaveLength(3);
        expect(yield* labelOf(view, "review")).toContain("completed, recorded");
        expect(yield* labelOf(view, "build")).toContain("streaming");
        expect(yield* labelOf(view, "check")).toContain("queued");
        // Each started turn says whose it is, and the queued one cannot: the provider
        // has not said which conversation it joined, and the authored
        // `<Session name>` is not an answer to that.
        expect(yield* detailOf(view, "review", "whose")).toContain("stub:reviewer");
        expect(yield* detailOf(view, "build", "whose")).toContain("stub:builder");
        expect(yield* detailOf(view, "check", "whose")).toBe(undefined);
        // So the conversations offered are exactly the two the provider started.
        expect(yield* conversationRows(view)).toEqual([
          "sessions:conversation:stub:builder",
          "sessions:conversation:stub:reviewer",
        ]);
      },
    ));

  it("U1: an earlier live turn stays before a later recorded one, and survives its own record", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U1: an earlier live turn stays before a later recorded one, and survives its own record",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        // Every turn runs to its terminal event and then waits, so which one is
        // *recorded* first is this row's to decide rather than the scheduler's.
        const { session, stub } = yield* asking(
          {
            review: { unrecorded: true },
            build: { unrecorded: true },
            check: { unrecorded: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* stub.finished(REVIEWER);
        yield* stub.finished(BUILDER);
        yield* stub.finished(CHECKER);

        // Which turn was scheduled first is the scheduler's business, so it is read
        // rather than assumed — and then the *later* one is recorded first, which is
        // the order a reader must not be shown.
        const order = [...session.agent.slots].sort((left, right) => left.order - right.order);
        const first = promptOf(session, order[0]?.key);
        const last = promptOf(session, order[order.length - 1]?.key);
        expect(first).not.toBe(last);
        stub.record(coroutineFor(last));
        yield* until(session, `${last} being recorded`, () => recorded(session) === 1);

        const before = reading(initialState("agents"), session);
        expect(yield* turnRows(before)).toHaveLength(3);
        expect(yield* labelOf(before, first)).toContain("not recorded yet");
        expect(yield* labelOf(before, last)).toContain("completed, recorded");
        // The earlier turn is still live and the later one is already in the
        // history, and the earlier one is still first. Appending the live list to
        // the retained one would put it last.
        const shown = (yield* turnRows(before)).map((one) => one.label);
        expect(shown.findIndex((label) => showsPrompt(label, first))).toBeLessThan(
          shown.findIndex((label) => showsPrompt(label, last)),
        );

        // Focus the live turn, then let it record underneath the person looking at it.
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, before);
        const mounted = yield* turnKeyed(before, first);
        {
          const owned = before;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: mounted } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        expect(keyed(tree)).toBe(mounted);

        stub.record(coroutineFor(first));
        yield* until(session, `${first} being recorded`, () => recorded(session) === 2);
        const after = reading(initialState("agents"), session, WIDE, keyed(tree));
        // The same node: publication changed where its facts come from, not which
        // turn a person is looking at.
        expect(yield* turnKeyed(after, first)).toBe(mounted);
        expect(yield* turnRows(after)).toHaveLength(3);
        expect(yield* labelOf(after, first)).toContain("completed, recorded");
        // And it is still in the same place, before the one that recorded first.
        const later = (yield* turnRows(after)).map((one) => one.label);
        expect(later.findIndex((label) => showsPrompt(label, first))).toBeLessThan(
          later.findIndex((label) => showsPrompt(label, last)),
        );
        yield* applied(tree, after);
        expect(keyed(tree)).toBe(mounted);
      },
    ));

  it("U1: conversations are ordered by their earliest turn, and selecting one changes only the filter", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U1: conversations are ordered by their earliest turn, and selecting one changes only the filter",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(
          session,
          "both started turns reporting their conversation",
          () => started(session) === 2,
        );
        // And the queued one being observed, which is a different fact: a turn is a
        // row as soon as its Prompt is observed, and a turn held before it produces
        // anything never reports a conversation — so waiting for the two that do
        // says nothing about whether the third is there yet. This row ends by
        // counting all three under All.
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        // In the order the provider was reached, among the turns it has answered:
        // which spawn gets there first is the scheduler's business, and a queued turn
        // has no conversation to be ordered by at all.
        const [earlier, later] = startedInOrder(session);

        // Activity on the *later* conversation, so the two orders disagree: by
        // earliest turn it is still second, and by anything to do with recency it
        // would be first.
        stub.stream(coroutineFor(later));
        yield* stub.finished(coroutineFor(later));
        yield* until(session, `${later} finishing`, () => recorded(session) >= 1);

        const standing = initialState("agents");
        const view = reading(standing, session);
        expect(yield* conversationOrder(view)).toEqual([
          `sessions:conversation:stub:${whose(earlier)}`,
          `sessions:conversation:stub:${whose(later)}`,
        ]);

        // Selecting one is one semantic action carrying one key, and it moves the
        // filter and nothing else.
        const transition = reduceRepl(
          standing,
          { kind: "select-session", session: `stub:${whose(later)}` },
          session.model,
          liveReading(session),
          yield* admissionOf(standing, session, WIDE),
        );
        expect(transition.intent.kind).toBe("none");
        expect(transition.state.route).toEqual({
          ...standing.route,
          session: `stub:${whose(later)}`,
        });
        // Only the Sessions rows narrow. The entry, its scopes and the transcript are
        // the same reading they were.
        const filtered = reading(transition.state, session);
        expect((yield* turnRows(filtered)).map((one) => one.label.includes(later))).toEqual([true]);
        expect(
          (yield* keysOf(filtered)).filter(
            (key) => key.startsWith("entry:") || key.startsWith("reading:"),
          ),
        ).toEqual(
          (yield* keysOf(view)).filter(
            (key) => key.startsWith("entry:") || key.startsWith("reading:"),
          ),
        );

        // And All puts every turn back, removing only the filter.
        const cleared = reduceRepl(
          transition.state,
          { kind: "all-sessions" },
          session.model,
          liveReading(session),
          yield* admissionOf(transition.state, session, WIDE),
        );
        expect(cleared.state.route).toEqual(standing.route);
        expect(yield* turnRows(reading(cleared.state, session))).toHaveLength(3);
      },
    ));

  it("U1: background Agent work changes no route, no filter and not where focus is", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U1: background Agent work changes no route, no filter and not where focus is",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: {
              queued: true,
              // Not a read: `approve-reads` answers those itself, and what this row
              // needs is the request that reaches a person.
              permission: { toolCallId: "call-1", title: "Write a file", kind: "edit" },
            },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "both started turns", () => started(session) === 2);
        const [earlier] = startedInOrder(session);

        // Filtered to one conversation, with focus held on one exact control.
        const filtered = reduceRepl(
          initialState("agents"),
          { kind: "select-session", session: `stub:${whose(earlier)}` },
          session.model,
          liveReading(session),
        ).state;
        const before = reading(filtered, session);
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, before);
        const held = yield* turnKeyed(before, earlier);
        {
          const owned = before;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: held } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }

        // Now everything happens in the *other* turns: one starts, one asks for
        // permission, one streams and finishes.
        stub.start(CHECKER);
        yield* until(
          session,
          "the third turn asking for permission",
          () => session.agent.requests.length === 1,
        );
        const after = reading(filtered, session, WIDE, keyed(tree));
        yield* applied(tree, after);
        // The route is untouched, the filter still holds, and focus has not moved.
        expect(after.state.route).toEqual(before.state.route);
        expect(keyed(tree)).toBe(held);
        // The request arrived and opened nothing.
        expect(after.state.route.drawers).toEqual([]);
        expect(after.state.permission).toBe(undefined);
      },
    ));

  it("U1: a historical prefix shows no live turn and no live request", function* () {
    const { session, stub, holder } = yield* asking({
      review: {},
      build: { streaming: true },
      check: { queued: true, permission: { toolCallId: "call-1", kind: "edit" } },
    });
    yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
    yield* until(session, "one recorded turn", () => recorded(session) === 1);
    stub.start(CHECKER);
    yield* until(
      session,
      "the queued turn asking for permission",
      () => session.agent.requests.length === 1,
    );

    const head = reading(initialState("agents"), session);
    expect(yield* turnRows(head)).toHaveLength(3);
    const recordedTurn = session.model.turns[0];
    if (recordedTurn === undefined) {
      throw new Error("the reviewer's turn was not projected");
    }

    // Frozen at the position that turn was recorded at. A prefix is a different
    // reading of the file, and this process's live work is not in it.
    const frozen = reduceRepl(
      initialState("agents"),
      { kind: "select-marker", marker: recordedTurn.marker },
      session.model,
      liveReading(session),
    ).state;
    const at = yield* projectedAt(holder, recordedTurn.marker);
    const past = reading(frozen, session, WIDE, undefined, at);
    expect(yield* turnRows(past)).toHaveLength(1);
    expect(yield* labelOf(past, recordedTurn.input)).toContain("recorded");
    // No live request is reachable there, whatever the head holds.
    expect((yield* keysOf(past)).some((key) => key.startsWith("sessions:request:"))).toBe(false);
    // And a conversation only this process knows about cannot be selected there.
    const refused = reduceRepl(
      frozen,
      { kind: "select-session", session: "stub:checker" },
      at,
      liveReading(session),
      yield* admissionOf(frozen, session, WIDE, at),
    );
    expect(refused.state.route).toEqual(frozen.route);
    expect(refused.state.refusal).toBeDefined();
  });
});

/**
 * The prompts of the turns that have started, in the order they were observed.
 *
 * Slot order, which is the order the Prompts were scheduled in — and only the
 * ones the provider has answered, because a queued turn has no conversation to
 * be ordered or filtered by.
 */
function startedInOrder(session: ReplSession): string[] {
  return [...session.agent.slots]
    .sort((left, right) => left.order - right.order)
    .map((slot) => session.agent.turns.find((turn) => turn.key === slot.key))
    .filter((turn) => turn?.sessionKey !== undefined)
    .map((turn) => turn?.prompt ?? "");
}

/** How many observed turns have been told which conversation they joined. */
function started(session: ReplSession): number {
  return session.agent.turns.filter((turn) => turn.sessionKey !== undefined).length;
}

/** The authored `<Session name>` the spawn asking this prompt routed. */
function whose(prompt: string): string {
  const named: Record<string, string> = {
    review: "reviewer",
    build: "builder",
    check: "checker",
  };
  const name = named[prompt];
  if (name === undefined) {
    throw new Error(`this document has no spawn asking "${prompt}"`);
  }
  return name;
}

/** Every conversation control, in the order this view draws them. */
function* conversationOrder(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter((one) => one.key.startsWith("sessions:conversation:"))
    .map((one) => one.key);
}

/** The prompt text the live turn or published slot with this key was asked. */
function promptOf(session: ReplSession, key: string | undefined): string {
  const live = session.agent.turns.find((turn) => turn.key === key);
  if (live !== undefined) {
    return live.prompt;
  }
  const slot = session.agent.slots.find((candidate) => candidate.key === key);
  if (slot?.last !== undefined) {
    return slot.last.prompt;
  }
  throw new Error(`no observed turn is keyed ${key}`);
}

/** The child coroutine the `<Spawn>` holding this prompt runs on. */
function coroutineFor(prompt: string): string {
  const spawned: Record<string, string> = {
    review: REVIEWER,
    build: BUILDER,
    check: CHECKER,
  };
  const coroutine = spawned[prompt];
  if (coroutine === undefined) {
    throw new Error(`this document has no spawn asking "${prompt}"`);
  }
  return coroutine;
}

/**
 * Wait until this session says `holds`, or say it never did.
 *
 * The session is read rather than a change stream: a signal delivers to whoever
 * is pulling at that moment, and these rows wait for states a turn passes
 * through. What a row waits on is monotone — a record appended, a turn observed
 * — so reading is exact.
 */
function until(session: ReplSession, what: string, holds: () => boolean): Operation<void> {
  return (function* () {
    // Bounded by time rather than by a number of turns: how many turns of the
    // loop a state takes depends on what else the machine is doing, and a count
    // that is generous on an idle machine is a flake on a busy one.
    const deadline = Date.now() + DEADLOCK_MS;
    while (!holds()) {
      if (Date.now() > deadline) {
        throw new Error(`this session never reached ${what}`);
      }
      yield* sleep(0);
    }
  })();
}

/**
 * How many Prompts this process has observed at all.
 *
 * Waited for wherever a row counts turn rows: the three spawns reach the provider
 * whenever the scheduler runs them, so a row that counted before the third one
 * was observed would be counting how fast the machine is.
 */
function observed(session: ReplSession): number {
  return session.agent.slots.length;
}

/** How many of this process's observed Prompts have been recorded. */
function recorded(session: ReplSession): number {
  return session.agent.slots.filter((slot) => slot.durable !== undefined).length;
}

describe("U2 — one action path, and one owner for a pending request", () => {
  beforeAll(() => useTempFileCompiler());

  it("U2: Enter and a pointer on the same control ask for the same thing", () =>
    captureReplEntry(
      { owner: OWNER, name: "U2: Enter and a pointer on the same control ask for the same thing" },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const standing = onSessions(session);
        const view = reading(standing, session);
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, view);

        // Every control a person can reach here, asked for twice: once with Enter on
        // the focused control, once with a pointer resolved against the frame that
        // drew it. A router that decided at the target rather than through mounted
        // dispatch would answer differently to one of them.
        const conversation = (yield* conversationOrder(view))[0];
        if (conversation === undefined) {
          throw new Error("no conversation control was drawn");
        }
        for (const key of ["sessions:all", conversation, `sessions:request:${request.key}`]) {
          {
            const owned = view;
            const seeded = viewFor(
              { ...owned.state, restore: { kind: "reveal", key: key } },
              owned.model,
              owned.live,
              owned.size,
              owned.focused,
              owned.navigation,
            );
            if (!seeded.ok) {
              throw seeded.error;
            }
            yield* applied(tree, seeded.value);
          }
          const pressed = yield* activate(tree);
          const clickedOn = yield* clicked(tree, key);
          expect(clickedOn).toEqual(pressed);
        }
        // And the same for the choices, which only exist once the drawer is open.
        const opened = reduceRepl(
          standing,
          { kind: "select-permission", request: request.key },
          session.model,
          liveReading(session),
          yield* admissionOf(standing, session, WIDE),
        ).state;
        yield* applied(tree, reading(opened, session));
        for (const choice of request.choices) {
          const key = `drawer:permission:choice:${choice.optionId}`;
          {
            const owned = reading(opened, session);
            const seeded = viewFor(
              { ...owned.state, restore: { kind: "reveal", key: key } },
              owned.model,
              owned.live,
              owned.size,
              owned.focused,
              owned.navigation,
            );
            if (!seeded.ok) {
              throw seeded.error;
            }
            yield* applied(tree, seeded.value);
          }
          const pressed = yield* activate(tree);
          const clickedOn = yield* clicked(tree, key);
          expect(clickedOn).toEqual(pressed);
          expect(pressed).toEqual({
            kind: "choose-permission",
            request: request.key,
            option: choice.optionId,
          });
        }
        // Nothing was settled by asking: an action is a question for the root.
        expect(stub.outcomes.size).toBe(0);
      },
    ));

  it("U2: projecting a pending request preserves the supplied route and focus", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U2: projecting a pending request preserves the supplied route and focus",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a started turn", () => started(session) >= 1);
        const standing = onSessions(session);
        const before = reading(standing, session);
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, before);
        const held = "sessions:all";
        {
          const owned = before;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: held } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }

        // The request arrives with somebody looking at something else.
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const after = reading(standing, session, WIDE, keyed(tree));
        yield* applied(tree, after);
        // It is there to be seen, on the turn that is waiting.
        expect(yield* keysOf(after)).toContain(`sessions:request:${request.key}`);
        expect(yield* turnKeyed(after, "build")).toBe(`sessions:turn:${request.turn}`);
        // And it opened nothing, selected nothing and took nothing.
        expect(after.state.route).toEqual(before.state.route);
        expect(after.state.permission).toBe(undefined);
        expect(keyed(tree)).toBe(held);
        expect(stub.outcomes.size).toBe(0);
      },
    ));

  it("U2: activating it opens the drawer, and one choice settles that request once", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U2: activating it opens the drawer, and one choice settles that request once",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const builderArrived = signal();
        const releaseBuilder = signal();
        // Hold Session resolution before Prompt registers the builder's live turn.
        yield* Agent.around({
          *session(args, next) {
            const [routed] = args;
            const name = typeof routed === "string" ? routed : routed?.name;
            if (name === "builder") {
              builderArrived.publish();
              yield* awaiting("the builder Session being released", releaseBuilder.published);
            }
            return yield* next(...args);
          },
        });
        const { session, stub } = yield* asking(
          {
            review: {
              streaming: true,
              permission: { toolCallId: "call-1", title: "Write", kind: "edit" },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* awaiting("the builder reaching its Session gate", builderArrived.published);
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        expect(session.agent.turns.some((turn) => turn.prompt === "build")).toBe(false);
        releaseBuilder.publish();
        yield* until(session, "both started turns", () => started(session) === 2);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const standing = onSessions(session);
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, reading(standing, session));
        {
          const owned = reading(standing, session);
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: `sessions:request:${request.key}` } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const asked = yield* activate(tree);
        expect(asked).toEqual({ kind: "select-permission", request: request.key });

        const opening = reduceRepl(
          standing,
          asked,
          session.model,
          liveReading(session),
          yield* admissionOf(standing, session, WIDE),
        );
        expect(opening.state.permission).toBe(request.key);
        // The route says a permission drawer is open and nothing about which request:
        // a live key in a location would publish an identity nothing else can use.
        expect(opening.state.route.drawers).toEqual([{ kind: "live-permission" }]);
        const location = reading(opening.state, session).location;
        expect(location).toContain("+permission");
        expect(location).not.toContain(request.key);

        // Every choice the provider offered is drawn, scoped to this session where it
        // is a lasting one.
        const drawer = reading(opening.state, session);
        const shownRows = (yield* describedBy(drawer)).filter((one) =>
          one.key.startsWith("drawer:permission:choice:"),
        );
        expect(shownRows).toHaveLength(request.choices.length);
        expect(shownRows.find((one) => one.key.endsWith("always"))?.label).toContain(
          "for this Agent session",
        );
        expect(JSON.stringify(shownRows)).not.toContain("machine");

        // Choosing one: the reducer decides, the root calls the authority once.
        yield* applied(tree, drawer);
        {
          const owned = drawer;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: "drawer:permission:choice:once" } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const chose = yield* activate(tree);
        const settling = reduceRepl(
          opening.state,
          chose,
          session.model,
          liveReading(session),
          yield* admissionOf(opening.state, session, WIDE),
        );
        expect(settling.intent).toEqual({
          kind: "settle-permission",
          request: request.key,
          option: "once",
          turn: request.turn,
        });
        expect(answer(session, settling.intent)).toBe(true);
        yield* until(session, "the request being answered", () => stub.outcomes.size === 1);
        expect(stub.outcomes.get("call-1")).toEqual({ outcome: "selected", optionId: "once" });
        expect(stub.answers.get("call-1")).toBe(1);

        // The drawer goes because the request is gone, and focus returns to the turn
        // that was waiting.
        const done = permissionSettled(settling.state, request.turn);
        expect(done.permission).toBe(undefined);
        expect(done.route.drawers).toEqual([]);
        const restored = reading(done, session, WIDE, keyed(tree));
        expect(focusClaim(restored)).toBe(`sessions:turn:${request.turn}`);
        yield* applied(tree, restored);
        expect(keyed(tree)).toBe(`sessions:turn:${request.turn}`);
        // Spent once, so traversal from there is the person's.
        expect(focusSettled(restored, keyed(tree)).restore).toBe(undefined);
        // And the other conversation is still running.
        expect(session.agent.turns.some((turn) => turn.prompt === "build")).toBe(true);
      },
    ));

  it("U2: explicit Deny cancels once when the provider only offers Allow", () =>
    captureReplEntry(
      { owner: OWNER, name: "U2: explicit Deny cancels once when the provider only offers Allow" },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: {
              streaming: true,
              permission: {
                toolCallId: "call-1",
                kind: "edit",
                options: [{ optionId: "once", name: "Allow once", kind: "allow_once" }],
              },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const opened = reduceRepl(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session.model,
          liveReading(session),
        ).state;
        const tree = yield* useReplTree<ReplAction>();
        const frame = yield* drawn(tree, reading(opened, session));
        const denial = yield* pointed(tree, frame, "drawer:permission:deny");
        expect(denial).toEqual({ kind: "deny-permission", request: request.key });
        const transition = reduceRepl(
          opened,
          denial,
          session.model,
          liveReading(session),
          yield* admissionOf(opened, session, WIDE),
        );
        expect(transition.intent).toEqual({
          kind: "settle-permission",
          request: request.key,
          option: undefined,
          turn: request.turn,
        });
        expect(transition.state.route.drawers).toEqual([{ kind: "live-permission" }]);
        expect(answer(session, transition.intent)).toBe(true);
        yield* until(session, "the request being denied", () => stub.outcomes.size === 1);
        // Denied once, by the provider's own denial rather than a rule spelled here.
        expect(stub.answers.get("call-1")).toBe(1);
        expect(stub.outcomes.get("call-1")).toEqual({ outcome: "cancelled" });
        // A second dismissal of the same key settles nothing more.
        expect(session.permissions.dismiss(request.key)).toBe(false);
        expect(stub.answers.get("call-1")).toBe(1);
        // The session is still live: dismissing one request is not cancelling it.
        expect(session.live).toBe(true);
      },
    ));

  it("U2: an unknown request or an unoffered option changes nothing and calls nobody", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U2: an unknown request or an unoffered option changes nothing and calls nobody",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const opened = reduceRepl(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session.model,
          liveReading(session),
        ).state;

        // A key this screen never selected, an option the provider never offered, and
        // a dismissal of somebody else's request: each changes no route and settles
        // nothing.
        const stale: readonly ReplAction[] = [
          { kind: "choose-permission", request: "nobody", option: "once" },
          { kind: "choose-permission", request: request.key, option: "not-offered" },
          { kind: "dismiss-permission", request: "nobody" },
        ];
        for (const action of stale) {
          const refused = reduceRepl(
            opened,
            action,
            session.model,
            liveReading(session),
            yield* admissionOf(opened, session, WIDE),
          );
          expect(refused.intent.kind).toBe("none");
          expect(refused.state.route).toEqual(opened.route);
          expect(refused.state.refusal).toBeDefined();
        }
        // The authority refuses them too, when asked directly.
        expect(session.permissions.choose("nobody", "once")).toBe(false);
        expect(session.permissions.choose(request.key, "not-offered")).toBe(false);
        expect(stub.outcomes.size).toBe(0);
      },
    ));

  it("U2: a recorded permission audit is read, never answered", function* () {
    // Reconstructed from a journal a real run recorded, because what this row owns
    // is how a *retained* audit is presented: read, with no target, no action and
    // no authority call. How a live turn comes to retain one is Slice B's, and is
    // proved there.
    const holder: ReplExecution = {
      id: "agent-audits",
      stream: new InMemoryStream([...(yield* agentReferenceEvents())]),
    };
    const session = granted(
      yield* openReplSession({
        execution: holder,
        installations: installations(),
        generated: ordinaryGeneratedSelection(),
      }),
    );
    const recordedAudits = session.model.turns.flatMap((turn) => turn.permissions);
    expect(recordedAudits.length).toBeGreaterThan(0);
    const view = reading(onSessions(session), session);
    const audits = (yield* describedBy(view)).filter((one) =>
      one.key.startsWith("sessions:audit:"),
    );
    expect(audits).toHaveLength(recordedAudits.length);
    // What it was granted and how that was answered, in the record's own words.
    expect(audits[0]?.label).toContain("granted:");
    // Readable, and nothing to activate: a record is what a turn was granted.
    const tree = yield* useReplTree<ReplAction>();
    yield* applied(tree, view);
    const node = nodeOf(tree, audits[0]?.key ?? "");
    expect(node).toBeDefined();
    const aimed = yield* tree.dispatch({
      kind: "pointer",
      target: node ?? "",
      frame: tree.frame().id,
    });
    expect(aimed.ok && aimed.value.outcome === "action").toBe(false);
    // And no request is waiting on anybody: a replay asks nobody anything.
    expect(session.agent.requests).toEqual([]);
    expect((yield* keysOf(view)).some((key) => key.startsWith("sessions:request:"))).toBe(false);
  });
});

/** The same state, on the surface a permission is answered from. */
function onSessions(session: ReplSession, state = initialState("agents")): ReplState {
  // No admission: choosing a surface moves no window, so there is nothing for a
  // measured capacity to decide here.
  const moved = reduceRepl(
    state,
    { kind: "select-surface", surface: "sessions" },
    session.model,
    liveReading(session),
  );
  if (moved.state.refusal !== undefined) {
    throw new Error(`the Sessions surface refused: ${moved.state.refusal}`);
  }
  return moved.state;
}

/**
 * Perform one settlement the way the root performs it.
 *
 * The authority and nothing else: the reducer decided, and this is the one thing
 * that holds the capability to answer.
 */
function answer(session: ReplSession, intent: ReplIntent): boolean {
  if (intent.kind !== "settle-permission") {
    throw new Error("this intent settles no permission");
  }
  return intent.option === undefined
    ? session.permissions.dismiss(intent.request)
    : session.permissions.choose(intent.request, intent.option);
}

describe("U3 — what each accepted frame mounts, and nothing else", () => {
  beforeAll(() => useTempFileCompiler());

  it("U3: wide keeps Sessions in the sidebar and leaves the other readings alone", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U3: wide keeps Sessions in the sidebar and leaves the other readings alone",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        // Two conversations, so filtering to one is observably narrower than All.
        yield* until(session, "two started turns", () => started(session) >= 2);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const tree = yield* useReplTree<ReplAction>();

        const all = onSessions(session);
        // A conversation this reading actually offers: which turns have started is
        // the scheduler's business, so the filter is chosen from what is drawn.
        const offered = (yield* conversationOrder(reading(all, session, WIDE)))[0];
        if (offered === undefined) {
          throw new Error("no conversation control was drawn");
        }
        const filtered = reduceRepl(
          all,
          { kind: "select-session", session: offered.slice("sessions:conversation:".length) },
          session.model,
          liveReading(session),
          yield* admissionOf(all, session, WIDE),
        ).state;
        expect(filtered.refusal).toBe(undefined);
        const drawered = reduceRepl(
          all,
          { kind: "select-permission", request: request.key },
          session.model,
          liveReading(session),
          yield* admissionOf(all, session, WIDE),
        ).state;

        const placed: Array<{ sessions: string[]; transcript: string[]; inspection: string[] }> =
          [];
        for (const state of [all, filtered, drawered]) {
          const view = reading(state, session, WIDE);
          const frame = yield* drawn(tree, view);
          // Read off the frame that was drawn: which keys it placed in each region.
          placed.push({
            sessions: frame.inRegion("sidebar").filter((key) => key.startsWith("sessions:")),
            transcript: frame.inRegion("transcript"),
            inspection: frame.inRegion("inspection"),
          });
        }
        // Sessions is in the sidebar at this size, and it holds the turns.
        expect(placed[0]?.sessions.some((key) => key.startsWith("sessions:turn:"))).toBe(true);
        // Modal help can change the transcript's admitted tail; its reading position
        // and the ordered content that still fits stay the same.
        expect(placed[1]?.transcript).toEqual(placed[0]?.transcript);
        const content = (keys: readonly string[]) =>
          keys.filter((key) => !key.startsWith("guidance"));
        const admitted = content(placed[2]?.transcript ?? []);
        expect(admitted.length).toBeGreaterThan(1);
        expect(admitted).toEqual(content(placed[0]?.transcript ?? []).slice(0, admitted.length));
        expect(drawered.viewports).toEqual(all.viewports);
        expect(placed[1]?.inspection).toEqual(placed[0]?.inspection);
        expect(placed[2]?.inspection).toEqual(placed[0]?.inspection);
        expect(placed[1]?.sessions).not.toEqual(placed[0]?.sessions);
      },
    ));

  it("U3: narrow Sessions mounts its own outlet and nothing of the other panes", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U3: narrow Sessions mounts its own outlet and nothing of the other panes",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a started turn", () => started(session) >= 1);
        const tree = yield* useReplTree<ReplAction>();
        const view = reading(onSessions(session), session, NARROW);
        const frame = yield* drawn(tree, view);

        // Absent, not clipped: the entry list, the transcript and the inspection
        // column are not mounted, so they are in no frame, no target map and no
        // pointer's way.
        const mounted = tree.mounted().map((id) => tree.keyOf(id) ?? "");
        for (const prefix of ["entry:", "scope:", "reading:", "binding:", "elicit:"]) {
          expect(mounted.filter((key) => key.startsWith(prefix))).toEqual([]);
          expect((yield* keysOf(view)).filter((key) => key.startsWith(prefix))).toEqual([]);
        }
        // The entry *outlet* is absent; the control that goes to it is not part of
        // that outlet and stays, because a screen a person cannot leave is not one
        // this route may put them on.
        expect(mounted.filter((key) => key.startsWith("entries:"))).toEqual(["entries:heading"]);
        const placed = frame.keys;
        expect(placed.some((key) => key.startsWith("sessions:turn:"))).toBe(true);
        expect(placed).toContain("entries:heading");
        expect(
          placed.filter((key) => key.startsWith("entry:") || key.startsWith("reading:")),
        ).toEqual([]);
        // Every target this frame offers is a control, and every one of them is
        // mounted: nothing offers itself to a pointer and then does nothing.
        for (const key of placed.filter((one) => frame.targetable(one))) {
          expect(frame.node(key)).toBe(nodeOf(tree, key));
          expect(TURN_FACT_SUFFIXES.some((suffix) => key.endsWith(suffix))).toBe(false);
        }
      },
    ));

  it("U3: narrow REPL mounts no Sessions row", () =>
    captureReplEntry(
      { owner: OWNER, name: "U3: narrow REPL mounts no Sessions row" },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a started turn", () => started(session) >= 1);
        const tree = yield* useReplTree<ReplAction>();
        // The ordinary REPL route, which is where this process starts.
        const view = reading(initialState("agents"), session, NARROW);
        yield* applied(tree, view);
        const mounted = tree.mounted().map((id) => tree.keyOf(id) ?? "");
        // No row of the Sessions reading: not a conversation, not a turn, not a
        // fact, not a request, and neither window control.
        expect(mounted.filter((key) => key.startsWith("sessions:"))).toEqual(["sessions:heading"]);
        // The entry list is what this frame is for.
        expect(mounted.some((key) => key.startsWith("entries:"))).toBe(true);
        // And the way to the other surface is drawn and pointable from here, which
        // is the whole reason it is mounted.
        const frame = yield* drawn(tree, view);
        expect(frame.keys.filter((key) => key === "sessions:heading")).toHaveLength(1);
        expect(frame.targetable("sessions:heading")).toBe(true);
      },
    ));

  it("U3: the permission drawer traps focus, offers no History launcher and hides what is behind", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U3: the permission drawer traps focus, offers no History launcher and hides what is behind",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const tree = yield* useReplTree<ReplAction>();
        const standing = onSessions(session);
        yield* applied(tree, reading(standing, session, WIDE));
        // A node behind the drawer, remembered before it opens.
        const behind = nodeOf(tree, "sessions:all");
        expect(behind).toBeDefined();

        const opened = reduceRepl(
          standing,
          { kind: "select-permission", request: request.key },
          session.model,
          liveReading(session),
          yield* admissionOf(standing, session, WIDE),
        ).state;
        const modal = yield* drawn(tree, reading(opened, session, WIDE));

        const cycle: string[] = [];
        for (let press = 0; press < 3; press += 1) {
          cycle.push(keyed(tree) ?? "");
          yield* tree.dispatch({ kind: "key", key: "Tab" });
        }
        expect(cycle).toEqual(["drawer:permission:anchor", "drawer:close", "footer:exit"]);
        // Focus opens on the reading, and coming round again enters at the choices.
        expect(keyed(tree)).toBe("drawer:permission:choice:once");
        yield* tree.dispatch({ kind: "key", key: "Backtab" });
        expect(keyed(tree)).toBe("footer:exit");
        expect(modal.targetable("footer:exit")).toBe(true);
        // The timeline offers nothing under a modal: nothing mounted, placed or aimed at.
        expect(modal.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
        expect(
          tree
            .mounted()
            .map((id) => tree.keyOf(id))
            .filter((key) => key?.startsWith("rail:")),
        ).toEqual([]);
        // And a pointer at what the drawer covers reaches nothing.
        const blocked = yield* tree.dispatch({
          kind: "pointer",
          target: behind ?? "",
          frame: tree.frame().id,
        });
        expect(blocked.ok && blocked.value.outcome === "action").toBe(false);
      },
    ));

  it("U3: every accepted frame carries one location, and too small carries only its refusal", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U3: every accepted frame carries one location, and too small carries only its refusal",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a started turn", () => started(session) >= 1);
        const tree = yield* useReplTree<ReplAction>();
        for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
          const view = reading(onSessions(session), session, size);
          const frame = yield* drawn(tree, view);
          // No dedicated location display, at any size: no candidate, no mounted
          // node, and no cell carrying it. The route itself is untouched — hidden is
          // not dropped, and it still encodes exactly as the grammar writes it.
          expect(frame.keys.filter((key) => key.startsWith("location:"))).toEqual([]);
          expect(frame.keys.map((key) => frame.cell(key) ?? "").join("")).not.toContain("xmd://");
          expect(view.location).toBe(encodeLocation(view.state.route));
        }
        // Smaller than narrow draws its refusal and offers nothing to activate.
        const tiny = yield* drawn(
          tree,
          reading(onSessions(session), session, { columns: 40, rows: 10 }),
        );
        expect(tiny.committed.manifest.profile).toBe("too-small");
        expect(tiny.committed.rendered.map.targets).toEqual([]);
      },
    ));
});

/** The suffixes a turn's own read-only facts are keyed with. */
const TURN_FACT_SUFFIXES = [":whose", ":text", ":stop", ":failed"];

describe("U2 — the program performs a permission, end to end", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());
});

describe("U4 — the loop wakes for Agent work", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("U4: queued, streaming and a waiting request each repaint on their own", function* () {
    // Every turn is held before it produces anything, so the only thing that
    // moves between the assertions below is the Agent reading: no record
    // appends, nothing is printed, nothing is asked through Elicit and
    // expansion stays where it is. If the screen changes, this is what changed
    // it.
    const stub = createStub({
      review: { queued: true, streaming: true },
      build: {
        queued: true,
        permission: { toolCallId: "call-1", title: "Write", kind: "edit" },
      },
      check: { queued: true },
    });

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* useAgentPage(stub);
      const { terminal } = page.repl;
      yield* pasteDraft(page, THREE_SPAWNS);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");

      // A stable screen: all three observed, none of them started.
      yield* page.until(
        "every turn queued",
        (one) => one.shows("review · queued") && one.shows("check · queued"),
      );

      // One turn starts. Nobody pressed anything, nothing was recorded, and the
      // screen has to say so.
      const beforeStart = terminal.presented.length;
      const keystrokes = terminal.fed;
      const startedAt = page.screen().index;
      stub.start(REVIEWER);
      const streaming = yield* page.until("the review turn streaming", (one) =>
        one.shows("review · streaming"),
      );
      expect(streaming.index).toBeGreaterThan(startedAt);
      expect(terminal.presented.length).toBeGreaterThan(beforeStart);
      expect(terminal.fed).toBe(keystrokes);
      // And only that turn moved.
      expect(page.screen().shows("check · queued")).toBe(true);

      // One turn asks for permission. The fact appears on the turn that is
      // waiting, in a frame nothing else asked for.
      const beforeAsking = terminal.presented.length;
      stub.start(BUILDER);
      // Arriving on a free screen opened the drawer without a keystroke, and
      // presenting it answered nothing.
      yield* page.until("the permission drawer", (one) => drawerOpen(one));
      expect(terminal.presented.length).toBeGreaterThan(beforeAsking);
      expect(terminal.fed).toBe(keystrokes);
      expect(terminal.fed).toBe(keystrokes);
      expect(stub.outcomes.size).toBe(0);

      yield* leave(page);
    });
  });
});

describe("U5 — navigation is outside the outlet it leaves", () => {
  beforeAll(() => useTempFileCompiler());

  it("U5: a narrow frame is left in both directions, by key and by pointer", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U5: a narrow frame is left in both directions, by key and by pointer",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a started turn", () => started(session) >= 1);

        // The narrow REPL route, which mounts the entry outlet and no Sessions row.
        const onRepl = initialState("agents");
        const tree = yield* useReplTree<ReplAction>();
        const replView = reading(onRepl, session, NARROW);
        const replFrame = yield* drawn(tree, replView);
        expect(mountedKeys(tree).filter((key) => key.startsWith("sessions:"))).toEqual([
          "sessions:heading",
        ]);

        // Enter on the control and a pointer resolved from the frame ask for the
        // same thing, and both are available from the outlet this route mounts.
        {
          const owned = replView;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: "sessions:heading" } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const pressed = yield* activate(tree);
        const aimed = yield* pointed(tree, yield* drawn(tree, replView), "sessions:heading");
        expect(pressed).toEqual({ kind: "select-surface", surface: "sessions" });
        expect(aimed).toEqual(pressed);

        // Which takes the person to Sessions, where the way back is mounted too.
        const onSessionsNow = yield* acted(onRepl, pressed, session);
        expect(onSessionsNow.route.surface).toBe("sessions");
        const sessionsView = reading(onSessionsNow, session, NARROW);
        const sessionsFrame = yield* drawn(tree, sessionsView);
        // The entry outlet is absent; the control that goes to it is not.
        expect(mountedKeys(tree).filter((key) => key.startsWith("entry:"))).toEqual([]);
        expect(mountedKeys(tree).filter((key) => key.startsWith("scope:"))).toEqual([]);
        {
          const owned = sessionsView;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: "entries:heading" } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const back = yield* activate(tree);
        expect(back).toEqual({ kind: "select-surface", surface: "entries" });
        expect(yield* pointed(tree, yield* drawn(tree, sessionsView), "entries:heading")).toEqual(
          back,
        );
        expect((yield* acted(onSessionsNow, back, session)).route.surface).toBe("entries");
      },
    ));

  it("U5: a request arriving on the other surface is still reachable from this one", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U5: a request arriving on the other surface is still reachable from this one",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true, permission: { toolCallId: "call-1", title: "Write" } },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }

        // Standing on the narrow REPL route when it arrives: no route changed, no
        // drawer opened, and the fact is not a control here.
        const onRepl = initialState("agents");
        const tree = yield* useReplTree<ReplAction>();
        const replView = reading(onRepl, session, NARROW);
        yield* applied(tree, replView);
        expect(replView.state.route).toEqual(onRepl.route);
        expect(replView.state.route.drawers).toEqual([]);

        // The person goes to Sessions through the mounted control, and the request
        // is there to activate.
        {
          const owned = replView;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: "sessions:heading" } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const moved = yield* acted(onRepl, yield* activate(tree), session);
        const sessionsView = reading(moved, session, NARROW);
        yield* applied(tree, sessionsView);
        const key = `sessions:request:${request.key}`;
        const at = yield* scrolledTo(moved, session, key);
        const view = reading(at, session, NARROW);
        yield* applied(tree, view);
        {
          const owned = view;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: key } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        expect(yield* activate(tree)).toEqual({ kind: "select-permission", request: request.key });
      },
    ));
});

describe("U6 — the Sessions reading is windowed", () => {
  beforeAll(() => useTempFileCompiler());

  it("U6: a request past the first window is reached by scrolling, and the top comes back", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U6: a request past the first window is reached by scrolling, and the top comes back",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        // Every turn asks. Which one the scheduler reaches first is its own
        // business, so what this row relies on is only that the reading is longer
        // than the smallest accepted frame can place — and one of the requests is
        // therefore past its first window.
        const { session } = yield* asking(
          {
            review: { permission: { toolCallId: "call-1", title: "Write", kind: "edit" } },
            build: { permission: { toolCallId: "call-2", title: "Move", kind: "edit" } },
            check: { permission: { toolCallId: "call-3", title: "Delete", kind: "edit" } },
          },
          undefined,
          undefined,
          entry,
        );
        // Every turn observed and started, so the reading is the whole one this row
        // is about rather than however much of it had arrived first.
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(session, "all three turns being started", () => started(session) === 3);
        yield* until(
          session,
          "all three requests waiting",
          () => session.agent.requests.length === 3,
        );

        const standing = onSessions(session);
        const whole = yield* sessionKeysOf(reading(standing, session, WIDE));
        const first = reading(standing, session, NARROW);
        const shown = yield* sessionKeysOf(first);
        // There is more reading than this frame can place, and what it places is a
        // prefix of the whole thing rather than a sample of it.
        expect(whole.length).toBeGreaterThan(shown.length);
        expect(whole.slice(0, shown.length)).toEqual(shown);

        // The exact request whose row this window does not reach.
        const request = session.agent.requests.find(
          (candidate) => !shown.includes(`sessions:request:${candidate.key}`),
        );
        if (request === undefined) {
          throw new Error("every request was inside the first window");
        }
        const key = `sessions:request:${request.key}`;
        // Past the window: not described, so not mounted, not focusable, not drawn
        // and not in any target map.
        expect(whole).toContain(key);
        expect(shown).not.toContain(key);
        const tree = yield* useReplTree<ReplAction>();
        yield* applied(tree, first);
        expect(nodeOf(tree, key)).toBe(undefined);
        expect((yield* drawn(tree, first)).node(key)).toBe(undefined);

        // Scrolling reaches it, and the control it becomes is the exact one that
        // answers this request — by pointer, resolved from the frame that drew it.
        const at = yield* scrolledTo(standing, session, key);
        const view = reading(at, session, NARROW);
        const frame = yield* drawn(tree, view);
        const placed = frame.node(key);
        expect(placed).toBeDefined();
        expect(frame.targetable(key)).toBe(true);
        expect(yield* pointed(tree, frame, key)).toEqual({
          kind: "select-permission",
          request: request.key,
        });
        // The window adds no activation controls.
        expect(frame.node("sessions:earlier")).toBeUndefined();
        expect(frame.node("sessions:later")).toBeUndefined();
        expect(frame.node("sessions:heading")).toBeDefined();

        // And scrolling back recovers what was there before, rather than leaving a
        // window that only travels one way.
        let back = at;
        for (let press = 0; press < 40 && back.viewports.sessions > 0; press += 1) {
          back = yield* acted(back, { kind: "scroll-sessions", delta: -1 }, session);
        }
        expect(back.viewports.sessions).toBe(0);
        expect(yield* sessionKeysOf(reading(back, session, NARROW))).toEqual(shown);
      },
    ));

  it("U6: the stored offset is clamped when the reading it was taken against changes", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U6: the stored offset is clamped when the reading it was taken against changes",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: { permission: { toolCallId: "call-1", title: "Write", kind: "edit" } },
            build: { permission: { toolCallId: "call-2", title: "Move", kind: "edit" } },
            check: { permission: { toolCallId: "call-3", title: "Delete", kind: "edit" } },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(session, "all three turns being started", () => started(session) === 3);
        yield* until(
          session,
          "all three requests waiting",
          () => session.agent.requests.length === 3,
        );
        const standing = onSessions(session);
        const shown = yield* sessionKeysOf(reading(standing, session, NARROW));
        const beyond = session.agent.requests.find(
          (candidate) => !shown.includes(`sessions:request:${candidate.key}`),
        );
        if (beyond === undefined) {
          throw new Error("every request was inside the first window");
        }
        const scrolled = yield* scrolledTo(standing, session, `sessions:request:${beyond.key}`);
        expect(scrolled.viewports.sessions).toBeGreaterThan(0);

        // Filtering is a different list, so the window starts again at its first
        // row rather than at a number taken against the other one.
        const filtered = yield* acted(
          scrolled,
          { kind: "select-session", session: "stub:builder" },
          session,
        );
        expect(filtered.viewports.sessions).toBe(0);
        expect((yield* acted(filtered, { kind: "all-sessions" }, session)).viewports.sessions).toBe(
          0,
        );

        // A window cannot be scrolled past the end of the reading it is over, and
        // what is stored is what is being shown: one press back moves it.
        let far = scrolled;
        for (let press = 0; press < 60; press += 1) {
          far = yield* acted(far, { kind: "scroll-sessions", delta: 1 }, session);
        }
        const furthest = far.viewports.sessions;
        const stepped = yield* acted(far, { kind: "scroll-sessions", delta: -1 }, session);
        expect(stepped.viewports.sessions).toBe(furthest - 1);
        expect(yield* sessionKeysOf(reading(stepped, session, NARROW))).not.toEqual(
          yield* sessionKeysOf(reading(far, session, NARROW)),
        );
        // Nothing about any of this reached the location.
        expect(reading(far, session, NARROW).location).not.toContain(String(furthest));
        expect(stub.outcomes.size).toBe(0);
      },
    ));

  it("U6: a draft long enough to fill the region still leaves every control placed", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U6: a draft long enough to fill the region still leaves every control placed",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { permission: { toolCallId: "call-1", title: "Write", kind: "edit" } },
            build: { streaming: true },
            // One turn runs all the way to its record, so the outlet holds a control
            // whose action is the turn's own — a position in the history that no
            // surface selector can ask for.
            check: {},
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        yield* until(session, "one turn being recorded", () => recorded(session) === 1);

        // A draft of a thousand characters, which is a location of more than a
        // thousand: at 72 columns that is more rows than the whole narrow region
        // has, so drawing all of it would take every control off the screen while
        // leaving each one mounted, focusable and reachable by nothing.
        const standing = onSessions(session);
        const drafted: ReplState = Object.freeze({
          ...standing,
          draft: "x".repeat(1000),
          route: Object.freeze({ ...standing.route, draft: "x".repeat(1000) }),
        });
        const view = reading(drafted, session, NARROW);
        expect(view.location.length).toBeGreaterThan(1000);

        const tree = yield* useReplTree<ReplAction>();
        const frame = yield* drawn(tree, view);
        const body = NARROW.rows - 7;
        expect(frame.inRegion("content").length).toBeLessThanOrEqual(body);

        // Both ways off this screen are drawn and pointable.
        for (const key of ["sessions:heading", "entries:heading"]) {
          expect(frame.node(key)).toBeDefined();
          expect(frame.targetable(key)).toBe(true);
        }
        expect(yield* pointed(tree, frame, "entries:heading")).toEqual({
          kind: "select-surface",
          surface: "entries",
        });

        // And so is the outlet the route selected — not merely present in it: a
        // control of the reading itself is placed, offered to a pointer, and asks
        // for what that turn asks for.
        const turns = frame.keys
          .filter((key) => key.startsWith("sessions:turn:"))
          .map((key) => ({ key, targetable: frame.targetable(key) }));
        expect(turns.length).toBeGreaterThan(0);
        // Every placed turn control is offered to a pointer, and the facts beneath
        // them are not.
        for (const one of turns) {
          expect(one.targetable).toBe(TURN_FACT_SUFFIXES.every((end) => !one.key.endsWith(end)));
        }

        // One of them, activated: the pointer resolved against this exact frame
        // asks for exactly what Enter on it asks for.
        const control = turns.find((one) => one.targetable);
        expect(control).toBeDefined();
        {
          const owned = view;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: control?.key ?? "" } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const pressed = yield* activate(tree);
        expect(yield* pointed(tree, yield* drawn(tree, view), control?.key ?? "")).toEqual(pressed);

        expect(frame.node("sessions:earlier")).toBeUndefined();
        expect(frame.node("sessions:later")).toBeUndefined();
        // The dedicated location shows none of itself and reserves nothing for it:
        // every row of this narrow outlet belongs to the reading.
        expect(frame.keys.filter((key) => key.startsWith("location:"))).toEqual([]);
        // Every row this frame describes is one it places: nothing is mounted with
        // nowhere to be.
        for (const key of (yield* keysOf(view)).filter((one) => one.startsWith("sessions:"))) {
          expect(frame.node(key)).toBeDefined();
        }

        // And the outlet stays usable at this size rather than merely present: the
        // recorded turn's own control is reached by walking the window, and asks
        // for a position in the history — the one action neither surface selector
        // can ask for.
        const recordedKey = (yield* keysSelecting(reading(drafted, session, WIDE), "marker")).find(
          (key) => key.startsWith("sessions:turn:"),
        );
        expect(recordedKey).toBeDefined();
        const walked = yield* scrolledTo(drafted, session, recordedKey ?? "");
        const scrolled = reading(walked, session, NARROW);
        const scrolledFrame = yield* drawn(tree, scrolled);
        expect(scrolledFrame.targetable(recordedKey ?? "")).toBe(true);
        expect((yield* pointed(tree, scrolledFrame, recordedKey ?? "")).kind).toBe("select-marker");
        // Walking it changed no location and took no control off the screen.
        expect(scrolled.location).toBe(view.location);
        for (const key of ["sessions:heading", "entries:heading"]) {
          expect(scrolledFrame.targetable(key)).toBe(true);
        }
      },
    ));

  it("U6: a shrinking draft row repaints cleanly, and is a complete row", () =>
    captureReplEntry(
      { owner: OWNER, name: "U6: a shrinking draft row repaints cleanly, and is a complete row" },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { streaming: true },
            build: { streaming: true },
            check: {},
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(session, "one turn being recorded", () => recorded(session) === 1);

        // Two drafts whose newest visible text really shrinks. Two that differed
        // only in how many identical lines they hide would leave the drawn row
        // nearly unchanged and prove no erasure of anything a reader can see: the
        // long tail here is thirty cells the short draft has to take back.
        const standing = onSessions(session);
        const LONGER = `${"x\n".repeat(1200)}longer text with removable tail`;
        const SHORTER = `${"x\n".repeat(999)}y`;
        const longer = withDraft(standing, LONGER);
        const shorter = withDraft(standing, SHORTER);

        // One renderer and one mounted tree for both commits, with nothing
        // clearing, resetting or resizing between them: the second frame is the
        // diff that the first one is the ground for.
        const tree = yield* useReplTree<ReplAction>();
        const renderer = yield* useReplRenderer(NARROW);
        /** Everything written to this one terminal, in order. */
        const written: Uint8Array[] = [];

        const first = reading(longer, session, NARROW);
        const longFrame = yield* drawn(tree, first, renderer);
        written.push(longFrame.bytes);
        // Read now rather than later: this is the cell the tree is holding, and the
        // next commit replaces it.
        const before = longFrame.cell("footer:input") ?? "";
        expect(before).toContain("longer text with removable tail");
        const longScreen = screenRows(written);

        // The same terminal, drawn again, with nothing clearing it between the two.
        const second = reading(shorter, session, NARROW);
        const shortFrame = yield* drawn(tree, second, renderer);
        written.push(shortFrame.bytes);
        const after = shortFrame.cell("footer:input") ?? "";
        expect(after).toContain("y");
        expect(after).not.toContain("1200");
        expect(after).not.toContain("removable tail");

        const shortScreen = screenRows(written);
        // The two screens really differ, which is what makes the comparison below
        // an assertion about erasure rather than a tautology.
        expect(shortScreen).not.toEqual(longScreen);

        // Cell for cell, what a renderer that had never drawn the longer reading
        // produces for the shorter one — blanks and all. This is the assertion that
        // discriminates: a row that kept the tail of what it used to carry reads
        // the same as this one until the two screens are compared.
        const fresh = yield* scoped(function* (): Operation<readonly string[]> {
          const other = yield* useReplRenderer(NARROW);
          const otherTree = yield* useReplTree<ReplAction>();
          return screenRows([yield* painted(other, otherTree, reading(shorter, session, NARROW))]);
        });
        expect(shortScreen).toEqual(fresh);

        // And the row this application described occupies the whole rectangle the
        // frame gave it. Read from the committed manifest and the copied map rather
        // than from the length of a padded label: what a label says about itself is
        // not where it was placed, and the cells past the text are exactly where a
        // shorter draft would leave old glyphs behind.
        const placed = flatten(shortFrame.committed.manifest.root).filter(
          (box) => box.key === "footer:input",
        );
        // One box for this row in the whole committed tree, so the rectangle below
        // is the row's own allocation and not one of two.
        expect(placed).toHaveLength(1);
        const bounds = shortFrame.boundsOf("footer:input");
        expect(bounds).toBeDefined();
        const box = bounds ?? { x: 0, y: 0, width: 0, height: 0 };
        // Whole cells, which is the only geometry this product draws at all.
        for (const measure of [box.x, box.y, box.width, box.height]) {
          expect(Number.isInteger(measure)).toBe(true);
        }
        expect(box.height).toBe(1);
        const footer = shortFrame.region("footer");
        expect(footer).toBeDefined();
        const inside = footer ?? { x: 0, y: 0, width: 0, height: 0 };
        expect(box.x).toBeGreaterThanOrEqual(inside.x);
        expect(box.y).toBeGreaterThanOrEqual(inside.y);
        expect(box.x + box.width).toBeLessThanOrEqual(inside.x + inside.width);
        expect(box.y + box.height).toBeLessThanOrEqual(inside.y + inside.height);
        /** The cells of this row's own allocation, text and padding alike. */
        const allocated = (rows: readonly string[]): string =>
          (rows[box.y] ?? "").padEnd(box.x + box.width, " ").slice(box.x, box.x + box.width);
        expect(allocated(shortScreen)).toBe(allocated(fresh));
        expect(allocated(shortScreen)).not.toContain("removable tail");
        expect(allocated(longScreen)).not.toBe(allocated(shortScreen));
        // One target for this row, and it is the field itself.
        expect(shortFrame.targetable("footer:input")).toBe(true);
        expect(shortFrame.keys.filter((key) => key === "footer:input")).toHaveLength(1);

        // The dedicated location is drawn nowhere, and reserves nothing: a draft
        // this long would otherwise be the longest thing on the screen.
        expect(
          (yield* describedBy(second)).filter((one) => one.key.startsWith("location:")),
        ).toEqual([]);
        expect(shortScreen.some((row) => row.includes("xmd://"))).toBe(false);
        // And the route itself is unchanged: hidden is not dropped, and the whole
        // multiline draft with its authored blank lines is still what it was.
        expect(second.location).toBe(encodeLocation(second.state.route));
        expect(second.state.draft).toBe(SHORTER);
        expect(second.state.route.draft).toBe(SHORTER);

        // And the screen is still one a person can use: both ways off it, and a
        // control of the reading itself.
        for (const key of ["sessions:heading", "entries:heading"]) {
          expect(shortFrame.targetable(key)).toBe(true);
        }
        const outlet = shortFrame.keys.filter(
          (key) => key.startsWith("sessions:turn:") && shortFrame.targetable(key),
        );
        expect(outlet.length).toBeGreaterThan(0);

        // That control is the one it says it is. A pointer and the keyboard reach
        // the same mounted node, so the two answer with the same action — the same
        // turn, not merely the same kind of act.
        const turn = outlet[0] ?? "";
        const pointer = yield* pointed(tree, shortFrame, turn);
        {
          const owned = reading(shorter, session, NARROW);
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: turn } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        expect(keyed(tree)).toBe(turn);
        expect(yield* activate(tree)).toEqual(pointer);
      },
    ));

  it("U6: the first press after a resize moves the window, not the stored number", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U6: the first press after a resize moves the window, not the stored number",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: { permission: { toolCallId: "call-1", title: "Write", kind: "edit" } },
            build: { permission: { toolCallId: "call-2", title: "Move", kind: "edit" } },
            check: { permission: { toolCallId: "call-3", title: "Delete", kind: "edit" } },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "all three Prompts being observed", () => observed(session) === 3);
        yield* until(
          session,
          "all three requests waiting",
          () => session.agent.requests.length === 3,
        );

        // As far down as the smallest frame goes.
        let at = onSessions(session);
        for (let press = 0; press < 60; press += 1) {
          at = yield* acted(at, { kind: "scroll-sessions", delta: 1 }, session);
        }
        const furthest = at.viewports.sessions;
        expect(furthest).toBeGreaterThan(0);

        // One row taller holds one row more, so the last window starts one row
        // earlier and the frame is already drawing that. The stored number is now
        // past it.
        const taller: ReplTerminalSize = { columns: NARROW.columns, rows: NARROW.rows + 1 };
        const before = yield* sessionKeysOf(reading(at, session, taller));
        const pressed = yield* acted(at, { kind: "scroll-sessions", delta: -1 }, session, taller);
        // Moved, rather than spending the press normalizing state nobody can see.
        expect(yield* sessionKeysOf(reading(pressed, session, taller))).not.toEqual(before);
        expect(pressed.viewports.sessions).toBeLessThan(furthest);
      },
    ));
});

describe("U7 — the permission drawer is windowed", () => {
  beforeAll(() => useTempFileCompiler());

  it("U7: every offered choice becomes placed and pointable, in the provider's order", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U7: every offered choice becomes placed and pointable, in the provider's order",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: {
              streaming: true,
              permission: {
                toolCallId: "call-1",
                title: "Write",
                kind: "edit",
                options: MANY_CHOICES,
              },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        expect(request.choices).toHaveLength(MANY_CHOICES.length);

        const opened = yield* acted(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session,
        );
        const tree = yield* useReplTree<ReplAction>();
        // More content than the smallest accepted drawer can place, so the first
        // window is a prefix and the rest is reached by scrolling.
        const firstWindow = yield* drawerKeysOf(reading(opened, session, NARROW));
        expect(firstWindow.length).toBeLessThan(MANY_CHOICES.length);

        const reached: string[] = [];
        let at = opened;
        for (let press = 0; press < 2 * MANY_CHOICES.length; press += 1) {
          const view = reading(at, session, NARROW);
          const frame = yield* drawn(tree, view);
          for (const choice of MANY_CHOICES) {
            const key = `drawer:permission:choice:${choice.optionId}`;
            const placed = frame.node(key);
            if (placed !== undefined && !reached.includes(choice.optionId)) {
              // Placed means pointable: a choice a person can read is a choice they
              // can take.
              expect(frame.targetable(key)).toBe(true);
              expect(yield* pointed(tree, frame, key)).toEqual({
                kind: "choose-permission",
                request: request.key,
                option: choice.optionId,
              });
              reached.push(choice.optionId);
            }
          }
          // Leaving is never scrolled away from, whatever the window is showing.
          expect(frame.node("drawer:close")).toBeDefined();
          // What the window is not showing is in no target map at all.
          for (const key of drawerContentKeys) {
            const described = (yield* keysOf(view)).includes(key);
            if (!described) {
              expect(frame.node(key)).toBe(undefined);
              expect(nodeOf(tree, key)).toBe(undefined);
            }
          }
          if (reached.length === MANY_CHOICES.length) {
            break;
          }
          at = yield* acted(at, { kind: "scroll", delta: 1 }, session);
        }
        // Every one of them, in the order the provider offered them.
        expect(reached).toEqual(MANY_CHOICES.map((choice) => choice.optionId));

        // And taking one calls the authority exactly once.
        const chose = reduceRepl(
          at,
          { kind: "choose-permission", request: request.key, option: "never" },
          session.model,
          liveReading(session),
          yield* admissionOf(at, session, NARROW),
        );
        expect(answer(session, chose.intent)).toBe(true);
        yield* until(session, "the request being answered", () => stub.outcomes.size === 1);
        expect(stub.outcomes.get("call-1")).toEqual({ outcome: "selected", optionId: "never" });
        expect(stub.answers.get("call-1")).toBe(1);
        // The window over it is gone with it: the next request opens at its own
        // first row.
        expect(permissionSettled(chose.state, request.turn).viewports.permission).toBe(0);
      },
    ));

  it("U7: Close and Escape hide a scrolled drawer, and the same request can be reopened", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U7: Close and Escape hide a scrolled drawer, and the same request can be reopened",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session, stub } = yield* asking(
          {
            review: {
              streaming: true,
              permission: {
                toolCallId: "call-1",
                title: "Write",
                kind: "edit",
                options: MANY_CHOICES,
              },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        let at = yield* acted(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session,
        );
        at = yield* acted(at, { kind: "scroll", delta: 1 }, session);
        at = yield* acted(at, { kind: "scroll", delta: 1 }, session);
        expect(at.viewports.permission).toBeGreaterThan(0);

        const tree = yield* useReplTree<ReplAction>();
        const view = reading(at, session, NARROW);
        const frame = yield* drawn(tree, view);
        // Still there, whatever the window is showing, and it hides this request
        // without answering it.
        const closing = yield* pointed(tree, frame, "drawer:close");
        expect(closing).toEqual({ kind: "dismiss-permission", request: request.key });
        const hidden = reduceRepl(
          at,
          closing,
          session.model,
          liveReading(session),
          yield* admissionOf(at, session, NARROW),
        );
        expect(hidden.intent.kind).toBe("none");
        expect(hidden.state.refusal).toBeUndefined();
        expect(hidden.state.permission).toBeUndefined();
        expect(hidden.state.route.drawers).toEqual([]);
        expect(hidden.state.viewports.permission).toBe(0);
        expect(session.agent.requests.map((one) => one.key)).toEqual([request.key]);
        expect(stub.outcomes.size).toBe(0);

        const dismissed = reduceRepl(
          at,
          { kind: "close-drawer" },
          session.model,
          liveReading(session),
          yield* admissionOf(at, session, NARROW),
        );
        expect(dismissed.intent.kind).toBe("none");
        expect(dismissed.state.permission).toBeUndefined();
        expect(dismissed.state.route.drawers).toEqual([]);
        expect(stub.outcomes.size).toBe(0);
        const reopened = yield* acted(
          dismissed.state,
          { kind: "select-permission", request: request.key },
          session,
        );
        expect(reopened.permission).toBe(request.key);
        expect(session.live).toBe(true);
      },
    ));

  it("U7: the first press after a resize moves the drawer, not the stored number", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U7: the first press after a resize moves the drawer, not the stored number",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: {
              streaming: true,
              permission: {
                toolCallId: "call-1",
                title: "Write",
                kind: "edit",
                options: MANY_CHOICES,
              },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        let at = yield* acted(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session,
        );
        for (let press = 0; press < 20; press += 1) {
          at = yield* acted(at, { kind: "scroll", delta: 1 }, session);
        }
        const furthest = at.viewports.permission;
        expect(furthest).toBeGreaterThan(0);

        // One row taller holds one row more, so the last window starts one row
        // earlier and the drawer is already showing that. The stored number is now
        // past it, and the first press has to move what is drawn.
        const taller: ReplTerminalSize = { columns: NARROW.columns, rows: NARROW.rows + 1 };
        const before = yield* drawerWindowOf(reading(at, session, taller));
        const pressed = yield* acted(at, { kind: "scroll", delta: -1 }, session, taller);
        expect(yield* drawerWindowOf(reading(pressed, session, taller))).not.toEqual(before);
        expect(pressed.viewports.permission).toBeLessThan(furthest);
      },
    ));
});

describe("U8 — a target is a control, whatever its key is spelled", () => {
  beforeAll(() => useTempFileCompiler());

  it("U8: values named like a turn's facts are still pointer-equivalent to Enter", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "U8: values named like a turn's facts are still pointer-equivalent to Enter",
      },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        // Conversations named after the suffixes a turn's own read-only facts carry,
        // and options named the same way: a rule about spelling would take the
        // pointer away from every one of them.
        const { session } = yield* asking(
          {
            review: {
              streaming: true,
              permission: {
                toolCallId: "call-1",
                title: "Write",
                kind: "edit",
                options: NAMED_LIKE_FACTS,
              },
            },
            build: { streaming: true },
          },
          "approve-reads",
          SPAWNS_NAMED_LIKE_FACTS,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }

        const standing = onSessions(session);
        const tree = yield* useReplTree<ReplAction>();
        const view = reading(standing, session, WIDE);
        const frame = yield* drawn(tree, view);

        // A conversation whose provider key ends in `:text`.
        const conversation = "sessions:conversation:stub:text";
        expect(yield* keysOf(view)).toContain(conversation);
        {
          const owned = view;
          const seeded = viewFor(
            { ...owned.state, restore: { kind: "reveal", key: conversation } },
            owned.model,
            owned.live,
            owned.size,
            owned.focused,
            owned.navigation,
          );
          if (!seeded.ok) {
            throw seeded.error;
          }
          yield* applied(tree, seeded.value);
        }
        const pressed = yield* activate(tree);
        expect(pressed).toEqual({ kind: "select-session", session: "stub:text" });
        expect(yield* pointed(tree, yield* drawn(tree, view), conversation)).toEqual(pressed);

        // And every option named after one of those facts.
        const opened = yield* acted(
          standing,
          { kind: "select-permission", request: request.key },
          session,
        );
        const drawer = reading(opened, session, WIDE);
        const drawerFrame = yield* drawn(tree, drawer);
        for (const choice of NAMED_LIKE_FACTS) {
          const key = `drawer:permission:choice:${choice.optionId}`;
          {
            const owned = drawer;
            const seeded = viewFor(
              { ...owned.state, restore: { kind: "reveal", key: key } },
              owned.model,
              owned.live,
              owned.size,
              owned.focused,
              owned.navigation,
            );
            if (!seeded.ok) {
              throw seeded.error;
            }
            yield* applied(tree, seeded.value);
          }
          const chose = yield* activate(tree);
          expect(chose).toEqual({
            kind: "choose-permission",
            request: request.key,
            option: choice.optionId,
          });
          expect(yield* pointed(tree, yield* drawn(tree, drawer), key)).toEqual(chose);
        }
      },
    ));

  it("U8: a fact is read, not activated, wherever it is drawn", () =>
    captureReplEntry(
      { owner: OWNER, name: "U8: a fact is read, not activated, wherever it is drawn" },
      "agent-interface",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { session } = yield* asking(
          {
            review: {
              streaming: true,
              permission: { toolCallId: "call-1", title: "Write", kind: "edit" },
            },
            build: { streaming: true },
            check: { queued: true },
          },
          undefined,
          undefined,
          entry,
        );
        yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
        const request = session.agent.requests[0];
        if (request === undefined) {
          throw new Error("no request was published");
        }
        const tree = yield* useReplTree<ReplAction>();

        // On the REPL surface the pending request is a fact: the grammar answers one
        // on Sessions, so a control here would be a target that refuses.
        const onRepl = reading(initialState("agents"), session, WIDE);
        const replFrame = yield* drawn(tree, onRepl);
        const fact = replFrame.node(`sessions:request:${request.key}`);
        expect(fact).toBeDefined();
        expect(replFrame.targetable(`sessions:request:${request.key}`)).toBe(false);

        // Inside the drawer, what a person decides *about* is read the same way.
        const opened = yield* acted(
          onSessions(session),
          { kind: "select-permission", request: request.key },
          session,
        );
        const drawer = reading(opened, session, WIDE);
        const drawerFrame = yield* drawn(tree, drawer);
        for (const key of drawerContentKeys) {
          expect(drawerFrame.node(key)).toBeDefined();
          expect(drawerFrame.targetable(key)).toBe(false);
        }
        // A turn's own facts and a retained audit are lines wherever they appear.
        const sessions = reading(onSessions(session), session, WIDE);
        const sessionsFrame = yield* drawn(tree, sessions);
        for (const key of sessionsFrame.keys) {
          if (TURN_FACT_SUFFIXES.some((suffix) => key.endsWith(suffix))) {
            expect(sessionsFrame.targetable(key)).toBe(false);
          }
        }
      },
    ));
});

/** Wait until the provider has been told one decision, or say it never was. */
function* answered(stub: Stub, toolCallId: string): Operation<void> {
  yield* awaited(`the provider being told what was decided about ${toolCallId}`, () =>
    stub.outcomes.has(toolCallId),
  );
}

/** The option a person chooses to allow it this once, as the drawer offers it. */
const ALLOW_ONCE = "Allow once";

/**
 * The row the sidebar's two tabs are drawn on, which is the way to either.
 *
 * Found by the tab that is always drawn there: the guidance row names a tab too
 * — "open Sessions" is what it says while a request waits behind one — so a tab
 * is pressed on the row that holds both of them.
 */
const TABS: ScreenScope = { onRow: "Rounds" };

/** The command's outcome, once the person is gone and the command has returned. */
function* leave(page: ReplPage): Operation<ReplOutcome> {
  page.repl.terminal.end();
  yield* awaited("the command returning", () => page.repl.outcome() !== undefined);
  const returned = page.repl.outcome();
  if (returned === undefined || !returned.ok) {
    throw returned?.error ?? new Error("the command never returned");
  }
  return returned.value;
}

/**
 * The real command on the program harness below, driven as a page.
 *
 * The host is this suite's own: a temporary data root, and the stub installed
 * as the entry agent's provider. The page runs the command for the profile
 * built here.
 */
function* useAgentPage(
  stub: Stub,
  size: ReplTerminalSize = WIDE,
): Operation<{ readonly page: ReplPage; readonly hostRoot: string }> {
  yield* immediateClock();
  yield* useStub(stub);
  const hostRoot = yield* useTemporaryHost();
  const root = join(hostRoot, ...REPL_DIRECTORY);
  const host: MountedHost = {
    root,
    // Required by MountedHost and never wired: the entry agent here is the stub, and
    // no row opens a Sidekick conversation.
    fake: createFakeAcp(),
    profile: {
      projectCwd: process.cwd(),
      *finalize(): Operation<ReplExecutionProfile> {
        return PROFILE;
      },
    },
    repository: pairedReplRepository(root),
    gate: undefined,
    operations: undefined,
  };
  return { page: yield* useReplPage({ host, size }), hostRoot };
}

/** The rows a real terminal shows after these bytes, at the narrowest accepted size. */
function screenRows(written: readonly Uint8Array[]): string[] {
  return readScreen(NARROW, written, (screen) => screen.rows());
}

/** A clock the test moves, so nothing in this suite waits on real time. */
function immediateClock(): Operation<void> {
  return ReplClock.around(
    {
      // deno-lint-ignore require-yield
      *now(): Operation<number> {
        return 0;
      },
      // deno-lint-ignore require-yield
      *wait(): Operation<void> {
        // Returns at once: this product draws when something changed, so the
        // frame interval is the only thing being skipped.
      },
    },
    { at: "min" },
  );
}

/** A REPL host over a temporary directory nothing else uses. */
function* useTemporaryHost(): Operation<string> {
  // Created and removed by the scope that uses it, like the terminal and the
  // session beside it. A row that leaves a data root behind has not finished
  // owning what it made, however green it is.
  const root = yield* useTempDirectory("xmd-repl-agents-");
  yield* installReplHost({
    dataRoot: () => root,
    identify: () => randomBytes(8).toString("hex"),
    createExclusive: (path) => open(path, "wx").then((handle) => handle.close()),
    appendRecord: (path, record) => appendFile(path, record),
  });
  return root;
}

/**
 * One Prompt in one conversation, written at the same place whatever it asks.
 *
 * The two spellings differ only inside the quotes, so each entry's Prompt sits at
 * the same offset and both are journaled under the same durable name. That is
 * ordinary rather than damaged — a durable name says where a Prompt was written,
 * and every entry is its own execution — and it is the collision this row exists
 * for.
 */
function onePromptAt(text: string): string {
  return `<Session name="planner"><Prompt text="${text}" /></Session>\n`;
}

describe("U1 — a row's rectangle does not bound its text (#875 R1)", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  /** A prompt longer than any sidebar this product draws. */
  const LONG = "deploy the whole fleet and then write up everything that happened";

  it("TL11: a long turn label keeps its state inside the row's own measured cells", function* () {
    const { session } = yield* asking({ [LONG]: { queued: true } }, "deny-all", onePromptAt(LONG));
    yield* until(session, "the queued turn being observed", () => observed(session) === 1);

    const tree = yield* useReplTree<ReplAction>();
    const view = reading(initialState("agents"), session, WIDE);
    const frame = yield* drawn(tree, view);
    const key = yield* turnKeyed(view, LONG);
    const at = frame.boundsOf(key);
    const cell = frame.cell(key);
    expect(at).toBeDefined();
    expect(cell).toBeDefined();
    if (at === undefined || cell === undefined) {
      return;
    }

    // Pre-assert: the prompt really is longer than the row, so there is
    // something for the row to have fitted.
    expect(LONG.length).toBeGreaterThan(at.width);
    // The cells first: what the engine actually wrote, inside the rectangle this
    // frame published for this row and in the cells around it. A rectangle does
    // not bound its text, so the row being the right width proves nothing on its
    // own — the state has to be in the row's own cells, and nowhere else.
    const grid = yield* useGrid(view.size);
    grid.apply(frame.committed.rendered.output);
    const beside = {
      x: at.x + at.width,
      y: at.y,
      width: view.size.columns - (at.x + at.width),
      height: 1,
    };
    // Nothing of this row reached the column beside it or the row under it.
    expect(grid.textIn(beside).join("")).not.toContain("queued");
    expect(grid.textIn(beside).join("")).not.toContain("everything that happened");
    // Nor onto the rows under it, where an unbounded label in a fixed-width row
    // pays itself out.
    expect(
      grid.textIn({ x: at.x, y: at.y + 1, width: at.width, height: 3 }).join(""),
    ).not.toContain("queued");
    // And the state is in the row, where a reader looks for it and a pointer
    // aimed at this row's published bounds reaches it.
    expect(grid.textIn(at).join("")).toContain("queued");

    // The row also says nothing wider than it is.
    expect(cell).toContain("queued");
    expect(cell.length).toBeLessThanOrEqual(at.width);

    // The complete semantic turn data is unchanged. What the row shows is fitted;
    // what the product holds is the whole prompt.
    expect(session.agent.turns.map((turn) => turn.prompt)).toEqual([LONG]);
  });
});

describe("U9 — two entries whose Prompts share one durable name", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));

  it("1895: ordinary Agent notices use the owning live and retained turn", function* () {
    const { session, stub, holder } = yield* asking(
      { compact: { contextCompactions: 2, streaming: true } },
      "deny-all",
      onePromptAt("compact"),
    );
    yield* until(session, "the streamed count", () =>
      session.agent.turns.some((turn) => turn.contextCompactions === 2),
    );
    for (const size of [
      { columns: 160, rows: 36 },
      { columns: 120, rows: 30 },
      { columns: 72, rows: 20 },
    ]) {
      const before = reading(onSessions(session), session, size);
      const rows = yield* describedBy(before);
      const notices = rows.filter((row) => row.label.trim() === "Context compacted");
      expect(notices).toHaveLength(2);
    }
    expect(session.agent.turns[0]?.text).not.toContain("Context compacted");
    stub.stream("root");
    expect((yield* session.join()).ok).toBe(true);
    const after = reading(initialState("agents"), session);
    expect(
      (yield* describedBy(after)).filter((row) => row.label === "Context compacted"),
    ).toHaveLength(2);
    expect(session.model.entries[0]?.turns[0]?.contextCompactions).toBe(2);
    expect(session.model.entries[0]?.turns[0]?.status).toBe("completed");
    const reopened = granted(
      yield* openReplSession({
        execution: execution(new InMemoryStream(yield* holder.stream.readAll())),
        installations: installations(),
        generated: ordinaryGeneratedSelection(),
      }),
    );
    expect(
      (yield* describedBy(reading(initialState("agents"), reopened))).filter(
        (row) => row.label === "Context compacted",
      ),
    ).toHaveLength(2);
  });

  it("U9: each entry's turn shows once and resolves to its own record", function* () {
    const stub = createStub({ two: { unrecorded: true } });
    yield* useStub(stub);
    const holder = execution(yield* useJournalStream(INLINE_SOURCE_PATH));
    const session = granted(
      yield* submitReplEntry({
        execution: holder,
        installations: installations(),
        generated: ordinaryGeneratedSelection(),
        permissionMode: "deny-all",
        source: onePromptAt("one"),
      }),
    );
    yield* until(session, "the first entry's turn being recorded", () => recorded(session) === 1);
    yield* session.join();

    const started = yield* session.submit(onePromptAt("two"));
    expect(started.ok).toBe(true);
    yield* until(session, "the second entry's turn reaching its terminal event", () =>
      session.agent.turns.some((turn) => turn.state === "terminal"),
    );

    // The one moment the two are most easily confused: the first entry's turn is
    // durable, the second entry's is terminal and unrecorded, and both are
    // mounted.
    const before = reading(initialState("agents"), session);
    expect(yield* turnRows(before)).toHaveLength(2);
    const firstRow = yield* turnKeyed(before, "one");
    const secondRow = yield* turnKeyed(before, "two");
    expect(firstRow).not.toBe(secondRow);
    expect(yield* labelOf(before, "one")).toContain("completed, recorded");
    expect(yield* labelOf(before, "two")).toContain("not recorded yet");

    stub.record("root");
    yield* until(session, "the second entry's turn being recorded", () => recorded(session) === 2);
    yield* session.join();

    // The hazard, stated: one durable name, two entries, two records.
    const [first, last] = session.model.turns;
    expect(first.name).toBe(last.name);
    expect([first.entry, last.entry]).toEqual(["entry-1", "entry-2"]);
    // Their history positions are namespaced, so the two places a reader can go to
    // are distinct and each names its own entry's record.
    expect(first.marker).not.toBe(last.marker);
    expect(first.marker.startsWith("entry-")).toBe(false);
    expect(last.marker.startsWith("entry-2:")).toBe(true);

    const after = reading(initialState("agents"), session);
    // Each turn exactly once — two rows, rather than one record shown twice and
    // the other not at all.
    expect(yield* turnRows(after)).toHaveLength(2);
    expect(yield* labelOf(after, "one")).toContain("completed, recorded");
    expect(yield* labelOf(after, "two")).toContain("completed, recorded");
    // Each row resolved to its own entry's record, so each shows its own prompt
    // and its own text.
    expect(yield* detailOf(after, "one", "text")).toContain("one done");
    expect(yield* detailOf(after, "two", "text")).toContain("two done");
    // Publication preserved each mounted slot: the rows a person was reading a
    // moment ago are the rows they are reading now.
    expect(yield* turnKeyed(after, "one")).toBe(firstRow);
    expect(yield* turnKeyed(after, "two")).toBe(secondRow);
    // And the conversation the provider named is still one conversation, holding
    // both entries' turns.
    expect(yield* conversationRows(after)).toEqual(["sessions:conversation:stub:planner"]);
    expect(session.model.sessions.map((one) => one.sessionKey)).toEqual(["stub:planner"]);
    expect(session.model.sessions[0]?.turns).toHaveLength(2);
  });
});

/** The transcript lines one view draws, in order, excluding the live overlay. */
function* transcriptLines(view: ReplView): Operation<string[]> {
  return (
    (yield* describedBy(view))
      .filter((one) => one.key.startsWith("reading:") && !one.key.includes(":live"))
      // Every reading row opens with its rail, which says which region the row is
      // in rather than what the row says.
      .map((one) => one.label.replace(/^[\u2502]\s*/, "").trim())
      .filter((label) => label.length > 0)
  );
}

/** The catalog rows one view describes, in the order it describes them. */
function* catalogRows(view: ReplView): Operation<Array<{ key: string; label: string }>> {
  return (yield* describedBy(view)).filter((one) => one.key.startsWith("entry:"));
}

/** The label of the catalog row for one entry key. */
function* catalogLabel(view: ReplView, entry: string): Operation<string> {
  const found = (yield* catalogRows(view)).find((one) => one.key === `entry:${entry}`);
  if (found === undefined) {
    throw new Error(`this catalog has no row for ${entry}`);
  }
  return found.label;
}

describe("EU1 — selecting an entry moves the transcript locus and nothing else", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));

  /** Two entries, each with one recorded turn in one provider conversation. */
  function* twoRecordedEntries(): Operation<{
    session: ReplSession;
    stub: Stub;
    holder: ReplExecution;
  }> {
    const stub = createStub({ two: { unrecorded: true } });
    yield* useStub(stub);
    const holder = execution(yield* useJournalStream(INLINE_SOURCE_PATH));
    const session = granted(
      yield* submitReplEntry({
        execution: holder,
        installations: installations(),
        generated: ordinaryGeneratedSelection(),
        permissionMode: "deny-all",
        source: onePromptAt("one"),
      }),
    );
    yield* until(session, "the first entry's turn being recorded", () => recorded(session) === 1);
    yield* session.join();
    expect((yield* session.submit(onePromptAt("two"))).ok).toBe(true);
    yield* until(session, "the second entry's turn reaching its terminal event", () =>
      session.agent.turns.some((turn) => turn.state === "terminal"),
    );
    return { session, stub, holder };
  }

  /** One location as a route, failing the test rather than the assertion. */
  function decodeRoute(location: string): ReplRoute {
    const decoded = decodeLocation(location);
    if (!decoded.ok) {
      throw decoded.error;
    }
    return decoded.value;
  }

  it("UI4: a live question belongs to the entry that is still running", function* () {
    const { session, stub } = yield* twoRecordedEntries();
    stub.record("root");
    yield* until(session, "the second entry's turn being recorded", () => recorded(session) === 2);
    yield* session.join();

    // The head, where the second entry is the one that could still be asking.
    const model = session.model;
    expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    const live = { ...NO_LIVE, elicit: true };

    // Entries are serial, so only the last one a prefix admitted can still be
    // asking. A route naming an earlier one beside this drawer would draw a live
    // question over a settled transcript and attribute it to that entry.
    const wrong = resolveLocation(
      model,
      {
        ...decodeRoute(`xmd://repl/agent-interface/entries/entry-1`),
        drawers: [{ kind: "live-elicit" }],
      },
      live,
    );
    expect(wrong.ok).toBe(false);
    if (wrong.ok) {
      throw new Error("a settled entry holds no live question");
    }
    expect(wrong.error.message).toContain("has settled");

    // And the entry that is running does hold it.
    const right = resolveLocation(
      model,
      {
        ...decodeRoute(`xmd://repl/agent-interface/entries/entry-2`),
        drawers: [{ kind: "live-elicit" }],
      },
      live,
    );
    expect(right.ok).toBe(true);
  });

  it("EU1: selecting an entry changes the locus, and leaves Sessions global", function* () {
    const { session, stub } = yield* twoRecordedEntries();
    stub.record("root");
    yield* until(session, "the second entry's turn being recorded", () => recorded(session) === 2);
    yield* session.join();

    // Standing with a draft, a conversation filter, and the first entry
    // selected: everything selecting another entry must leave alone.
    let standing = withDraft(initialState("agents"), "the next one");
    standing = yield* acted(standing, { kind: "select-scope", scopes: ["entry-1"] }, session);
    standing = yield* acted(standing, { kind: "select-session", session: "stub:planner" }, session);
    const before = reading(standing, session);
    expect(before.selection.entry?.key).toBe("entry-1");
    const turnsBefore = yield* turnRows(before);
    const conversationsBefore = yield* conversationRows(before);
    const appendsBefore = session.model.turns.length;

    const selected = yield* acted(standing, { kind: "select-scope", scopes: ["entry-2"] }, session);
    const after = reading(selected, session);

    // The locus moved, and the transcript moved with it — which is what
    // "selecting an entry changes the transcript locus" means. Asserting the
    // route alone would leave both entries' rows concatenated under either
    // selection and call it a pass.
    expect(after.selection.entry?.key).toBe("entry-2");
    expect(after.selection.scope?.key).toBe("entry-2");
    expect(before.selection.entry?.key).toBe("entry-1");
    const firstRows = yield* transcriptLines(before);
    const secondRows = yield* transcriptLines(after);
    expect(firstRows.length).toBeGreaterThan(0);
    expect(secondRows.length).toBeGreaterThan(0);
    expect(firstRows).not.toEqual(secondRows);
    // Each is that entry's own reading and holds nothing of the other's: the
    // two turns say different things, so a concatenated transcript would show
    // both under both. Matched on the whole answer rather than on the word in
    // it — `import_component` contains "one", and a looser matcher passes this
    // row for the wrong reason.
    expect(firstRows).toContain("one done");
    expect(firstRows).not.toContain("two done");
    expect(secondRows).toContain("two done");
    expect(secondRows).not.toContain("one done");

    // The draft, the marker, the surface and the conversation filter all stand.
    expect(selected.draft).toBe("the next one");
    expect(selected.route.draft).toBe("the next one");
    expect(selected.route.at).toBe(undefined);
    expect(selected.route.surface).toBe("entries");
    expect(selected.route.session).toBe("stub:planner");

    // Sessions is one execution-wide chronology and selecting an entry never
    // narrows it: both entries' turns are still in it, in the same order, under
    // the one conversation the provider named.
    expect(yield* turnRows(after)).toEqual(turnsBefore);
    expect(yield* conversationRows(after)).toEqual(conversationsBefore);
    expect(yield* conversationRows(after)).toEqual(["sessions:conversation:stub:planner"]);
    expect(session.model.sessions.map((one) => one.sessionKey)).toEqual(["stub:planner"]);
    expect(session.model.sessions[0]?.turns).toHaveLength(2);
    expect(yield* labelOf(after, "one")).toBe(yield* labelOf(before, "one"));
    expect(yield* labelOf(after, "two")).toBe(yield* labelOf(before, "two"));

    // And no live execution, Agent work or history was touched by a selection.
    expect(session.model.turns).toHaveLength(appendsBefore);
    expect(session.live).toBe(false);
    expect(session.agent.requests).toEqual([]);
  });

  /** Commit one view, the way the program does before a pointer lands. */
  function* framed(
    tree: ReplTree<ReplAction>,
    view: ReplView,
    _size: ReplTerminalSize,
  ): Operation<Frame> {
    return yield* drawn(tree, view);
  }

  /**
   * What one mounted control asks for, by key and by pointer.
   *
   * Both, and asserted equal: a control a person can reach two ways has to mean
   * one thing, and a pointer is resolved against the exact frame that drew it
   * rather than against the tree.
   */
  function* asked(
    tree: ReplTree<ReplAction>,
    view: ReplView,
    size: ReplTerminalSize,
    key: string,
  ): Operation<ReplAction> {
    const frame = yield* framed(tree, view, size);
    expect([key, frame.node(key) !== undefined]).toEqual([key, true]);
    expect([key, frame.targetable(key)]).toEqual([key, true]);
    const pointer = yield* pointed(tree, frame, key);
    {
      const owned = view;
      const seeded = viewFor(
        { ...owned.state, restore: { kind: "reveal", key: key } },
        owned.model,
        owned.live,
        owned.size,
        owned.focused,
        owned.navigation,
      );
      if (!seeded.ok) {
        throw seeded.error;
      }
      yield* applied(tree, seeded.value);
    }
    const pressed = yield* activate(tree);
    expect(pointer).toEqual(pressed);
    return pressed;
  }

  /** One action reduced against one explicit model, refusing to carry a refusal on. */
  function* reducedAt(
    state: ReplState,
    action: ReplAction,
    model: ReplModel,
    session: ReplSession,
    size: ReplTerminalSize,
  ): Operation<ReplState> {
    const next = reduceRepl(
      state,
      action,
      model,
      liveReading(session),
      yield* admissionOf(state, session, size, model),
    );
    if (next.state.refusal !== undefined) {
      throw new Error(`${action.kind} was refused: ${next.state.refusal}`);
    }
    return next.state;
  }

  it("ER1: a narrow round trip to Sessions keeps the entry, the draft and the filter", function* () {
    const { session, stub, holder } = yield* twoRecordedEntries();
    stub.record("root");
    yield* until(session, "the second entry's turn being recorded", () => recorded(session) === 2);
    yield* session.join();

    // Read at one retained position, so this round trip carries history state
    // alongside the selection, the draft and the conversation filter. The last
    // one, because what each entry's transcript holds has to be distinguishable
    // for the locus below to be a claim about which entry is being read.
    const marker = session.model.checkpoints[session.model.checkpoints.length - 1]?.marker;
    if (marker === undefined) {
      throw new Error("this journal offers at least one position");
    }
    const model = yield* projectedAt(holder, marker);
    expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    expect(model.sessions.map((one) => one.sessionKey)).toEqual(["stub:planner"]);

    const drafted = withDraft(initialState("agents"), "the next one");
    const standing: ReplState = Object.freeze({
      ...drafted,
      route: Object.freeze({
        ...drafted.route,
        at: marker,
        inspect: true,
        session: "stub:planner",
      }),
    });
    const tree = yield* useReplTree<ReplAction>();

    // 1. Select the second entry through its own mounted catalog row.
    const catalog = reading(standing, session, NARROW, undefined, model);
    expect(yield* asked(tree, catalog, NARROW, "entry:entry-2")).toEqual({
      kind: "select-scope",
      scopes: ["entry-2"],
    });
    const onEntry = yield* reducedAt(
      standing,
      { kind: "select-scope", scopes: ["entry-2"] },
      model,
      session,
      NARROW,
    );
    const entryView = reading(onEntry, session, NARROW, undefined, model);
    expect(entryView.selection.entry?.key).toBe("entry-2");
    // The locus this round trip has to come back to.
    const locus = yield* transcriptLines(entryView);
    expect(locus).toContain("two done");
    expect(locus).not.toContain("one done");

    // 2. Go to Sessions through the mounted surface control, which a narrow
    //    frame keeps outside the outlet it leaves.
    expect(yield* asked(tree, entryView, NARROW, "sessions:heading")).toEqual({
      kind: "select-surface",
      surface: "sessions",
    });
    const onSessions = yield* reducedAt(
      onEntry,
      { kind: "select-surface", surface: "sessions" },
      model,
      session,
      NARROW,
    );

    // Everything it was carrying is still carried, and the location says so.
    expect(onSessions.route.surface).toBe("sessions");
    expect(onSessions.route.scopes).toEqual(["entry-2"]);
    expect(onSessions.draft).toBe("the next one");
    expect(onSessions.route.draft).toBe("the next one");
    expect(onSessions.route.session).toBe("stub:planner");
    expect(onSessions.route.at).toBe(marker);
    expect(onSessions.route.inspect).toBe(true);
    const sessionsView = reading(onSessions, session, NARROW, undefined, model);
    expect(sessionsView.location).toContain("/sessions/entry-2");
    expect(sessionsView.selection.entry?.key).toBe("entry-2");

    // Sessions is still the execution's whole chronology: both entries' turns,
    // under the one conversation the provider named — and exactly the reading it
    // is with no entry selected, so selecting one narrowed nothing.
    expect(yield* turnRows(sessionsView)).toHaveLength(2);
    expect(yield* labelOf(sessionsView, "one")).toContain("recorded");
    expect(yield* labelOf(sessionsView, "two")).toContain("recorded");
    expect(yield* conversationRows(sessionsView)).toEqual(["sessions:conversation:stub:planner"]);
    const unselected = reading(
      Object.freeze({ ...standing, route: Object.freeze({ ...onSessions.route, scopes: [] }) }),
      session,
      NARROW,
      undefined,
      model,
    );
    expect(yield* sessionKeysOf(sessionsView)).toEqual(yield* sessionKeysOf(unselected));

    // 3. And back, through the other mounted surface control, to the same locus.
    expect(yield* asked(tree, sessionsView, NARROW, "entries:heading")).toEqual({
      kind: "select-surface",
      surface: "entries",
    });
    const back = yield* reducedAt(
      onSessions,
      { kind: "select-surface", surface: "entries" },
      model,
      session,
      NARROW,
    );
    expect(back.route.surface).toBe("entries");
    expect(back.route.scopes).toEqual(["entry-2"]);
    expect(back.draft).toBe("the next one");
    expect(back.route.session).toBe("stub:planner");
    expect(back.route.at).toBe(marker);
    const returned = reading(back, session, NARROW, undefined, model);
    expect(returned.selection.entry?.key).toBe("entry-2");
    expect(yield* transcriptLines(returned)).toEqual(locus);
    // One location either way.
    expect(returned.location).toBe(entryView.location);
  });

  it("EU1: entry keys and mounted nodes survive publication and an outcome change", function* () {
    const { session, stub } = yield* twoRecordedEntries();
    const tree = yield* useReplTree<ReplAction>();

    // The second entry's root cannot close until its Prompt publishes, so the
    // catalog honestly says it has not settled.
    const before = reading(initialState("agents"), session);
    expect((yield* catalogRows(before)).map((one) => one.key)).toEqual([
      "entry:entry-1",
      "entry:entry-2",
    ]);
    expect(yield* catalogLabel(before, "entry-1")).toContain("ok");
    expect(yield* catalogLabel(before, "entry-2")).toContain("unfinished");
    yield* applied(tree, before);
    const nodes = ["entry-1", "entry-2"].map((key) => nodeOf(tree, `entry:${key}`));
    expect(nodes.every((node) => node !== undefined)).toBe(true);

    stub.record("root");
    yield* until(session, "the second entry's turn being recorded", () => recorded(session) === 2);
    yield* session.join();

    // The outcome changed under it, which is the point: a row whose identity
    // came from its place in the window would have moved, and a row keyed by
    // its entry does not.
    const after = reading(initialState("agents"), session);
    expect((yield* catalogRows(after)).map((one) => one.key)).toEqual([
      "entry:entry-1",
      "entry:entry-2",
    ]);
    expect(yield* catalogLabel(after, "entry-2")).toContain("ok");
    expect(yield* catalogLabel(after, "entry-2")).not.toContain("unfinished");
    yield* applied(tree, after);
    expect(["entry-1", "entry-2"].map((key) => nodeOf(tree, `entry:${key}`))).toEqual(nodes);
  });
});

/**
 * A live permission that needs a person is presented, not taken (#1688 UI14).
 *
 * On a free screen the request opens the existing Sessions drawer by itself,
 * naming the asking turn, its call and the provider's own choices, with focus on
 * its reading rather than on a choice. Under another modal, or while a person is
 * typing unfinished text, that input keeps focus. `Permission requested` in the
 * modal, or Answer in the timeline, opens
 * the live request, and settling it returns to the interrupted input. Presenting
 * a request never answers it. No current provider reports when its Prompt
 * timeout started, so no countdown is drawn.
 */
const TIMED_REVIEW = '<Session name="reviewer"><Prompt text="review" timeout="90s" /></Session>';

describe("U2 — a pending permission opens itself on a free screen", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));

  it("UI14: arrival opens the drawer with the turn, call and choices, deciding nothing", function* () {
    const stub = createStub({
      review: {
        streaming: true,
        permission: { toolCallId: "call-1", title: "Write", kind: "edit" },
      },
    });
    yield* scoped(function* (): Operation<void> {
      const { page } = yield* useAgentPage(stub);
      yield* pasteDraft(page, TIMED_REVIEW);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");

      const open = yield* page.until("the permission drawer", (one) => drawerOpen(one));
      expect(open.shows("Write")).toBe(true);
      expect(open.shows("call call-1")).toBe(false);
      expect(open.shows("review ·")).toBe(true);
      for (const choice of ALL_KINDS) {
        const { column, row } = open.locate(choice.name);
        for (let x = column - 1; x < column + choice.name.length; x += 1) {
          expect(page.repl.terminal.screen?.styleAt(x, row).background).toBe(
            REPL_PALETTE.buttonSurface,
          );
        }
      }
      // The provider owns this Prompt's timeout and its start is not observable
      // here, so no countdown is drawn rather than an estimated one.
      expect(open.shows("times out")).toBe(false);
      expect(stub.outcomes.size).toBe(0);

      yield* page.press(ALLOW_ONCE);
      yield* answered(stub, "call-1");
      expect(stub.outcomes.get("call-1")).toEqual({ outcome: "selected", optionId: "once" });
      expect(stub.answers.get("call-1")).toBe(1);
      yield* page.until("the drawer closing", (one) => !drawerOpen(one));
      yield* leave(page);
    });
  });

  it("a request without metadata asks for a decision and its wrapped option is clickable", function* () {
    const stub = createStub({
      review: {
        streaming: true,
        permission: {
          toolCallId: "opaque-id",
          options: [
            { optionId: "first", name: "Allow once", kind: "allow_once" },
            {
              optionId: "second",
              name: "Allow the requested operation with the provider's additional confirmation",
              kind: "allow_once",
            },
          ],
        },
      },
    });
    const { page } = yield* useAgentPage(stub, { columns: 72, rows: 20 });
    yield* pasteDraft(page, TIMED_REVIEW);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the tool request", (one) => one.shows("Allow this tool request?"));
    yield* page.press("confirmation");
    yield* answered(stub, "opaque-id");
    expect(stub.outcomes.get("opaque-id")).toEqual({ outcome: "selected", optionId: "second" });
    yield* leave(page);
  });

  it("UI14: Configure and a Sidekick question interrupted by a request come back with their input and focus", function* () {
    const { session } = yield* asking({
      review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
    });
    yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
    const key = session.agent.requests[0]?.key ?? "";
    const base = initialState("agents");
    const interrupted = [
      {
        state: Object.freeze({
          ...base,
          configuring: Object.freeze({
            ...base.configuring,
            open: true,
            agent: "codex",
            model: "chosen-model",
          }),
        }),
        focus: "drawer:configure:agent",
        modal: true,
      },
      {
        state: Object.freeze({
          ...base,
          asking: Object.freeze({
            key: "question-1",
            open: true,
            form: Object.freeze({ ...base.form, values: Object.freeze({ answer: "half typed" }) }),
          }),
        }),
        focus: "asking:value:answer",
        modal: false,
      },
    ];
    for (const { state, focus, modal } of interrupted) {
      const opened = reduceRepl(
        state,
        { kind: "select-permission", request: key },
        session.model,
        liveReading(session),
      );
      expect(opened.state.refusal).toBeUndefined();
      expect(opened.state.route.drawers).toEqual([{ kind: "live-permission" }]);
      expect(opened.state.permissionReturn?.route).toBe(modal ? state.route : undefined);
      // The program records the interrupted control's focus as it opens, and the
      // route too where that control is in the Sidekick's form, which is not modal.
      const held = Object.freeze({
        ...opened.state,
        permissionReturn: Object.freeze({ route: state.route, focus }),
      });
      const back = permissionSettled(held, "turn");
      expect(back.route).toBe(state.route);
      expect(back.configuring).toEqual(state.configuring);
      expect(back.asking).toEqual(state.asking);
      expect(back.permissionReturn).toBeUndefined();
      expect(back.restore).toEqual({ kind: "reveal", key: focus });
    }
  });

  it("UI14: one delegation attempt per request, a stale attempt decides nothing, and the first choice records its actor", function* () {
    const { session } = yield* asking({
      review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
    });
    yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
    const key = session.agent.requests[0]?.key ?? "";

    const first = session.permissions.delegate(key);
    expect(first).toBeDefined();
    // A second activation while the first is outstanding starts nothing.
    expect(session.permissions.delegate(key)).toBeUndefined();
    expect(session.agent.requests[0]?.delegation).toEqual({ state: "asking" });

    // A failed attempt leaves the request for the person and allows a retry.
    expect(session.permissions.undelegate(key, first ?? 0, "Sidekick could not decide.")).toBe(
      true,
    );
    expect(session.agent.requests[0]?.delegation).toEqual({
      state: "failed",
      reason: "Sidekick could not decide.",
    });
    const second = session.permissions.delegate(key);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);

    // The superseded attempt cannot choose, and an unoffered option settles nothing.
    expect(session.permissions.choose(key, "no", { kind: "sidekick", attempt: first ?? 0 })).toBe(
      false,
    );
    expect(
      session.permissions.choose(key, "approve-all", { kind: "sidekick", attempt: second ?? 0 }),
    ).toBe(false);

    // The person answers first; that choice wins and records who made it.
    expect(session.permissions.choose(key, "once")).toBe(true);
    expect(session.permissions.choose(key, "no", { kind: "sidekick", attempt: second ?? 0 })).toBe(
      false,
    );
    yield* until(session, "the request settled", () => session.agent.requests.length === 0);
    expect(session.agent.decisions.map((one) => [one.request, one.by, one.choice])).toEqual([
      [key, "person", "Allow once"],
    ]);
  });

  it("UI14: a request settled elsewhere retires its action and a late activation reaches nothing", function* () {
    const { session } = yield* asking({
      review: { streaming: true, permission: { toolCallId: "call-1", kind: "edit" } },
    });
    yield* until(session, "a request waiting", () => session.agent.requests.length === 1);
    const retired = session.agent.requests[0]?.key ?? "";

    // Under another modal, Configure, the request is offered, not opened: by
    // the timeline's Answer, inside the modal so pointer and Tab reach it.
    const initial = initialState("agents");
    const covered = Object.freeze({
      ...initial,
      configuring: Object.freeze({ ...initial.configuring, open: true }),
    });
    const inModal = function* () {
      const view = withWorkspace(reading(covered, session), workspaceOf(session.model));
      const { descriptions } = presentationFor(view, yield* contextOf(view));
      const drawer = descriptions.find((one) => readDescription(one).key === "drawer:open");
      return {
        all: rowsOf(descriptions).map((one) => one.key),
        modal: drawer === undefined ? [] : rowsOf([drawer]).map((one) => one.key),
      };
    };
    const offered = yield* inModal();
    expect(offered.modal).toContain("footer:asked");
    expect(offered.all.filter((key) => key === "footer:asked")).toHaveLength(1);
    expect(offered.all).not.toContain("drawer:permission:requested");

    // The request goes without a decision from this screen.
    expect(session.permissions.choose(retired, "once")).toBe(true);
    yield* until(session, "the request gone", () => session.agent.requests.length === 0);
    const after = yield* inModal();
    expect(after.all).not.toContain("footer:asked");

    // A late activation and a late choice name the retired key and do nothing.
    const late = reduceRepl(
      covered,
      { kind: "select-permission", request: retired },
      session.model,
      liveReading(session),
    );
    expect(late.state.permission).toBeUndefined();
    expect(late.state.refusal).toBeDefined();
    expect(session.permissions.choose(retired, "once")).toBe(false);
  });
});

/**
 * The exact source of every entry this execution admitted (#870 C3).
 *
 * Read from the file rather than from the screen, because what a catalog row
 * proves is that an entry exists — not which bytes became it. The draft
 * clearing and `2.` appearing are both true of an entry admitted from the wrong
 * source, so neither is the asserted behavior.
 *
 * Through the product's own reader, so the records are *parsed* rather than
 * trusted: a journal is whatever is on disk, and annotating `JSON.parse` would
 * give those bytes a type without ever checking they have it.
 */
function* admittedSources(hostRoot: string): Operation<readonly string[]> {
  const directory = join(hostRoot, "xmd", "repl");
  const held = yield* readdir(directory);
  // One execution, so one entry in the repository. More than one would mean
  // this row read a history it did not write, and picking the first would hide
  // that. A published pair keeps its entries inside `v1/<execution>/`, so the
  // one entry here is that directory.
  expect(held).toHaveLength(1);
  const executions = yield* readdir(join(directory, PAIRED_DIRECTORY));
  expect(executions).toHaveLength(1);
  const events = yield* readRecords(
    join(directory, PAIRED_DIRECTORY, executions[0] ?? "", ENTRIES_FILE),
  );
  const projected = projectRepl(events);
  if (!projected.ok) {
    throw projected.error;
  }
  return projected.value.entries.map((entry) => entry.source);
}

/**
 * A draft survives a permission and is still somebody's to finish (#870 C3).
 *
 * Preservation on arrival is proved elsewhere, and so is the settlement itself.
 * What neither says is whether what a person had typed is still *theirs*
 * afterwards — a draft that survived as an unreachable string on the screen
 * would satisfy both of those rows and none of the promise. So this one keeps
 * going: it answers the request, finds the draft again through the ordinary ring,
 * types more into it, and submits it as the next entry.
 *
 * At both sizes, because the narrow frame is the one where the draft shares its
 * region with every control on the screen.
 */
describe("U2 — a draft outlives a permission and is still editable", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  for (const size of [{ columns: 160, rows: 36 }, NARROW]) {
    it(`C3: at ${size.columns}x${size.rows} the draft survives settling, edits, and becomes Entry 2`, function* () {
      const stub = createStub({
        review: {
          queued: true,
          streaming: true,
          permission: { toolCallId: "call-1", title: "Write", kind: "edit" },
        },
        build: { streaming: true },
        check: { queued: true },
      });

      yield* scoped(function* (): Operation<void> {
        const { page, hostRoot } = yield* useAgentPage(stub, size);

        // One entry, which is what will ask for the permission.
        yield* pasteDraft(page, THREE_SPAWNS);
        yield* page.key("Tab");
        yield* page.key("Tab");
        yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
        yield* page.key("Enter");

        // 1. The next entry, typed while the asking turn is still queued. Focus
        // returns to the draft on its own once the first entry is admitted.
        yield* stub.reached(REVIEWER);
        const TYPED = "C3-KEPT";
        yield* draftText(page, TYPED);
        expect(draftShows(page.screen(), TYPED)).toBe(true);

        // 2. The request arrives while the draft is being typed. Unfinished
        // text holds the drawer back: the request is offered as Answer in the
        // timeline, keys keep reaching the draft, and nothing is decided.
        stub.start(REVIEWER);
        yield* page.until("the request offered", (one) => one.shows("Answer"));
        expect(drawerOpen(page.screen())).toBe(false);
        yield* draftText(page, "+");
        const KEPT = `${TYPED}+`;
        yield* page.until("typing reaching the draft", (one) => draftShows(one, KEPT));
        expect(drawerOpen(page.screen())).toBe(false);
        expect(stub.outcomes.size).toBe(0);

        // 3. Opening it is the person's act, and then one choice answers it once
        // through the ordinary controls and the one authority.
        yield* page.press("Answer");
        yield* page.until("the permission drawer", (one) => drawerOpen(one));
        expect(stub.outcomes.size).toBe(0);
        yield* page.press(ALLOW_ONCE);
        yield* answered(stub, "call-1");
        expect(stub.answers.get("call-1")).toBe(1);
        yield* page.until("the drawer closing", (one) => !drawerOpen(one));

        // 4. Byte for byte what was typed, and on the screen. A narrow frame
        // routes one outlet, and the chronology this request was answered on is
        // not the outlet the draft is drawn on — so the way back is taken
        // first, through the control that is on the screen at every size.
        if (!page.screen().shows(DRAFT)) {
          yield* page.press("Rounds", TABS);
          yield* page.until("the retained Round draft", (one) => one.shows(DRAFT));
        }
        expect(draftShows(page.screen(), KEPT)).toBe(true);

        // 5. Found again the way the row says to find it, and still editable: a
        // draft nobody can get back to is a draft that was not really kept.
        const EDITED = `${KEPT}-EDITED`;
        yield* intoDraft(page);
        yield* draftText(page, "-EDITED");
        expect(draftShows(page.screen(), EDITED)).toBe(true);

        // 6. And it is the thing that becomes the next entry, once the one that
        // asked for the permission has finished and been joined.
        // Not `[ok]`, which is the retained close: a close is recorded while the
        // task that wrote it is still coming down, and a submission taken in that
        // window has nowhere to go. The row that says the next entry may start is
        // the one that means the teardown finished too (#870 UI11).
        yield* page.until("the next entry becoming startable", (one) => one.admitting);
        // And what the first entry came to, read where this screen states it.
        if (size.columns === NARROW.columns) {
          yield* page.press("Sessions", TABS);
          yield* page.until(
            "Sessions above the timeline",
            (one) => !one.shows(DRAFT) && railMark(one, 1) === RAIL.ok,
          );
        }
        expect(railMark(page.screen(), 1)).toBe(RAIL.ok);
        if (size.columns === NARROW.columns) {
          yield* page.type("\x075");
          yield* page.until("the preserved editor", (one) => one.focuses("New round draft"));
        }
        yield* page.press("Submit", { onRow: "Discard" });
        // The History rail's own mark for the second entry, which every size draws.
        yield* page.until("the second entry", (one) => railMark(one, 2) !== undefined);
        // Submitted means consumed: the draft is the *next* entry's, and there is
        // no next one typed yet.
        yield* page.until("the draft being spent", (one) => !one.shows(DRAFT));

        // And the file says which bytes became that entry. An entry appearing and
        // a draft clearing are both true of one admitted from the wrong source,
        // so this is the assertion that actually closes the journey.
        const sources = yield* admittedSources(hostRoot);
        expect(sources).toHaveLength(2);
        expect(sources[1]).toBe(EDITED);
        if (size.columns > NARROW.columns) {
          // Where there is a transcript column, the exact source is readable as
          // what the entry rendered.
          yield* page.until("the edited source having run", (one) => one.shows(EDITED));
        }

        yield* leave(page);
      });
    });
  }
});

/**
 * Tier BP4 — the sidebar's longest rows survive its two-cell body gutter (#883).
 *
 * The Product Owner asked for the Transcript and Sessions to match the
 * Sidekick's body padding. An inset sidebar at the old widths could not hold a
 * turn's state: `fitLabel` keeps that part whole because "a state cut in half is
 * a row saying something untrue", and beneath that guarantee is a last-resort
 * hard cut which the inset reached — at the medium profile it was already being
 * reached before any inset. The answer was width, not shorter words: the sidebar
 * is 36 columns at both profiles, which leaves 32 inside the gutter and 30 past
 * a control's leading cells, exactly the room the old full-width wide sidebar had.
 *
 * Both profiles, because wide-only evidence is what let the medium case through.
 */
describe("Tier BP4 — the widened sidebar holds its longest rows whole", () => {
  beforeEach(journalBeforeEach(OWNER));
  /** The longest state this product writes for a turn, and the widest control. */
  const LONGEST_STATE = "completed, not recorded yet";
  const FILTERED = "All conversations (filtered)";

  it("BP4: a turn's whole state and the filtered control are drawn at both sizes", function* () {
    const { session, stub } = yield* asking({
      review: { unrecorded: true },
      build: { unrecorded: true },
      check: { unrecorded: true },
    });
    yield* stub.finished(REVIEWER);
    yield* stub.finished(BUILDER);
    yield* stub.finished(CHECKER);

    // One turn left unrecorded, which is the state that does not fit, and one
    // recorded beside it so the two readings are both on the screen.
    const order = [...session.agent.slots].sort((left, right) => left.order - right.order);
    const unrecorded = promptOf(session, order[0]?.key);
    const recordedPrompt = promptOf(session, order[order.length - 1]?.key);
    expect(unrecorded).not.toBe(recordedPrompt);
    stub.record(coroutineFor(recordedPrompt));
    yield* until(session, `${recordedPrompt} being recorded`, () => recorded(session) === 1);

    for (const size of [WIDE, MEDIUM]) {
      const where = `${size.columns}x${size.rows}`;
      const standing = initialState("agents");

      // Whole, not shortened: this is the row the old widths cut, and the one
      // the width ruling exists to keep.
      const view = reading(standing, session, size);
      expect([where, (yield* labelOf(view, unrecorded)).includes(LONGEST_STATE)]).toEqual([
        where,
        true,
      ]);
      expect([
        where,
        (yield* labelOf(view, recordedPrompt)).includes("completed, recorded"),
      ]).toEqual([where, true]);
      // And every row of this column ends in a *complete* state, which is the
      // guarantee itself: the hard-cut branch stops wherever the room ran out,
      // so a row ending mid-state is exactly the failure this width prevents.
      // The prompt in front of it may still give way — that is the part marked
      // elidable, and why the state is the part marked to be kept.
      const STATES =
        /(?:queued|streaming|(?:completed|failed|cancelled|finished), (?:not recorded yet|recorded))$/;
      for (const row of yield* turnRows(view)) {
        expect([where, row.key, STATES.test(row.label)]).toEqual([where, row.key, true]);
      }

      // The three turns are still three distinct rows, which is the other thing
      // a cut takes away: two rows ending mid-key read as the same row.
      const labels = (yield* turnRows(view)).map((one) => one.label);
      expect([where, labels.length]).toEqual([where, 3]);
      expect([where, new Set(labels).size]).toEqual([where, labels.length]);

      // The widest control the sidebar draws, with a filter actually applied
      // through the real action rather than a route written here.
      const chosen = (yield* conversationRows(view))[0]?.replace("sessions:conversation:", "");
      if (chosen === undefined) {
        throw new Error(`${where} offered no conversation to filter by`);
      }
      const filteredState = reduceRepl(
        standing,
        { kind: "select-session", session: chosen },
        session.model,
        liveReading(session),
        yield* admissionOf(standing, session, size),
      ).state;
      const filtered = reading(filteredState, session, size);
      const all = (yield* describedBy(filtered)).find((one) => one.key === "sessions:all");
      if (all === undefined) {
        throw new Error(`${where} drew no All conversations control`);
      }
      expect([where, all.label.includes(FILTERED)]).toEqual([where, true]);
    }
  });
});

describe("PV2: Transcript groups and logical reveal", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));
  it("choices and a permission child contain arrows; hidden turns mount only when revealed", function* () {
    const scripts = Object.fromEntries(
      Array.from({ length: 10 }, (_, at): [string, Script] => [
        `turn-${at}`,
        {
          streaming: true,
          ...(at === 0 ? { permission: { toolCallId: "child", kind: "edit" } } : {}),
        },
      ]),
    );
    const source = `<All>${Array.from({ length: 10 }, (_, at) => `<Spawn><Session name="person-${at}"><Prompt text="turn-${at}" /></Session></Spawn>`).join("")}</All>`;
    const { session, stub } = yield* asking(scripts, "approve-reads", source);
    yield* until(
      session,
      "ten observed turns and a permission",
      () => observed(session) === 10 && session.agent.requests.length === 1,
    );
    const presenter = yield* usePresenter(NARROW);
    const base = onSessions(session);
    let state: ReplState = {
      ...base,
      draft: "kept draft",
      message: "kept message",
      viewports: { ...base.viewports, transcriptFollowing: { "*": false } },
      restore: { kind: "reveal", key: "conversation:tab:sessions" },
    };
    function currentKey() {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    }
    function* commit() {
      const view = withWorkspace(
        reading(state, session, NARROW, currentKey()),
        workspaceOf(session.model),
      );
      const frame = yield* presenter.commit(view);
      state = focusSettled(view, currentKey(), frame.committed.admission);
      return frame;
    }
    function* send(key: ReplKey) {
      const result = yield* presenter.tree.dispatch({ kind: "key", key });
      if (!result.ok) {
        throw result.error;
      }
      if (result.value.outcome === "action") {
        state = reduceRepl(
          state,
          result.value.action,
          session.model,
          liveReading(session),
          presenter.last()?.committed.admission,
        ).state;
      }
      return yield* commit();
    }
    yield* commit();
    yield* send("ArrowRight");
    expect(currentKey()).toBe("conversation:tab:transcript");
    yield* send("ArrowLeft");
    expect(currentKey()).toBe("conversation:tab:sessions");
    yield* send("ArrowDown");
    expect(currentKey()).toBe("sessions:round:entry-1");
    yield* send("ArrowDown");
    const turns = session.agent.slots.map((one) => `sessions:turn:${one.key}`);
    expect(currentKey()).toBe(turns[0]);
    const request = session.agent.requests[0];
    if (request === undefined) {
      throw new Error("the request disappeared");
    }
    expect(presenter.last()?.keys).not.toContain(turns.at(-1));
    const owner = turns.indexOf(`sessions:turn:${request.turn}`);
    expect(owner).toBeGreaterThanOrEqual(0);
    for (const expected of turns.slice(1, owner + 1)) {
      yield* send("ArrowDown");
      expect(currentKey()).toBe(expected);
    }
    yield* send("ArrowRight");
    expect(currentKey()).toBe(`sessions:request:${request.key}`);
    yield* send("ArrowLeft");
    expect(currentKey()).toBe(turns[owner]);
    for (const expected of turns.slice(owner + 1)) {
      yield* send("ArrowDown");
      expect(currentKey()).toBe(expected);
      expect(presenter.last()?.nodeOf(expected)).toBeDefined();
    }
    yield* send("ArrowDown");
    expect(currentKey()).toBe("transcript:usage");
    yield* send("ArrowUp");
    expect(currentKey()).toBe(turns.at(-1));
    expect(
      presenter.last()?.committed.admission.windows.get(SESSIONS_WINDOW)?.from,
    ).toBeGreaterThan(0);
    expect(state.route.at).toBeUndefined();
    expect(state.route.session).toBeUndefined();
    expect([state.draft, state.message]).toEqual(["kept draft", "kept message"]);
    expect(stub.outcomes.size).toBe(0);
  });

  it("Right reveals only a turn's own offscreen request, never the next turn's", function* () {
    const scripts = Object.fromEntries(
      Array.from({ length: 10 }, (_, at): [string, Script] => [
        `turn-${at}`,
        at === 9 ? { streaming: true, permission: { toolCallId: "child", kind: "edit" } } : {},
      ]),
    );
    const source = Array.from(
      { length: 10 },
      (_, at) => `<Session name="person-${at}"><Prompt text="turn-${at}" /></Session>`,
    ).join("");
    const { session, stub } = yield* asking(scripts, "approve-reads", source);
    yield* until(
      session,
      "ten observed turns and the last one's permission",
      () => observed(session) === 10 && session.agent.requests.length === 1,
    );
    const presenter = yield* usePresenter(NARROW);
    const base = onSessions(session);
    let state: ReplState = {
      ...base,
      viewports: { ...base.viewports, transcriptFollowing: { "*": false } },
      restore: { kind: "reveal", key: "conversation:tab:sessions" },
    };
    function currentKey() {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    }
    function* commit() {
      const view = withWorkspace(
        reading(state, session, NARROW, currentKey()),
        workspaceOf(session.model),
      );
      const frame = yield* presenter.commit(view);
      state = focusSettled(view, currentKey(), frame.committed.admission);
      return frame;
    }
    function* send(key: ReplKey) {
      const result = yield* presenter.tree.dispatch({ kind: "key", key });
      if (!result.ok) {
        throw result.error;
      }
      if (result.value.outcome === "action") {
        state = reduceRepl(
          state,
          result.value.action,
          session.model,
          liveReading(session),
          presenter.last()?.committed.admission,
        ).state;
      }
      return yield* commit();
    }
    yield* commit();
    yield* send("ArrowDown");
    expect(currentKey()).toBe("sessions:round:entry-1");
    yield* send("ArrowDown");
    const turns = session.agent.slots.map((one) => `sessions:turn:${one.key}`);
    const request = session.agent.requests[0];
    if (request === undefined) {
      throw new Error("the request disappeared");
    }
    const child = `sessions:request:${request.key}`;
    expect(turns.indexOf(`sessions:turn:${request.turn}`)).toBe(turns.length - 1);
    expect(currentKey()).toBe(turns[0]);
    for (const [index, expected] of turns.slice(1, -1).entries()) {
      yield* send("ArrowDown");
      if (currentKey() === turns[index] + ":text") {
        yield* send("ArrowDown");
      }
      expect(currentKey()).toBe(expected);
    }
    expect(presenter.last()?.keys).not.toContain(child);
    yield* send("ArrowRight");
    expect(currentKey()).toBe(turns.at(-2));
    expect(presenter.last()?.keys).not.toContain(child);
    yield* send("ArrowDown");
    if (currentKey() === turns.at(-2) + ":text") {
      yield* send("ArrowDown");
    }
    expect(currentKey()).toBe(turns.at(-1));
    expect(presenter.last()?.keys).not.toContain(child);
    yield* send("ArrowRight");
    expect(currentKey()).toBe(child);
    yield* send("ArrowLeft");
    expect(currentKey()).toBe(turns.at(-1));
    expect(stub.outcomes.size).toBe(0);
  });
});

describe("PV3: Clear lands where the unfiltered Transcript belongs on its first frame", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));
  it("shows the latest Round without a saved unfiltered position, and the saved one with it", function* () {
    const scripts = Object.fromEntries(
      Array.from({ length: 10 }, (_, at): [string, Script] => [`turn-${at}`, {}]),
    );
    const source = Array.from(
      { length: 10 },
      (_, at) => `<Session name="person-${at}"><Prompt text="turn-${at}" /></Session>`,
    ).join("");
    const { session } = yield* asking(scripts, "approve-reads", source);
    yield* until(session, "ten recorded turns", () => recorded(session) === 10);
    const turns = session.agent.slots.map((one) => `sessions:turn:${one.key}`);
    const presenter = yield* usePresenter(NARROW);
    let state: ReplState = onSessions(session);
    function currentKey() {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    }
    function* commit() {
      const view = withWorkspace(
        reading(state, session, NARROW, currentKey()),
        workspaceOf(session.model),
      );
      const frame = yield* presenter.commit(view);
      state = focusSettled(view, currentKey(), frame.committed.admission);
      return frame;
    }
    function* act(action: ReplAction) {
      state = reduceRepl(
        state,
        action,
        session.model,
        liveReading(session),
        presenter.last()?.committed.admission,
      ).state;
      return yield* commit();
    }
    function transcriptWindow(frame: {
      readonly committed: { readonly admission: ReplAdmission };
    }) {
      const window = frame.committed.admission.windows.get(SESSIONS_WINDOW);
      if (window === undefined) {
        throw new Error("the frame measured no Transcript window");
      }
      return window;
    }

    // Any one participant does: what is under test is the unfiltered reading
    // the filter returns to.
    const listed = yield* act({ kind: "select-conversation-tab", tab: "sessions" });
    const participant = listed.keys.find((key) => key.startsWith("sessions:participant:entry-1:"));
    if (participant === undefined) {
      throw new Error("the Sessions tab listed no participant");
    }
    const filter = participant.slice("sessions:participant:entry-1:".length);
    // Returning to a Transcript nobody scrolled shows the latest Round from its
    // first frame, and it overflows, so the latest Round and the top of the
    // reading are different frames.
    const opened = transcriptWindow(
      yield* act({ kind: "select-conversation-tab", tab: "transcript" }),
    );
    const latest = Math.max(0, opened.total - opened.capacity);
    expect(latest).toBeGreaterThan(0);
    expect(opened.from).toBe(latest);

    // Nobody scrolled the unfiltered reading, so Clear has no saved position to
    // restore. The very first frame Clear draws is already the latest Round; a
    // frame at the top before following resumes is the jump this guards.
    yield* act({ kind: "select-session", session: filter });
    expect(state.route.session).toBe(filter);
    const fallback = yield* act({ kind: "all-sessions" });
    expect(state.route.session).toBeUndefined();
    expect(transcriptWindow(fallback).from).toBe(latest);
    expect(fallback.keys).toContain(turns.at(-1));
    expect(fallback.keys).not.toContain(turns[0]);
    expect(presenter.grid.rows().join("\n")).toContain("turn-9");
    expect(presenter.grid.rows().join("\n")).not.toContain("turn-0");

    // A reader who scrolled the unfiltered reading up saved that position, and
    // Clear's first frame is that position rather than the latest Round.
    const scrolled = yield* act({ kind: "scroll-sessions", delta: -3 });
    const saved = transcriptWindow(scrolled).from;
    expect(saved).toBe(latest - 3);
    yield* act({ kind: "select-session", session: filter });
    const restored = yield* act({ kind: "all-sessions" });
    expect(state.route.session).toBeUndefined();
    expect(transcriptWindow(restored).from).toBe(saved);
    expect(transcriptWindow(yield* commit()).from).toBe(saved);
  });
  it("follows the latest Round on Clear and on returning to the tab after a row was focused while following, through resizes", function* () {
    const scripts = Object.fromEntries(
      Array.from({ length: 16 }, (_, at): [string, Script] => [`turn-${at}`, {}]),
    );
    const source = Array.from(
      { length: 16 },
      (_, at) => `<Session name="person-${at}"><Prompt text="turn-${at}" /></Session>`,
    ).join("");
    const { session } = yield* asking(scripts, "approve-reads", source);
    yield* until(session, "sixteen recorded turns", () => recorded(session) === 16);
    let size = WIDE;
    const presenter = yield* usePresenter(size);
    let state: ReplState = {
      ...onSessions(session),
      restore: { kind: "focus", key: "conversation:tab:transcript" },
    };
    function currentKey() {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    }
    function* commit() {
      const view = withWorkspace(
        reading(state, session, size, currentKey()),
        workspaceOf(session.model),
      );
      const frame = yield* presenter.commit(view);
      state = focusSettled(view, currentKey(), frame.committed.admission);
      return frame;
    }
    function* act(action: ReplAction) {
      state = reduceRepl(
        state,
        action,
        session.model,
        liveReading(session),
        presenter.last()?.committed.admission,
      ).state;
      return yield* commit();
    }
    function* send(key: ReplKey) {
      const result = yield* presenter.tree.dispatch({ kind: "key", key });
      if (!result.ok) {
        throw result.error;
      }
      if (result.value.outcome === "action") {
        state = reduceRepl(
          state,
          result.value.action,
          session.model,
          liveReading(session),
          presenter.last()?.committed.admission,
        ).state;
      }
      return yield* commit();
    }
    function* resized(next: { readonly columns: number; readonly rows: number }) {
      size = next;
      presenter.resize(next);
      return yield* commit();
    }
    function transcriptWindow(frame: {
      readonly committed: { readonly admission: ReplAdmission };
    }) {
      const window = frame.committed.admission.windows.get(SESSIONS_WINDOW);
      if (window === undefined) {
        throw new Error("the frame measured no Transcript window");
      }
      return window;
    }
    const latestOf = (window: { readonly total: number; readonly capacity: number }) =>
      Math.max(0, window.total - window.capacity);
    // A row focused in place: the reader moved into the following reading
    // without scrolling it away from its latest Round.
    function* focusRowWhileFollowing() {
      const opened = transcriptWindow(yield* commit());
      expect(opened.from).toBe(latestOf(opened));
      expect(currentKey()).toBe("conversation:tab:transcript");
      const moved = transcriptWindow(yield* send("ArrowDown"));
      expect(currentKey()?.startsWith("sessions:turn:")).toBe(true);
      expect(state.conversationFocus?.transcript?.["*"]).toBe(currentKey());
      expect(moved.from).toBe(latestOf(moved));
      expect(state.viewports.transcriptFollowing?.["*"] ?? true).toBe(true);
    }

    yield* focusRowWhileFollowing();
    const listed = yield* act({ kind: "select-conversation-tab", tab: "sessions" });
    const participant = listed.keys.find((key) => key.startsWith("sessions:participant:entry-1:"));
    if (participant === undefined) {
      throw new Error("the Sessions tab listed no participant");
    }
    yield* act({
      kind: "select-session",
      session: participant.slice("sessions:participant:entry-1:".length),
    });
    // The latest Round moves while filtered: a narrower, shorter terminal
    // holds fewer rows of the same reading.
    yield* resized(MEDIUM);
    const cleared = transcriptWindow(yield* act({ kind: "all-sessions" }));
    expect(state.route.session).toBeUndefined();
    expect(latestOf(cleared)).toBeGreaterThan(0);
    expect(cleared.from).toBe(latestOf(cleared));
    const settledClear = transcriptWindow(yield* commit());
    expect(settledClear.from).toBe(latestOf(settledClear));
    expect(state.viewports.transcriptFollowing?.["*"] ?? true).toBe(true);

    // The same through a tab return instead of Clear.
    state = { ...state, restore: { kind: "focus", key: "conversation:tab:transcript" } };
    yield* focusRowWhileFollowing();
    yield* act({ kind: "select-conversation-tab", tab: "sessions" });
    yield* resized(NARROW);
    const returned = transcriptWindow(
      yield* act({ kind: "select-conversation-tab", tab: "transcript" }),
    );
    expect(returned.from).toBe(latestOf(returned));
    const settledReturn = transcriptWindow(yield* commit());
    expect(settledReturn.from).toBe(latestOf(settledReturn));
    expect(state.viewports.transcriptFollowing?.["*"] ?? true).toBe(true);
  });
});

/** Where the frame measured the Transcript from, if it measured it at all. */
function transcriptFrom(frame: { readonly committed: { readonly admission: ReplAdmission } }) {
  return frame.committed.admission.windows.get(SESSIONS_WINDOW)?.from;
}

describe("PV4: History reveals the chosen Round's group in the visible Transcript from its first frame", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));
  function* opened(size: { readonly columns: number; readonly rows: number }) {
    const scripts = Object.fromEntries(
      Array.from({ length: 16 }, (_, at): [string, Script] => [`turn-${at}`, {}]),
    );
    const source = Array.from(
      { length: 16 },
      (_, at) => `<Session name="person-${at}"><Prompt text="turn-${at}" /></Session>`,
    ).join("");
    const { session } = yield* asking(scripts, "approve-reads", source);
    yield* until(session, "sixteen recorded turns", () => recorded(session) === 16);
    const presenter = yield* usePresenter(size);
    let state: ReplState = onSessions(session);
    function currentKey() {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    }
    function* commit() {
      const view = withWorkspace(
        reading(state, session, size, currentKey()),
        workspaceOf(session.model),
      );
      const frame = yield* presenter.commit(view);
      state = focusSettled(view, currentKey(), frame.committed.admission);
      return frame;
    }
    function* act(action: ReplAction) {
      state = reduceRepl(
        state,
        action,
        session.model,
        liveReading(session),
        presenter.last()?.committed.admission,
      ).state;
      return yield* commit();
    }
    const first = (yield* act({
      kind: "select-conversation-tab",
      tab: "transcript",
    })).committed.admission.windows.get(SESSIONS_WINDOW);
    if (first === undefined) {
      throw new Error("the Transcript was not measured");
    }
    const latest = Math.max(0, first.total - first.capacity);
    expect(latest).toBeGreaterThan(0);
    expect(first.from).toBe(latest);
    const entry = session.model.entries[0];
    const round: ReplAction = {
      kind: "history-round",
      entry: entry.key,
      order: entry.order,
    };
    return { session, presenter, act, commit, latest, entry, round, state: () => state };
  }

  it("keeps the latest rows for other History controls and puts a tall group's divider at the top", function* () {
    const { presenter, act, commit, latest, entry, round, state } = yield* opened(WIDE);
    // A History control that reveals itself is no reason to leave the latest
    // rows: the first frame it draws is still the followed bottom.
    const ranges = yield* act({
      kind: "history-page",
      anchor: entry.order,
      focus: "rail:round:1",
    });
    expect(transcriptFrom(ranges)).toBe(latest);
    expect(state().viewports.transcriptFollowing?.["*"] ?? true).toBe(true);

    // The only Round is taller than the pane, so choosing it puts its divider on
    // the first row on the first frame and every frame after it, and the
    // Transcript stops following rather than snapping back. The Sessions tab and
    // each tab's remembered row are left as they were.
    const before = state();
    const chosen = yield* act(round);
    expect(transcriptFrom(chosen)).toBe(0);
    const feed = presenter.grid
      .rows()
      .map((row) => row.split("│")[0])
      .join("\n");
    expect(feed).toContain("turn-0");
    expect(feed).not.toContain("turn-15");
    expect(state().roundReveal).toBeUndefined();
    expect(state().viewports.transcriptFollowing?.["*"]).toBe(false);
    expect(state().viewports.sessionsTab).toBe(before.viewports.sessionsTab);
    expect(state().conversationFocus).toEqual(before.conversationFocus);
    expect(state().conversationTab).toEqual(before.conversationTab);
    expect(transcriptFrom(yield* commit())).toBe(0);

    // Choosing it again moves nothing: its divider is already on the first row.
    expect(transcriptFrom(yield* act(round))).toBe(0);
  });

  it("leaves a Transcript the narrow surface hides exactly as it was", function* () {
    const { act, latest, round, state } = yield* opened(NARROW);
    const before = state().viewports;
    // Choosing a Round at this width reads it in place of the Sessions surface,
    // so there is no visible pane to reveal anything in.
    const chosen = yield* act(round);
    expect(transcriptFrom(chosen)).toBeUndefined();
    expect(state().roundReveal).toBeUndefined();
    expect(state().viewports).toEqual(before);
    // Back on Sessions, the Transcript still follows its latest rows.
    const back = yield* act({ kind: "select-surface", surface: "sessions" });
    expect(transcriptFrom(back)).toBe(latest);
  });
});
