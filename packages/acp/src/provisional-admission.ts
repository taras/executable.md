/**
 * Process admission for provisional sessions, one gate per ACP runtime
 * (specs/acp-client-spec.md §Creation).
 *
 * A strong-declared first turn creates a pending ACPX record whose owner holds
 * the native identity privately. If that owner is lost, the released runtime
 * would reconnect underneath the same handle: start a cold process, load or
 * replace the ACP session, and promote a record that asserts nothing. This gate
 * is installed through the runtime's released `processLifecycle` and
 * `onAcpMessage` options, so the refusal happens at the runtime's own admission
 * boundary before any process, `initialize`, load, settings write or prompt.
 *
 * A preparation admits every launch while its ensure is starting, including the
 * command probes that share the session's launch scope. Once the ensure has
 * answered it is sealed: every later launch for that session on this runtime is
 * a cold start beneath a provisional handle, and is refused. The first refusal
 * is recorded with the provider call it interrupted, which is the positive
 * classification provider recovery depends on. An outbound `session/prompt` is
 * recorded synchronously, before the runtime writes it, and permanently forbids
 * recovery for that preparation.
 */

import type { AcpProcessLifecycle } from "./acpx-runtime.ts";

/** The provider call a preparation is running, so a refusal names what it interrupted. */
export type PreparationCall = "ensure" | "configure" | "restore" | "turn" | "settle";

/**
 * One provisional preparation, as its runtime's gate sees it.
 *
 * Owned by the operation that created it and readable after the gate retires
 * it, so a failed attempt can still be classified once its cleanup has joined.
 */
export interface Preparation {
  readonly sessionKey: string;
  /** `starting` until the ensure answers, `sealed` after, `retired` once nothing may need refusing. */
  readonly phase: "starting" | "sealed" | "retired";
  /** The ACP loading target the ensure answered with. */
  readonly acpSessionId: string | undefined;
  /** An outbound prompt was handed to the transport, or could not be told apart from one. */
  readonly handedOff: boolean;
  /** The backend accepted a turn in this preparation. */
  readonly accepted: boolean;
  /** The provider call the first sealed refusal interrupted. */
  readonly refusedDuring: PreparationCall | undefined;
  /** What the provider is doing now. A refusal records whichever call was running. */
  call: PreparationCall;
  seal(acpSessionId: string | undefined): void;
  accept(): void;
  /** Stop guarding. Only this preparation's own registration is removed. */
  retire(): void;
}

/** The refusal a sealed preparation answers a cold launch with. */
export class ProvisionalOwnerLost extends Error {
  override name = "ProvisionalOwnerLost";
  constructor(readonly sessionKey: string) {
    super(
      `session "${sessionKey}" lost the agent process that prepared it before its first ` +
        `turn was sent, and its provisional conversation cannot be reopened`,
    );
  }
}

/** One runtime's admission state: hooks for its options, and registration for its sessions. */
export interface AdmissionGate {
  /** Installed as the runtime's `processLifecycle`. */
  readonly lifecycle: AcpProcessLifecycle;
  /** Installed as the runtime's `onAcpMessage`. Synchronous by contract. */
  observe(direction: string, message: unknown): void;
  /**
   * Register a preparation for `sessionKey` before its ensure begins.
   *
   * A key still guarded by an earlier preparation keeps that guard: the new
   * preparation starts sealed, so its ensure is refused rather than starting a
   * process beside an owner whose cleanup never settled.
   */
  admit(sessionKey: string): Preparation;
}

/**
 * Whether a failed preparation lost its provisional owner before any prompt
 * reached a transport.
 *
 * Its ensure completed and was sealed; no prompt was handed to a transport and
 * nothing was accepted; and the first refusal its gate made interrupted the
 * preparation's own configuration or turn. A refusal that only restoration
 * met, any other failure, and anything uncertain answer no.
 */
export function lostBeforeHandoff(preparation: Preparation): boolean {
  return (
    preparation.phase !== "starting" &&
    preparation.acpSessionId !== undefined &&
    !preparation.handedOff &&
    !preparation.accepted &&
    (preparation.refusedDuring === "configure" || preparation.refusedDuring === "turn")
  );
}

/**
 * Ask a lifecycle the runtime was already given first, then the gate.
 *
 * Neither replaces the other's decision: a refusal from the existing callback
 * stands on its own and is never recorded as this gate's classification.
 */
export function composeLifecycle(
  existing: AcpProcessLifecycle | undefined,
  gate: AcpProcessLifecycle,
): AcpProcessLifecycle {
  if (existing === undefined) {
    return gate;
  }
  return {
    ...existing,
    onBeforeSpawn(launch) {
      const before = existing.onBeforeSpawn?.(launch);
      if (before === undefined) {
        return gate.onBeforeSpawn?.(launch);
      }
      return before.then(() => gate.onBeforeSpawn?.(launch));
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createAdmissionGate(): AdmissionGate {
  const guarded = new Map<string, PreparationState>();

  interface PreparationState extends Preparation {
    phase: "starting" | "sealed" | "retired";
    acpSessionId: string | undefined;
    handedOff: boolean;
    accepted: boolean;
    refusedDuring: PreparationCall | undefined;
  }

  return {
    lifecycle: {
      onBeforeSpawn(launch) {
        if (launch.scope.kind !== "runtime-session") {
          return;
        }
        const preparation = guarded.get(launch.scope.sessionKey);
        if (preparation === undefined || preparation.phase !== "sealed") {
          return;
        }
        // Recorded before the refusal is raised: the runtime normalizes the
        // error it reports, so this association is what classifies it.
        preparation.refusedDuring ??= preparation.call;
        throw new ProvisionalOwnerLost(preparation.sessionKey);
      },
    },
    observe(direction, message) {
      if (direction !== "outbound" || !isRecord(message) || message.method !== "session/prompt") {
        return;
      }
      const params = message.params;
      const sessionId =
        isRecord(params) && typeof params.sessionId === "string" ? params.sessionId : undefined;
      // Set before anything else can fail. A prompt that names no session, or a
      // preparation whose loading target is not known yet, cannot be shown to
      // belong elsewhere, so it counts as handed off.
      for (const preparation of guarded.values()) {
        if (
          sessionId === undefined ||
          preparation.acpSessionId === undefined ||
          preparation.acpSessionId === sessionId
        ) {
          preparation.handedOff = true;
        }
      }
    },
    admit(sessionKey) {
      const earlier = guarded.get(sessionKey);
      const preparation: PreparationState = {
        sessionKey,
        phase: earlier === undefined ? "starting" : "sealed",
        acpSessionId: undefined,
        handedOff: false,
        accepted: false,
        refusedDuring: undefined,
        call: "ensure",
        seal(acpSessionId) {
          if (preparation.phase !== "starting") {
            return;
          }
          preparation.acpSessionId = acpSessionId;
          preparation.phase = "sealed";
        },
        accept() {
          preparation.accepted = true;
        },
        retire() {
          preparation.phase = "retired";
          if (guarded.get(sessionKey) === preparation) {
            guarded.delete(sessionKey);
          }
        },
      };
      if (earlier === undefined) {
        // Two guarded preparations sharing one loading target in one runtime
        // would make a prompt ambiguous; marking both handed off on such a
        // prompt is what `observe` does, so no association is ever guessed.
        guarded.set(sessionKey, preparation);
      }
      return preparation;
    },
  };
}
