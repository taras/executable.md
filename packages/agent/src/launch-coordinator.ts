/**
 * Coordination that runs and retains one launch's phases
 * (architecture.md §Authoritative behavior).
 *
 * This is what public middleware never gets. It is delivered, never published:
 * core hands one of these to a provider factory as it installs it, and the
 * factory closes over it. There is no reader, no context holding one, and no
 * member of a request that carries one — a coordinator reachable by name would
 * be one every same-name context and every loaded copy could reach.
 *
 * What it owns is everything that decides whether a launch happened: which
 * request is live, whether this provider is the one installed for it, the order
 * of `prepared -> materialized -> detached -> exited`, whether each returned
 * record describes the request that was routed, and the result the document
 * settles on. A provider supplies the work; it never supplies the verdict.
 */

import type { Operation } from "effection";
import { sessionOf } from "./session-use.ts";
import type { AgentPromptEvent, Session, SessionLaunchResult } from "./agent-api.ts";
import { createSessionSetupOwner } from "./session-setup.ts";
import type { AgentSessionSetup, SessionSetupOwner } from "./session-setup.ts";
import type { ReadSessionUse } from "./session-use.ts";
import { associateCheckpoint } from "./checkpoint.ts";
import { currentPromptRecoveryReporter, currentPromptUsageReporter } from "./journal.ts";
import type { PromptRecoveryReporter } from "./recovery.ts";
import type { PromptUsageReporter } from "./usage.ts";
import { AgentLaunchProtocolError } from "./launch-request.ts";
import type { AgentLaunchRequest, IssuedLaunch } from "./launch-request.ts";
import { consumeSessionRequest } from "./session-request.ts";
import type { AgentSessionRequest } from "./session-request.ts";
import type {
  DetachedLaunchRecord,
  ExitedLaunchRecord,
  MaterializationPlan,
  MaterializedLaunchRecord,
  PreparedLaunchRecord,
} from "./launch.ts";

/**
 * The live work one provider offers for a launch.
 *
 * Each runs at most once, and only when its phase is absent from the journal.
 * A replay of a completed phase never reaches these at all.
 *
 * `materialize` is offered only by a provider whose freshly created session is
 * not yet openable, and is reached only for a preparation that planned the turn.
 * A preparation carrying a plan the provider cannot perform is a protocol
 * violation rather than a launch that quietly skips what it planned to spend.
 *
 * `detach` and `exit` receive the preparation carrying the identity the launch
 * is handing over, which for a launch that owed a turn is the one that turn
 * asserted rather than the empty one the preparation was retained with.
 */
export interface AgentLaunchPhases {
  prepare(): Operation<PreparedLaunchRecord>;
  materialize?(
    prepared: PreparedLaunchRecord,
    plan: MaterializationPlan,
  ): Operation<MaterializedLaunchRecord>;
  detach(prepared: PreparedLaunchRecord): Operation<DetachedLaunchRecord>;
  exit(prepared: PreparedLaunchRecord): Operation<ExitedLaunchRecord>;
}

export interface AgentLaunchCoordinator {
  /**
   * Perform the launch `request` names, using `phases` for the work.
   *
   * Validates the request and this provider's installation before any phase
   * runs, so a copied, superseded, foreign or already-performed request costs
   * nothing.
   */
  perform(request: AgentLaunchRequest, phases: AgentLaunchPhases): Operation<void>;
  /**
   * Retain a refusal for `request` and stop.
   *
   * The only record this can author is a prepared failure. A provider that
   * cannot start — no capability, a busy session, a session whose last owner
   * never proved it stopped — says so here, and nothing later is retained.
   */
  refuse(request: AgentLaunchRequest, preparation: PreparedLaunchRecord): Operation<void>;
  /**
   * The engine identity a routed session request carries.
   *
   * Delivered rather than published, for the same reason `perform` is: the
   * authored name travels the public chain where a handler may change it, and
   * this does not travel there at all. A provider asks the coordinator it was
   * installed with; a handler holding the same request reads only the name.
   *
   * It retains nothing, but it is not repeatable: a request is bound to the
   * element that opened it and is read once, so a value kept from an earlier
   * `<Session>` or already read refuses here.
   */
  /**
   * Accept the exact live final request, once, and answer with its handle.
   *
   * The handle is where the engine identity is read and where the conversation
   * the provider resolves is settled. It reaches the installed provider and
   * nothing else, because this coordinator does.
   */
  sessionSetup(request: AgentSessionRequest): AgentSessionSetup;
  /**
   * Say which provider turn a successful Prompt completion was.
   *
   * Delivered rather than published, for the same reason `perform` is. A
   * checkpoint is the identity a later run would continue that exact
   * conversation from, so a way to write one that travelled the public chain
   * would be a way for any handler to name a turn it did not have.
   *
   * The terminal event is the whole address: this associates a checkpoint with
   * that exact completion and with nothing else, so two turns in flight stay
   * two turns and there is no "the latest completion" to reach for. It retains
   * nothing by itself — what a host does with the association is decided where
   * the Prompt publishes.
   */
  checkpoint(terminal: AgentPromptEvent, token: unknown): void;
  /**
   * The exact session a routed value names, and what it says that conversation
   * runs under.
   *
   * Delivered rather than published, for the same reason `perform` is: a
   * configuration read off the value itself would be one every handler could
   * rewrite, and the operation would proceed under settings the document never
   * authored. A name answers with nothing; an ordinary session answers with
   * itself and no configuration; a use this installation issued answers with
   * the value the provider issued and what it runs under; and a value that
   * presents itself as a configured use and is not one refuses.
   */
  sessionUse(routed: string | Session | undefined): ReadSessionUse | undefined;
  /**
   * Bind usage reporting to the current subscription's live audit, when available.
   *
   * Capture before native turn work and keep the receiver through that turn's
   * joined cleanup. Reporting records observation only; it appends no journal
   * event and establishes no canonical identity, checkpoint or successful outcome.
   * An absent method or receiver leaves usage unavailable without refusing work.
   */
  promptUsage?(): Operation<PromptUsageReporter | undefined>;
  /**
   * Capture this subscription's optional recovery audit receiver before provider
   * work. Reporting appends nothing and grants no authority. Absence does not
   * refuse work; the canonical Prompt alone retains the observation on settlement.
   */
  promptRecovery?(): Operation<PromptRecoveryReporter | undefined>;
  /**
   * Say how a session this provider just issued is configured.
   *
   * Delivered, not published: this coordinator reaches the provider through the
   * continuation its factory captured, so the only thing that can register a
   * session is the provider that issued it. Core uses the registration to
   * refuse issuing a configured use around a session no provider registered,
   * and to configure an existing one in place.
   */
}

/** How one launch retains its phases, supplied by the invocation that issued it. */
export interface LaunchRetention {
  prepared(live: () => Operation<PreparedLaunchRecord>): Operation<PreparedLaunchRecord>;
  materialized(
    prepared: PreparedLaunchRecord,
    plan: MaterializationPlan,
    live: () => Operation<MaterializedLaunchRecord>,
  ): Operation<MaterializedLaunchRecord>;
  detached(live: () => Operation<DetachedLaunchRecord>): Operation<DetachedLaunchRecord>;
  exited(live: () => Operation<ExitedLaunchRecord>): Operation<ExitedLaunchRecord>;
}

/** One launch, from the coordinator's side. */
export interface LiveLaunch {
  issued: IssuedLaunch;
  retention: LaunchRetention;
  /** What the retained records settled to, once every phase is accepted. */
  settled?: SessionLaunchResult;
  /** The retained preparation, so a refusal is reportable to the caller. */
  preparation?: PreparedLaunchRecord;
  /** The retained materialization, for a launch that owed a turn. */
  materialization?: MaterializedLaunchRecord;
  /** The retained detach, so a handoff that stopped there says why. */
  detachment?: DetachedLaunchRecord;
  /** The retained exit, so how the native UI ended is the caller's answer. */
  exit?: ExitedLaunchRecord;
}

/**
 * Why a retained preparation cannot be the one that was asked for.
 *
 * The provider asserts the session facts, but the request is the document's.
 * A record that changed what was asked would make the journal describe a launch
 * nobody authored.
 */
function crossCheck(request: AgentLaunchRequest, record: PreparedLaunchRecord): string | undefined {
  if (record.instructions !== request.instructions) {
    return "instructions";
  }
  if (record.agent !== request.agent) {
    return "agent";
  }
  if (record.cwd !== request.cwd) {
    return "cwd";
  }
  if (record.permissionMode !== request.permissionMode) {
    return "permission mode";
  }
  if (record.additionalDirectories.length !== request.additionalDirectories.length) {
    return "additional directories";
  }
  for (const [index, directory] of record.additionalDirectories.entries()) {
    if (directory !== request.additionalDirectories[index]) {
      return "additional directories";
    }
  }
  const named = sessionOf(request.session);
  const requested = named === undefined ? request.session : named.sessionKey;
  if (requested !== undefined && record.sessionKey !== requested && record.sessionKey.length > 0) {
    // A provider resolves a logical name to its own key, so only an explicit
    // `Session` value pins the key exactly.
    if (named !== undefined) {
      return "session";
    }
  }
  return undefined;
}

/**
 * The one coordinator a document installation hands its providers.
 *
 * It resolves which launch a routed request belongs to rather than being told,
 * because being told is what a forged request would do.
 */
export function createLaunchCoordinator(
  generation: object,
  live: () => readonly LiveLaunch[],
  owner: SessionSetupOwner = createSessionSetupOwner(),
): AgentLaunchCoordinator {
  function locate(request: AgentLaunchRequest): LiveLaunch {
    const found = live().find((candidate) => candidate.issued.owns(request));
    if (!found) {
      throw new AgentLaunchProtocolError(
        "this is not a live launch request — a rebuilt or foreign value authorizes no launch",
      );
    }
    return found;
  }

  return {
    // Resolved from the request itself, exactly as a launch is: what the
    // request carries lives inside the value core issued, and a rebuilt or
    // foreign look-alike reaches none of it. The handle that comes back is the
    // provider's alone, because this coordinator is.
    sessionSetup(request) {
      return owner.setup(request);
    },
    // Nothing to locate: the completion names itself. Every refusal — a turn
    // that did not complete, a token that is not one, a second association —
    // belongs to the carrier, which is where the association actually lives.
    checkpoint(terminal, token) {
      associateCheckpoint(terminal, token);
    },
    // Through the owner, because the owner is what issued the use: a document
    // with two providers has two authorities, and a conversation one of them
    // configured is one only it can describe.
    sessionUse(routed) {
      return owner.read(routed);
    },
    // Read from the subscription being started, never from the coordinator:
    // one installation serves many turns, and each turn's receiver is its own.
    promptUsage: currentPromptUsageReporter,
    promptRecovery: currentPromptRecoveryReporter,
    *perform(request, phases) {
      const launch = locate(request);
      launch.issued.admit(request, generation);

      const prepared = yield* launch.retention.prepared(() => phases.prepare());
      launch.preparation = prepared;
      if (prepared.failure) {
        // A refusal the provider retained through its own preparation. It stops
        // here exactly as `refuse()` would; nothing later is authored.
        return;
      }
      const mismatch = crossCheck(request, prepared);
      if (mismatch !== undefined) {
        throw new AgentLaunchProtocolError(
          `the provider prepared a session whose ${mismatch} is not what this launch asked for`,
        );
      }
      // What the conversation was put under, compared against what this
      // installation says the routed session runs under. A record naming other
      // settings is describing a conversation nobody authored — and one naming
      // settings for a launch that asked for none is describing another launch.
      const asked = owner.read(request.session)?.configuration;
      if (
        (prepared.configuration?.model ?? undefined) !== (asked?.model ?? undefined) ||
        (prepared.configuration?.effort ?? undefined) !== (asked?.effort ?? undefined)
      ) {
        throw new AgentLaunchProtocolError(
          "the provider prepared a session whose configuration is not what this launch asked for",
        );
      }
      const plan = prepared.materialization;
      // A launch that owes a turn has nothing to name yet, and one that owes
      // none has everything to name. Either preparation asserting the other's
      // identity would mean the phase order stopped describing this launch.
      if (plan === undefined && prepared.nativeSessionId.length === 0) {
        throw new AgentLaunchProtocolError(
          "the provider prepared a session but asserted no provider-native identity",
        );
      }
      if (plan !== undefined && prepared.nativeSessionId.length > 0) {
        throw new AgentLaunchProtocolError(
          "the provider prepared a provider-native identity for a session no backend has " +
            "accepted a turn in yet",
        );
      }

      // What the handoff is given: the preparation, carrying whichever identity
      // this launch is entitled to assert by the time it reaches one.
      let handed = prepared;
      if (plan) {
        const materialize = phases.materialize;
        if (!materialize) {
          throw new AgentLaunchProtocolError(
            "this launch planned a materialization turn and its provider offers no way to spend one",
          );
        }
        const materialized = yield* launch.retention.materialized(prepared, plan, () =>
          materialize(prepared, plan),
        );
        launch.materialization = materialized;
        if (
          materialized.promptVersion !== plan.promptVersion ||
          materialized.requestId !== plan.requestId
        ) {
          throw new AgentLaunchProtocolError(
            "the provider retained a materialization turn other than the one this launch planned",
          );
        }
        if (materialized.failure) {
          return;
        }
        const asserted = materialized.nativeSessionId;
        if (asserted === undefined || asserted.length === 0) {
          throw new AgentLaunchProtocolError(
            "the materialization turn completed without asserting the provider-native identity " +
              "it made openable",
          );
        }
        handed = { ...prepared, nativeSessionId: asserted };
      }

      const detached = yield* launch.retention.detached(() => phases.detach(handed));
      launch.detachment = detached;
      if (detached.failure) {
        return;
      }

      const exited = yield* launch.retention.exited(() => phases.exit(handed));
      launch.exit = exited;
      if (exited.failure) {
        return;
      }
      // The handoff itself completed; how the native UI then ended is a
      // separate fact, and one that is retained rather than settled. A launch
      // whose UI died is not a launch to run again.
      if (exited.signal !== undefined || exited.exitCode !== 0) {
        return;
      }

      launch.settled = {
        agent: handed.agent,
        session: { sessionKey: handed.sessionKey, cwd: handed.cwd },
        nativeSessionId: handed.nativeSessionId,
        launcher: handed.launcher,
      };
    },

    *refuse(request, preparation) {
      const launch = locate(request);
      launch.issued.admit(request, generation);
      if (!preparation.failure) {
        throw new AgentLaunchProtocolError(
          "a refusal must carry the failure that stopped the launch",
        );
      }
      launch.preparation = yield* launch.retention.prepared(
        // deno-lint-ignore require-yield
        function* () {
          return preparation;
        },
      );
    },
  };
}
