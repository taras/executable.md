/**
 * ACPX agent provider (specs/acp-client-spec.md §ACPX provider).
 *
 * The factory owns every resource it starts. The shared runtime is
 * created lazily on first use with the contextual cwd — nothing spawns at
 * install time, and no timeout is invented for a prompt nobody bounded.
 * Availability
 * validation uses a disposable probe runtime per agent: ACPX 0.12.0's
 * `probeAvailability()` only updates internal health, so `doctor()` is
 * used and `report.ok` inspected explicitly; ACPX closes the probe
 * client internally on both success and failure.
 *
 * Prompt subscriptions follow a fixed sequence — resolve identity,
 * acquire the session's FIFO lock, register permission routing, take the
 * caller's timeout if it has one, start the turn — registering unconditional
 * cleanup for each resource as soon as it is acquired, and conditional
 * cancellation only once the turn exists. Provider teardown attempts
 * every remaining cancellation and every distinct handle close with an
 * all-settled strategy and throws the recorded failures from the
 * provider scope.
 */

import {
  createChannel,
  each,
  ensure,
  Err,
  Ok,
  scoped,
  spawn,
  stream,
  suspend,
  until,
  resource,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result, Scope, Stream, Subscription } from "effection";
import { createHash, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseJson } from "@executablemd/core";
import {
  Agent,
  claimsConfiguration,
  isSessionUse,
  sameExecutableBuild,
  sessionOf,
} from "@executablemd/agent/api";
import { AgentConversationProvider } from "@executablemd/agent/api";
import type { JsonObject } from "@executablemd/core";
import type {
  ExecutableBuildBindingV1,
  PromptUsage,
  PromptRecoveryReporter,
  PromptUsageReporter,
  AgentOptions,
  ProviderSessionConfiguration,
  AgentOptionsRequest,
  AgentSessionRequest,
  AgentLaunchRequest,
  AgentLaunchCoordinator,
  AgentSessionSetup,
  ConfigureAgentSession,
  AgentPromptEvent,
  AgentProviderFactory,
  AgentProviderOptions,
  DetachedLaunchRecord,
  InstructionReconciliation,
  ExitedLaunchRecord,
  LaunchFailure,
  LaunchFailureClass,
  LaunchOptions,
  MaterializationPlan,
  MaterializationUsage,
  MaterializedLaunchRecord,
  PreparedLaunchRecord,
  PromptOptions,
  Session,
  SessionConfiguration,
  SessionLaunchResult,
  UsageBuild,
} from "@executablemd/agent/api";
import {
  AcpConfigurationError,
  applySessionConfiguration,
  sessionUnusable,
} from "./session-configuration.ts";
import type { AgentOptionSelectors, ConfigurationTarget } from "./session-configuration.ts";
import { allocatesIdentity, bindsBuild } from "./native-launch.ts";
import type {
  BoundProviderReturnedAdapter,
  BuildBoundAdapter,
  ClientAllocatedAdapter,
  NativeAdapter,
  NativeBinding,
} from "./native-launch.ts";
import { AgentSessionRouteError } from "./session-route.ts";
import type { AgentSessionRoute, AgentSessionRouteStore } from "./session-route.ts";
import {
  carriedSessionStore,
  createAcpRuntime,
  createAgentRegistry,
  createRuntimeStore,
  launchesBridge,
  resolveAgentCommand,
} from "./acpx-runtime.ts";
import type {
  AcpAgentRegistry,
  AcpRuntime,
  AcpRuntimeDoctorReport,
  AcpRuntimeEnsureInput,
  AcpRuntimeHandle,
  AcpRuntimeMaterialization,
  AcpRuntimeOptions,
  AcpRuntimeTurn,
  AcpRuntimeTurnResult,
  AcpRuntimeTurnResultError,
  AcpRuntimeUsageBreakdown,
  AcpRuntimeUsageCost,
  AcpSessionRecord,
  AcpSessionStore,
  SessionAgentOptions,
} from "./acpx-runtime.ts";
import {
  AgentToolPermissionRefused,
  createPermissionBridge,
  strictPermissions,
} from "./permission-bridge.ts";
import { consumeTurn, withPromptDiagnostic } from "./events.ts";
import type { PromptDiagnosticSource } from "./events.ts";
import { capturePromptUsage, turnUsage } from "./usage.ts";
import type { PromptUsageHost, TurnUsage } from "./usage.ts";
import { checkpointFromResult } from "./checkpoint.ts";
import { resolveSessionDetails } from "./session-key.ts";
import { useSerialQueues } from "./serial-queue.ts";
import {
  composeLifecycle,
  createAdmissionGate,
  lostBeforeHandoff,
} from "./provisional-admission.ts";
import type { AdmissionGate, Preparation } from "./provisional-admission.ts";
import {
  AgentSessionBusy,
  AgentSessionRecoveryRequired,
  cwd,
  nativeLaunch,
  notifyTerminal,
} from "@executablemd/runtime";
import type {
  AgentSessionCoordinator,
  AgentSessionKey,
  AgentSessionOwnerKind,
  AgentSessionOwnership,
} from "@executablemd/runtime";
import {
  ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  ADVERTISED_NATIVE_LAUNCH,
  knownNativeAdapters,
  nativeAdapterFor,
} from "./native-launch.ts";

/**
 * One MCP server as ACPX configures them.
 *
 * Derived from ACPX's own options rather than imported from the ACP SDK, which
 * this package reaches only through ACPX.
 */
export type AcpMcpServer = Extract<NonNullable<AcpRuntimeOptions["mcpServers"]>, unknown[]>[number];

/** The runtime surface the provider needs — ACPX's runtime plus its probe. */
export interface ProbeCapableRuntime extends AcpRuntime {
  doctor(): Promise<AcpRuntimeDoctorReport>;
}

/** What a host is asked when it, rather than a directory walk, places a session. */
export interface AcpxSessionRequest {
  readonly agentName: string;
  /** The resolved agent command, not the name a document wrote. */
  readonly agentCommand: string;
  /** The authored `<Session>` name, when the document named one. Descriptive. */
  readonly session: string | undefined;
  /**
   * The engine-derived expansion identity of the `<Session>` element, when one
   * routed a request.
   *
   * The only thing here a document cannot change. It arrives through the
   * coordinator delivered to this provider rather than on the public chain, so a
   * handler that rewrote the name above did not rewrite this.
   */
  readonly sessionIdentity?: string;
}

/** Where one logical session lives, as the host that decides it says. */
export interface AcpxSessionDetails {
  readonly sessionKey: string;
  readonly cwd: string;
  /**
   * Whether a session already stands behind these details.
   *
   * `new` names where a session will live and says nothing has created one:
   * no construction route, no provider handle, no resumable identity.
   * `existing` says the immutable route and the durable identity both exist,
   * which is what makes eager validation meaningful.
   */
  readonly state: "new" | "existing";
}

/** What ACPX asserted about a session it established. */
export interface AcpxSessionIdentity {
  /** The ACP loading target; this is not a provider-native identity. */
  readonly acpSessionId?: string;
  readonly agentSessionId?: string;
  readonly acpxRecordId?: string;
}

function publishSessionIdentity(session: Session, identity: AcpxSessionIdentity): void {
  const pair =
    identity.agentSessionId !== undefined
      ? { kind: "acpx.agentSessionId", value: identity.agentSessionId }
      : identity.acpSessionId !== undefined
        ? { kind: "acpx.acpSessionId", value: identity.acpSessionId }
        : undefined;
  if (pair !== undefined) {
    Object.defineProperty(session, "identity", {
      enumerable: true,
      configurable: true,
      value: Object.freeze(pair),
    });
  }
}

/**
 * Where sessions live, when the host owns that decision.
 *
 * Absent keeps the ordinary walk from the caller's directory toward the Git
 * repository root. A host that keys a session by something other than a path —
 * one with its own run store, say — answers here instead, which is also where it refuses a
 * retained session it cannot continue: before ACPX is contacted, and therefore
 * before a turn could start against a replacement.
 *
 * Supplied directly by the host that built it, like the coordinator beside it:
 * which conversation a prompt joins is not a decision a document composes.
 */
export interface AcpxSessionPolicy {
  requestSession(request: AcpxSessionRequest): Operation<AcpxSessionDetails>;
  /**
   * Retain what ACPX asserted, once the session exists.
   *
   * Called where an assertion exists and not before: for a session this
   * provider reattaches to, after the ensure that validated it; for one being
   * constructed through standard ACP, after ordinary ensure; for a strong
   * adapter, after explicit acceptance promoted the provider record. The ACP
   * loading target does not establish a native identity.
   *
   * Required, because a host that decides where every session lives is the
   * host that holds what stands there. The integration as a whole is still
   * optional — no host means the ordinary walk and no second mapping — but a
   * host supplied without this would be answering for sessions it then retains
   * nothing about, and the provider would have no way to tell that apart from
   * having been given no host at all.
   */
  recordSessionIdentity(
    details: AcpxSessionDetails,
    identity: AcpxSessionIdentity,
  ): Operation<void>;
}

/** What `withSessionRoute` maps to a route: the registry-dependent inputs. */
export interface SessionRouteContext {
  agentName: string;
  session: string | Session | undefined;
  /** Normalized contextual cwd. */
  cwd: string;
}

/**
 * What the provider builds on. Each entry has a working default, so an
 * embedder supplies only what it replaces: the ACPX runtime, session store,
 * and agent registry, plus the hook that bounds registry-dependent work.
 */
export interface AcpxProviderDependencies {
  createRuntime?: (options: AcpRuntimeOptions) => ProbeCapableRuntime;
  sessionStore?: AcpSessionStore;
  agentRegistry?: AcpAgentRegistry;
  /**
   * Make one agent's command runnable, before anything tries to run it.
   *
   * Called with the resolved agent name at the first point this provider would
   * spawn that agent — the availability probe — and again is harmless. A host
   * whose agent command names something it has to put on disk first hooks here;
   * the default does nothing, because an ordinary command is already there.
   *
   * It runs only when an agent is actually resolved, so a document that never
   * asks for one prepares nothing.
   */
  prepareAgent?: (agentName: string) => Operation<void>;
  /**
   * What this host states about the XMD build its Prompt usage is measured on.
   *
   * Supplied by the host that knows what it is, beside the adapters it carries.
   * Absent means this host collects no Prompt usage: turns run exactly as they
   * would have, and their records carry none.
   */
  promptUsageHost?: PromptUsageHost;
  /** The carried adapter build behind an agent's command, when this host carries it. */
  adapterBuild?: (agentName: string, agentCommand: string) => UsageBuild | undefined;
  /** Child-only host inputs for the selected command; never session configuration. */
  agentProcessEnv?: (
    agentName: string,
    agentCommand: string,
  ) => Operation<Record<string, string> | undefined>;
  /**
   * The native adapters this host has proven and is therefore willing to hand
   * a session to. Absent means none: knowing an adapter's command shape is not
   * evidence that its native UI resumes the session ACP created.
   */
  advertiseNativeLaunch?: readonly string[];
  /**
   * The adapters this host has proven it can attach ACP to after a native
   * process constructed the session.
   *
   * A separate choice from the one above, and never inferred from it: handing a
   * session to a native UI and later joining that same conversation through ACP
   * prove different things. Absent means none.
   */
  advertiseClientNativeAttachment?: readonly string[];
  /**
   * Extra native adapters, by agent name. A harness driving an agent this
   * package has never heard of supplies its own resume command shape here
   * rather than being special-cased in the adapter table.
   */
  nativeAdapters?: Readonly<Record<string, NativeAdapter>>;
  /**
   * Wraps registry-dependent work — session preparation AND
   * ensure/session validation + turn start — so an embedder can pin its
   * route for that critical section. `op` runs in the CALLER's scope
   * (no `scoped()`), so returned prompt resources belong to the
   * subscriber. The default invokes `op` directly.
   */
  withSessionRoute?: <T>(context: SessionRouteContext, op: () => Operation<T>) => Operation<T>;
  /** Pins availability and acquisition. The caller owns the handle and release. */
  withInspectionAcquisition?: (
    agentName: string,
    acquire: () => Operation<void>,
  ) => Operation<void>;
  /**
   * Who owns a logical session right now, across processes.
   *
   * Supplied directly by the host that built it, because ownership is a
   * security decision and one a document could replace is not one. Absent means
   * this host cannot answer the question: every operation on an advertised
   * provider-returned session then refuses before contacting ACPX, rather than
   * acting while a native UI may be in the conversation.
   */
  coordinator?: AgentSessionCoordinator;
  /**
   * How each logical session was first constructed, durably.
   *
   * Supplied directly by the same host that built the coordinator, and rooted
   * beside it, because one session's ownership and its construction are two
   * facts about one thing. Absent means this host cannot say how a session was
   * constructed: an advertised agent that names its own sessions then refuses
   * before any provider effect, because constructing one a second way is
   * exactly what the route exists to prevent. An adapter whose provider returns
   * the identity does not need one — it constructs nothing this route governs.
   */
  routeStore?: AgentSessionRouteStore;
  /**
   * The directory an Agent runs in, when the host decides it rather than the
   * document's working directory.
   *
   * The default answers with the contextual cwd, which is what `xmd run` wants:
   * an agent inspects the tree its caller invoked it from. A host whose
   * contextual cwd is a logical Workspace root has no such directory to offer —
   * a Workspace is not a checkout — so it answers with one of its own.
   */
  agentCwd?: () => Operation<string>;
  /**
   * The MCP servers this runtime configures.
   *
   * Absent leaves the field off the runtime options entirely, which is ACPX's
   * own default. An empty array is a different statement — this host configures
   * none — and is passed as one.
   */
  mcpServers?: readonly AcpMcpServer[];
  /**
   * The options ACPX applies when it creates a fresh ACP session.
   *
   * ACPX fixes these when the session is created and ignores them when it reuses
   * a persistent record, so a host that continues a session compares what that
   * session was created under rather than assuming these took effect.
   */
  newSessionOptions?: SessionAgentOptions;
  /**
   * How a native permission request is answered.
   *
   * `"composable"` routes it through the public Agent permission chain, which is
   * what an authored `<ApproveAll>` composes around. `"strict"` answers it in the
   * provider: the request is denied and the turn it belongs to fails, and no
   * public handler is consulted or can intervene.
   */
  permissions?: "composable" | "strict";
  sessions?: AcpxSessionPolicy;
}

/**
 * The executable one live operation selected.
 *
 * `livePath` is the file the host's selection for a carried adapter names, and
 * it is what this run spawns and hands to the matching ACP child through
 * `environment`. It is absent for an opaque custom command, whose backend this
 * provider does not guess at, and for a host that makes no selection. It
 * appears in no record, route, diagnostic, result, or parent environment, and
 * it does not outlive the operation that selected it.
 */
interface BoundBuild {
  agentName: string;
  agentCommand: string;
  livePath: string | undefined;
  environment: Record<string, string> | undefined;
  /** The exact ACP adapter command this binding was proven against, if pinned. */
  adapterCommand: string | undefined;
}

/**
 * One live ACP runtime, and what it is for.
 *
 * A bound entry exists only while it owns handles. When its last one closes it
 * is removed and a later operation selects again and builds another —
 * because what a bound partition holds is a live executable path, and a
 * partition kept past its work would be holding one for nobody.
 */
interface RuntimeEntry {
  runtime: ProbeCapableRuntime;
  /** What this runtime resolves its launches through, a pinned adapter included. */
  registry: AcpAgentRegistry;
  /** The `(agent command, binding)` partition, or nothing for the unbound one. */
  partition: string | undefined;
  /** Handles created through this runtime that have not been closed. */
  handles: number;
  /**
   * Work that has reserved this runtime and has not yet produced a handle.
   *
   * Counted apart from `handles` because the two are true at different times
   * and both keep the partition alive. An ensure in flight owns no handle yet,
   * and a partition evicted underneath it would let a concurrent operation
   * build a second child for the same build while the first is still talking.
   */
  active: number;
  /** This runtime's process admission for its provisional sessions. */
  gate: AdmissionGate;
}

/**
 * Where an ensure that owes a first-turn acceptance reports the preparation its
 * runtime registered. Filled during the ensure, so a caller can still read it
 * when the ensure itself fails.
 */
interface ProvisionalSlot {
  preparation?: Preparation;
}

/**
 * A usage receiver whose reports wait until their attempt is decided.
 *
 * A kept attempt forwards what it held and everything after; an abandoned one
 * forwards nothing, because a preparation that sent no prompt took no turn.
 */
function deferredUsage(report: PromptUsageReporter | undefined): {
  readonly report: PromptUsageReporter;
  decide(kept: boolean): void;
} {
  let decided: boolean | undefined;
  let held: PromptUsage | undefined;
  return {
    report(usage) {
      if (decided === undefined) {
        held = usage;
      } else if (decided) {
        report?.(usage);
      }
    },
    decide(kept) {
      if (decided !== undefined) {
        return;
      }
      decided = kept;
      if (kept && held !== undefined) {
        report?.(held);
      }
      held = undefined;
    },
  };
}

/**
 * This subscription's recovery receiver, captured once before provider work.
 *
 * Optional, like usage: an installation that offers none, or one whose
 * acquisition fails, still runs and still recovers.
 */
function* capturePromptRecovery(
  coordinator: AgentLaunchCoordinator | undefined,
): Operation<PromptRecoveryReporter | undefined> {
  if (coordinator?.promptRecovery === undefined) {
    return undefined;
  }
  try {
    return yield* coordinator.promptRecovery();
  } catch {
    return undefined;
  }
}

/** The longest abandoned loading target a recovery observation discloses, in code points. */
const RECOVERY_IDENTIFIER_LIMIT = 512;

/**
 * Report that this Prompt abandoned a provisional preparation and authorized
 * its one fresh preparation.
 *
 * Observation only: the decision is already made, and a receiver that throws
 * changes neither it nor the outcome. A loading target past the bound is
 * reported as null, never shortened into another apparent identity.
 */
function reportRecovery(
  report: PromptRecoveryReporter | undefined,
  abandonedAcpSessionId: string | undefined,
): void {
  if (report === undefined) {
    return;
  }
  const disclosed =
    abandonedAcpSessionId !== undefined &&
    abandonedAcpSessionId.length > 0 &&
    [...abandonedAcpSessionId].length <= RECOVERY_IDENTIFIER_LIMIT
      ? abandonedAcpSessionId
      : null;
  try {
    report({ kind: "acp-provisional-owner-lost", abandonedAcpSessionId: disclosed });
  } catch {
    // An optional observer's failure is not the Prompt's.
  }
}

/**
 * The failure an operation ends with when its fresh preparation was lost too.
 *
 * Both preparations' own failures are kept. Nothing was sent to either, and no
 * remote code is invented for the outcome.
 */
function exhaustedRecovery(sessionKey: string, first: unknown, second: unknown): AggregateError {
  return new AggregateError(
    [toError(first), toError(second)],
    `session "${sessionKey}" lost the agent process that prepared it before its first turn ` +
      `was sent, and lost the one fresh preparation made to replace it as well. Nothing was ` +
      `sent to either; a later Prompt may try again.`,
  );
}

/**
 * What a returned `Session` value still resolves to once its handle is gone.
 *
 * Session details and metadata, and nothing else. The handle and the runtime
 * that made it are deliberately absent: a runtime carries the transient child
 * environment, and therefore the canonical executable path, so a released
 * session that still named one would be that path outliving the single owned
 * operation it was observed for. The next use of this value re-ensures, which
 * is what reattaches ACP to whatever holds the session now — a native UI it was
 * handed to, or nothing at all.
 */
interface DetachedSession {
  agentCommand: string;
  cwd: string;
  /** What a held conversation's history says about this session, when one opened it. */
  continuation?: Continuation;
  /**
   * Set when a configuration write may have landed and could not be undone.
   *
   * What it guards is not this session's configuration but the fact that
   * nobody can state it. Every later route to this session refuses before
   * contacting the provider, because continuing would be prompting a
   * conversation under settings the document never asked for.
   */
  unusable?: boolean;
  /**
   * The exact value `session()` issued for these details.
   *
   * Retained rather than rebuilt, and compared by identity rather than by
   * `sessionKey`: provider provenance is what this value carries, and a
   * structural copy carrying the same key was issued by nobody.
   */
  session: Session;
  state: "new" | "existing";
}

interface ManagedSession extends DetachedSession {
  handle: AcpRuntimeHandle;
  /**
   * The runtime that created this handle.
   *
   * Retained rather than looked up again: reaching for "the" runtime afterwards
   * opens a second child for a session the first already owns, so every turn,
   * close, detach and teardown goes through the one that made the handle.
   */
  runtime: RuntimeEntry;
  /**
   * The provisional preparation this handle was created under, if it owes a
   * first-turn acceptance. Its gate refuses cold launches for the session until
   * the turn is accepted or the handle's close settles.
   */
  preparation?: Preparation;
  /**
   * True once a turn has started against this session.
   *
   * Tracked here because ACPX's cached `messages` cannot answer the question:
   * native turns are deliberately never mirrored back, so an emptied or
   * never-populated cache says nothing about what the provider session holds.
   * Only a session this provider established and has since left completely
   * alone is known to be an empty shell.
   */
}

/**
 * What a held conversation's history says about the session it continues.
 *
 * The conversation is owned and routed under the command it was first built
 * with, whichever adapter command executes it today: one logical conversation
 * has one owner and one construction route, and an adapter changing between
 * releases does not make it a different conversation. Execution, executable
 * observation and usage stay with the current command.
 */
interface Continuation {
  /** The initial command coordinate. Never a command this provider runs. */
  agentCommand: string;
  /** The native conversation the history's own Prompt records assert, when they assert one. */
  agentSessionId?: string;
}

/** Read-only session resolution; the session-details linearization point. */
type Prepared =
  | { kind: "existing"; sessionKey: string; entry: ManagedSession }
  | {
      kind: "details";
      sessionKey: string;
      agentCommand: string;
      details: AcpxSessionDetails;
      /** The exact value already issued for these details, when there is one. */
      issued?: Session;
      continuation?: Continuation;
    };

/** The logical name a routed value carries, when it is one. */
function asName(routed: string | Session | undefined): string | undefined {
  return typeof routed === "string" ? routed : undefined;
}

/**
 * What one routed value names, resolved through the installation that issued
 * it.
 *
 * The coordinator is the only thing that can tell a configured use from a value
 * that merely reports that shape, so every route asks it. An embedder driving
 * this provider directly holds no coordinator and therefore no configured
 * session exists for it — a value that reports otherwise refuses rather than
 * being run unconfigured.
 */
function routedSession(
  routed: string | Session | undefined,
  launchCoordinator: AgentLaunchCoordinator | undefined,
): { session?: Session; configuration?: SessionConfiguration } {
  if (launchCoordinator !== undefined) {
    const use = launchCoordinator.sessionUse(routed);
    return {
      ...(use?.session === undefined ? {} : { session: use.session }),
      ...(use?.configuration === undefined ? {} : { configuration: use.configuration }),
    };
  }
  // An embedder driving this provider directly holds no installation, so the
  // question this path cannot answer is whose issuance authority a use carries.
  // Both shapes therefore refuse: a value that claims to be configured, and an
  // authentic use whose authority nothing here can check. Running either as an
  // ordinary session would put a conversation under settings nobody verified.
  if (isSessionUse(routed) || claimsConfiguration(routed)) {
    throw new AcpConfigurationError(
      "this session says it is configured, and nothing here can say by whose authority: an " +
        "embedder driving this provider directly holds no installation to ask",
    );
  }
  const session = sessionOf(routed);
  return { ...(session === undefined ? {} : { session }) };
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** The provider identity retained in a launch record. */
const ACPX_PROVIDER = "acpx";

/** Where this provider puts prepared instructions on a session it creates. */
const INSTRUCTION_CHANNEL = "acp.session.systemPrompt";

/** Match the whitespace the native CLI trims from an instruction file. */
function hasPreparedInstructions(instructions: string): boolean {
  return /\P{White_Space}/u.test(instructions);
}
/**
 * Where a client-native session's instruction layer comes from.
 *
 * A file, not a session option: the native process is what creates the session,
 * and it is told the layer by path so the text never reaches the process table.
 */
const CLIENT_NATIVE_CHANNEL = "claude.systemPromptFile";

/**
 * A host that cannot answer a question this session needs answered.
 *
 * Raised where ownership is acquired, so it travels the path a contention or
 * recovery answer travels, but it is a different thing to be told: nothing is
 * wrong with the session, and no recovery would help. This host simply is not
 * assembled to act on it, and another one is.
 */
class HostAssemblyIncomplete extends AgentSessionRecoveryRequired {
  override name = "HostAssemblyIncomplete";
}

/**
 * Everything one launch learned by running, rather than by replaying.
 *
 * Both members are observations, and an observation is only about the run that
 * made it. `fresh` says this invocation published the identity, so the native
 * process still has to create the session. `detachedLive` says the detach phase
 * ran here rather than coming back from the journal, which is how a replay
 * knows its predecessor never reached the handoff.
 *
 * Held on the provider, either one would answer a later replay with a previous
 * launch's evidence — a creation attempted twice, or a resume turned into a
 * second conversation under an identity that already names one. So it is
 * created inside `launch()` and reaches the phases only as an argument.
 */
/**
 * A refusal this launch retains rather than raises.
 *
 * A `Result` carries its failure as an `Error`, and what has to travel here is
 * the settled thing to say about a session whose two durable accounts disagree
 * — so the `LaunchFailure` rides on the error rather than beside it. Only this
 * class means "already decided": anything else raised on the same path came
 * from private setup and says nothing repeatable.
 */
class RetainedRefusal extends Error {
  override name = "RetainedRefusal";
  constructor(readonly failure: LaunchFailure) {
    super(failure.message);
  }
}

/**
 * A refusal on a path that has no launch to fail.
 *
 * `<Session>` and `<Prompt>` raise rather than retain, so the same settled
 * decision travels as an ordinary error with its stable class attached. A
 * launch that meets one turns it back into a retained refusal.
 */
class AttachmentRefused extends Error {
  override name = "AttachmentRefused";
  constructor(readonly failure: LaunchFailure) {
    super(failure.message);
  }
}

interface LaunchInvocation {
  /** Sessions this invocation published an identity for. */
  readonly fresh: Map<string, boolean>;
  /**
   * The executable each bound session in this invocation selected, and the
   * argv shape that goes with it.
   *
   * Held on the invocation rather than the provider, because a live executable
   * path is only true for the run that selected it. A later replay selects
   * again rather than finding one lying about.
   */
  readonly bound: Map<string, { build: BoundBuild; adapter: BuildBoundAdapter }>;
  /** Sessions whose detach phase ran live in this invocation. */
  readonly detachedLive: Set<string>;
  /**
   * Sessions this invocation has already put into their requested
   * configuration.
   *
   * A launch configures once: the run that prepared the session did it before
   * anything was spent in it, and a replay does it at its own first live phase.
   * Recording it is what keeps a detach and the spawn after it from reapplying
   * what is already in force.
   */
  readonly configured: Set<string>;
  /**
   * Sessions whose retained record this invocation has already checked against
   * its route.
   *
   * A replay reconciles before its own first live phase, and which phase that
   * is depends on what the journal retained — detach for one suffix, exit for
   * the other. Recording it is what keeps the check from running twice.
   */
  readonly reconciled: Set<string>;
  /**
   * Sessions whose native identity this invocation has positively confirmed.
   *
   * The live ACP load, or the accepted first turn, that reported the exact
   * provider-native identity the handoff names. A resume reaches the native UI
   * only after this, and a creation acknowledges success only after it.
   */
  readonly confirmed: Set<string>;
  /**
   * Run registry-dependent work under this launch's session route.
   *
   * Preparation already runs inside it. The detach and exit phases do not —
   * a native UI may hold the session for hours — so the ACP work they owe
   * (reattaching to reconfigure, confirming before a resume, confirming after a
   * creation) takes the same pin for exactly as long as that work lasts.
   */
  readonly route: <T>(op: () => Operation<T>) => Operation<T>;
}

/**
 * The provider's operations, decoupled from the Agent Api install so
 * embedders (e.g. the test agent) can hold several independent states —
 * each with its own runtime, sessions, locks, and teardown — in sibling
 * scopes. Teardown registers in the calling scope.
 */
/**
 * The provider's operations without the Agent install, for an embedder holding
 * several independent states in sibling scopes.
 *
 * Deliberately no launch. A launch is authoritative — it retains durable phases
 * and settles what the document believes happened — and coordination reaches a
 * provider only when core installs its factory. An embedder that needs one
 * registers a provider and lets it be installed; what this surface offers is
 * the non-authoritative half: resolving an agent, establishing a session, and
 * running turns.
 */
export interface AcpxProvider {
  agent(name?: string): Operation<string>;
  session(
    option?: string | Session | AgentSessionRequest,
    configuration?: SessionConfiguration,
  ): Operation<Session>;
  /**
   * What model and effort choices one agent advertises.
   *
   * Reads a session of its own and gives it up: no details, no host mapping,
   * no route, no queue and no turn. What comes back is provider-neutral, in the
   * order the agent listed it.
   */
  options(agent?: string, request?: AgentOptionsRequest): Operation<AgentOptions>;
  promptStream(content: string, options?: PromptOptions): Stream<AgentPromptEvent, string>;
}

/** Which complete provider state a dispatch acts on. */
export type AcpxPartitionSelector = () => Operation<AcpxProvider | undefined>;

/** A partition handle that names no live state this module created. */
export class AcpxPartitionError extends Error {
  override name = "AcpxPartitionError";
}

/** A supplied session host that cannot do what a session host is for. */
export class AcpxSessionPolicyError extends Error {
  override name = "AcpxSessionPolicyError";
}

/**
 * One installed factory over any number of complete provider states.
 *
 * Installation and state are different things, and only one of them carries
 * coordinator. Installing once says where this provider can be reached from —
 * which has to be the operation enclosing the content it serves, or it is not
 * reachable at all. Selecting says which state to act on, which is how sibling
 * `<Test>` elements keep sessions, queues and records of their own under a
 * single installation.
 *
 * The selector is injected here, when the factory is constructed, and is
 * deliberately not contextual: a replaceable selector would let document
 * middleware choose which state an authoritative dispatch acts on. It is asked
 * afresh for every dispatch, because a partition cached across calls is the
 * previous test's state serving this one.
 */
export function createPartitionedAcpxProvider(select: AcpxPartitionSelector): AgentProviderFactory {
  return function* (
    _providerOptions: AgentProviderOptions,
    launchCoordinator: AgentLaunchCoordinator,
  ): Operation<void> {
    /**
     * The state behind the selected handle, or a refusal.
     *
     * Resolved by identity through this module's own map, at the moment of use.
     * A handle another loaded copy produced, a structural look-alike, and one
     * whose owner has already been dismantled are all simply absent from it —
     * and absence is a refusal, never a fall back to some other partition.
     */
    function* selected(): Operation<AcpxProviderState> {
      const handle = yield* select();
      if (handle === undefined) {
        throw new AcpxPartitionError(
          "no agent provider partition is current, so there is no session state to act on",
        );
      }
      const state = resolvePartition(handle);
      if (!state) {
        throw new AcpxPartitionError(
          "this is not a live agent provider partition — a rebuilt, foreign or already " +
            "dismantled handle reaches no session state",
        );
      }
      return state;
    }

    yield* Agent.around(
      {
        *agent([name], _next) {
          return yield* (yield* selected()).agent(name);
        },
        *session([name], _next) {
          return yield* (yield* selected()).openSession(name, launchCoordinator);
        },
        // Inspection, and nothing this document's sessions can be reached
        // through: it takes no session request and is handed no coordinator.
        *options([agent, request], _next) {
          return yield* (yield* selected()).options(agent, request);
        },
        *prompt([content, options], _next) {
          // Selection belongs inside the subscription, with the rest of the
          // turn's work: constructing a stream chooses nothing and starts
          // nothing, which is what keeps it cold.
          return {
            *[Symbol.iterator]() {
              const state = yield* selected();
              return yield* state.promptStream(content, options, launchCoordinator);
            },
          };
        },
        // The terminal end of the public chain, and the only handler holding
        // this coordinator. Everything outside it routed a request; this is where
        // a request becomes work, and the verdict still belongs to core. The
        // the coordinator is passed as a live argument and never stored on a
        // partition, so resolving a handle yields work, never permission.
        *launch([request], _next) {
          yield* (yield* selected()).launch(request, launchCoordinator);
        },
      },
      { at: "min" },
    );
  };
}

/**
 * The ordinary provider: one partition, selected unconditionally.
 *
 * Production is the single-partition case of the same path, so there is no
 * test-only route through this provider — the shape tests exercise is the shape
 * a run takes.
 */
export function createAcpxProvider(dependencies?: AcpxProviderDependencies): AgentProviderFactory {
  return function* (
    providerOptions: AgentProviderOptions,
    launchCoordinator: AgentLaunchCoordinator,
  ): Operation<void> {
    const handle = yield* useAcpxProvider(providerOptions, dependencies);
    yield* createPartitionedAcpxProvider(function* () {
      return handle;
    })(providerOptions, launchCoordinator);
    // Beside the ordinary middleware, not instead of it. A document's
    // `<Session>` and `<Prompt>` still compose through the chain installed
    // above; this is what a retained conversation reads once in its own scope,
    // so its turns reach this exact state and this exact coordinator with
    // nothing in between able to answer for them.
    //
    // One concrete state, because that is what a saved conversation needs: the
    // sessions, queues and records its history names have to be the same ones
    // on every turn and after every reopening.
    yield* AgentConversationProvider.set(conversationProvider(handle, launchCoordinator));
  };
}

/**
 * The four operations one retained conversation does its work through.
 *
 * Bound to the handle this factory acquired and to the coordinator delivered to
 * it. The coordinator stays in these closures: it is reachable from nothing the
 * Context value exposes, from no public `AcpxProvider` handle and from no
 * `Session`, which is the same rule the launch path follows.
 *
 * The state is resolved afresh on every call, through the same private lookup
 * every other dispatch uses. That is the lifetime: a handle whose owner has
 * been dismantled is absent from that map, so a conversation holding a
 * reference to this object past its provider's teardown is refused rather than
 * reaching state that is no longer there.
 */
function conversationProvider(
  handle: AcpxProvider,
  launchCoordinator: AgentLaunchCoordinator,
): AgentConversationProvider {
  function* live(): Operation<AcpxProviderState> {
    const state = resolvePartition(handle);
    if (!state) {
      throw new AcpxPartitionError(
        "this agent provider has been dismantled, so the conversation it was serving reaches no " +
          "session state — a kept reference is not a lifetime",
      );
    }
    return state;
  }
  return {
    *agent(name: string): Operation<string> {
      return yield* (yield* live()).agent(name);
    },
    *session(request: AgentSessionRequest, agent: string): Operation<Session> {
      return yield* (yield* live()).conversationSession(request, agent, launchCoordinator);
    },
    *options(agent: string, request?: AgentOptionsRequest): Operation<AgentOptions> {
      return yield* (yield* live()).options(agent, request);
    },
    // deno-lint-ignore require-yield
    *prompt(
      content: string,
      options: PromptOptions & { agent: string; session: Session },
    ): Operation<Stream<AgentPromptEvent, string>> {
      // Cold: obtaining the stream resolves no state and starts no turn. Both
      // the liveness check and the work happen on subscription, which is where
      // the turn actually begins.
      return {
        *[Symbol.iterator]() {
          const state = yield* live();
          return yield* state.conversationPrompt(content, options, launchCoordinator);
        },
      };
    },
  };
}

/** Everything the provider does, including the authoritative launch path. */
interface AcpxProviderState extends AcpxProvider {
  launch(request: AgentLaunchRequest, launchCoordinator: AgentLaunchCoordinator): Operation<void>;
  /**
   * The same turn, with the coordinator that can name which turn it was.
   *
   * Optional here and absent from {@link AcpxProvider}: an embedder holding a
   * partition drives turns without a coordinator and names none, and the public
   * handle forwards no third argument. A checkpoint is durable identity, so the
   * ability to state one arrives the way a launch's does — delivered to the
   * installed factory, never reachable from a handle.
   */
  promptStream(
    content: string,
    options?: PromptOptions,
    launchCoordinator?: AgentLaunchCoordinator,
  ): Stream<AgentPromptEvent, string>;
  /**
   * The same resolution, with the coordinator that can read a session request.
   *
   * Delivered as a live argument for the same reason a launch's is: the engine
   * identity a `<Session>` routes is readable only through it, and a provider
   * state holding one would be holding coordination it could hand anywhere.
   */
  openSession(
    option: string | Session | AgentSessionRequest | undefined,
    launchCoordinator: AgentLaunchCoordinator,
  ): Operation<Session>;
  /**
   * Resolve one retained conversation's own request, under a stated agent.
   *
   * Separate from {@link openSession} because of what it will not accept: a
   * conversation resolves the genuine request it opened and nothing else, and
   * it states the agent rather than letting the chain answer. That is the whole
   * difference — everything after the two checks is the ordinary resolution,
   * including the setup activation that happens before any native work.
   */
  conversationSession(
    request: AgentSessionRequest,
    agentName: string,
    launchCoordinator: AgentLaunchCoordinator,
  ): Operation<Session>;
  /**
   * The same turn, for the exact session a conversation settled.
   *
   * Cold, like every other prompt here: what it names is decided on
   * subscription, and the agent is the one its session was resolved under
   * rather than whatever the chain would answer now.
   */
  conversationPrompt(
    content: string,
    options: PromptOptions & { agent: string; session: Session },
    launchCoordinator: AgentLaunchCoordinator,
  ): Stream<AgentPromptEvent, string>;
}

/**
 * The provider's non-authoritative operations, without the Agent install.
 *
 * For an embedder holding several independent provider states in sibling
 * scopes. It cannot launch: see {@link AcpxProvider}.
 */
/**
 * How this module reaches what a handle names, without publishing the way.
 *
 * Assigned once from inside the class body, which is the only place a private
 * field can be named. They are module-local bindings rather than statics on the
 * class, because the class itself is reachable — `handle.constructor` is an
 * ordinary read — and a resolver hanging off it would hand the state to whoever
 * holds a handle.
 */
let createPartition: (state: AcpxProviderState) => AcpxProvider;
let resolvePartition: (handle: unknown) => AcpxProviderState | undefined;
let withdrawPartition: (handle: AcpxProvider) => void;

/**
 * The one value this module will admit as a partition handle.
 *
 * Reached by nothing: it is on no object, exported from nowhere, and named only
 * here. A caller who reaches the class through `handle.constructor` still
 * cannot build an instance, which matters because an instance carrying a state
 * of the caller's own would be handed this document's launch coordinator.
 */
const ADMIT: unique symbol = Symbol("executablemd.acpx.partition.admit");

/**
 * The public partition handle, and the only thing that is one.
 *
 * A class with a private field, because every other place to put the state can
 * be read back out of the object. A symbol property is recoverable —
 * `Reflect.ownKeys()` returns symbol keys as readily as string ones — so a
 * handler could read the state out of one handle and copy the descriptor onto a
 * look-alike, and that state carries the launch operation this surface exists
 * to withhold. A private field is not a property: it appears in no key list, no
 * descriptor, and no copy.
 *
 * Identity is therefore the field itself. A structural look-alike, a
 * descriptor-for-descriptor clone, an object built on this prototype, an
 * instance a caller tried to construct, and a handle another loaded copy
 * produced are none of them one, which is a refusal rather than a fallback to
 * some other partition.
 */
class AcpxPartition implements AcpxProvider {
  /** Cleared before the owner's teardown begins, so a closed handle names nothing. */
  #state: AcpxProviderState | undefined;

  constructor(admit: symbol, state: AcpxProviderState) {
    if (admit !== ADMIT) {
      throw new AcpxPartitionError(
        "an agent provider partition is created by the provider that owns its state",
      );
    }
    this.#state = state;
  }

  static {
    createPartition = (state) => new AcpxPartition(ADMIT, state);
    // `#state in handle` is the unforgeable test: a private field can be probed
    // only from inside the class that declares it, and no object this file did
    // not construct has one. It answers rather than throws, so an ordinary
    // refusal does not have to be caught.
    resolvePartition = (handle) =>
      typeof handle === "object" && handle !== null && #state in handle ? handle.#state : undefined;
    withdrawPartition = (handle) => {
      if (handle instanceof AcpxPartition) {
        handle.#state = undefined;
      }
    };
  }

  /** What this handle still names, or a refusal in the caller's own terms. */
  #live(): AcpxProviderState {
    if (!this.#state) {
      throw new AcpxPartitionError(
        "this agent provider partition has been dismantled, so it reaches no session state",
      );
    }
    return this.#state;
  }

  agent(name?: string): Operation<string> {
    return this.#live().agent(name);
  }

  session(option?: string | Session | AgentSessionRequest): Operation<Session> {
    return this.#live().session(option);
  }

  options(agent?: string, request?: AgentOptionsRequest): Operation<AgentOptions> {
    return this.#live().options(agent, request);
  }

  promptStream(content: string, options?: PromptOptions): Stream<AgentPromptEvent, string> {
    const live = () => this.#live();
    return {
      // Cold: the refusal a dismantled partition owes belongs with the rest of
      // the turn's work, not with constructing the stream.
      *[Symbol.iterator]() {
        return yield* live().promptStream(content, options);
      },
    };
  }
}

export function* useAcpxProvider(
  providerOptions: AgentProviderOptions,
  dependencies?: AcpxProviderDependencies,
): Operation<AcpxProvider> {
  const state = yield* useAcpxProviderState(providerOptions, dependencies);
  const handle = createPartition(state);
  // Withdrawn before this partition's own teardown begins, so a handle that
  // outlives its owner selects nothing rather than reaching a state that is
  // being dismantled.
  yield* ensure(() => {
    withdrawPartition(handle);
  });
  return handle;
}

/**
 * The supplied session host, checked before anything can reach it.
 *
 * Both methods or no host. A host answering `requestSession` decides where
 * every session this provider opens lives, and one that could not record the
 * identity ACPX confirmed would be deciding that and retaining nothing — so a
 * session it placed could never be reopened, and the provider would be running
 * the ordinary directory path underneath a host that believes it owns the
 * mapping. That is indistinguishable, at every later site, from having been
 * given no host at all, which is why it is refused here instead: before a
 * session is requested, before one is reattached and before a turn could
 * create one.
 *
 * Read off the value rather than trusted from its type. The type requires both
 * members, and this is the untyped embedder the type cannot reach.
 */
function checkedSessionPolicy(
  supplied: AcpxSessionPolicy | undefined,
): AcpxSessionPolicy | undefined {
  if (supplied === undefined) {
    return undefined;
  }
  for (const member of ["requestSession", "recordSessionIdentity"] as const) {
    if (typeof Reflect.get(supplied, member) !== "function") {
      throw new AcpxSessionPolicyError(
        `this session host has no ${member}(), so it cannot be the host that decides where ` +
          `sessions live: a host answers where a session lives and retains what the provider ` +
          `confirmed stands there, and one that does only the first leaves a session nothing ` +
          `could reopen`,
      );
    }
  }
  return supplied;
}

function* useAcpxProviderState(
  providerOptions: AgentProviderOptions,
  dependencies?: AcpxProviderDependencies,
): Operation<AcpxProviderState> {
  const createRuntime = dependencies?.createRuntime ?? createAcpRuntime;
  const store =
    dependencies?.sessionStore ?? createRuntimeStore({ stateDir: join(homedir(), ".acpx") });
  const registry = dependencies?.agentRegistry ?? createAgentRegistry();
  const withSessionRoute =
    dependencies?.withSessionRoute ??
    (<T>(_c: SessionRouteContext, op: () => Operation<T>) => op());
  const launchAdvertised = new Set(dependencies?.advertiseNativeLaunch ?? ADVERTISED_NATIVE_LAUNCH);
  const attachAdvertised = new Set(
    dependencies?.advertiseClientNativeAttachment ?? ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  );
  const extraAdapters = dependencies?.nativeAdapters;
  const adapterFor = (agentName: string): NativeAdapter | undefined => {
    if (extraAdapters && Object.hasOwn(extraAdapters, agentName)) {
      return extraAdapters[agentName];
    }
    return nativeAdapterFor(agentName);
  };
  const coordinator = dependencies?.coordinator;
  const routeStore = dependencies?.routeStore;
  const promptUsageHost = dependencies?.promptUsageHost;
  const adapterBuild = dependencies?.adapterBuild;
  const agentCwd = dependencies?.agentCwd ?? cwd;
  const prepareAgent = dependencies?.prepareAgent;
  // Copied out of the host's containers once, here, and never read from them
  // again. Both halves of this provider read these: the configuration it
  // declares to Core before any native work, and the options it actually
  // constructs with afterwards. A host that kept its own array and edited a
  // nested member in between would otherwise have declared one configuration
  // and built another, and the conversation's record of what it was built
  // under would describe something that never ran.
  const mcpServers =
    dependencies?.mcpServers === undefined
      ? undefined
      : structuredClone([...dependencies.mcpServers]);
  const newSessionOptions =
    dependencies?.newSessionOptions === undefined
      ? undefined
      : structuredClone(dependencies.newSessionOptions);
  const sessions = checkedSessionPolicy(dependencies?.sessions);
  const strict = dependencies?.permissions === "strict";
  const stateScope = yield* useScope();
  const turns = yield* useSerialQueues();

  /**
   * The turn each session currently has in flight, so a denial fails the turn
   * that asked for it. One session has at most one, because `turns.slot()`
   * serializes them.
   */
  const inFlight = new Map<string, { denied: boolean }>();
  const bridge = createPermissionBridge(
    strict
      ? strictPermissions((session) => {
          const turn = inFlight.get(session.sessionKey);
          if (turn) {
            turn.denied = true;
          }
        })
      : undefined,
  );

  /**
   * One ACP runtime per `(agent command, selected environment)`, plus the
   * unbound one ordinary ACP-first work has always used.
   *
   * Two selections never share an ACP child: a child started for one executable
   * is never asked to serve work selected for another.
   */
  let unbound: RuntimeEntry | undefined;
  const runtimes = new Map<string, RuntimeEntry>();
  /**
   * Every handle this provider created and has not successfully closed.
   *
   * Separate from `managed`, which is the map of *usable* sessions. A handle
   * whose ensure came back and whose validation then failed is not a session
   * anyone may prompt through, but it is still a live thing this provider owns
   * — so teardown has to be able to reach it, through the runtime that made it.
   */
  const owned = new Set<ManagedSession>();
  const validatedAgents = new Set<string>();
  const managed = new Map<string, ManagedSession | DetachedSession>();
  const sessionNames = new WeakMap<Session, string>();
  /**
   * How each exact managed conversation is configured.
   *
   * One operation per conversation, for the life of this provider: the owner
   * that settles session setups refuses a session registered two different ways, and
   * two configured elements naming one established conversation are two
   * setups asking the same question.
   */
  const configuring = new WeakMap<Session, ConfigureAgentSession>();
  const activeTurns = new Set<AcpRuntimeTurn>();
  const cleanupErrors: Error[] = [];

  /**
   * What this provider is building a session under, or nothing it could state.
   *
   * Built from the same values construction uses, not from a second reading of
   * the host's own containers. Every member is required, so an input this host
   * left to the agent's own default makes the whole configuration unstatable
   * rather than being reported as an empty one: an omitted `allowedTools` is
   * whatever tools that agent has, which is not `[]`, and stating otherwise
   * would record a session built with every tool enabled as one built with
   * none.
   *
   * A conversation that requires a configuration therefore refuses against a
   * host that did not supply these, which is the honest outcome — and an
   * ordinary `<Session>`, which requires none, is unaffected.
   */
  function statedConfiguration(): ProviderSessionConfiguration | undefined {
    const options = newSessionOptions;
    const allowedTools = options?.allowedTools;
    if (options === undefined || allowedTools === undefined || mcpServers === undefined) {
      return undefined;
    }
    const servers: JsonObject[] = [];
    for (const server of mcpServers) {
      const parsed = parseJson(server);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        // A connection configuration this provider validated cannot be
        // described, so it cannot be compared either.
        return undefined;
      }
      servers.push(parsed);
    }
    return {
      providerTools: [...allowedTools],
      mcpServers: servers,
      // All three, because none of them alone says what a native request gets:
      // the mode decides, the routing decides who is asked, and the
      // noninteractive policy decides what happens when nobody is.
      permissions: {
        permissionMode: providerOptions.permissionMode,
        routing: strict ? "strict" : "composable",
        nonInteractivePermissions: "deny",
      },
      // `null` is this host stating that it customizes nothing, which is a
      // different fact from not knowing what the agent's own prompt is.
      systemPrompt: options.systemPrompt ?? null,
    };
  }

  function* runtimeOptions(agentName?: string): Operation<AcpRuntimeOptions> {
    const dir = yield* agentCwd();
    const options: AcpRuntimeOptions = {
      cwd: dir,
      sessionStore: store,
      agentRegistry: registry,
      permissionMode: providerOptions.permissionMode,
      nonInteractivePermissions: "deny",
    };
    if (agentName !== undefined && dependencies?.agentProcessEnv !== undefined) {
      const environment = yield* dependencies.agentProcessEnv(
        agentName,
        resolveAgentCommand(registry, agentName),
      );
      if (environment !== undefined) {
        options.agentProcessEnv = { ...environment };
      }
    }
    if (mcpServers !== undefined) {
      options.mcpServers = [...mcpServers];
    }
    return options;
  }

  /**
   * The `(agent command, selected environment)` partition a bound runtime is
   * kept under.
   *
   * Keyed by what the child is actually started with: two selections never
   * share a child, and the same selection reached twice does.
   */
  function partitionOf(build: BoundBuild): string {
    const environment = Object.entries(build.environment ?? {}).sort(([a], [b]) =>
      a < b ? -1 : 1,
    );
    return [build.agentCommand, build.adapterCommand ?? "", JSON.stringify(environment)].join(
      "\u0000",
    );
  }

  /**
   * The registry a bound runtime resolves adapters through.
   *
   * Only the bound agent is pinned, and only for the child this runtime spawns.
   * Everything else — including the natural key this session is owned and
   * routed under — keeps the base registry's answer, so a session established
   * before the pin existed is still found under the same key.
   */
  function pinnedRegistry(agentName: string, adapterCommand: string): AcpAgentRegistry {
    return {
      resolve: (name) => (name === agentName ? adapterCommand : registry.resolve(name)),
      list: () => registry.list(),
    };
  }

  /**
   * Everything building a runtime for `build` would need, resolved in advance.
   *
   * This is where the suspension lives — the directory an Agent runs in is
   * asked for here — and it deliberately decides nothing and publishes nothing.
   * Separating it is what lets the decision that follows be one synchronous
   * step: an election that suspends part-way through is an election another
   * operation can act between.
   */
  function* runtimeBlueprint(build?: BoundBuild, agentName?: string): Operation<AcpRuntimeOptions> {
    const base = yield* runtimeOptions(build === undefined ? agentName : undefined);
    const options: AcpRuntimeOptions = {
      ...base,
      // The acpx callback boundary: `scope.run` returns a Promise-compatible
      // Future over the operation-based bridge decision.
      onPermissionRequest: (request, ctx) =>
        stateScope.run(() => bridge.decision(request, ctx.signal)),
    };
    if (build) {
      // Transient by construction: handed to the runtime for the children it
      // spawns, never persisted, exported, or written into a session record.
      // `agentProcessEnv` is the vendored patch's whole purpose.
      if (build.environment !== undefined) {
        options.agentProcessEnv = build.environment;
      }
      if (build.adapterCommand !== undefined) {
        options.agentRegistry = pinnedRegistry(build.agentName, build.adapterCommand);
      } else {
        options.sessionStore = carriedSessionStore(store, registry, build.agentName);
      }
    } else {
      options.sessionStore = carriedSessionStore(
        store,
        registry,
        dependencies?.agentProcessEnv === undefined ? undefined : agentName,
      );
    }
    return options;
  }

  /**
   * Elect the runtime for this partition and reserve it, in one step.
   *
   * Synchronous from the map read to the reservation, and that is the whole
   * point. Publishing an entry and then reserving it across a suspension leaves
   * it in the map standing on nothing — long enough for a sibling giving up its
   * own reservation to evict it, after which this caller holds a runtime the
   * map no longer names and the next operation builds a second child for the
   * same build. Here the entry is published already reserved.
   */
  function electRuntime(
    partition: string | undefined,
    options: AcpRuntimeOptions | undefined,
  ): RuntimeEntry {
    const held = partition === undefined ? unbound : runtimes.get(partition);
    if (held) {
      held.active++;
      return held;
    }
    if (options === undefined) {
      throw new Error("the selected ACP runtime was released during preparation");
    }
    // One gate per runtime, so a preparation's admission is decided by the
    // runtime that made its handle and by nothing another partition does.
    const gate = createAdmissionGate();
    const entry: RuntimeEntry = {
      runtime: createRuntime({
        ...options,
        processLifecycle: composeLifecycle(options.processLifecycle, gate.lifecycle),
        onAcpMessage: (direction, message) => {
          gate.observe(direction, message);
          options.onAcpMessage?.(direction, message);
        },
      }),
      registry: options.agentRegistry,
      partition,
      handles: 0,
      active: 1,
      gate,
    };
    if (partition === undefined) {
      unbound = entry;
    } else {
      runtimes.set(partition, entry);
    }
    return entry;
  }

  /**
   * Refuse a session whose configuration could not be put back.
   *
   * Called where a route resolves which session it means and before anything
   * is asked of the provider, so the refusal costs no status read, no write,
   * no ensure, no turn and no process.
   */
  function refuseIfUnusable(sessionKey: string): void {
    if (managed.get(sessionKey)?.unusable === true) {
      throw new AcpConfigurationError(sessionUnusable(sessionKey));
    }
  }

  /** Whether this session still names a handle this provider can act through. */
  function isLive(session: ManagedSession | DetachedSession): session is ManagedSession {
    return "handle" in session;
  }

  /**
   * Keep what a returned `Session` value needs, and drop everything else.
   *
   * Called only where a close actually settled. What is left names the session
   * and where it is; the handle and its runtime are gone from every map this
   * provider can reach, which is what stops a live executable path outliving
   * the work it was observed for.
   */
  function detachSessionHandle(sessionKey: string, entry: ManagedSession): void {
    managed.set(sessionKey, {
      agentCommand: entry.agentCommand,
      cwd: entry.cwd,
      session: entry.session,
      state: entry.state,
      ...(entry.unusable === undefined ? {} : { unusable: entry.unusable }),
      ...(entry.continuation === undefined ? {} : { continuation: entry.continuation }),
    });
  }

  /**
   * Remove a bound partition nothing is using any more.
   *
   * A bound partition holds a live executable path for the work it owns, so it
   * is kept exactly as long as something is standing on it — a handle nobody
   * has closed, or work that has reserved the runtime and not yet produced one.
   * Both have to be zero: evicting while either is nonzero is how a concurrent
   * operation ends up building a second child for a build the first is still
   * talking to. The unbound runtime is ordinary ACP-first state and stays.
   */
  function evictIfIdle(entry: RuntimeEntry): void {
    if (entry.partition === undefined || entry.handles > 0 || entry.active > 0) {
      return;
    }
    if (runtimes.get(entry.partition) === entry) {
      runtimes.delete(entry.partition);
    }
  }

  /**
   * The pending work produced this handle, so the runtime reservation becomes
   * ownership of it.
   *
   * One step, because the two counts must never both be zero in between: that
   * gap is a partition another operation could evict out from under a handle
   * that had just been created.
   */
  function adoptHandle(session: ManagedSession): void {
    session.runtime.handles++;
    session.runtime.active = Math.max(0, session.runtime.active - 1);
    owned.add(session);
  }

  /** The pending work produced no handle. Nothing is standing on it here. */
  function releaseReservation(entry: RuntimeEntry): void {
    entry.active = Math.max(0, entry.active - 1);
    evictIfIdle(entry);
  }

  /**
   * The bookkeeping a close earns by settling.
   *
   * Never called for a close that failed: a failed close released nothing, so
   * decrementing the partition, evicting it, or forgetting the handle would all
   * be reporting something that did not happen. Idempotent, because the set
   * membership is the guard — a handle released twice must not decrement twice.
   */
  function releasedHandle(session: ManagedSession): void {
    if (!owned.delete(session)) {
      return;
    }
    // Only a settled close stops guarding: a provisional owner whose close
    // failed keeps its session sealed against cold launches until teardown.
    session.preparation?.retire();
    session.runtime.handles = Math.max(0, session.runtime.handles - 1);
    evictIfIdle(session.runtime);
  }

  /**
   * Ensure through the runtime for `build`, settling that work's runtime
   * reservation exactly once however this operation ends.
   *
   * `ensureSession()` is a Promise, and starting one is not the same as owning
   * it. Once called it runs whether or not anybody is still waiting: a scope
   * halted at the `until()` below leaves it in flight, and the provider may
   * still answer with a live handle — a child nobody would ever close, on a
   * partition nobody would ever release.
   *
   * So the settlement is scope-owned rather than written into a `catch`, which
   * a cancellation does not run at all. The cleanup is registered with the
   * Promise already started and before anything yields, so there is no window
   * in which this can end with the reservation unsettled and the answer
   * unobserved. The three ways out are the three branches below, and the flag
   * is what keeps the normal continuation and the cleanup from both taking one:
   * nothing yields between the handle arriving and that flag being set.
   */
  function ensureThrough(
    build: BoundBuild | undefined,
    input: AcpRuntimeEnsureInput,
    toSession: (handle: AcpRuntimeHandle, entry: RuntimeEntry) => ManagedSession,
    acquired?: (session: ManagedSession) => void,
    provisional?: ProvisionalSlot,
  ): Operation<ManagedSession> {
    return scoped(function* (): Operation<ManagedSession> {
      let claimed: RuntimeEntry | undefined;
      let pending: Promise<AcpRuntimeHandle> | undefined;
      let settled = false;
      /**
       * The answered handle as a ledger entry under this ensure's preparation.
       * The preparation is sealed in the same step, so no later launch for this
       * session on this runtime starts beneath the provisional handle.
       */
      const adopt = (handle: AcpRuntimeHandle, entry: RuntimeEntry): ManagedSession => {
        const session = toSession(handle, entry);
        const preparation = provisional?.preparation;
        if (preparation !== undefined) {
          preparation.seal(handle.backendSessionId);
          session.preparation = preparation;
        }
        adoptHandle(session);
        return session;
      };

      // Registered before anything is claimed or published, and before the
      // ensure is started, because all of those are synchronous and this is
      // not: an `ensure` registered after them could be cut off by a
      // cancellation delivered while `ensureSession()` was still on the stack,
      // which is exactly when there is a Promise in flight and nobody left to
      // observe it.
      yield* ensure(function* () {
        if (settled) {
          return;
        }
        settled = true;
        if (claimed === undefined) {
          // Cancelled before the election. Nothing was published and nothing
          // claimed, so there is nothing here to give back.
          return;
        }
        const entry = claimed;
        if (pending === undefined) {
          releaseReservation(entry);
          return;
        }
        // Cancelled with the ensure in flight. Waiting for the answer is the
        // point: walking away from it is how a handle is created for a session
        // this run has already stopped caring about, and never closed.
        const answered = yield* until(
          pending.then(
            (handle: AcpRuntimeHandle) => handle,
            () => undefined,
          ),
        );
        if (answered === undefined) {
          provisional?.preparation?.retire();
          releaseReservation(entry);
          return;
        }
        // It answered. The handle is this provider's, so it goes into the
        // ledger before it is given up — a close that fails then leaves it
        // owned, the session unquiesced and the partition standing, exactly as
        // a close that fails anywhere else does.
        const late = adopt(answered, entry);
        yield* abandonHandle(late, "cancelled before the session was established");
      });

      const partition = build
        ? partitionOf(build)
        : dependencies?.agentProcessEnv === undefined
          ? undefined
          : `host\u0000${input.agent}\u0000${resolveAgentCommand(registry, input.agent)}`;
      const held = partition === undefined ? unbound : runtimes.get(partition);
      const options =
        build !== undefined || dependencies?.agentProcessEnv === undefined || held === undefined
          ? yield* runtimeBlueprint(build, input.agent)
          : undefined;
      // One synchronous step: the map is read, an entry is published already
      // claimed if this is the first work to want one, and the ensure is
      // started. Nothing yields in here, so no sibling runs between the
      // publication and the claim that keeps it alive.
      const entry = electRuntime(partition, options);
      claimed = entry;
      // Registered with the runtime that will run the ensure, before it starts,
      // so the ensure's own startup and command probes are this preparation's.
      if (provisional !== undefined) {
        provisional.preparation = entry.gate.admit(input.sessionKey);
      }
      pending = entry.runtime.ensureSession(input);

      let handle: AcpRuntimeHandle;
      try {
        handle = yield* until(pending);
      } catch (error) {
        // Eager, so a later attempt in this same scope does not meet a
        // partition this one is no longer standing on. The cleanup above would
        // reach the same answer; this reaches it now.
        settled = true;
        provisional?.preparation?.retire();
        releaseReservation(entry);
        throw error;
      }
      const session = adopt(handle, entry);
      settled = true;
      acquired?.(session);
      return session;
    });
  }

  /**
   * Give up a handle that may not be used, through the runtime that made it.
   *
   * A close that failed leaves the handle owned and its partition standing, so
   * teardown reaches both again. Whatever the caller does next — raise, refuse,
   * retain a failure — is unaffected by which of those happened; what differs
   * is what this provider still has to answer for.
   */
  function* abandonHandle(session: ManagedSession, reason: string): Operation<void> {
    try {
      yield* until(session.runtime.runtime.close({ handle: session.handle, reason }));
    } catch (error) {
      cleanupErrors.push(toError(error));
      return;
    }
    releasedHandle(session);
  }

  function* resolveAgent(name: string | undefined, routedInspection = false): Operation<string> {
    const selected = name ?? providerOptions.defaultAgent;
    // Before the probe, because the probe spawns this agent's command: a host
    // that materializes its own adapter has to have done so by now, and a
    // failure here refuses the agent rather than reporting it unavailable for a
    // reason that names the wrong cause.
    if (prepareAgent !== undefined) {
      yield* prepareAgent(selected);
    }
    // Resolution is read-only for an agent whose sessions are bound to a build.
    // Probing spawns an ACP child, and that is provider work on a session whose
    // construction has not been settled yet — it would run before the route is
    // published, before a route this surface cannot serve can refuse it, and
    // before a host missing either capability has said so. It would also spawn a
    // child of an executable this operation has not selected yet. Nothing on
    // that path needs the answer: a
    // client-native session is created by a native process, and where ACP does
    // serve one, the establishment itself reports being unable to.
    // Routed inspection acquires its own temporary session without a bound build.
    if (!validatedAgents.has(selected) && (routedInspection || !boundSessions(selected))) {
      const base = yield* runtimeOptions(selected);
      const probe = createRuntime({ ...base, probeAgent: selected });
      const report = routedInspection
        ? yield* scoped(function* () {
            let pending: ReturnType<typeof probe.doctor> | undefined;
            yield* ensure(function* () {
              if (pending !== undefined) {
                yield* until(
                  pending.then(
                    () => undefined,
                    () => undefined,
                  ),
                );
              }
            });
            pending = probe.doctor();
            return yield* until(pending);
          })
        : yield* until(probe.doctor());
      if (!report.ok) {
        const code = report.code ? ` [${report.code}]` : "";
        const details = report.details?.length ? ` (${report.details.join("; ")})` : "";
        throw new Error(`agent "${selected}" is unavailable${code}: ${report.message}${details}`);
      }
      validatedAgents.add(selected);
    }
    return selected;
  }

  // Read-only session resolution. For a Session value it validates the
  // existing managed entry; otherwise it derives the session details (the
  // nearest-existing session), so the RESOLVED sessionKey — not the
  // caller cwd — becomes the session-queue key.
  function* prepare(
    agentName: string,
    routed: { session?: Session; name?: string },
    callerCwd: string,
    sessionIdentity?: string,
    facts?: Pick<AgentSessionSetup, "agentSessionId" | "session">,
  ): Operation<Prepared> {
    // The exact value this provider issued, resolved by the installation before
    // it got here. What the conversation runs under travels with the operation
    // rather than being looked up from these details.
    const named = routed.session;
    if (named !== undefined) {
      const entry = managed.get(named.sessionKey);
      // Identity, never the key: this provider issued exactly one value for this
      // session and kept it. A structural copy, a value from another provider
      // copy or a torn-down scope, and a look-alike built around a key somebody
      // read are none of them that value.
      if (!entry || entry.session !== named) {
        throw new Error(
          `unknown or stale agent session "${named.sessionKey}" — a Session value must ` +
            `come from this provider's session()`,
        );
      }
      const agentCommand = resolveAgentCommand(registry, agentName);
      if (agentCommand !== entry.agentCommand) {
        throw new Error(
          `agent "${agentName}" (${agentCommand}) does not match session ` +
            `"${named.sessionKey}" (${entry.agentCommand})`,
        );
      }
      const continuation = continuationOf(facts);
      if (!isLive(entry) || continuation !== undefined) {
        // Reopening needs the caller's retained history, even when this provider
        // still has the exact object previously issued for the placement.
        return prepareSessionDetails(
          agentCommand,
          { sessionKey: named.sessionKey, cwd: entry.cwd, state: entry.state },
          continuation,
        );
      }
      refuseIfUnusable(named.sessionKey);
      return { kind: "existing", sessionKey: named.sessionKey, entry };
    }
    const option = routed.name;
    const agentCommand = resolveAgentCommand(registry, agentName);
    const continuation = continuationOf(facts);
    // A held conversation's own placement, read where it is rather than found
    // again. A key derived from today's command — by the directory walk or by a
    // host policy that derives it the same way — would name a place this
    // conversation has never been after the adapter changes, and any record
    // standing there is somebody else's.
    const located = continuation === undefined ? undefined : facts?.session?.sessionKey;
    if (sessions) {
      // The host is still asked first: its answer is where it refuses a session
      // it cannot continue, before ACPX is contacted. A placement it names
      // other than the recorded one does not move the conversation there.
      const details = yield* sessions.requestSession({
        agentName,
        agentCommand,
        session: option,
        ...(sessionIdentity === undefined ? {} : { sessionIdentity }),
      });
      if (located === undefined || details.sessionKey === located) {
        return prepareSessionDetails(agentCommand, details, continuation);
      }
    }
    if (located !== undefined) {
      return prepareSessionDetails(
        agentCommand,
        yield* sessionDetails(located, callerCwd),
        continuation,
      );
    }
    const details = yield* resolveSessionDetails(store, agentCommand, callerCwd, option);
    return prepareSessionDetails(agentCommand, details, continuation);
  }

  /**
   * What a held conversation's history says this provider holds for it.
   *
   * Only an ACPX history is this provider's to interpret. Before a history
   * records its initial configuration there is nothing to continue, and the
   * session is owned under the command it is about to be built with.
   */
  function continuationOf(
    facts: Pick<AgentSessionSetup, "agentSessionId" | "session"> | undefined,
  ): Continuation | undefined {
    const located = facts?.session;
    if (located === undefined || located.provider !== ACPX_PROVIDER) {
      return undefined;
    }
    return {
      agentCommand: located.agentCommand,
      ...(facts?.agentSessionId === undefined ? {} : { agentSessionId: facts.agentSessionId }),
    };
  }

  /**
   * The exact record a held conversation's placement names, wherever it is.
   *
   * Its own directory, because ACPX reopens a record only in the directory it
   * was created in. A placement with no record is new: nothing stands there,
   * and nothing elsewhere is substituted for it.
   */
  function* sessionDetails(sessionKey: string, callerCwd: string): Operation<AcpxSessionDetails> {
    const record = yield* until(store.load(sessionKey));
    if (record === undefined) {
      return { sessionKey, cwd: callerCwd, state: "new" };
    }
    return {
      sessionKey,
      cwd: record.cwd,
      state: record.sessionMaterialization?.state === "pending" ? "new" : "existing",
    };
  }

  /**
   * One set of session details, with whatever this provider already issued.
   *
   * A second `<Session>` naming the same session gets the same value back:
   * the exact object is what provenance is, and minting a replacement would
   * leave the first one unusable.
   */
  function prepareSessionDetails(
    agentCommand: string,
    details: AcpxSessionDetails,
    continuation?: Continuation,
  ): Prepared {
    refuseIfUnusable(details.sessionKey);
    const held = managed.get(details.sessionKey);
    const continued = continuation ?? held?.continuation;
    const prepared: Prepared = {
      kind: "details",
      sessionKey: details.sessionKey,
      agentCommand,
      details,
      ...(continued === undefined ? {} : { continuation: continued }),
    };
    return held === undefined ? prepared : { ...prepared, issued: held.session };
  }

  /**
   * Whether these details' construction route and durable identity exist.
   *
   * The host's own answer, plus the one thing it cannot see: a session a native
   * process constructed is established from the moment its route exists, even
   * though ACPX has attached to it and holds no record yet. An `acp-first`
   * route is not creation — it is what a first turn publishes before it
   * runs, and a first turn that failed leaves exactly that behind.
   */
  function* sessionCreationState(
    agentName: string,
    prepared: Prepared,
  ): Operation<"new" | "existing"> {
    if (prepared.kind === "existing") {
      return prepared.entry.state;
    }
    const { details } = prepared;
    if (details.state === "existing") {
      return "existing";
    }
    if (!namesOwnSessions(agentName) || !routeStore) {
      return "new";
    }
    const route = yield* routeStore.read(
      sessionKeyOf(ownerCommandOf(prepared), details.sessionKey),
    );
    return route?.route === "client-native" ? "existing" : "new";
  }

  /**
   * What these details are now, read again after its queue granted.
   *
   * The predecessor in that queue may have established the very session this
   * caller is about to construct, and acting on what was read before waiting is
   * how one session ends up with two conversations.
   */
  function* requeried(prepared: Prepared, validatePlacement = false): Operation<Prepared> {
    const sessionKey = prepared.sessionKey;
    const held = managed.get(sessionKey);
    const agentCommand = agentCommandOf(prepared);
    const continuation = continuationOfPrepared(prepared) ?? held?.continuation;
    // A named eager lookup validates its placement through the host and ACPX.
    // Caller-supplied history also needs its own assertion on reopening.
    if (
      held &&
      isLive(held) &&
      !validatePlacement &&
      held.agentCommand === agentCommand &&
      held.continuation === continuation
    ) {
      return { kind: "existing", sessionKey, entry: held };
    }
    const cwd =
      held?.cwd ?? (prepared.kind === "existing" ? prepared.entry.cwd : prepared.details.cwd);
    const record = yield* until(store.load(sessionKey));
    // The right-hand `pending` is ACPX's own stored marker, which this rename
    // does not touch; what this provider holds in memory is the translated value.
    const exists =
      held?.state === "existing" ||
      (prepared.kind === "details" && prepared.details.state === "existing") ||
      (record !== undefined && record.sessionMaterialization?.state !== "pending");
    const details: AcpxSessionDetails = {
      sessionKey,
      cwd,
      state: exists ? "existing" : "new",
    };
    return prepareSessionDetails(agentCommand, details, continuation);
  }

  /**
   * Remember the exact pending value these details were issued.
   *
   * Nothing else happens: no ownership is taken, no route is published, no
   * runtime is built, no record is written and no backend is contacted. What
   * this provider keeps is the value itself, because that object — not the key
   * inside it — is what a later operation has to present.
   */
  function issuePendingSession(prepared: Extract<Prepared, { kind: "details" }>): Session {
    if (prepared.issued !== undefined) {
      return prepared.issued;
    }
    const session: Session = {
      sessionKey: prepared.details.sessionKey,
      cwd: prepared.details.cwd,
    };
    managed.set(prepared.sessionKey, {
      agentCommand: prepared.agentCommand,
      cwd: prepared.details.cwd,
      session,
      state: "new",
      ...(prepared.continuation === undefined ? {} : { continuation: prepared.continuation }),
    });
    return session;
  }

  /** This session now has a route and an identity of its own. */
  function markExisting(sessionKey: string): void {
    const held = managed.get(sessionKey);
    if (held) {
      held.state = "existing";
    }
  }

  /** What one ensure is for, beyond the session it is for. */
  interface EnsureIntent {
    /**
     * The selected executable this ensure's ACP child must run.
     *
     * Separate from `attachment`, because the two answer different questions
     * and not every session that has one has the other: a session the provider
     * named is bound to a build without any identity for ACP to be told to
     * reopen.
     */
    build?: BoundBuild;
    attachment?: { resumeSessionId: string };
    /** The session's state, as the caller resolved it. */
    state: "new" | "existing";
    /**
     * Let ACPX hold this record as occupancy until the backend accepts the
     * first turn, rather than asserting an identity the moment it is created.
     */
    materialization?: boolean;
    /**
     * Leave the host mapping to the caller, which commits it after that
     * acceptance rather than after this ensure.
     */
    deferEstablished?: boolean;
    /** Register this ensure's provisional preparation with its runtime's gate. */
    provisional?: ProvisionalSlot;
    resumeFailureStage?: "held-session-ensure" | "prompt-ensure" | "session-ensure";
  }

  function* ensureFromPrepared(
    agentName: string,
    prepared: Prepared,
    intent: EnsureIntent,
  ): Operation<ManagedSession> {
    const current = managed.get(prepared.sessionKey);
    if (
      current &&
      isLive(current) &&
      intent.build !== undefined &&
      (prepared.kind === "details" || current.runtime.partition !== partitionOf(intent.build))
    ) {
      // Keep the session slot until the old transport has finished closing, even on halt.
      const { sessionKey } = prepared;
      yield* scoped(() => ensure(() => releaseHandle(sessionKey)));
      if (holding(prepared.sessionKey)) {
        throw new Error(`could not release session "${prepared.sessionKey}" before reopening it`);
      }
      prepared = yield* requeried(prepared);
    }
    if (newSessionOptions?.disallowedTools !== undefined) {
      const launchOptionsRecord = yield* until(store.load(prepared.sessionKey));
      if (launchOptionsRecord !== undefined) {
        const stored = launchOptionsRecord.acpx?.session_options;
        const denialsMatch =
          JSON.stringify(stored?.disallowed_tools) ===
          JSON.stringify(newSessionOptions.disallowedTools);
        const environmentMatches = Object.entries(newSessionOptions.env ?? {}).every(
          ([key, value]) => stored?.env?.[key] === value,
        );
        if (!denialsMatch || !environmentMatches) {
          throw new AcpxSessionPolicyError(
            "The retained session was not created with this provider's tool and environment controls. " +
              "Preserve it; this profile does not retrofit existing conversations.",
          );
        }
      }
    }
    if (prepared.kind === "existing") {
      return prepared.entry;
    }
    const attachment = intent.attachment;
    // A client-native session was created by a native process under an identity
    // XMD chose, so ACP attaches to it by name and never creates under it. That
    // is what `resumeSessionId` says, and it is the whole reason the identity
    // was allocated before the provider existed.
    //
    // The handle it answers with is this provider's from the moment it exists,
    // bound to its creator, and every check below can still refuse it — which
    // is why the ensure settles its own claim rather than leaving that to a
    // `catch` a cancellation never reaches.
    // What this provider already knows about this session, so an ensure that
    // replaces the entry does not drop what its <Session> asked for.
    const held = managed.get(prepared.details.sessionKey);
    const reopening =
      attachment === undefined && intent.state === "existing"
        ? yield* reopeningOf(agentName, prepared)
        : undefined;
    // An established conversation is reopened only with the provider's live
    // confirmation that it is the same native conversation, whichever
    // executable the current environment selected. An adapter that owes a
    // native identity and has none retained cannot be confirmed, so it refuses
    // here rather than loading something it could not tell apart.
    let expectedAgentSessionId = reopening?.agentSessionId;
    if (
      (reopening !== undefined ||
        (attachment === undefined &&
          intent.state === "existing" &&
          intent.build !== undefined &&
          held?.session.agentSessionId !== undefined)) &&
      expectedAgentSessionId === undefined &&
      owesIdentity(agentName)
    ) {
      throw new AttachmentRefused({
        class: "identity-unavailable",
        message:
          `session "${prepared.sessionKey}" has no retained native identity, so the provider ` +
          `cannot confirm it is reopening the same conversation`,
      });
    }
    // An attachment to an identity XMD chose is strict once ACPX holds an
    // established arrangement for it. Before one exists there is no record to
    // verify against, so the exact load is checked against its returned
    // assertion below instead.
    const arranged =
      attachment === undefined ? undefined : yield* until(store.load(prepared.sessionKey));
    const firstAttachment =
      attachment !== undefined &&
      (arranged === undefined || arranged.sessionMaterialization?.state === "pending");
    if (attachment !== undefined && !firstAttachment) {
      expectedAgentSessionId = attachment.resumeSessionId;
    }
    const resumeSessionId = attachment?.resumeSessionId ?? reopening?.acpSessionId;
    let managedEntry: ManagedSession;
    try {
      managedEntry = yield* ensureThrough(
        intent.build,
        {
          sessionKey: prepared.details.sessionKey,
          agent: agentName,
          mode: "persistent",
          cwd: prepared.details.cwd,
          ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
          ...(expectedAgentSessionId === undefined ? {} : { expectedAgentSessionId }),
          ...(newSessionOptions === undefined ? {} : { sessionOptions: newSessionOptions }),
          ...(intent.materialization === true
            ? { materialization: "first-turn-acceptance" as const }
            : {}),
        },
        (handle, entry) => {
          // The exact value this provider already issued, when it issued one.
          // A fresh <Session> pinned that object, and handing back a second one
          // here would leave the pinned one naming a session nothing admits.
          const session: Session = prepared.issued ?? {
            sessionKey: prepared.details.sessionKey,
            cwd: prepared.details.cwd,
          };
          if (handle.agentSessionId !== undefined) {
            session.agentSessionId = handle.agentSessionId;
          }
          return {
            handle,
            runtime: entry,
            agentCommand: prepared.agentCommand,
            cwd: prepared.details.cwd,
            session,
            state: intent.state,
            ...(held?.unusable === undefined ? {} : { unusable: held.unusable }),
            ...(prepared.continuation === undefined ? {} : { continuation: prepared.continuation }),
          };
        },
        undefined,
        intent.provisional,
      );
    } catch (error) {
      // A held reopening loads this provider's own record, so its failure is
      // reported as an ordinary reattachment's is: the adapter's account,
      // with nothing created in its place.
      if (attachment === undefined) {
        throw sessionResumeFailure(
          error,
          prepared.details.sessionKey,
          intent.resumeFailureStage === undefined
            ? undefined
            : { stage: intent.resumeFailureStage },
        );
      }
      // An exact resume that the provider could not perform: it has no such
      // history, or it cannot resume by name at all. Either way the
      // conversation this session names is not reachable, and the adapter's own
      // message would carry provider-private detail — so the stable class is
      // what crosses, and nothing was created in its place.
      if (firstAttachment) {
        yield* withdrawRefusedArrangement(prepared.details.sessionKey);
      }
      const identity = nativeIdentityRefusal(error);
      if (identity !== undefined) {
        throw identity;
      }
      throw new AttachmentRefused({
        class: "identity-unavailable",
        message:
          `session "${prepared.details.sessionKey}" names a conversation this provider ` +
          `could not open, so there is nothing here to continue`,
      });
    }
    const handle = managedEntry.handle;

    // The ACP loading target and the native conversation are different names,
    // so a reopened record is held to the native conversation its history
    // asserts rather than to the target it was loaded by. An adapter that
    // reports none on load contradicts nothing.
    //
    // ACPX saved the arrangement this load answered with before returning it,
    // so refusing the handle alone would leave the refused assertion standing
    // as the record's own. The record read before the load is put back once the
    // handle is given up: the history, its loading target and its native
    // assertion stay as they were, and a later explicit turn reopens them.
    if (
      reopening?.agentSessionId !== undefined &&
      handle.agentSessionId !== undefined &&
      handle.agentSessionId !== reopening.agentSessionId
    ) {
      yield* abandonHandle(managedEntry, "reopened identity mismatch");
      try {
        yield* until(store.save(reopening.record));
      } catch (error) {
        cleanupErrors.push(toError(error));
      }
      throw new AttachmentRefused({
        class: "identity-unavailable",
        message:
          `session "${prepared.details.sessionKey}" reopened a different native conversation from the ` +
          `one its history names, so a turn taken here would not belong to it`,
      });
    }
    if (attachment !== undefined && handle.agentSessionId !== attachment.resumeSessionId) {
      // The attachment answers with a different conversation than the one this
      // session was constructed as — or with none at all. Nothing here
      // reconciles that, and a turn taken through this handle would land in
      // history that is not this session's, so it is given up before it is used.
      yield* abandonHandle(managedEntry, "attachment identity mismatch");
      if (firstAttachment) {
        yield* withdrawRefusedArrangement(prepared.details.sessionKey);
      }
      throw new AttachmentRefused({
        class: "identity-unavailable",
        message:
          `session "${prepared.details.sessionKey}" names a conversation this attachment ` +
          `did not report, so a turn taken here would not belong to it`,
      });
    }
    if (sessions && intent.deferEstablished !== true) {
      const identity: AcpxSessionIdentity = {
        ...(handle.backendSessionId === undefined ? {} : { acpSessionId: handle.backendSessionId }),
        ...(handle.agentSessionId === undefined ? {} : { agentSessionId: handle.agentSessionId }),
        ...(handle.acpxRecordId === undefined ? {} : { acpxRecordId: handle.acpxRecordId }),
      };
      try {
        yield* sessions.recordSessionIdentity(prepared.details, identity);
      } catch (error) {
        // The host could not retain what this session is. It is not a session
        // anyone may prompt through, so the handle is given up through the
        // runtime that made it — and the host's own refusal is what the caller
        // is told.
        yield* abandonHandle(managedEntry, "session retention refused");
        throw error;
      }
    }
    if (intent.deferEstablished !== true) {
      publishSessionIdentity(managedEntry.session, {
        agentSessionId: handle.agentSessionId,
        acpSessionId: handle.backendSessionId,
      });
    }
    managed.set(prepared.sessionKey, managedEntry);
    return managedEntry;
  }

  /**
   * The exact ACP session an established record names, the native identity it
   * must confirm, and the record as it stood before this ensure.
   *
   * ACPX reuses a persistent record in place only when it was built by the
   * same command string and the same argv. Anything else — another adapter, or
   * the same command given as a string where it was an array — would create a
   * fresh conversation under the same key. So an established session always
   * names the record's own ACP loading target: a record ACPX can reuse in place
   * is reused, and any other is loaded through today's command against the
   * history that already exists, never replaced. Read here, with the
   * session's queue and ownership held, so the record this answers from is the
   * one the ensure acts on.
   *
   * Every supported adapter's established session is reopened this way, and so
   * is every held conversation: the same continuation, whatever selected the
   * executable today. A pending record asserts nothing and reopens nothing.
   */
  function* reopeningOf(
    agentName: string,
    prepared: Extract<Prepared, { kind: "details" }>,
  ): Operation<
    { acpSessionId: string; agentSessionId?: string; record: AcpSessionRecord } | undefined
  > {
    const continuation = prepared.continuation;
    if (continuation === undefined && adapterFor(agentName) === undefined) {
      return undefined;
    }
    const record = yield* until(store.load(prepared.details.sessionKey));
    if (record === undefined || record.sessionMaterialization?.state === "pending") {
      return undefined;
    }
    // The history's own account first. Before the host acknowledged one, the
    // provider's promoted record is the only assertion there is.
    const agentSessionId = continuation?.agentSessionId ?? record.agentSessionId;
    return {
      acpSessionId: record.acpSessionId,
      ...(agentSessionId === undefined ? {} : { agentSessionId }),
      // Detached, so nothing the ensure does to the store's own object changes it.
      record: structuredClone(record),
    };
  }

  /**
   * Whether this agent's established sessions owe a provider-native identity.
   *
   * An adapter that accepts a first turn explicitly asserts the conversation it
   * made, so a session of it with no retained assertion is one nothing can
   * confirm. A standard ACP integration asserts only its loading target.
   */
  function owesIdentity(agentName: string): boolean {
    return adapterFor(agentName)?.acceptance === "first-turn-acceptance";
  }

  /**
   * Leave a refused first attachment asserting nothing.
   *
   * ACPX saves the arrangement an exact load answered with before the caller
   * can refuse it. Before that load there was no record, so there is nothing to
   * restore; what must not happen is for the refused answer to stand as this
   * session's account and refuse every later exact retry. Marking it as
   * occupancy is what a record no backend confirmed already means.
   */
  function* withdrawRefusedArrangement(sessionKey: string): Operation<void> {
    try {
      const left = yield* until(store.load(sessionKey));
      if (left === undefined || left.sessionMaterialization?.state === "pending") {
        return;
      }
      const { agentSessionId: _refused, ...rest } = left;
      yield* until(
        store.save({
          ...rest,
          sessionMaterialization: {
            state: "pending",
            contract: "executablemd.session-materialization/v1",
          },
        }),
      );
    } catch (error) {
      cleanupErrors.push(toError(error));
    }
  }

  /**
   * The natural key one logical session is owned under.
   *
   * Takes the command that was already resolved, never re-resolves it. A
   * registry may answer differently outside the critical section that pinned
   * this operation's session, and a key recomputed there would name a
   * different session than the one this operation prepared. The coordinator key
   * and the route key have to be the same string or they are not describing one
   * session.
   */
  function sessionKeyOf(agentCommand: string, sessionKey: string): AgentSessionKey {
    return { provider: ACPX_PROVIDER, agent: agentCommand, sessionKey };
  }

  /** The resolved agent command behind session details or an existing entry. */
  /**
   * The adapter a turn's usage names: XMD's own worker when `runtime` launches
   * one, and otherwise the build this host carries for the command.
   *
   * A worker has no release of its own, so its name stands where a release would
   * and the XMD build beside it says which one it was. Read from the launch that
   * runtime resolves, because a pinned or replaced registry can name the carried
   * coordinate and launch something else.
   */
  function adapterUsageBuild(
    runtime: RuntimeEntry,
    agentName: string,
    agentCommand: string,
  ): { adapter?: UsageBuild } {
    if (launchesBridge(runtime.registry, agentName)) {
      return { adapter: { version: "xmd-bridge" } };
    }
    try {
      const build = adapterBuild?.(agentName, agentCommand);
      return build === undefined ? {} : { adapter: build };
    } catch {
      return {};
    }
  }

  function agentCommandOf(prepared: Prepared): string {
    return prepared.kind === "existing" ? prepared.entry.agentCommand : prepared.agentCommand;
  }

  function continuationOfPrepared(prepared: Prepared): Continuation | undefined {
    return prepared.kind === "existing" ? prepared.entry.continuation : prepared.continuation;
  }

  /**
   * The command a session is owned and routed under.
   *
   * The executing command, except for a held conversation, whose owner and
   * construction route stay where it was first built.
   */
  function ownerCommandOf(prepared: Prepared): string {
    return continuationOfPrepared(prepared)?.agentCommand ?? agentCommandOf(prepared);
  }

  /**
   * Whether this agent's sessions can be handed to a native UI.
   *
   * Coverage follows the agent's capability, not the operation: a prompt for an
   * advertised agent can be talking to a session a native UI is in right now,
   * so it is owned exactly as a launch is. An agent nobody can launch keeps
   * ordinary ACP behavior, on every host.
   */
  function ownable(agentName: string): boolean {
    return (
      (launchAdvertised.has(agentName) || attachAdvertised.has(agentName)) &&
      adapterFor(agentName) !== undefined
    );
  }

  /**
   * Whether this host will attach ACP to a session a native process constructed.
   *
   * Separate from native-launch advertisement, and never inferred from it. An
   * adapter may be proven to hand a session over without being proven to join
   * that conversation afterwards.
   */
  function attachable(agentName: string): boolean {
    const adapter = adapterFor(agentName);
    return attachAdvertised.has(agentName) && adapter !== undefined && allocatesIdentity(adapter);
  }

  /**
   * Whether this provider still holds a handle that can act on `sessionKey`.
   *
   * The one thing quiescence establishes. `quiesced()` does not mean "I
   * finished" — it means nothing this owner started can still touch the
   * session, and a live ACP handle is exactly such a thing. So every path
   * acknowledges through this: a released handle quiesces, and a release that
   * did not happen leaves the session owned rather than looking finished.
   */
  function holding(sessionKey: string): boolean {
    // The ledger, not the managed map. A handle whose validation failed never
    // became a usable session, so it is in no map a caller can reach — and it
    // is still a live thing this owner started. Membership here is the whole
    // answer: a handle leaves only when its close actually settled.
    for (const held of owned) {
      if (held.session.sessionKey === sessionKey) {
        return true;
      }
    }
    return false;
  }

  /**
   * Whether this agent's sessions are constructed under an identity XMD names.
   *
   * Only that shape needs a construction route: a provider that returns its own
   * identity constructs nothing this route governs, and keeps exactly its
   * merged behavior on a host that installs no route store.
   */
  function namesOwnSessions(agentName: string): boolean {
    const adapter = adapterFor(agentName);
    return ownable(agentName) && adapter !== undefined && allocatesIdentity(adapter);
  }

  /**
   * Whether this agent's sessions carry a construction route and a selected
   * executable.
   *
   * An advertised adapter that carries an executable binding has its
   * executable selected by this host, and whichever side chose the identity,
   * the route is what says how the session was first constructed. An agent
   * whose adapter binds nothing keeps its merged behavior, on a host that
   * installs no route store.
   */
  function boundSessions(agentName: string): boolean {
    const adapter = adapterFor(agentName);
    return ownable(agentName) && adapter !== undefined && bindsBuild(adapter);
  }

  /**
   * Refuse an advertised agent this host is not assembled to serve.
   *
   * Fail-closed, and closed means what the agent actually needs: every
   * advertised session needs a coordinator to say who owns it, and one whose
   * adapter keeps construction history also needs a route store to say how it
   * was constructed. A host that can answer one question but not the other
   * cannot act on a session a native UI may be in. Observing an executable is
   * diagnostic, so a host that cannot is not refused for it.
   */
  function requireAssembly(agentName: string, sessionKey: string): void {
    if (!ownable(agentName)) {
      return;
    }
    const missing: string[] = [];
    if (!coordinator) {
      missing.push("exclusive ownership");
    }
    if (boundSessions(agentName)) {
      if (!routeStore) {
        missing.push("construction routes");
      }
    }
    if (missing.length === 0) {
      return;
    }
    throw new HostAssemblyIncomplete(
      `this host installs no way to take ${missing.join(" or ")} for an agent session, so it ` +
        `cannot act on "${sessionKey}" — a native UI may be in it right now. Deno, the ` +
        `compiled binary, and Bun 1.5 or later on macOS and Linux can.`,
    );
  }

  /**
   * Reconcile this session's construction route while ownership is held.
   *
   * Called after the coordinator has granted and before any provider
   * construction effect, which is the ordering the whole contract rests on: a
   * route read outside ownership could be published by someone else before this
   * caller acted on it.
   *
   * `intended` is what this operation would construct if nothing exists yet.
   * The answer is the route that governs — this caller's, or the one already
   * published — and adopting it is not optional: whoever published first
   * described the session that exists.
   */
  function* reconcileRoute(
    agentCommand: string,
    sessionKey: string,
    intended: () => Operation<AgentSessionRoute>,
    hasProviderState: boolean,
  ): Operation<AgentSessionRoute> {
    const key = sessionKeyOf(agentCommand, sessionKey);
    const existing = yield* routeStore!.read(key);
    if (existing) {
      return existing;
    }
    // A session ACP already established is ACP-first, whatever this operation
    // would otherwise have constructed. Existing history is never reclassified.
    if (hasProviderState) {
      return yield* routeStore!.publish(acpFirstRoute(agentCommand, sessionKey));
    }
    return yield* routeStore!.publish(yield* intended());
  }

  /**
   * What a route failure may say.
   *
   * `AgentSessionRouteError` is this package's own, and its text is written to
   * carry no path or host detail. Anything else came from somewhere that makes
   * no such promise, so it is replaced rather than quoted.
   */
  function routeMessage(error: unknown): string {
    return error instanceof AgentSessionRouteError
      ? error.message
      : "the construction route for this session could not be read, so it is not acted on";
  }

  /** The ACP-first route this session would be constructed under. */
  function acpFirstRoute(agentCommand: string, sessionKey: string): AgentSessionRoute {
    return {
      schema: "session-route.v1",
      route: "acp-first",
      provider: ACPX_PROVIDER,
      agent: agentCommand,
      sessionKey,
    };
  }

  /**
   * Select the executable one live operation runs.
   *
   * A carried adapter's executable is chosen by the host's own selection — its
   * explicit environment variable, then the host PATH — exactly once, and that
   * same file is what is spawned and handed to the matching child. The host's
   * selector checks that the file can start; what it reports as a version
   * decides nothing. A custom command is the host's to run as configured:
   * nothing here guesses which backend an opaque wrapper starts. A selection
   * that cannot run is an availability failure, and the selector's own message
   * says what to correct.
   */
  function* selectBuild(
    agentName: string,
    agentCommand: string,
    binding: NativeBinding,
  ): Operation<BoundBuild> {
    let environment: Record<string, string> | undefined;
    let livePath: string | undefined;
    if (dependencies?.agentProcessEnv !== undefined) {
      let selected: Record<string, string> | undefined;
      try {
        selected = yield* dependencies.agentProcessEnv(agentName, agentCommand);
      } catch (error) {
        throw new AttachmentRefused({
          class: "executable-binding-refused",
          message:
            error instanceof Error && error.message.length > 0
              ? error.message
              : `the executable "${agentName}" runs is unavailable. Install it, or correct ` +
                `the environment that selects it.`,
        });
      }
      if (selected !== undefined) {
        environment = { ...selected };
        livePath = selectedPath(binding, selected);
      }
    }
    return {
      agentName,
      agentCommand,
      livePath,
      environment,
      adapterCommand: binding.adapterCommand,
    };
  }

  /** The path a selection names under the variable this adapter's child reads. */
  function selectedPath(
    binding: NativeBinding,
    selected: Record<string, string>,
  ): string | undefined {
    for (const variable of Object.keys(binding.environment(""))) {
      const value = selected[variable];
      if (value !== undefined && value.length > 0) {
        return value;
      }
    }
    return undefined;
  }

  /**
   * How a retained launch's conversation is reached again over ACP.
   *
   * A provider-named conversation whose ACPX record is established is reopened
   * by that record's own loading target under its retained assertion. Without
   * one — and always for an identity XMD chose — the retained native identity
   * is loaded exactly and the live answer must assert it. Neither creates.
   */
  function* retainedReach(
    prepared: PreparedLaunchRecord,
  ): Operation<{ attachment?: { resumeSessionId: string } }> {
    if (prepared.identityProvenance === "provider-returned") {
      const record = yield* until(store.load(prepared.sessionKey));
      if (record !== undefined && record.sessionMaterialization?.state !== "pending") {
        return {};
      }
    }
    return { attachment: { resumeSessionId: prepared.nativeSessionId } };
  }

  /**
   * What a client-native route's provider arrangement already asserts.
   *
   * An ACPX record is arrangement, not identity, so its absence is not a reason
   * to refuse: exact resume is what this attachment is for, and a record is
   * created by making it. What a record that already exists may not do is
   * disagree — a record asserting another conversation, or asserting none at
   * all, describes provider state this session cannot account for.
   */
  function* retainedAssertion(sessionKey: string, nativeSessionId: string): Operation<void> {
    const record = yield* until(store.load(sessionKey));
    if (record === undefined || record.sessionMaterialization?.state === "pending") {
      return;
    }
    if (record.agentSessionId === nativeSessionId) {
      return;
    }
    throw new AttachmentRefused({
      class: "identity-unavailable",
      message:
        record.agentSessionId === undefined
          ? `session "${sessionKey}" has provider arrangement that asserts no conversation, so ` +
            `there is nothing here to confirm it names the one this session was constructed as`
          : `session "${sessionKey}" has provider arrangement naming a different conversation ` +
            `than the one it was constructed as, and neither account repairs the other`,
    });
  }

  /**
   * Select the executable for a session the provider names, and settle its route.
   *
   * The route is published or adopted while ownership is held and before ACP is
   * asked for anything. A fresh route is the unbound `acp-first` form; an
   * existing route is never rewritten, and an executable binding it already
   * carries is that session's original history, which a launch preparation
   * repeats so the two accounts agree. Whether the conversation continues is the
   * provider's live confirmation of its identity.
   */
  function* bindProviderNamed(
    agentName: string,
    agentCommand: string,
    routeCommand: string,
    adapter: BoundProviderReturnedAdapter,
    sessionKey: string,
    hasProviderState: boolean,
  ): Operation<SessionConstruction> {
    const build = yield* selectBuild(agentName, agentCommand, adapter.binding);
    let route: AgentSessionRoute;
    try {
      route = yield* reconcileRoute(
        routeCommand,
        sessionKey,
        // deno-lint-ignore require-yield
        function* () {
          return acpFirstRoute(routeCommand, sessionKey);
        },
        hasProviderState,
      );
    } catch (error) {
      throw new AttachmentRefused({ class: "identity-unavailable", message: routeMessage(error) });
    }
    if (route.route !== "acp-first") {
      throw new AttachmentRefused({
        class: "identity-unavailable",
        message:
          `session "${sessionKey}" was constructed under an identity XMD chose, and ` +
          `"${agentName}" names its own sessions, so neither account describes the other`,
      });
    }
    return {
      build,
      ...("executableBinding" in route ? { history: route.executableBinding } : {}),
    };
  }

  /** What a settled construction route lets one ACP operation do. */
  interface SessionConstruction {
    /** The selected executable every provider effect for this session goes through. */
    build: BoundBuild;
    /** The executable binding the route recorded as its original history, if any. */
    history?: ExecutableBuildBindingV1;
    /**
     * The exact conversation ACP must open rather than create.
     *
     * Present only for a session a native process constructed under an identity
     * XMD chose. A session the provider named has its own history to reopen, and
     * a name supplied here would be XMD choosing one after the fact.
     */
    resumeSessionId?: string;
  }

  /**
   * Reconcile this session's construction route, and say what an ACP operation
   * may do with it.
   *
   * `<Session>` and `<Prompt>` are eager, so a session nobody constructed is
   * constructed here — as `acp-first` — before ensure. A session a native
   * process constructed is attached to — never converted, never republished —
   * and only when this host has proven that capability for this adapter.
   *
   * Every supported adapter's executable is selected here, through the current
   * environment. An agent this host serves over ACP alone keeps no route, and is
   * selected the same way.
   */
  function* constructRoute(
    agentName: string,
    prepared: Prepared,
  ): Operation<SessionConstruction | undefined> {
    const adapter = adapterFor(agentName);
    if (adapter === undefined || !bindsBuild(adapter)) {
      return undefined;
    }
    const agentCommand = agentCommandOf(prepared);
    // Where the route lives, which for a held conversation is where it was
    // first built. The executable is still selected for today's command.
    const routeCommand = ownerCommandOf(prepared);
    if (!ownable(agentName)) {
      return { build: yield* selectBuild(agentName, agentCommand, adapter.binding) };
    }
    // An existing managed entry, or a durable record ACPX already kept, is
    // provider state — and existing history is never reclassified.
    const constructed =
      prepared.kind === "existing" || (yield* until(store.load(prepared.sessionKey))) !== undefined;
    if (!allocatesIdentity(adapter)) {
      return yield* bindProviderNamed(
        agentName,
        agentCommand,
        routeCommand,
        adapter,
        prepared.sessionKey,
        constructed,
      );
    }
    const build = yield* selectBuild(agentName, agentCommand, adapter.binding);
    const route = yield* reconcileRoute(
      routeCommand,
      prepared.sessionKey,
      // deno-lint-ignore require-yield
      function* () {
        return acpFirstRoute(routeCommand, prepared.sessionKey);
      },
      constructed,
    );
    if (route.route !== "client-native") {
      return { build };
    }
    if (!attachable(agentName)) {
      throw new AttachmentRefused({
        class: "unsupported-capability",
        message:
          `agent "${agentName}" is not advertised as able to attach to a session a native ` +
          `process constructed. Continue it with <Session.Launch>, or name a different ` +
          `<Session>.`,
      });
    }
    yield* retainedAssertion(prepared.sessionKey, route.nativeSessionId);
    return { build, resumeSessionId: route.nativeSessionId };
  }

  /**
   * The prepared instructions, in a file only this invocation can read.
   *
   * A file keeps prepared text out of the process table. Mode `0600` and a
   * per-launch name; removed on success, failure and cancellation alike, while
   * session ownership is still held — a file that outlived the ownership would
   * outlive the only thing that knows it exists.
   */
  function* privateInstructionFile(instructions: string): Operation<string> {
    const directory = yield* until(mkdtemp(join(tmpdir(), "xmd-launch-")));
    // Registered before anything is written into it. Cleanup that waited for a
    // successful write would leave a partial file behind exactly when the write
    // is what failed — and prepared instructions are the one thing that must
    // not outlive the ownership that knows they exist.
    yield* ensure(function* () {
      yield* until(rm(directory, { recursive: true, force: true }).catch(() => undefined));
    });
    const path = join(directory, "instructions.md");
    yield* until(writeFile(path, instructions, { mode: 0o600 }));
    return path;
  }

  /**
   * The one thing a private setup or child-creation failure is allowed to say.
   *
   * Everything on that path knows something the reader must not be told: the
   * private file's path, the argv, the environment, the host's own message
   * about a file nobody else can see. A normalizer at the boundary is what
   * makes that true once rather than at each site that could leak it.
   */
  function privateFailure(): LaunchFailure {
    return {
      class: "process-creation-failed",
      message:
        "the native session could not be started. Its private setup is not described here, " +
        "because nothing about it belongs in a durable record or a document.",
    };
  }

  /**
   * Run `body` while this process owns `sessionKey`, or say why not.
   *
   * A host that installed no coordinator cannot tell whether a native UI is in
   * the session, so it refuses rather than proceeding unprotected — the same
   * answer it gives for a session whose last owner never proved it stopped.
   */
  function* owning<T>(
    agentName: string,
    agentCommand: string,
    sessionKey: string,
    kind: AgentSessionOwnerKind,
    body: (ownership: AgentSessionOwnership) => Operation<T>,
  ): Operation<T> {
    if (!ownable(agentName)) {
      return yield* body({ quiesced() {} });
    }
    requireAssembly(agentName, sessionKey);
    const outcome = yield* coordinator!.coordinate(
      sessionKeyOf(agentCommand, sessionKey),
      { kind, operationId: randomUUID() },
      body,
    );
    if (outcome.ok) {
      return outcome.value;
    }
    throw outcome.error;
  }

  /**
   * Take ownership that outlives the operation asking for it.
   *
   * A cold prompt stream acquires on subscription but must keep ownership
   * through the whole turn, its permission routing and its cleanup — all of
   * which belong to the subscriber's scope, not to this call. Acquiring inside
   * a task spawned into that scope puts the release exactly where the
   * subscription ends, however it ends.
   */
  function* ownWithin(
    scope: Scope,
    agentName: string,
    agentCommand: string,
    sessionKey: string,
    kind: AgentSessionOwnerKind,
  ): Operation<AgentSessionOwnership> {
    if (!ownable(agentName)) {
      return { quiesced() {} };
    }
    requireAssembly(agentName, sessionKey);
    const settled = withResolvers<AgentSessionOwnership>();
    yield* scope.spawn(function* () {
      const outcome = yield* coordinator!.coordinate(
        sessionKeyOf(agentCommand, sessionKey),
        { kind, operationId: randomUUID() },
        function* (ownership) {
          settled.resolve(ownership);
          // Held until this task is halted, which is when the subscriber's
          // scope closes — after the turn and everything it registered.
          yield* suspend();
        },
      );
      if (!outcome.ok) {
        settled.reject(outcome.error);
      }
    });
    const ownership = yield* settled.operation;
    // Registered after acquisition and before the turn, so teardown reaches it
    // only once the turn's own finalizers — and the handle release below it —
    // have run.
    yield* ensure(() => {
      if (!holding(sessionKey)) {
        ownership.quiesced();
      }
    });
    return ownership;
  }

  /**
   * Wait for the backend to accept this turn, then commit what it created.
   *
   * The durable order is the contract: the provider's own record asserts an
   * identity first, the host's mapping commits second, and the session becomes
   * established last. A crash between the first two leaves exactly one
   * canonical assertion, which the next established-session validation
   * reconciles and commits — the same pre-commit window a reattachment has
   * always had.
   *
   * Nothing infers acceptance. A turn that fails, is cancelled, or simply ends
   * without the adapter saying so leaves this session uncreated: no identity is
   * published, no mapping is called, and the exact Session value a retry would
   * use is still the one the document is holding.
   */
  function* materialize(
    entry: ManagedSession,
    details: AcpxSessionDetails,
    turn: AcpRuntimeTurn,
    usage?: TurnUsage,
  ): Operation<void> {
    const accepted: Result<AcpRuntimeMaterialization> = yield* until(
      turn.materialized.then(
        (value): Result<AcpRuntimeMaterialization> => Ok(value),
        (error: unknown): Result<AcpRuntimeMaterialization> => Err(toError(error)),
      ),
    );
    if (!accepted.ok) {
      // Give up the arrangement no backend accepted, through the runtime that
      // made it. Keeping it would let a retry continue the zero-turn session
      // this attempt left behind instead of creating one — and the record it
      // stands on is still marked pending, so ACPX would not have resumed it
      // either.
      yield* releaseHandle(entry.session.sessionKey);
      // The turn's own outcome is the useful thing to say when it has one: the
      // barrier only knows that this session is still awaiting its first
      // accepted turn.
      const settled = yield* until(turn.result);
      // Events were never read for this turn, so the result is all there is to
      // report — and it is reported here, before the failure ends the turn.
      usage?.settle(settled);
      if (settled.status === "failed") {
        throw new Error(settled.error.message);
      }
      throw accepted.error;
    }
    // Accepted: whatever happens next, this preparation is no longer one a
    // fresh preparation may replace.
    entry.preparation?.accept();
    yield* verifyPromotion(entry, accepted.value);
    const identity: AcpxSessionIdentity = {
      acpxRecordId: accepted.value.acpxRecordId,
      ...(entry.handle.backendSessionId === undefined
        ? {}
        : { acpSessionId: entry.handle.backendSessionId }),
      ...(accepted.value.agentSessionId === undefined
        ? {}
        : { agentSessionId: accepted.value.agentSessionId }),
    };
    if (sessions) {
      try {
        yield* sessions.recordSessionIdentity(details, identity);
      } catch (error) {
        // The host could not retain what this session is, so it is not one
        // anyone may prompt through. The provider's assertion stands, and the
        // next attachment reconciles and commits that same identity — which it
        // can only do by reattaching, so the session gives up its handle here
        // rather than staying live with one nobody may use.
        yield* abandonHandle(entry, "session retention refused");
        if (!holding(entry.session.sessionKey)) {
          detachSessionHandle(entry.session.sessionKey, entry);
        }
        throw error;
      }
    }
    if (accepted.value.agentSessionId !== undefined) {
      entry.session.agentSessionId = accepted.value.agentSessionId;
    }
    publishSessionIdentity(entry.session, identity);
    entry.state = "existing";
    // Established now: the ordinary rules for an established session govern
    // any later launch, and this provisional guard has nothing left to refuse.
    entry.preparation?.retire();
  }

  /**
   * Hold the promoted record to the acceptance before anything is mapped.
   *
   * The record must be established, and its record id, loading target and
   * native assertion must be the ones the acceptance and this handle name. A
   * disagreement is an invariant failure: the handle is given up, nothing is
   * mapped or published, and no fresh preparation follows.
   */
  function* verifyPromotion(
    entry: ManagedSession,
    accepted: AcpRuntimeMaterialization,
  ): Operation<void> {
    // A persistent ACPX record is kept under its session key.
    const record = yield* until(store.load(entry.session.sessionKey));
    const agrees =
      record !== undefined &&
      record.sessionMaterialization?.state !== "pending" &&
      accepted.acpxRecordId === (entry.handle.acpxRecordId ?? accepted.acpxRecordId) &&
      (entry.handle.backendSessionId === undefined ||
        record.acpSessionId === entry.handle.backendSessionId) &&
      record.agentSessionId === accepted.agentSessionId;
    if (agrees) {
      return;
    }
    yield* abandonHandle(entry, "promoted identity mismatch");
    if (!holding(entry.session.sessionKey)) {
      detachSessionHandle(entry.session.sessionKey, entry);
    }
    throw new Error(
      `session "${entry.session.sessionKey}" was accepted, but its saved record does not ` +
        `name the conversation this turn was prompted in, so it is not retained`,
    );
  }

  /**
   * Put one live session into the configuration its `<Session>` asked for.
   *
   * Called with the session's queue slot granted and, for an advertised
   * native-capable session, its ownership held — so the status reads and the
   * writes below are this run's alone. The handle is the one the caller just
   * ensured, and the runtime is the one that made it: configuration belongs to
   * the exact conversation a turn or a handoff is about to use.
   */
  function configurationTarget(
    agentName: string,
    entry: ManagedSession,
    requireWrite: boolean,
  ): ConfigurationTarget {
    const runtime = entry.runtime.runtime;
    const readStatus = runtime.getStatus;
    const writeOption = runtime.setConfigOption;
    const sessionKey = entry.session.sessionKey;
    if (readStatus === undefined || (requireWrite && writeOption === undefined)) {
      throw new AcpConfigurationError(
        `agent "${agentName}" cannot report or change what session "${sessionKey}" is ` +
          `running under, so it cannot be configured in place — and replacing the ` +
          `conversation is not what a configured session asks for`,
      );
    }
    return {
      agent: agentName,
      sessionKey,
      readStatus: () => until(readStatus.call(runtime, { handle: entry.handle })),
      /**
       * One write, and the Promise it started, owned by this operation.
       *
       * `setConfigOption()` runs whether or not anybody is still waiting: a
       * scope halted at the `until()` below leaves it in flight, and a write
       * that lands afterwards would land on top of the value restoration had
       * just put back. So the settlement is scope-owned rather than awaited —
       * registered with the Promise already started and before anything
       * yields, so restoration cannot begin until this exact write is done
       * moving the conversation.
       */
      write(optionId, value) {
        return scoped(function* (): Operation<void> {
          if (writeOption === undefined) {
            throw new AcpConfigurationError(
              `agent "${agentName}" cannot change what session "${sessionKey}" is running under`,
            );
          }
          let pending: Promise<void> | undefined;
          let observed = false;
          yield* ensure(function* () {
            if (observed || pending === undefined) {
              return;
            }
            observed = true;
            yield* until(
              pending.then(
                () => undefined,
                () => undefined,
              ),
            );
          });
          pending = writeOption
            .call(runtime, {
              handle: entry.handle,
              key: optionId,
              value,
            })
            .then(() => undefined);
          try {
            yield* until(pending);
          } catch (error) {
            throw nativeIdentityRefusal(error) ?? error;
          }
          // Only where the write answered. A `finally` here would run while
          // this very operation was being cancelled, which is the one moment
          // the cleanup below has to do its waiting.
          observed = true;
        });
      },
      markUnusable: () => {
        entry.unusable = true;
        const current = managed.get(sessionKey);
        if (current) {
          current.unusable = true;
        }
      },
      restoring: () => {
        if (entry.preparation !== undefined) {
          entry.preparation.call = "restore";
        }
      },
    };
  }

  /**
   * How one managed conversation is configured — one operation per conversation.
   *
   * The same conversation asked about twice is the same answer twice, so the
   * function is kept beside the session it describes rather than rebuilt at
   * each resolution: two configured `<Session>` elements naming one established
   * conversation both settle through this, and one session never has two
   * different ways of being configured.
   */
  function configuringSession(agentName: string, entry: ManagedSession): ConfigureAgentSession {
    const known = configuring.get(entry.session);
    if (known !== undefined) {
      return known;
    }
    const session = entry.session;
    // The entry is read when the operation runs: a reattachment keeps this
    // Session but gets a new handle and runtime, and the old runtime would
    // open a second child for the conversation the new one already holds.
    const configure: ConfigureAgentSession = function* (configuration) {
      const current = managed.get(session.sessionKey);
      if (current === undefined || current.session !== session || !isLive(current)) {
        throw new AcpConfigurationError(
          `agent "${agentName}" holds no live handle for session "${session.sessionKey}", so ` +
            `it cannot be configured in place`,
        );
      }
      return yield* configureSession(agentName, current, configuration);
    };
    configuring.set(session, configure);
    return configure;
  }

  /**
   * Put one established conversation under `configuration`, and say what it is
   * now running under.
   *
   * The answer is read back from the agent rather than echoed: the selectors
   * this returns are what the apply operation verified, so a provider that
   * quietly landed on something else is caught by the caller comparing them
   * instead of having the requested value recorded.
   */
  function* configureSession(
    agentName: string,
    entry: ManagedSession,
    configuration: SessionConfiguration,
  ): Operation<SessionConfiguration> {
    const preparation = entry.preparation;
    if (preparation !== undefined) {
      preparation.call = "configure";
    }
    let selectors: AgentOptionSelectors;
    try {
      selectors = yield* applySessionConfiguration(
        configurationTarget(agentName, entry, true),
        configuration,
      );
    } finally {
      if (preparation !== undefined) {
        preparation.call = "settle";
      }
    }
    return {
      ...(configuration.model === undefined ? {} : { model: selectors.model?.set.selected ?? "" }),
      ...(configuration.effort === undefined
        ? {}
        : { effort: selectors.effort?.set.selected ?? "" }),
    };
  }

  /**
   * What one agent advertises, read through a session of its own.
   *
   * Some agents reveal their configuration only once a session exists, so this
   * creates one, reads it, and gives it up — whatever happens. It is not a
   * document session: it is under no session request, reaches no host mapping, joins
   * no queue and publishes no route, and nothing here sends a prompt. The
   * provider may keep an empty conversation in its own history afterwards,
   * which is a thing the command that calls this says before it runs.
   */
  function* inspectAgentOptions(
    name?: string,
    request?: AgentOptionsRequest,
  ): Operation<AgentOptions> {
    const hook = dependencies?.withInspectionAcquisition;
    const agentName = name ?? providerOptions.defaultAgent;
    function* prepareInspection() {
      yield* resolveAgent(name, hook !== undefined);
      const agentCommand = resolveAgentCommand(registry, agentName);
      const cwd = resolve(yield* agentCwd());
      return { agentCommand, cwd, sessionKey: `xmd:inspect:${randomUUID()}` };
    }
    const direct = hook === undefined ? yield* prepareInspection() : undefined;
    return yield* scoped(function* (): Operation<AgentOptions> {
      // Registered before the session exists, because registering afterwards is
      // itself a suspension: a cancellation delivered in that gap would leave a
      // conversation open that nothing in this scope ever closes. The ensure
      // below acts only on a handle this scope actually took, and an ensure
      // cancelled mid-acquisition is already the acquisition's own to give up —
      // so the conversation is closed exactly once either way, and never with
      // `discardPersistentState`, because what the provider keeps of its own
      // history is the provider's business.
      const held: { entry?: ManagedSession } = {};
      yield* ensure(function* () {
        const taken = held.entry;
        if (taken === undefined) {
          return;
        }
        held.entry = undefined;
        yield* abandonHandle(taken, "agent options inspected");
      });
      function* acquire(): Operation<void> {
        const { agentCommand, cwd, sessionKey } = direct ?? (yield* prepareInspection());
        yield* ensureThrough(
          undefined,
          { sessionKey, agent: agentName, mode: "persistent", cwd },
          (handle, runtimeEntry) => ({
            handle,
            runtime: runtimeEntry,
            agentCommand,
            cwd,
            session: { sessionKey, cwd },
            state: "new",
          }),
          (entry) => {
            held.entry = entry;
          },
        );
      }
      if (hook === undefined) {
        yield* acquire();
      } else {
        yield* hook(agentName, acquire);
      }
      const entry = held.entry;
      if (entry === undefined) {
        throw new Error("Inspection acquisition did not establish a session.");
      }
      const advertised = yield* applySessionConfiguration(
        configurationTarget(agentName, entry, request?.model !== undefined),
        request?.model === undefined ? {} : { model: request.model },
      );
      return {
        agent: agentName,
        model: advertised.model?.set ?? null,
        effort: advertised.effort?.set ?? null,
      };
    });
  }

  function promptStream(
    content: string,
    options: PromptOptions | undefined,
    launchCoordinator?: AgentLaunchCoordinator,
    selectedAgent?: string,
  ): Stream<AgentPromptEvent, string> {
    return {
      *[Symbol.iterator]() {
        // First, and once: this subscription's usage receiver, captured before
        // any native work so the turn reports to the subscription that started
        // it and to no later one.
        const reportUsage = yield* capturePromptUsage(launchCoordinator, promptUsageHost);
        // Captured with it, and independent of a usage host: the observation a
        // recovery reports belongs to this subscription and to no later one.
        const recoveryReporter = yield* capturePromptRecovery(launchCoordinator);
        // Same distinction as a session resolution's: an ordinary turn resolves
        // its agent through the chain, and a conversation's turn was handed the
        // agent its own session was resolved under.
        const agentName = selectedAgent ?? (yield* Agent.operations.agent(options?.agent));
        const callerCwd = resolve(yield* agentCwd());
        const context: SessionRouteContext = {
          agentName,
          // The route is about which conversation, not what it runs under.
          session: sessionOf(options?.session) ?? asName(options?.session),
          cwd: callerCwd,
        };

        // Where this prompt lands. Resolving it constructs nothing, which is
        // what lets the queue below be entered before any provider effect.
        // What this prompt runs under arrives with the prompt, and only the
        // installation that issued the session can say what that is. Nothing
        // this provider remembered between operations decides it, which is
        // what keeps two uses of one conversation from exchanging settings —
        // and a value that merely claims to be a configured session refuses
        // here rather than running unconfigured.
        const routed = routedSession(options?.session, launchCoordinator);
        const desired = routed.configuration;
        // The routed value itself when it carried settings, so the turn can
        // name what it ran under without this provider remembering anything.
        const ranIn = typeof options?.session === "object" ? options.session : undefined;
        const resolved = yield* withSessionRoute(context, () =>
          prepare(
            agentName,
            {
              ...routed,
              ...(asName(options?.session) === undefined ? {} : { name: asName(options?.session) }),
            },
            callerCwd,
          ),
        );

        // The session's FIFO first, and before ownership. Two prompts on one
        // session in one provider are not competing for it — they are two turns
        // in one conversation, and the queue is what makes them sequential. The
        // coordinator refuses contention rather than queueing, so asking it
        // first would turn the second subscription into a refusal instead of
        // the turn that follows the first.
        //
        // What still refuses is what genuinely competes: another provider
        // state, another process, and another kind of operation on this
        // session. None of them shares this queue, so all of them still meet
        // the coordinator while this one holds the session.
        //
        // The global route slot is deliberately not held across the wait:
        // waiting for one session's turn is not a reason to stop every other
        // session resolving.
        yield* turns.slot(resolved.sessionKey);
        // Ownership before the turn, and before ensure: a prompt for an agent
        // whose sessions can be handed to a native UI is talking to a session
        // that UI may be in right now.
        yield* ownWithin(
          yield* useScope(),
          agentName,
          ownerCommandOf(resolved),
          resolved.sessionKey,
          "prompt",
        );
        if (ownable(agentName)) {
          // Registered after acquisition, so it runs before ownership ends: no
          // usable handle for an advertised session outlives the release that
          // frees it, and the next operation — here or in another process —
          // reattaches under its own acquisition.
          yield* ensure(() => releaseHandle(resolved.sessionKey));
        }

        return yield* withSessionRoute(context, function* () {
          // Read again now the queue has granted, so a concurrent first prompt
          // continues what its predecessor established instead of constructing
          // a second conversation beside it.
          const prepared = yield* requeried(resolved);
          const state = yield* sessionCreationState(agentName, prepared);
          // Inside ownership, before the runtime exists and before a turn: a
          // first Prompt constructs this session through ACP, so that is what
          // its construction route says — and a session a native process
          // constructed is attached to under the identity it already has.
          const construction = yield* constructRoute(agentName, prepared);
          const resumeSessionId = construction?.resumeSessionId;
          const constructing =
            state === "new" && resumeSessionId === undefined && prepared.kind === "details";
          // Only an ordinary first Prompt constructing a strong-declared session
          // holds a provisional preparation, and only it may prepare fresh once.
          const provisional =
            constructing && adapterFor(agentName)?.acceptance === "first-turn-acceptance";
          let lost: unknown;
          for (;;) {
            const slot: ProvisionalSlot = {};
            const cleanupBefore = cleanupErrors.length;
            const poisonedBefore = managed.get(prepared.sessionKey)?.unusable === true;
            // Held until this attempt is decided: an abandoned preparation sent
            // nothing, so what it would report is not this Prompt's turn.
            const attemptUsage = deferredUsage(reportUsage);
            try {
              // One preparation's work, owned as a resource: a successful one
              // stays alive with the subscription it provides, and a failed one
              // has retired its registrations and settled its turn before the
              // error reaches the decision below.
              return yield* resource<Subscription<AgentPromptEvent, string>>(function* (provide) {
                const entry = yield* ensureFromPrepared(agentName, prepared, {
                  ...(construction === undefined ? {} : { build: construction.build }),
                  ...(resumeSessionId === undefined ? {} : { attachment: { resumeSessionId } }),
                  state,
                  resumeFailureStage: "prompt-ensure",
                  materialization: provisional,
                  deferEstablished: provisional,
                  ...(provisional ? { provisional: slot } : {}),
                });
                // From here this session has been spoken to, whatever the cache
                // later says, so nothing may discard it to install a new layer.

                // Before the turn, and after the conversation exists: a prompt sent
                // under the wrong model is a turn that cannot be taken back, so the
                // values are applied and verified first and the turn only follows a
                // configuration this provider put into force.
                if (desired !== undefined) {
                  yield* configureSession(agentName, entry, desired);
                }

                const scope = yield* useScope();
                const recordKey = entry.handle.acpxRecordId ?? entry.session.sessionKey;
                // Route by the record's ACP session id, refreshed on demand so
                // a reconnect that updates the record mid-turn (ACPX
                // checkpoints it before the prompt runs) still routes to this
                // scope's policy.
                const refresh = () =>
                  (function* () {
                    const record = yield* until(store.load(recordKey));
                    if (!record) {
                      return undefined;
                    }
                    return {
                      acpSessionId: record.acpSessionId,
                      agentSessionId: record.agentSessionId,
                    };
                  })();
                const initial = yield* refresh();
                if (initial?.agentSessionId !== undefined) {
                  entry.session.agentSessionId = initial.agentSessionId;
                }
                const activeSessionId = initial?.acpSessionId ?? entry.handle.backendSessionId;
                let registration: import("./permission-bridge.ts").Registration | undefined;
                if (activeSessionId !== undefined) {
                  registration = bridge.register(activeSessionId, scope, entry.session, refresh);
                  yield* ensure(() => {
                    registration?.unregister();
                  });
                }

                const callbacks = agentName === "xmd" ? registration : undefined;
                const timeoutMs = options?.timeout;
                const requestId = randomUUID();
                if (entry.preparation !== undefined) {
                  entry.preparation.call = "turn";
                }
                // The runtime that made this handle, never "the" runtime: a turn
                // started through another partition would be a second child in a
                // conversation the first already owns.
                const turn = entry.runtime.runtime.startTurn({
                  handle: entry.handle,
                  text: content,
                  ...(options?.images === undefined ? {} : { attachments: [...options.images] }),
                  mode: "prompt",
                  requestId,
                  timeoutMs,
                  ...(callbacks === undefined
                    ? {}
                    : {
                        onElicitation: (request, context) =>
                          scope
                            .run(function* (): Operation<
                              Result<import("./acpx-runtime.ts").AcpElicitationResponse>
                            > {
                              try {
                                return Ok(yield* callbacks.elicitation(request, context.signal));
                              } catch (error) {
                                return Err(toError(error));
                              }
                            })
                            .then((result) => {
                              if (!result.ok) {
                                throw result.error;
                              }
                              return result.value;
                            }),
                      }),
                });
                activeTurns.add(turn);
                // A host that measures only its own bridged turns is read
                // through the same seam that names the adapter a turn's usage
                // belongs to, so what is collected and what it is attributed to
                // cannot disagree.
                const measured =
                  promptUsageHost?.measures !== "bridges" ||
                  launchesBridge(entry.runtime.registry, agentName);
                const usage: TurnUsage | undefined =
                  reportUsage === undefined || promptUsageHost === undefined || !measured
                    ? undefined
                    : turnUsage(attemptUsage.report, {
                        agent: agentName,
                        requestId,
                        host: promptUsageHost,
                        ...adapterUsageBuild(entry.runtime, agentName, agentCommandOf(prepared)),
                      });
                let completed = false;
                yield* ensure(function* () {
                  activeTurns.delete(turn);
                  if (!completed) {
                    try {
                      yield* until(turn.cancel());
                    } catch (error) {
                      cleanupErrors.push(toError(error));
                    }
                  }
                });

                // Registered after the turn exists and before its events are
                // consumed, so a permission request arriving mid-turn reaches the
                // turn it belongs to and nothing else.
                const denials = { denied: false };
                if (strict) {
                  const sessionKey = entry.session.sessionKey;
                  inFlight.set(sessionKey, denials);
                  yield* ensure(() => {
                    if (inFlight.get(sessionKey) === denials) {
                      inFlight.delete(sessionKey);
                    }
                  });
                }

                if (
                  constructing &&
                  adapterFor(agentName)?.acceptance === "first-turn-acceptance" &&
                  prepared.kind === "details"
                ) {
                  yield* materialize(entry, prepared.details, turn, usage);
                } else {
                  try {
                    yield* until(turn.promptStarted);
                  } catch (error) {
                    throw sessionResumeFailure(error, entry.session.sessionKey, {
                      stage: "runtime-turn",
                      requestId: turn.requestId,
                    });
                  }
                }

                const name = asName(context.session);
                if (name !== undefined) {
                  sessionNames.set(entry.session, name);
                }
                const sessionName = sessionNames.get(entry.session);
                const channel = createChannel<AgentPromptEvent, string>();
                const subscription = yield* channel;
                yield* spawn(() =>
                  consumeTurn(
                    turn,
                    // The value this turn ran in, as the caller named it: for a
                    // configured turn that is the authentic use, which is the exact
                    // session and also the only thing that can say what it was put
                    // under. A record is written from this, so it has to be what
                    // actually ran rather than what an element once held. A name
                    // resolves to the session it named, which carries no settings.
                    {
                      agent: agentName,
                      session: ranIn ?? entry.session,
                      ...(sessionName === undefined ? {} : { sessionName }),
                    },
                    channel,
                    () => {
                      completed = true;
                    },
                    () => (denials.denied ? new AgentToolPermissionRefused() : undefined),
                    launchCoordinator === undefined
                      ? undefined
                      : (terminal, token) => launchCoordinator.checkpoint(terminal, token),
                    callbacks,
                    callbacks === undefined
                      ? undefined
                      : function* () {
                          yield* until(
                            entry.runtime.runtime.close({
                              handle: entry.handle,
                              reason: "XMD callback or response stream failed",
                            }),
                          );
                          releasedHandle(entry);
                          detachSessionHandle(entry.session.sessionKey, entry);
                        },
                    usage,
                  ),
                );
                attemptUsage.decide(true);
                yield* provide(subscription);
              });
            } catch (error) {
              const preparation = slot.preparation;
              const ownerLost = preparation !== undefined && lostBeforeHandoff(preparation);
              // Disposal gives the handle up through its runtime, so only the
              // first loss of this operation attempts it here.
              const replaceable =
                ownerLost &&
                lost === undefined &&
                (yield* disposedForRecovery(preparation, prepared.sessionKey, cleanupBefore));
              if (!replaceable) {
                attemptUsage.decide(true);
                // The operation ends here. A preparation that is still
                // provisional is given up first, so a later Prompt prepares
                // fresh instead of meeting a sealed handle whose owner may be
                // gone. Disposal already tried for a first loss, and a close
                // that failed keeps the handle owned and its session sealed.
                const disposalTried = ownerLost && lost === undefined;
                if (
                  preparation !== undefined &&
                  preparation.phase === "sealed" &&
                  !preparation.accepted &&
                  !disposalTried
                ) {
                  yield* releaseHandle(prepared.sessionKey);
                }
                throw ownerLost && lost !== undefined
                  ? exhaustedRecovery(prepared.sessionKey, lost, error)
                  : error;
              }
              // The one fresh preparation this operation may make. Its settings
              // are applied again from the same request, so poisoning that only
              // restoring the abandoned, never-prompted conversation produced is
              // not this session's; poisoning it already had stays.
              attemptUsage.decide(false);
              lost = error;
              if (!poisonedBefore) {
                const detached = managed.get(prepared.sessionKey);
                if (detached !== undefined && !isLive(detached)) {
                  delete detached.unusable;
                }
              }
              reportRecovery(recoveryReporter, preparation.acpSessionId);
            }
          }
        });
      },
    };
  }

  /**
   * Give up a lost preparation, and say whether a fresh one may replace it.
   *
   * The attempt's own registrations and turn have already joined. The handle
   * must close through its runtime with no cleanup failure captured, leaving
   * nothing in the ledger, and the saved record must still be the pending
   * occupancy this preparation created, asserting nothing.
   */
  function* disposedForRecovery(
    preparation: Preparation,
    sessionKey: string,
    cleanupBefore: number,
  ): Operation<boolean> {
    yield* releaseHandle(sessionKey);
    if (holding(sessionKey) || cleanupErrors.length !== cleanupBefore) {
      return false;
    }
    let record: AcpSessionRecord | undefined;
    try {
      // A persistent ACPX record is kept under its session key.
      record = yield* until(store.load(sessionKey));
    } catch {
      return false;
    }
    return (
      record !== undefined &&
      record.sessionMaterialization?.state === "pending" &&
      record.agentSessionId === undefined &&
      record.acpSessionId === preparation.acpSessionId
    );
  }

  function refusal(
    failureClass: LaunchFailure["class"],
    message: string,
    known: Partial<PreparedLaunchRecord> = {},
  ): PreparedLaunchRecord {
    return {
      phase: "prepared",
      agent: "",
      sessionKey: "",
      provider: ACPX_PROVIDER,
      nativeSessionId: "",
      sessionState: "created",
      instructionChannel: INSTRUCTION_CHANNEL,
      instructionReconciliation: "installed",
      // A refusal prepared nothing, so nobody chose an identity. The weaker of
      // the two claims is the honest one to retain.
      identityProvenance: "provider-returned",
      instructionsDigest: "",
      instructions: "",
      cwd: "",
      additionalDirectories: [],
      permissionMode: providerOptions.permissionMode,
      launcher: "",
      ...known,
      failure: { class: failureClass, message },
    };
  }

  function storedSystemPrompt(record: AcpSessionRecord | undefined): string | undefined {
    const stored = record?.acpx?.session_options?.system_prompt;
    if (typeof stored === "string") {
      return stored;
    }
    if (stored && typeof stored === "object") {
      return stored.append;
    }
    return undefined;
  }

  /**
   * Prepare one durable session and report the identity the native UI will be
   * handed.
   *
   * Everything refusable is refused here, while ACP still owns the session: an
   * agent with no proven native launcher, an instruction layer this provider
   * cannot put in force, and a session whose provider-native identity the
   * adapter never asserted.
   */
  /**
   * Prepare a session whose identity XMD chose.
   *
   * The order is the contract, and every step happens while the coordinator
   * holds this session:
   *
   *   route + existing ACPX state -> refuse conversion -> allocate a UUID ->
   *   publish or adopt the route -> retain a record that matches it exactly.
   *
   * Nothing is created through ACP here. A client-native session is
   * materialized by the native process itself, which is why the route has to be
   * settled before that process exists: two accounts of one session, published
   * in the wrong order, is exactly the failure this route prevents.
   */
  function* prepareClientNative(
    invocation: LaunchInvocation,
    agentName: string,
    agentCommand: string,
    adapter: ClientAllocatedAdapter,
    sessionKey: string,
    sessionCwd: string,
    instructions: string,
    prepared: Prepared,
  ): Operation<PreparedLaunchRecord> {
    const known = { agent: agentName, sessionKey, cwd: sessionCwd, launcher: adapter.launcher };
    const instructionsDigest = createHash("sha256").update(instructions).digest("hex");

    // Both durable accounts, read while ownership is held. A route this build
    // cannot account for is an outcome of this launch rather than something to
    // raise past it: the reader asked for a session, and what it must be told
    // is that the session it named cannot be confirmed. `session()` and
    // `prompt()` raise instead, because neither of them has a launch to fail.
    let existing;
    let route: AgentSessionRoute | undefined;
    try {
      existing = yield* until(store.load(sessionKey));
      route = yield* routeStore!.read(sessionKeyOf(agentCommand, sessionKey));

      // A session ACP already established, from before this session had a route
      // at all. Writing down what it is — now, under ownership — is what makes
      // it un-reclassifiable: the next run meets a durable account rather than
      // the same open question. Adopting is not optional, so a concurrent
      // winner is what comes back and the checks below read it.
      if (route === undefined && existing !== undefined) {
        route = yield* routeStore!.publish(acpFirstRoute(agentCommand, sessionKey));
      }
    } catch (error) {
      return refusal("identity-unavailable", routeMessage(error), known);
    }

    // A route never converts. Refused before an identity exists, before a
    // private file is written, and long before detach or spawn.
    if (route?.route === "acp-first") {
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" was constructed through ACP, so it already has an identity ` +
          `of its own. A launch that names one would be naming a different conversation.`,
        known,
      );
    }
    if (route?.route === "client-native" && route.instructionsDigest !== instructionsDigest) {
      return refusal(
        "instructions-refused",
        `session "${sessionKey}" already carries a different XMD instruction layer, and ` +
          `this provider does not replace one. Launch a differently named <Session>, or ` +
          `launch the same prepared instructions again.`,
        known,
      );
    }
    if (route?.route === "client-native" && route.launcher !== adapter.launcher) {
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" was constructed by a different launcher, and neither ` +
          `account repairs the other`,
        known,
      );
    }

    // Confirmation is what lets a client-native session be handed over at
    // all: an established one is confirmed before its native resume and a new
    // one after its native creation, both by loading its exact identity over
    // ACP. A host that has not proven that attachment refuses here, before an
    // identity is allocated, a file is written or a child starts — an exit
    // status is not a confirmation.
    if (!attachable(agentName)) {
      return refusal(
        "unsupported-capability",
        `agent "${agentName}" is not advertised as able to attach to the session its native ` +
          `process constructs, so the conversation this launch would hand over cannot be ` +
          `confirmed.`,
        known,
      );
    }

    // Selected before an identity exists, so an executable that cannot run
    // stops the launch before anything durable is written.
    let build: BoundBuild;
    try {
      build = yield* selectBuild(agentName, agentCommand, adapter.binding);
    } catch (error) {
      if (error instanceof AttachmentRefused) {
        return refusal(error.failure.class, error.failure.message, known);
      }
      throw error;
    }

    // A session that already has an identity is resumed under it, and nothing
    // is allocated at all: a second candidate for a conversation that already
    // exists is a value with nowhere to go. A route recorded before XMD kept
    // executable history resumes the same way, with nothing written into it.
    if (route?.route === "client-native") {
      invocation.fresh.set(sessionKey, false);
      invocation.bound.set(sessionKey, { build, adapter });
      const confirmed = yield* confirmClientNative(
        invocation,
        agentName,
        agentCommand,
        sessionKey,
        sessionCwd,
        route.nativeSessionId,
        build,
      );
      if (confirmed !== undefined) {
        return refusal(confirmed.class, confirmed.message, known);
      }
      return retained(agentName, adapter, route, instructions, sessionCwd, "resumed");
    }

    // The adapter allocates, because only it knows what identity this provider
    // will accept. Never an authored value, an ACP id, an ACPX record id, or
    // anything that merely looks like a UUID.
    const candidate = adapter.allocate();

    // Publish or adopt: a caller meeting a compatible existing route takes its
    // retained identity rather than insisting its own candidate win, because
    // the first durable publication is authoritative. A fresh route records
    // the facts the session needs and no executable history.
    let winner: AgentSessionRoute;
    try {
      winner = yield* routeStore!.publish({
        schema: "session-route.v1",
        route: "client-native",
        provider: ACPX_PROVIDER,
        agent: agentCommand,
        sessionKey,
        nativeSessionId: candidate,
        identityProvenance: "client-allocated",
        instructionsDigest,
        launcher: adapter.launcher,
      });
    } catch (error) {
      return refusal("identity-unavailable", routeMessage(error), known);
    }
    if (winner.route !== "client-native") {
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" was constructed through ACP, so it already has an identity ` +
          `of its own`,
        known,
      );
    }
    if (winner.instructionsDigest !== instructionsDigest || winner.launcher !== adapter.launcher) {
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" is already constructed under an account this launch does ` +
          `not match, and neither account repairs the other`,
        known,
      );
    }

    // The record is built from the winner rather than from the candidate, so
    // the two accounts agree by construction rather than by comparison. Losing
    // the race means this session already exists and is resumed.
    const fresh = winner.nativeSessionId === candidate;
    invocation.fresh.set(sessionKey, fresh);
    invocation.bound.set(sessionKey, { build, adapter });
    if (!fresh) {
      const confirmed = yield* confirmClientNative(
        invocation,
        agentName,
        agentCommand,
        sessionKey,
        sessionCwd,
        winner.nativeSessionId,
        build,
      );
      if (confirmed !== undefined) {
        return refusal(confirmed.class, confirmed.message, known);
      }
    }
    void prepared;
    return retained(
      agentName,
      adapter,
      winner,
      instructions,
      sessionCwd,
      fresh ? "created" : "resumed",
    );
  }

  /** The prepared record a client-native route describes, exactly. */
  function retained(
    agentName: string,
    adapter: ClientAllocatedAdapter,
    route: Extract<AgentSessionRoute, { route: "client-native" }>,
    instructions: string,
    sessionCwd: string,
    sessionState: "created" | "resumed",
  ): PreparedLaunchRecord {
    const record: PreparedLaunchRecord = {
      phase: "prepared",
      agent: agentName,
      sessionKey: route.sessionKey,
      provider: ACPX_PROVIDER,
      nativeSessionId: route.nativeSessionId,
      // Materialized by the native process; ACP has created nothing.
      sessionState,
      instructionChannel: CLIENT_NATIVE_CHANNEL,
      instructionReconciliation: sessionState === "created" ? "installed" : "resumed",
      identityProvenance: "client-allocated",
      instructionsDigest: route.instructionsDigest,
      instructions,
      cwd: sessionCwd,
      additionalDirectories: [],
      permissionMode: providerOptions.permissionMode,
      launcher: adapter.launcher,
    };
    // Exactly what the route says, so the journal and the route agree by
    // construction. A legacy route has none, and inventing one here would claim
    // knowledge of which build established a session XMD never recorded.
    if (route.schema === "session-route.v2") {
      record.executableBinding = route.executableBinding;
    }
    return record;
  }

  /** What a retained preparation says its conversation was put under. */
  function retainedConfiguration(prepared: PreparedLaunchRecord): SessionConfiguration | undefined {
    return prepared.configuration;
  }

  function* prepareLaunch(
    invocation: LaunchInvocation,
    agentName: string,
    callerCwd: string,
    instructions: string,
    prepared: Prepared,
    configuration: SessionConfiguration | undefined,
  ): Operation<PreparedLaunchRecord> {
    const adapter = adapterFor(agentName);
    if (!adapter || !launchAdvertised.has(agentName)) {
      const known = knownNativeAdapters().join(", ");
      return refusal(
        "unsupported-capability",
        `agent "${agentName}" is not advertised as native-launch capable. An adapter ` +
          `is advertised only once its integration proof shows the native UI resumes ` +
          `the session ACP created and the prepared instructions are in force on its ` +
          `first turn. Adapters with a known command shape: ${known || "none"}.`,
        { agent: agentName, cwd: callerCwd },
      );
    }

    const sessionKey = prepared.sessionKey;
    const sessionCwd = prepared.kind === "existing" ? prepared.entry.cwd : prepared.details.cwd;
    const agentCommand = agentCommandOf(prepared);

    // An adapter whose session the native process creates has nothing to
    // configure before it opens: there is no conversation yet, and there is no
    // moment between the UI creating one and the person typing in it. So a
    // configured launch on that route refuses here — before a route is
    // published, before an identity is allocated, before a private instruction
    // file exists, and before anything could be detached or spawned.
    if (configuration !== undefined && allocatesIdentity(adapter)) {
      return refusal(
        "unsupported-capability",
        `agent "${agentName}" creates its session in its own interface, so a <Session> that ` +
          `names a model or an effort level cannot be put into force before that interface ` +
          `opens. Launch it without them, or use an agent whose session XMD creates.`,
        { agent: agentName, sessionKey, cwd: sessionCwd, launcher: adapter.launcher },
      );
    }

    // An adapter that names its own sessions never goes through ACP session
    // creation at all: the native process is what materializes the session.
    if (allocatesIdentity(adapter)) {
      const clientNative = yield* prepareClientNative(
        invocation,
        agentName,
        agentCommand,
        adapter,
        sessionKey,
        sessionCwd,
        instructions,
        prepared,
      );
      if (clientNative.failure === undefined) {
        // A client-native route now exists for this session, so a <Session>
        // nested after this launch attaches to it eagerly instead of taking it
        // for one nothing has constructed.
        markExisting(sessionKey);
      }
      return clientNative;
    }

    // No runtime is claimed yet. Everything between here and the ensure can
    // return — a store read that fails, an instruction layer this provider will
    // not replace — and a claim taken before them is one those exits would have
    // to remember to give back.
    const stored = yield* until(store.load(sessionKey));
    // A pending record is occupancy an earlier attempt left behind: ACPX will
    // not reuse it, no backend ever accepted a turn in it, and treating it as a
    // conversation would skip the very turn that would make one openable. So
    // this launch is creating, whatever is on disk under the same key.
    const existing =
      stored !== undefined && stored.sessionMaterialization?.state !== "pending"
        ? stored
        : undefined;
    const sessionState: "created" | "resumed" = existing ? "resumed" : "created";
    const reconciliation: InstructionReconciliation = existing ? "resumed" : "installed";
    const known = { agent: agentName, sessionKey, cwd: sessionCwd, launcher: adapter.launcher };

    if (existing && storedSystemPrompt(existing) !== instructions) {
      // ACPX fixes a session's instruction layer when its ACP session is
      // created, so putting a different one in force would mean discarding the
      // session — and nothing available here shows that would be safe. An ACPX
      // transcript is empty whether or not the session was ever used, because
      // native turns are never mirrored back into it, and a record restored
      // from an earlier run reports no turns in the scope that reopened it.
      //
      // So V1 discards no persistent provider state. What it costs is a refusal
      // where a recreation would have been convenient; what it buys is that no
      // launch destroys a conversation XMD does not own and cannot see.
      return refusal(
        "instructions-refused",
        `session "${sessionKey}" already carries a different XMD instruction layer, and ` +
          `this provider does not replace one. Launch a differently named <Session>, or ` +
          `launch the same prepared instructions again.`,
        known,
      );
    }

    // The executable this session runs through and its construction route,
    // settled under ownership before ACP is asked for anything. An existing
    // route's original binding is repeated into the preparation below so the
    // two accounts agree.
    let build: BoundBuild | undefined;
    let history: ExecutableBuildBindingV1 | undefined;
    if (bindsBuild(adapter)) {
      try {
        ({ build, history } = yield* bindProviderNamed(
          agentName,
          agentCommand,
          agentCommand,
          adapter,
          sessionKey,
          existing !== undefined,
        ));
      } catch (error) {
        if (error instanceof AttachmentRefused) {
          return refusal(error.failure.class, error.failure.message, known);
        }
        throw error;
      }
      invocation.bound.set(sessionKey, { build, adapter });
      // The check a replay performs at its own first live phase, performed here
      // under ownership. Recording it is what keeps the detach or the spawn
      // below from reading the same two accounts a second time.
      invocation.reconciled.add(sessionKey);
    }

    // An established conversation is reopened under the provider's live
    // confirmation of the identity it already asserts, before anything is
    // configured or handed over. One without a retained assertion cannot be
    // confirmed, and nothing is loaded in its place.
    const expected = existing?.agentSessionId;
    if (existing !== undefined && expected === undefined) {
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" has no retained native identity, so the provider cannot ` +
          `confirm it is reopening the same conversation`,
        known,
      );
    }

    // Planned before the ensure it decides the shape of, and only for the
    // conversation this launch creates through an adapter that says one is
    // owed. A resumed session has already been spoken in — whatever made it
    // openable happened before this run — so taking a turn in it would be
    // spending someone's model turn to learn nothing. The request id is minted
    // here rather than at the turn so a replay reading the retained record is
    // looking for the turn the first attempt committed to.
    const plan: MaterializationPlan | undefined =
      sessionState === "created" && adapter.materialization
        ? {
            promptVersion: adapter.materialization.promptVersion,
            requestId: randomUUID(),
            prompt: adapter.materialization.prompt,
          }
        : undefined;

    const ensureInput: AcpRuntimeEnsureInput = {
      sessionKey,
      agent: agentName,
      mode: "persistent",
      cwd: sessionCwd,
      sessionOptions: { systemPrompt: instructions },
      ...(existing === undefined || expected === undefined
        ? {}
        : { resumeSessionId: existing.acpSessionId, expectedAgentSessionId: expected }),
    };
    if (plan !== undefined) {
      // A conversation this adapter cannot open until something has been said
      // in it is not one the record may assert. ACPX holds it as occupancy
      // instead, and only the adapter's own acceptance of the turn below
      // promotes it — which is what makes that acceptance decide whether this
      // launch reaches a native UI at all.
      ensureInput.materialization = "first-turn-acceptance";
    }

    // Claimed here, one line before the ensure it is for, and settled by the
    // same scope-owned cleanup an attachment uses. The handle enters the ledger
    // the moment it exists, bound to the runtime that made it: everything below
    // can refuse, and a handle only the managed map knew about is one teardown
    // could not close through its creator.
    let managedEntry: ManagedSession;
    try {
      managedEntry = yield* ensureThrough(
        build,
        ensureInput,
        (handle, entry) => {
          const session: Session = { sessionKey, cwd: sessionCwd };
          if (handle.agentSessionId !== undefined) {
            session.agentSessionId = handle.agentSessionId;
          }
          if (plan === undefined) {
            publishSessionIdentity(session, { agentSessionId: handle.agentSessionId });
          }
          // Established by construction when nothing is owed: this adapter's
          // provider returns the identity, so the session exists the moment the
          // ensure answers. A launch that owes a turn holds pending details instead,
          // and the accepted turn is what establishes it.
          return {
            handle,
            runtime: entry,
            agentCommand,
            cwd: sessionCwd,
            session,
            state: plan === undefined ? "existing" : "new",
          };
        },
        undefined,
        // A launch that owes a materialization turn holds provisional occupancy
        // from here until that turn is accepted, so a lost owner refuses cold
        // access rather than reconnecting. It is never prepared again
        // automatically.
        plan === undefined ? undefined : {},
      );
    } catch (error) {
      if (existing === undefined) {
        throw error;
      }
      return refusal(
        "identity-unavailable",
        nativeIdentityRefusal(error)?.message ??
          `session "${sessionKey}" names a conversation this provider could not reopen, so ` +
            `there is nothing here to hand over`,
        known,
      );
    }
    managed.set(sessionKey, managedEntry);
    if (expected !== undefined && managedEntry.handle.agentSessionId !== expected) {
      yield* releaseHandle(sessionKey);
      return refusal(
        "identity-unavailable",
        `session "${sessionKey}" reopened a different native conversation from the one it ` +
          `names, so it is not handed over`,
        known,
      );
    }
    // The live load confirmed an established conversation, and a creation
    // that owes no turn asserted the conversation it made as it answered.
    if (expected !== undefined || (plan === undefined && managedEntry.handle.agentSessionId)) {
      invocation.confirmed.add(sessionKey);
    }

    const nativeSessionId = plan === undefined ? managedEntry.handle.agentSessionId : "";
    if (nativeSessionId === undefined) {
      // An ACP session id and an ACPX record id are not native identities, and
      // neither is a string that merely looks like one.
      //
      // Nothing will detach this session, so the connection is given up here
      // rather than held to teardown. A close that fails keeps the handle owned
      // and the session unquiesced, which is the honest half of the same act.
      yield* releaseHandle(sessionKey);
      return refusal(
        "identity-unavailable",
        `agent "${agentName}" created a session but asserted no provider-native ` +
          `session identity, so there is nothing ${adapter.launcher} can resume`,
        known,
      );
    }

    // The exact session now exists, and nothing has been said in it. This is
    // the only moment a launch can put it under what the document asked for:
    // after it the next thing that happens is a turn this launch may owe, a
    // detach, and a native UI drawing in the conversation.
    if (configuration !== undefined) {
      try {
        yield* configureSession(agentName, managedEntry, configuration);
        invocation.configured.add(sessionKey);
      } catch (error) {
        yield* releaseHandle(sessionKey);
        return refusal("configuration-refused", toError(error).message, known);
      }
    }

    const record: PreparedLaunchRecord = {
      phase: "prepared",
      agent: agentName,
      sessionKey,
      provider: ACPX_PROVIDER,
      nativeSessionId,
      sessionState,
      instructionChannel: !hasPreparedInstructions(instructions)
        ? INSTRUCTION_CHANNEL
        : (adapter.resumeInstructions?.channel ?? INSTRUCTION_CHANNEL),
      instructionReconciliation: reconciliation,
      // ACP created this session and reported what it is called.
      identityProvenance: "provider-returned",
      instructionsDigest: createHash("sha256").update(instructions).digest("hex"),
      instructions,
      cwd: sessionCwd,
      additionalDirectories: [],
      permissionMode: providerOptions.permissionMode,
      launcher: adapter.launcher,
    };
    if (history !== undefined) {
      // Exactly the history the route carries, so the journal and the route
      // agree by construction rather than by comparison. Today's observation
      // is never written as though it established this session.
      record.executableBinding = history;
    }
    if (plan !== undefined) {
      record.materialization = plan;
    }
    // Exactly what was put into force above, and only because this preparation
    // succeeded: a launch whose settings could not be applied has already
    // returned a refusal, and a refusal names none.
    if (configuration !== undefined) {
      record.configuration = configuration;
    }
    return record;
  }

  /**
   * Put a replayed launch's conversation back under what it was prepared with.
   *
   * Reached at a replay's own first live phase, which is wherever the journal
   * stopped: the detach for a launch that never handed over, and the spawn for
   * one that did. The session is reattached by the exact identity the
   * preparation retained, configured, and given up again — a replay reopens a
   * conversation, it does not author a second account of relinquishing it.
   */
  function* reconfigureRetained(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<LaunchFailure | undefined> {
    const requested = retainedConfiguration(prepared);
    if (requested === undefined || invocation.configured.has(prepared.sessionKey)) {
      return undefined;
    }
    const sessionKey = prepared.sessionKey;
    const held = managed.get(sessionKey);
    const reattached = held === undefined || !isLive(held);
    const failure = yield* scoped(function* (): Operation<LaunchFailure | undefined> {
      let entry: ManagedSession;
      if (held !== undefined && isLive(held)) {
        entry = held;
      } else {
        // Given up however this ends, and registered before the attachment
        // exists: ACP holds this conversation only for as long as it takes to
        // put it back under what the document asked for.
        yield* ensure(() => releaseHandle(sessionKey));
        const resolved: Prepared = {
          kind: "details",
          sessionKey,
          agentCommand,
          details: { sessionKey, cwd: prepared.cwd, state: "existing" },
          ...(held === undefined ? {} : { issued: held.session }),
        };
        const bound = invocation.bound.get(sessionKey);
        try {
          entry = yield* ensureFromPrepared(prepared.agent, resolved, {
            ...(bound === undefined ? {} : { build: bound.build }),
            ...(yield* retainedReach(prepared)),
            state: "existing",
          });
        } catch (error) {
          if (error instanceof AttachmentRefused) {
            return error.failure;
          }
          return { class: "configuration-refused", message: toError(error).message };
        }
        if (entry.handle.agentSessionId !== prepared.nativeSessionId) {
          return {
            class: "identity-unavailable",
            message:
              `session "${sessionKey}" reopened a different native conversation from the one ` +
              `its launch prepared, so it is not configured or handed over`,
          };
        }
        invocation.confirmed.add(sessionKey);
      }
      try {
        yield* configureSession(prepared.agent, entry, requested);
      } catch (error) {
        return { class: "configuration-refused", message: toError(error).message };
      }
      invocation.configured.add(sessionKey);
      return undefined;
    });
    if (failure !== undefined) {
      return failure;
    }
    // A release this replay owed that did not settle leaves ACP possibly still
    // in the conversation. The launch stops here: no detach is recorded and no
    // native process starts, and a later close that happens to succeed — at
    // detach or at teardown — authorizes nothing for this attempt.
    if (reattached && holding(sessionKey)) {
      return {
        class: "detach-failed",
        message:
          `session "${sessionKey}" could not be released after it was reconfigured, so it is ` +
          `not handed to a native process`,
      };
    }
    return undefined;
  }

  /**
   * Positively confirm an identity XMD chose, over ACP, and give ACP up again.
   *
   * The exact native identity is loaded through the advertised attachment
   * capability and the live assertion must name it. A record ACPX already
   * holds is reopened strictly; with none, the exact load is checked against
   * what it returned. Nothing is configured and no turn is sent. The handle is
   * released before this answers, and a release that did not settle is a
   * failure: nothing may hand the session to a native process while ACP may
   * still be in it.
   */
  function* confirmClientNative(
    invocation: LaunchInvocation,
    agentName: string,
    agentCommand: string,
    sessionKey: string,
    sessionCwd: string,
    nativeSessionId: string,
    build: BoundBuild | undefined,
  ): Operation<LaunchFailure | undefined> {
    if (!attachable(agentName)) {
      return {
        class: "unsupported-capability",
        message:
          `agent "${agentName}" is not advertised as able to attach to the session its native ` +
          `process constructed, so the conversation cannot be confirmed`,
      };
    }
    const held = managed.get(sessionKey);
    const failure = yield* scoped(function* (): Operation<LaunchFailure | undefined> {
      yield* ensure(() => releaseHandle(sessionKey));
      if (held !== undefined && isLive(held)) {
        // Already attached by the operation that holds it, which confirmed it.
        return held.handle.agentSessionId === nativeSessionId
          ? undefined
          : {
              class: "identity-unavailable",
              message:
                `session "${sessionKey}" is held under a different native conversation than ` +
                `the one it was constructed as`,
            };
      }
      const resolved: Prepared = {
        kind: "details",
        sessionKey,
        agentCommand,
        details: { sessionKey, cwd: sessionCwd, state: "existing" },
        ...(held === undefined ? {} : { issued: held.session }),
      };
      try {
        yield* ensureFromPrepared(agentName, resolved, {
          ...(build === undefined ? {} : { build }),
          attachment: { resumeSessionId: nativeSessionId },
          state: "existing",
        });
      } catch (error) {
        if (error instanceof AttachmentRefused) {
          return error.failure;
        }
        return (
          nativeIdentityRefusal(error)?.failure ?? {
            class: "identity-unavailable",
            message:
              `session "${sessionKey}" names a conversation this provider could not open, so ` +
              `there is nothing here to confirm`,
          }
        );
      }
      return undefined;
    });
    if (failure !== undefined) {
      return failure;
    }
    if (holding(sessionKey)) {
      return {
        class: "detach-failed",
        message:
          `session "${sessionKey}" could not be released after its identity was confirmed, so ` +
          `it is not handed to a native process`,
      };
    }
    invocation.confirmed.add(sessionKey);
    return undefined;
  }

  /**
   * Confirm a retained launch's conversation before its native resume.
   *
   * Reached at a replay's first live phase, or for an established session
   * whose preparation did not already confirm it. A provider-named session is
   * reopened by its record under the retained assertion; an identity XMD chose
   * is attached to by name. Either is released before the native process is
   * started.
   */
  function* confirmRetained(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<LaunchFailure | undefined> {
    const sessionKey = prepared.sessionKey;
    if (invocation.confirmed.has(sessionKey)) {
      return undefined;
    }
    const build = invocation.bound.get(sessionKey)?.build;
    if (prepared.identityProvenance === "client-allocated") {
      return yield* confirmClientNative(
        invocation,
        prepared.agent,
        agentCommand,
        sessionKey,
        prepared.cwd,
        prepared.nativeSessionId,
        build,
      );
    }
    const held = managed.get(sessionKey);
    const failure = yield* scoped(function* (): Operation<LaunchFailure | undefined> {
      yield* ensure(() => releaseHandle(sessionKey));
      let entry: ManagedSession;
      if (held !== undefined && isLive(held)) {
        entry = held;
      } else {
        const resolved: Prepared = {
          kind: "details",
          sessionKey,
          agentCommand,
          details: { sessionKey, cwd: prepared.cwd, state: "existing" },
          ...(held === undefined ? {} : { issued: held.session }),
        };
        try {
          entry = yield* ensureFromPrepared(prepared.agent, resolved, {
            ...(build === undefined ? {} : { build }),
            ...(yield* retainedReach(prepared)),
            state: "existing",
          });
        } catch (error) {
          return (
            nativeIdentityRefusal(error)?.failure ??
            (error instanceof AttachmentRefused
              ? error.failure
              : {
                  class: "identity-unavailable",
                  message:
                    `session "${sessionKey}" names a conversation this provider could not ` +
                    `reopen, so there is nothing here to hand over`,
                })
          );
        }
      }
      return entry.handle.agentSessionId === prepared.nativeSessionId
        ? undefined
        : {
            class: "identity-unavailable",
            message:
              `session "${sessionKey}" reopened a different native conversation from the one ` +
              `its launch prepared, so it is not handed over`,
          };
    });
    if (failure !== undefined) {
      return failure;
    }
    if (holding(sessionKey)) {
      return {
        class: "detach-failed",
        message:
          `session "${sessionKey}" could not be released after its identity was confirmed, so ` +
          `it is not handed to a native process`,
      };
    }
    invocation.confirmed.add(sessionKey);
    return undefined;
  }

  /**
   * What the provider said this turn cost, and nothing else.
   *
   * A member the provider did not report is left absent rather than copied as
   * `undefined`, because these are merged over what earlier events reported: an
   * explicit `undefined` would overwrite a figure the provider did give with
   * the report that it gave none. Zero is a figure; saying nothing is not.
   */
  function reportedUsage(
    breakdown: AcpRuntimeUsageBreakdown | undefined,
    cost: AcpRuntimeUsageCost | undefined,
  ): MaterializationUsage {
    const usage: {
      -readonly [K in keyof MaterializationUsage]: MaterializationUsage[K];
    } = {};
    if (breakdown?.inputTokens !== undefined) {
      usage.inputTokens = breakdown.inputTokens;
    }
    if (breakdown?.outputTokens !== undefined) {
      usage.outputTokens = breakdown.outputTokens;
    }
    if (breakdown?.cachedReadTokens !== undefined) {
      usage.cachedReadTokens = breakdown.cachedReadTokens;
    }
    if (breakdown?.cachedWriteTokens !== undefined) {
      usage.cachedWriteTokens = breakdown.cachedWriteTokens;
    }
    if (breakdown?.thoughtTokens !== undefined) {
      usage.thoughtTokens = breakdown.thoughtTokens;
    }
    if (breakdown?.totalTokens !== undefined) {
      usage.totalTokens = breakdown.totalTokens;
    }
    if (cost?.amount !== undefined) {
      usage.costAmount = cost.amount;
    }
    if (cost?.currency !== undefined) {
      usage.costCurrency = cost.currency;
    }
    return usage;
  }

  /** One line per member, saying `provider did not report` where it did not. */
  function usageLines(usage: MaterializationUsage): string {
    const figure = (value: number | undefined): string =>
      value === undefined ? "provider did not report" : String(value);
    const cost =
      usage.costAmount === undefined
        ? "provider did not report"
        : `${usage.costAmount}${usage.costCurrency === undefined ? "" : ` ${usage.costCurrency}`}`;
    return [
      `  input tokens: ${figure(usage.inputTokens)}`,
      `  output tokens: ${figure(usage.outputTokens)}`,
      `  cached read tokens: ${figure(usage.cachedReadTokens)}`,
      `  cached write tokens: ${figure(usage.cachedWriteTokens)}`,
      `  thought tokens: ${figure(usage.thoughtTokens)}`,
      `  total tokens: ${figure(usage.totalTokens)}`,
      `  cost: ${cost}`,
    ].join("\n");
  }

  /**
   * Spend the one turn this launch planned, and report what it cost.
   *
   * Reached only for a preparation that planned one, which is only ever a
   * conversation this launch created through an adapter that says a fresh one is
   * not yet openable. Everything about it is fixed before it runs: the exact
   * prompt and the request id come from the retained plan, so a replay is
   * looking for this turn rather than authorizing another.
   *
   * It is not a Prompt. It publishes no event stream, reaches no authored
   * middleware, and is deliberately not registered with the permission bridge —
   * an unregistered turn's permission request is refused by the bridge's own
   * fail-closed answer, so there is no composed handler that could grant this
   * turn the tool permission its prompt already forbids. A tool call that arrives
   * anyway fails materialization, and the session is never handed over.
   *
   * It is also what settles the session's identity. The preparation held
   * occupancy and asserted nothing, so the conversation this launch hands over
   * is named here — by the backend's own acceptance of this turn, and by
   * nothing else.
   */
  function materializeSession(
    invocation: LaunchInvocation,
    resolved: Prepared,
    prepared: PreparedLaunchRecord,
    plan: MaterializationPlan,
  ): Operation<MaterializedLaunchRecord> {
    return scoped(function* (): Operation<MaterializedLaunchRecord> {
      const base: Pick<MaterializedLaunchRecord, "phase" | "promptVersion" | "requestId"> = {
        phase: "materialized",
        promptVersion: plan.promptVersion,
        requestId: plan.requestId,
      };
      const refused = (message: string): MaterializedLaunchRecord => ({
        ...base,
        usage: {},
        response: "",
        failure: { class: "materialization-failed", message },
      });

      const entry = managed.get(prepared.sessionKey);
      if (!entry || !isLive(entry)) {
        return refused(
          `session "${prepared.sessionKey}" is no longer held by this provider, so the turn ` +
            `that would make it resumable cannot be taken here`,
        );
      }
      // Occupancy, and only occupancy. The preparation asserted no identity
      // because no backend had accepted a turn here, so a handle that already
      // names a conversation is not the session this launch prepared — and
      // spending a turn in it would be spending one in someone else's.
      if (entry.handle.agentSessionId !== undefined) {
        return refused(
          `session "${prepared.sessionKey}" is held under a provider-native identity this ` +
            `launch never prepared`,
        );
      }

      // Before the turn, never after: what is about to be spent is the reader's
      // model turn, and telling them once it is gone is telling them too late.
      yield* notifyTerminal(
        `${prepared.agent}: spending one model turn in session "${prepared.sessionKey}" so ` +
          `${prepared.launcher} can open it (${plan.promptVersion}).`,
      );

      // Registered before the turn exists, and reaching it through a slot the
      // start fills. Registering afterwards puts a suspension point between a
      // live turn and the only thing that would stop it, and a cancellation
      // landing there — a reader closing the grid this launch is running in is
      // one — leaves a model turn running in their conversation that nothing
      // is waiting for and nothing cancels until this whole provider comes
      // down. There is no such gap this way round: `startTurn` answers without
      // suspending, so the slot is filled in the step that creates the turn.
      let turn: AcpRuntimeTurn | undefined;
      let settled = false;
      yield* ensure(function* () {
        if (!turn || settled) {
          return;
        }
        activeTurns.delete(turn);
        try {
          yield* until(turn.cancel());
        } catch (error) {
          cleanupErrors.push(toError(error));
        }
      });
      turn = entry.runtime.runtime.startTurn({
        handle: entry.handle,
        text: plan.prompt,
        mode: "prompt",
        requestId: plan.requestId,
      });
      activeTurns.add(turn);

      const started = Date.now();
      let response = "";
      let usage: MaterializationUsage = {};
      let acted = false;
      let outcome: Result<AcpRuntimeTurnResult>;
      try {
        for (const event of yield* each(stream(turn.events))) {
          if (event.type === "text_delta" && (event.stream ?? "output") === "output") {
            response += event.text;
          } else if (event.type === "tool_call") {
            // The prompt forbids this, so an arriving tool call means the turn
            // did something other than acknowledge. Recorded rather than acted
            // on: the turn is already running, and what this decides is that no
            // native UI opens on what it left behind.
            acted = true;
          } else if (event.type === "status") {
            usage = { ...usage, ...reportedUsage(event.breakdown, event.cost) };
          }
          yield* each.next();
        }
        outcome = Ok(yield* until(turn.result));
      } catch (error) {
        outcome = Err(toError(error));
      }
      settled = true;
      const durationMs = Date.now() - started;

      const stopped = (
        message: string,
        stopReason?: string,
        failureClass: LaunchFailureClass = "materialization-failed",
      ): MaterializedLaunchRecord => {
        const record: MaterializedLaunchRecord = {
          ...base,
          durationMs,
          usage,
          response,
          failure: { class: failureClass, message },
        };
        if (stopReason !== undefined) {
          record.stopReason = stopReason;
        }
        return record;
      };

      if (!outcome.ok) {
        return stopped(outcome.error.message);
      }
      const result = outcome.value;
      if (result.status === "cancelled") {
        return stopped("the materialization turn was cancelled", result.stopReason);
      }
      if (result.status === "failed") {
        return stopped(result.error.message);
      }
      // ACP defines end_turn as the only successful stop reason, and an adapter
      // that omits it on a normal completion means that one.
      const stopReason = result.stopReason ?? "end_turn";
      if (stopReason !== "end_turn") {
        return stopped(
          `the materialization turn ended with stop reason "${stopReason}"`,
          stopReason,
        );
      }
      if (acted) {
        return stopped(
          "the materialization turn called a tool, which its prompt forbids, so this launch " +
            "will not hand the session to a native UI",
          stopReason,
        );
      }
      // The backend's own acceptance, asked for after the turn completed. A
      // turn that failed, was cancelled, or simply ended without the adapter
      // saying so rejects here, and a turn nothing accepted materialized
      // nothing — so there is no identity, and nothing to hand over.
      const accepted: Result<AcpRuntimeMaterialization> = yield* until(
        turn.materialized.then(
          (value): Result<AcpRuntimeMaterialization> => Ok(value),
          (error: unknown): Result<AcpRuntimeMaterialization> => Err(toError(error)),
        ),
      );
      if (!accepted.ok) {
        return stopped(accepted.error.message, stopReason);
      }
      entry.preparation?.accept();
      const nativeSessionId = accepted.value.agentSessionId;
      if (nativeSessionId === undefined || nativeSessionId.length === 0) {
        // The turn itself reached the backend and was accepted; what is absent
        // is the conversation's name, which is the same thing an adapter that
        // asserts no identity leaves absent before any turn. Classed as that
        // rather than as a failed turn, because the turn did not fail.
        return stopped(
          "the backend accepted the materialization turn without naming the session it made " +
            "openable, so there is nothing a native UI could resume",
          stopReason,
          "identity-unavailable",
        );
      }
      // The provider's own name for the turn, read from the response metadata
      // this package recognizes and from nothing else. Without it there is no
      // evidence the exchange reached the backend rather than a socket.
      const named = checkpointFromResult(result);
      if (named === undefined) {
        return stopped(
          "the materialization turn completed without naming the provider turn it was",
          stopReason,
        );
      }
      if (response.length === 0) {
        return stopped(
          "the materialization turn produced no assistant response, so nothing was said in " +
            "the conversation this launch was making openable",
          stopReason,
        );
      }

      // The durable order the prompt path uses, for the same reason: ACPX's own
      // record asserted the identity as it promoted this session, the host's
      // mapping commits second, and the session is marked created last. A
      // host that refuses to retain it leaves a session nobody may prompt
      // through, so the handle is given up rather than held under a mapping
      // that does not exist.
      const identity: AcpxSessionIdentity = {
        acpxRecordId: accepted.value.acpxRecordId,
        ...(entry.handle.backendSessionId === undefined
          ? {}
          : { acpSessionId: entry.handle.backendSessionId }),
        agentSessionId: nativeSessionId,
      };
      if (sessions && resolved.kind === "details") {
        try {
          yield* sessions.recordSessionIdentity(resolved.details, identity);
        } catch (error) {
          yield* abandonHandle(entry, "session retention refused");
          if (!holding(prepared.sessionKey)) {
            detachSessionHandle(prepared.sessionKey, entry);
          }
          return stopped(toError(error).message, stopReason);
        }
      }
      entry.session.agentSessionId = nativeSessionId;
      publishSessionIdentity(entry.session, identity);
      entry.state = "existing";
      // Established: its provisional guard has nothing left to refuse.
      entry.preparation?.retire();
      // The backend's own acceptance named this conversation, which is the
      // positive assertion the handoff that follows needs.
      invocation.confirmed.add(prepared.sessionKey);

      yield* notifyTerminal(
        `${prepared.agent}: materialization turn completed in ${durationMs}ms ` +
          `(${named.provider} ${named.kind} ${named.value}).\n` +
          `${response}\n` +
          `${usageLines(usage)}`,
      );

      return { ...base, nativeSessionId, turn: named, durationMs, usage, response, stopReason };
    });
  }

  /**
   * Give up this provider's ACP handle for `sessionKey`, keeping its record.
   *
   * Never a discard: what the record holds is the conversation, and the next
   * operation — here or in another process — reattaches to it. Marking the
   * handle stale is what stops this scope reusing a connection that predates
   * whatever owned the session next.
   */
  function* releaseHandle(sessionKey: string): Operation<void> {
    const entry = managed.get(sessionKey);
    if (!entry || !isLive(entry)) {
      return;
    }
    try {
      yield* until(
        entry.runtime.runtime.close({
          handle: entry.handle,
          reason: "releasing session ownership",
        }),
      );
    } catch (error) {
      // Reported, and the entry stays live. A close that failed released
      // nothing, and marking it stale here would tell `holding()` this scope
      // holds nothing — which is what lets the caller acknowledge quiescence
      // and publish an idle record for a session ACP may still be in.
      cleanupErrors.push(toError(error));
      return;
    }
    releasedHandle(entry);
    detachSessionHandle(sessionKey, entry);
  }

  /** Release ACP ownership. Nothing is spawned until this has completed. */
  function* detachSession(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<DetachedLaunchRecord> {
    const sessionKey = prepared.sessionKey;
    // A client-native session was never created through ACP, so there is no ACP
    // ownership to release. Detach is still a phase — it is the point after
    // which a spawn may happen — and it succeeds trivially.
    if (invocation.fresh.has(sessionKey)) {
      return { phase: "detached" };
    }
    // For a session bound to a build, this detach may be the first live phase of
    // a replay. The durable accounts are checked here rather than at the spawn,
    // because retaining a detach is itself advancing the launch: a journal that
    // says the handoff began is not something to write about a session this run
    // cannot confirm. A launch that prepared live has already checked them, and
    // this reads them once per invocation.
    const bound = adapterFor(prepared.agent);
    if (bound && bindsBuild(bound)) {
      const refused = yield* reconcile(invocation, prepared, agentCommand);
      if (refused) {
        return { phase: "detached", failure: refused };
      }
    }
    // A replay that stopped before handing over reaches its conversation here
    // for the first time, so this is where what it was prepared with is put
    // back into force — before the detach that follows says the handoff began.
    const unconfigured = yield* invocation.route(() =>
      reconfigureRetained(invocation, prepared, agentCommand),
    );
    if (unconfigured) {
      return { phase: "detached", failure: unconfigured };
    }
    // Reached live means the detach phase was absent from the journal, which is
    // what tells a resumed launch that native creation may not have begun.
    invocation.detachedLive.add(sessionKey);
    const entry = managed.get(sessionKey);
    if (!entry || !isLive(entry)) {
      // Nothing of this provider's owns the session. A resumed launch reaches
      // here with no live ACP connection at all, which is the state detaching
      // exists to produce.
      return { phase: "detached" };
    }
    try {
      // Not `discardPersistentState`: the record is exactly what the native UI
      // is about to resume.
      yield* until(
        entry.runtime.runtime.close({ handle: entry.handle, reason: "native session launch" }),
      );
    } catch (error) {
      return {
        phase: "detached",
        failure: { class: "detach-failed", message: toError(error).message },
      };
    }
    releasedHandle(entry);
    detachSessionHandle(sessionKey, entry);
    return { phase: "detached" };
  }

  /**
   * Perform one launch the coordinator routed here.
   *
   * The order is the contract: the terminal is already held by the time this
   * runs, so what happens here is session ownership, then preparation, then the
   * handoff. Ownership encloses the native child and its cleanup, and is proven
   * quiescent only once that child can no longer act — a launch that released
   * earlier would be telling the next process the session is free while a UI is
   * still drawing in it.
   */
  function launch(
    request: AgentLaunchRequest,
    launchCoordinator: AgentLaunchCoordinator,
  ): Operation<void> {
    return scoped(function* (): Operation<void> {
      const agentName = request.agent;
      const callerCwd = resolve(yield* agentCwd());
      const context: SessionRouteContext = {
        agentName,
        session: sessionOf(request.session) ?? asName(request.session),
        cwd: callerCwd,
      };

      const routed = routedSession(request.session, launchCoordinator);
      const resolved = yield* withSessionRoute(context, () =>
        prepare(
          agentName,
          {
            ...routed,
            ...(asName(request.session) === undefined ? {} : { name: asName(request.session) }),
          },
          callerCwd,
        ),
      );

      // This launch's own state, reachable only through the phase callbacks
      // below. Nothing one invocation observed is visible to the next.
      const invocation: LaunchInvocation = {
        fresh: new Map(),
        bound: new Map(),
        detachedLive: new Set(),
        reconciled: new Set(),
        configured: new Set(),
        confirmed: new Set(),
        route: (op) => withSessionRoute(context, op),
      };

      try {
        yield* owning(
          agentName,
          agentCommandOf(resolved),
          resolved.sessionKey,
          "native-launch",
          function* (ownership) {
            // No provider-local queue here. A launch is only ever performed for
            // an advertised agent, so the acquisition above is already this
            // session's exclusion — inside this provider and outside it. Taking
            // the queue as well would put a prompt behind a native UI that may
            // hold the session for hours, and a prompt that queued would hold
            // the reader's terminal while offering no way to reach the owner it
            // was waiting for. It refuses instead, and the coordinator is what
            // refuses it.
            yield* launchCoordinator.perform(request, {
              prepare: () =>
                withSessionRoute(context, () =>
                  prepareLaunch(
                    invocation,
                    agentName,
                    callerCwd,
                    request.instructions,
                    resolved,
                    routed.configuration,
                  ),
                ),
              materialize: (prepared, plan) =>
                materializeSession(invocation, resolved, prepared, plan),
              detach: (prepared) => detachSession(invocation, prepared, agentCommandOf(resolved)),
              exit: (prepared) => runNativeUi(invocation, prepared, agentCommandOf(resolved)),
            });

            // Only here, and only once this provider is holding nothing. By the
            // time `perform` returns the native child has exited and been reaped,
            // so what is left to check is the ACP handle: a handoff that released
            // it quiesces, and one that could not — a detach that failed, a
            // session prepared but never handed over — leaves the session owned
            // rather than looking finished.
            if (!holding(resolved.sessionKey)) {
              ownership.quiesced();
            }
          },
        );
      } catch (error) {
        // Contention and an unrecovered session are launch outcomes, not
        // crashes: they are retained as a refusal, before any ACP ensure,
        // detach or child, so the reader is told what to do about it.
        const refusal = ownershipRefusal(error, agentName, resolved.sessionKey, callerCwd);
        if (!refusal) {
          throw error;
        }
        yield* launchCoordinator.refuse(request, refusal);
        return;
      }
    });
  }

  /**
   * What this run must ask the native process to do.
   *
   * The retained phase is the whole question, and it is answered by what the
   * journal gave back rather than by anything the provider kept. A replay that
   * retained only `prepared` proves the handoff never began — core retains
   * `detached` before it invokes this phase — so creation may still be owed. A
   * replay that retained `detached` may have had a process start under this
   * identity already, so it resumes and never falls back to creating.
   */
  function* nativeCommand(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    adapter: NativeAdapter,
    agentCommand: string,
  ): Operation<Result<{ argv: string[]; creating: boolean }>> {
    const publishedHere = invocation.fresh.get(prepared.sessionKey);
    if (publishedHere === undefined && bindsBuild(adapter)) {
      // A replay. Whichever suffix it holds, the two durable accounts are
      // checked before this run does anything a native process could act on —
      // a detached replay reaches here as its first live phase, and a
      // prepared-only one has already been checked at its own.
      const refused = yield* reconcile(invocation, prepared, agentCommand);
      if (refused) {
        return Err(new RetainedRefusal(refused));
      }
    }
    // A provider-returned session already exists. Its native command can
    // attach an instruction file while resuming the same identity.
    const creating =
      allocatesIdentity(adapter) &&
      (publishedHere ?? invocation.detachedLive.has(prepared.sessionKey));
    let argv: string[];
    if (creating) {
      argv = adapter.create(
        prepared.nativeSessionId,
        yield* privateInstructionFile(prepared.instructions),
      );
    } else if (
      !allocatesIdentity(adapter) &&
      adapter.resumeInstructions !== undefined &&
      hasPreparedInstructions(prepared.instructions)
    ) {
      argv = adapter.resumeInstructions.command(
        prepared.nativeSessionId,
        yield* privateInstructionFile(prepared.instructions),
      );
    } else {
      argv = adapter.resume(prepared.nativeSessionId);
    }
    // The exact file the current environment selected, in place of the
    // launcher name the adapter writes. The name is what durable records carry;
    // the path is what this invocation spawns, and it is live only. A custom
    // command whose backend was not selected here runs the launcher name.
    const livePath = invocation.bound.get(prepared.sessionKey)?.build.livePath;
    return Ok({
      argv: livePath === undefined ? argv : [livePath, ...argv.slice(1)],
      creating,
    });
  }

  /** Check a retained launch against its route once per invocation. */
  function* reconcile(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<LaunchFailure | undefined> {
    if (invocation.reconciled.has(prepared.sessionKey)) {
      return undefined;
    }
    const refused = yield* reconcileRetainedLaunch(invocation, prepared, agentCommand);
    if (refused) {
      return refused;
    }
    invocation.reconciled.add(prepared.sessionKey);
    return undefined;
  }

  /**
   * Check a retained launch against the route before resuming or creating.
   *
   * Two durable accounts of this session already exist — the journal's and the
   * route's — and a replay may act only if they still agree about what the
   * session is: its identity, who chose it, its instructions, its launcher and
   * its provider. Neither account repairs the other and neither is
   * republished. Historical executable observations are compared only where
   * both accounts kept one; a missing observation is not a disagreement, and
   * today's executable is never compared with either. Whether the
   * conversation continues is its live confirmation, which follows.
   */
  function* reconcileRetainedLaunch(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<LaunchFailure | undefined> {
    const stop = (message: string): LaunchFailure => ({ class: "identity-unavailable", message });
    const disagree = (): LaunchFailure =>
      stop(
        `session "${prepared.sessionKey}" is described differently by its journal and its ` +
          `construction route, and neither account repairs the other`,
      );
    // Which provider retained this preparation, before anything is compared
    // against it. A record another provider wrote describes a session this one
    // does not own, and an ACPX route that happens to agree about a UUID is not
    // evidence that it does — it is two providers naming one string.
    if (prepared.provider !== ACPX_PROVIDER) {
      return stop(
        `session "${prepared.sessionKey}" was prepared by a different provider, so this one ` +
          `cannot confirm the conversation it names`,
      );
    }
    // The live half's adapter first, because which construction this journal can
    // be checked against is the adapter's fact rather than the route's: a route
    // agreeing with a record about one string is not evidence that the same side
    // named the session both times.
    const adapter = adapterFor(prepared.agent);
    if (!adapter) {
      return stop(
        `session "${prepared.sessionKey}" names a launcher this build does not know, so the ` +
          `conversation it prepared cannot be confirmed`,
      );
    }
    let route;
    try {
      route = yield* routeStore!.read(sessionKeyOf(agentCommand, prepared.sessionKey));
    } catch (error) {
      return stop(routeMessage(error));
    }
    if (allocatesIdentity(adapter)) {
      if (!route || route.route !== "client-native") {
        return stop(
          `session "${prepared.sessionKey}" has no client-allocated construction route, so the ` +
            `conversation this launch prepared cannot be confirmed`,
        );
      }
      if (
        route.nativeSessionId !== prepared.nativeSessionId ||
        route.identityProvenance !== prepared.identityProvenance ||
        route.instructionsDigest !== prepared.instructionsDigest ||
        route.launcher !== prepared.launcher
      ) {
        return disagree();
      }
    } else {
      if (!route || route.route !== "acp-first") {
        return stop(
          `session "${prepared.sessionKey}" has no provider-named construction route, so the ` +
            `conversation this launch prepared cannot be confirmed`,
        );
      }
      if (prepared.identityProvenance !== "provider-returned") {
        return disagree();
      }
      // ACPX's own record, which is what any later ACP operation would reopen
      // this session through. A record naming another conversation, or none,
      // means the identity the native process is about to be handed is not the
      // one this provider would come back to.
      try {
        yield* retainedAssertion(prepared.sessionKey, prepared.nativeSessionId);
      } catch (error) {
        if (error instanceof AttachmentRefused) {
          return error.failure;
        }
        throw error;
      }
    }
    const routeBinding = "executableBinding" in route ? route.executableBinding : undefined;
    if (
      routeBinding !== undefined &&
      prepared.executableBinding !== undefined &&
      !sameExecutableBuild(routeBinding, prepared.executableBinding)
    ) {
      return disagree();
    }
    if (!bindsBuild(adapter)) {
      return undefined;
    }
    // The live half: the executable the current environment selects, before
    // the first effect a native process could act on.
    let build: BoundBuild;
    try {
      build = yield* selectBuild(prepared.agent, agentCommand, adapter.binding);
    } catch (error) {
      if (error instanceof AttachmentRefused) {
        return error.failure;
      }
      throw error;
    }
    invocation.bound.set(prepared.sessionKey, { build, adapter });
    return undefined;
  }

  /** Start the native UI for a prepared session and report how it ended. */
  function* runNativeUi(
    invocation: LaunchInvocation,
    prepared: PreparedLaunchRecord,
    agentCommand: string,
  ): Operation<ExitedLaunchRecord> {
    const adapter = adapterFor(prepared.agent);
    if (!adapter) {
      return {
        phase: "exited",
        failure: {
          class: "process-creation-failed",
          message: `no native launcher adapter for agent "${prepared.agent}"`,
        },
      };
    }
    // The two durable accounts first, because reattaching to configure is
    // already acting on the session: a replay that reopened a conversation, put
    // a model into force in it and only then discovered its accounts disagree
    // would have written to a session it could not confirm. This also selects
    // the executable the reattachment goes through, and it runs once per
    // invocation — a prepared-only replay checked them at its own first live
    // phase, and a launch that prepared live checked them there.
    if (invocation.fresh.get(prepared.sessionKey) === undefined && bindsBuild(adapter)) {
      let unconfirmed: LaunchFailure | undefined;
      try {
        unconfirmed = yield* reconcile(invocation, prepared, agentCommand);
      } catch {
        // Everything this check reaches for is private: a route store on a real
        // filesystem, an executable this run selects, an adapter's own code.
        // A settled refusal comes back as one and keeps its class; anything
        // raised says nothing that may be repeated.
        return { phase: "exited", failure: privateFailure() };
      }
      if (unconfirmed) {
        return { phase: "exited", failure: unconfirmed };
      }
    }
    // A launch whose detach was already retained reaches its conversation for
    // the first time here. It is configured and relinquished again before the
    // UI opens, and nothing durable is appended for that: the detach this
    // replay is standing on is the one that happened.
    const unconfigured = yield* invocation.route(() =>
      reconfigureRetained(invocation, prepared, agentCommand),
    );
    if (unconfigured) {
      return { phase: "exited", failure: unconfigured };
    }
    let resolved: Result<{ argv: string[]; creating: boolean }>;
    try {
      resolved = yield* nativeCommand(invocation, prepared, adapter, agentCommand);
    } catch {
      // Anything raised here came from private setup — an adapter's own code, a
      // temporary directory, a write. Whatever shape it has, it says nothing
      // that may be repeated.
      return { phase: "exited", failure: privateFailure() };
    }
    if (!resolved.ok) {
      // Only a refusal this provider already settled says anything; a failure
      // of any other kind came from that same private path.
      const failure =
        resolved.error instanceof RetainedRefusal ? resolved.error.failure : privateFailure();
      return { phase: "exited", failure };
    }
    const { argv: command, creating } = resolved.value;
    // A resume is handed only a conversation the provider has just confirmed
    // by its exact identity, with ACP released and joined. A creation has no
    // conversation to confirm yet; it is confirmed once the native process
    // that made it has exited.
    if (!creating) {
      let unconfirmed: LaunchFailure | undefined;
      try {
        unconfirmed = yield* invocation.route(() =>
          confirmRetained(invocation, prepared, agentCommand),
        );
      } catch {
        return { phase: "exited", failure: privateFailure() };
      }
      if (unconfirmed) {
        return { phase: "exited", failure: unconfirmed };
      }
    }
    if (holding(prepared.sessionKey)) {
      return {
        phase: "exited",
        failure: {
          class: "detach-failed",
          message:
            `session "${prepared.sessionKey}" is still held through ACP, so it is not handed ` +
            `to a native process`,
        },
      };
    }
    let exited: ExitedLaunchRecord;
    try {
      const outcome = yield* nativeLaunch({ command, cwd: prepared.cwd });
      exited = { phase: "exited" };
      if (outcome.exitCode !== undefined) {
        exited.exitCode = outcome.exitCode;
      }
      if (outcome.signal !== undefined) {
        exited.signal = outcome.signal;
      }
    } catch {
      // Normalized: everything this boundary knows — the argv, the private
      // file's path, the host's own message about a file nobody else can see —
      // is what a durable record must not carry.
      return { phase: "exited", failure: privateFailure() };
    }
    if (creating) {
      // The native child has exited and been reaped. Its exit status says how
      // the process ended, never which conversation it made, so the allocated
      // identity is loaded over ACP and must be asserted before this launch
      // reports success. A refusal fails this launch; nothing is created again.
      let unconfirmed: LaunchFailure | undefined;
      try {
        unconfirmed = yield* invocation.route(() =>
          confirmClientNative(
            invocation,
            prepared.agent,
            agentCommand,
            prepared.sessionKey,
            prepared.cwd,
            prepared.nativeSessionId,
            invocation.bound.get(prepared.sessionKey)?.build,
          ),
        );
      } catch {
        unconfirmed = privateFailure();
      }
      if (unconfirmed) {
        exited.failure = unconfirmed;
      }
    }
    return exited;
  }

  /** The retained refusal an ownership failure becomes, if it is one. */
  function ownershipRefusal(
    error: unknown,
    agentName: string,
    sessionKey: string,
    sessionCwd: string,
  ): PreparedLaunchRecord | undefined {
    // No configuration appears on a refusal: this launch never reached the
    // session, so it ran under nothing, and a record naming settings would be
    // describing a conversation that was never put under them.
    const known = {
      agent: agentName,
      sessionKey,
      cwd: sessionCwd,
      launcher: adapterFor(agentName)?.launcher ?? "",
    };
    if (error instanceof AgentSessionBusy) {
      return refusal("session-busy", error.message, known);
    }
    if (error instanceof HostAssemblyIncomplete) {
      return refusal("unsupported-capability", error.message, known);
    }
    if (error instanceof AgentSessionRecoveryRequired) {
      return refusal(
        coordinator ? "session-recovery-required" : "unsupported-capability",
        error.message,
        known,
      );
    }
    return undefined;
  }

  /**
   * Whether `value` is a conversation somebody already resolved.
   *
   * By its public data, because that is the one thing every copy of core agrees
   * about: a `Session` carries a `sessionKey` and a `cwd`, and a session
   * request carries neither. Asked first, so a session is never mistaken for a
   * request candidate.
   */
  function isResolvedSession(value: object | null): value is Session {
    if (value === null) {
      return false;
    }
    return (
      typeof Reflect.get(value, "sessionKey") === "string" &&
      typeof Reflect.get(value, "cwd") === "string"
    );
  }

  /**
   * Whether `value` has the public shape of a routed session request.
   *
   * Classification, and only that. It says this is the kind of value a
   * request is — a descriptive name that is a string when it is there, and a
   * `with()` to derive a sibling — never that it is a live one, and never whose
   * it is. That question belongs to the coordinator delivered to this factory,
   * which is asked next and whose refusal is the answer.
   *
   * Deliberately not asked of this package's own copy of core. A request is
   * authentic to the installation that issued it, and a provider that tested
   * the value against its own copy would call a genuine request from another
   * loaded copy an ordinary session and run the conversation unconfigured —
   * which is the one answer that must never be reached by guessing.
   */
  function isSessionRequestShaped(value: object | null): value is AgentSessionRequest {
    if (value === null) {
      return false;
    }
    const name = Reflect.get(value, "name");
    return (
      (name === undefined || typeof name === "string") &&
      typeof Reflect.get(value, "with") === "function"
    );
  }

  /**
   * Resolve one session, reading a routed request's engine identity through
   * the coordinator when there is one.
   *
   * The name and the identity arrive by different routes on purpose: a handler
   * on the public chain may change the name it routes, and the identity it
   * cannot see is the one this run retains a session under.
   */
  function* resolveSession(
    option: string | Session | AgentSessionRequest | undefined,
    launchCoordinator: AgentLaunchCoordinator | undefined,
    selectedAgent?: string,
  ): Operation<Session> {
    let named: string | Session | undefined;
    let sessionIdentity: string | undefined;
    let setup: AgentSessionSetup | undefined;
    if (typeof option === "object" && !isResolvedSession(option)) {
      if (!isSessionRequestShaped(option)) {
        // Neither a conversation nor the shape of a request. Running it as an
        // unconfigured route would resolve some other conversation and say
        // nothing about it, so it refuses instead.
        throw new Error(
          "this is neither an agent session nor a session request, so it names no " +
            "conversation this provider could resolve",
        );
      }
      if (launchCoordinator === undefined) {
        throw new Error(
          "a session request reached this provider without the coordinator that reads it",
        );
      }
      // Descriptive only: the name is a public member a handler may change, and
      // nothing here depends on it being there.
      named = option.name;
      // One acceptance of this exact request, handed over unchanged, and the
      // handle that settles it. What the element asked of the conversation
      // travels inside it, where no handler could read or replace it on the way
      // here — and whether this installation issued it is the coordinator's to
      // say. Its refusal is the answer: not caught, with no raw-session path
      // behind it.
      setup = launchCoordinator.sessionSetup(option);
      sessionIdentity = setup.sessionIdentity;
    } else {
      named = option;
    }
    const routed = routedSession(typeof named === "object" ? named : undefined, launchCoordinator);

    // An ordinary resolution asks the public chain with no name, so whatever
    // selection is in force for the surrounding element answers. A retained
    // conversation supplies its own, already resolved through this same
    // provider: it has no element to inherit a selection from, and asking the
    // chain would let a handler answer with a different agent than the one its
    // prompt is sent under.
    const agentName = selectedAgent ?? (yield* Agent.operations.agent());
    const callerCwd = resolve(yield* agentCwd());
    const context: SessionRouteContext = { agentName, session: named, cwd: callerCwd };
    const prepared = yield* withSessionRoute(context, () =>
      prepare(
        agentName,
        { ...routed, ...(typeof named === "string" ? { name: named } : {}) },
        callerCwd,
        sessionIdentity,
        setup,
      ),
    );
    const state = yield* sessionCreationState(agentName, prepared);
    if (setup !== undefined) {
      // The command is resolved and the construction inputs are settled, and
      // nothing has been reattached or created yet — which is the only place
      // this can be asked. A conversation that cannot read what this provider
      // is about to build under refuses here, before `constructRoute` can
      // publish anything and before the ensure below could resume a native
      // session. After `finish` would be after the reattachment.
      const authorized = yield* setup.activate(
        ACPX_PROVIDER,
        agentCommandOf(prepared),
        statedConfiguration(),
      );
      if (!authorized.ok) {
        throw authorized.error;
      }
    }
    if (prepared.kind === "details" && state === "new") {
      // A new <Session> names a session; it does not create one. It has
      // validated the agent and where the session will live, and that is all it
      // may do — the first consuming operation chooses how the session is
      // constructed, and choosing here would take that choice away from a
      // <Session.Launch> nested inside this very element.
      requireAssembly(agentName, prepared.sessionKey);
      const pending = issuePendingSession(prepared);
      if (typeof named === "string") {
        sessionNames.set(pending, named);
      }
      // Nothing has been constructed, so there is nothing to put under
      // anything: the setup settles as new and stays inert until its
      // first consumer builds the conversation and applies the settings.
      return setup === undefined ? pending : yield* setup.finish(pending, { kind: "new" });
    }
    return yield* owning(
      agentName,
      ownerCommandOf(prepared),
      prepared.sessionKey,
      "session",
      function* (ownership) {
        // Creating a session is not owning one, and reconfiguring one can
        // fail or be cancelled — so both halves of giving it back are
        // registered before anything is acquired. They unwind innermost first,
        // which is the order they have to happen in: the handle is released,
        // and only then does this scope say it holds nothing.
        yield* ensure(() => {
          if (!holding(prepared.sessionKey)) {
            ownership.quiesced();
          }
        });
        // An existing session, reattached eagerly: its route and its durable
        // identity both exist, so validating them here is what makes a
        // mismatched or missing history refusable before any turn. A failed
        // ensure leaves the route standing — it may have created provider state
        // before the caller saw the failure, and preserving the route is what
        // stops that uncertainty from later being reclassified as
        // client-native.
        return yield* turns.withSlot(prepared.sessionKey, () =>
          withSessionRoute(context, () =>
            scoped(function* (): Operation<Session> {
              const current = yield* requeried(prepared, prepared.kind === "details");
              const construction = yield* constructRoute(agentName, current);
              const resumeSessionId = construction?.resumeSessionId;
              // Before the ensure that creates it, so nothing this scope takes
              // outlives the scope — a handle held past this operation is a
              // second owner of a session a native UI may take.
              yield* ensure(() => releaseHandle(current.sessionKey));
              const stage = selectedAgent === undefined ? "session-ensure" : "held-session-ensure";
              const entry = yield* ensureFromPrepared(agentName, current, {
                ...(construction === undefined ? {} : { build: construction.build }),
                ...(resumeSessionId === undefined ? {} : { attachment: { resumeSessionId } }),
                state: yield* sessionCreationState(agentName, current),
                resumeFailureStage: stage,
              });
              // An existing session is reattached here: its route and its
              // identity already exist, so this is a conversation that can be
              // configured in place, and one that cannot refuses before
              // anything prompts it. Settling the setup says how, and core
              // applies it before the element's resolution returns.
              if (typeof named === "string") {
                sessionNames.set(entry.session, named);
              }
              if (setup === undefined) {
                return entry.session;
              }
              try {
                return yield* setup.finish(entry.session, {
                  kind: "existing",
                  configure: configuringSession(agentName, entry),
                });
              } catch (error) {
                // A settings write can reopen a cold transport. Configuration has
                // already verified restoration or raised its own rollback failure.
                throw sessionResumeFailure(error, current.sessionKey, { stage });
              }
            }),
          ),
        );
      },
    );
  }

  yield* ensure(function* () {
    for (const turn of [...activeTurns]) {
      activeTurns.delete(turn);
      try {
        yield* until(turn.cancel());
      } catch (error) {
        cleanupErrors.push(toError(error));
      }
    }
    // Everything this provider still owns, whether or not it ever became a
    // usable session. A handle a native UI took over has already left this set;
    // one whose validation failed has not.
    const closedHandles = new Set<string>();
    for (const entry of [...owned]) {
      const handleKey = entry.handle.acpxRecordId ?? entry.handle.sessionKey;
      if (closedHandles.has(handleKey)) {
        // One ACP record, one close. The duplicate is released rather than
        // closed again, so its partition's count still comes down.
        releasedHandle(entry);
        continue;
      }
      closedHandles.add(handleKey);
      try {
        // Through the runtime that made it, so a bound partition's own children
        // are the ones told to stop.
        yield* until(
          entry.runtime.runtime.close({ handle: entry.handle, reason: "scope teardown" }),
        );
      } catch (error) {
        // Attempted, failed, and reported. The next handle is still attempted,
        // and this one keeps its partition: a close that did not settle is not
        // a partition that did.
        cleanupErrors.push(toError(error));
        continue;
      }
      releasedHandle(entry);
    }
    if (cleanupErrors.length === 1) {
      throw cleanupErrors[0];
    }
    if (cleanupErrors.length > 1) {
      throw new AggregateError(cleanupErrors, "agent provider teardown failed");
    }
  });

  return {
    *agent(name) {
      return yield* resolveAgent(name);
    },
    *session(option) {
      return yield* resolveSession(option, undefined);
    },
    *openSession(option, launchCoordinator) {
      return yield* resolveSession(option, launchCoordinator);
    },
    *conversationSession(request, agentName, launchCoordinator) {
      // The one thing this refuses that `openSession` does not. A name would
      // resolve some other conversation and say nothing about it — and, because
      // only the genuine request reaches the setup the coordinator delivers, it
      // would also skip what that setup says about the conversation's history.
      // So a value that is not a request this build issued is refused here
      // rather than quietly routed as a name.
      if (
        typeof request !== "object" ||
        request === null ||
        isResolvedSession(request) ||
        !isSessionRequestShaped(request)
      ) {
        throw new Error(
          "a retained conversation resolves the session request it opened, and this is not one — " +
            "a name, a session or a look-alike names no conversation this provider could " +
            "continue",
        );
      }
      return yield* resolveSession(request, launchCoordinator, agentName);
    },
    conversationPrompt(content, options, launchCoordinator) {
      return promptStream(content, options, launchCoordinator, options.agent);
    },
    options: inspectAgentOptions,
    promptStream,
    launch,
  };
}

function nativeIdentityRefusal(error: unknown): AttachmentRefused | undefined {
  if (
    error instanceof Error &&
    Reflect.get(error, "detailCode") === "NATIVE_SESSION_IDENTITY_UNAVAILABLE"
  ) {
    return new AttachmentRefused({ class: "identity-unavailable", message: error.message });
  }
}

function sessionResumeFailure(
  error: unknown,
  sessionKey: string,
  source?: PromptDiagnosticSource,
): unknown {
  const refusal = nativeIdentityRefusal(error);
  if (refusal) {
    return refusal;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    Reflect.get(error, "detailCode") === "SESSION_RESUME_REQUIRED"
  ) {
    const failure = new SessionResumeRequiredError(
      sessionKey,
      source?.stage === "held-session-ensure" ? "held" : "ordinary",
    );
    if (source === undefined) {
      return failure;
    }
    const code = Reflect.get(error, "outputCode");
    const origin = Reflect.get(error, "origin");
    const retryable = Reflect.get(error, "retryable");
    return withPromptDiagnostic(
      failure,
      {
        message: failure.message,
        code: typeof code === "string" && code.trim().length > 0 ? code : "RUNTIME",
        detailCode: "SESSION_RESUME_REQUIRED",
        origin: origin === "cli" || origin === "queue" || origin === "acp" ? origin : "runtime",
        ...(typeof retryable === "boolean" ? { retryable } : {}),
        acp: resumeProtocolFacts(error),
      },
      source,
    );
  }
  return error;
}

function resumeProtocolFacts(error: unknown, depth = 0): AcpRuntimeTurnResultError["acp"] {
  if (depth > 5 || typeof error !== "object" || error === null || Array.isArray(error)) {
    return undefined;
  }
  const code = Reflect.get(error, "code");
  const message = Reflect.get(error, "message");
  if (
    typeof code === "number" &&
    Number.isFinite(code) &&
    typeof message === "string" &&
    message.length > 0
  ) {
    // The runtime turn result's own selection, so both producers retain the
    // same facts: a nonblank string reason and string details, nothing else.
    const data = Reflect.get(error, "data");
    const record = typeof data === "object" && data !== null && !Array.isArray(data);
    const reason = record ? Reflect.get(data, "message") : undefined;
    const details = record ? Reflect.get(data, "details") : undefined;
    const selected = {
      ...(typeof reason === "string" && reason.trim() !== "" ? { message: reason } : {}),
      ...(typeof details === "string" ? { details } : {}),
    };
    return { code, message, ...(Object.keys(selected).length > 0 ? { data: selected } : {}) };
  }
  for (const key of ["acp", "error", "cause"]) {
    const facts = resumeProtocolFacts(Reflect.get(error, key), depth + 1);
    if (facts !== undefined) {
      return facts;
    }
  }
  return undefined;
}

export class SessionResumeRequiredError extends Error {
  constructor(sessionKey: string, caller: "held" | "ordinary" = "ordinary") {
    super(
      caller === "held"
        ? `Conversation "${sessionKey}" could not be resumed.`
        : `Session "${sessionKey}" could not be resumed. Retry this operation with the same <Session> if its caller permits; a different <Session> starts a new conversation.`,
    );
    this.name = "SessionResumeRequiredError";
  }
}
