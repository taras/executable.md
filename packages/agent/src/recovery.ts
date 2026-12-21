/**
 * One provider recovery observation retained with its Prompt's outcome
 * (specs/acp-client-spec.md §Prompt recovery diagnostics).
 *
 * A provider that abandoned a provisional preparation and authorized its one
 * fresh preparation reports that decision to the subscription it is running
 * under. The observation grants nothing and appends nothing: the canonical
 * runner reads it once the subscription has joined and keeps it on the same
 * Prompt result it already publishes.
 */

import type { Operation } from "effection";
import { retainsOptionalText } from "@executablemd/core/host";

/**
 * One eligible provisional preparation was abandoned after joined cleanup, and
 * this Prompt authorized its single fresh preparation before transport handoff.
 * This does not say whether that preparation started or succeeded.
 */
export interface PromptRecovery {
  readonly kind: "acp-provisional-owner-lost";
  /**
   * The abandoned ACP loading target, never a native identity or resume token.
   * Null means the identifier is unavailable for disclosure.
   */
  readonly abandonedAcpSessionId: string | null;
}

/** Report one detached observation to the subscription that issued this receiver. */
export type PromptRecoveryReporter = (recovery: PromptRecovery) => void;

/** The longest abandoned loading target retained, in Unicode code points. */
const RECOVERY_IDENTIFIER_LIMIT = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The closed value, or nothing.
 *
 * Exactly the two members: anything else, an unknown kind, or an identifier
 * that is empty or past the bound is not this value.
 */
export function readPromptRecovery(value: unknown): PromptRecovery | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const keys = Object.keys(value);
  if (
    keys.length !== 2 ||
    !keys.includes("kind") ||
    !keys.includes("abandonedAcpSessionId") ||
    value.kind !== "acp-provisional-owner-lost"
  ) {
    return undefined;
  }
  const id = value.abandonedAcpSessionId;
  if (id === null) {
    return { kind: "acp-provisional-owner-lost", abandonedAcpSessionId: null };
  }
  if (typeof id !== "string" || id.length === 0 || [...id].length > RECOVERY_IDENTIFIER_LIMIT) {
    return undefined;
  }
  return { kind: "acp-provisional-owner-lost", abandonedAcpSessionId: id };
}

/**
 * One subscription's place for a recovery observation.
 *
 * Created when a stream is subscribed. A report is copied as it arrives; the
 * same report again is idempotent, and a malformed or conflicting one leaves
 * the destination with nothing rather than choosing between them. Once sealed
 * it records nothing.
 */
export interface PromptRecoveryDestination {
  readonly report: PromptRecoveryReporter;
  seal(): void;
  reported(): PromptRecovery | undefined;
}

export function promptRecoveryDestination(): PromptRecoveryDestination {
  let open = true;
  let invalid = false;
  let held: PromptRecovery | undefined;
  return {
    report(recovery) {
      if (!open || invalid) {
        return;
      }
      const read = readPromptRecovery(recovery);
      if (
        read === undefined ||
        (held !== undefined && held.abandonedAcpSessionId !== read.abandonedAcpSessionId)
      ) {
        invalid = true;
        held = undefined;
        return;
      }
      held = read;
    },
    seal() {
      open = false;
    },
    reported() {
      return invalid ? undefined : held;
    },
  };
}

/** The observation of the one audited subscription, and nothing when that owner is ambiguous. */
export function canonicalRecovery(
  subscriptions: readonly PromptRecoveryDestination[],
): PromptRecovery | undefined {
  return subscriptions.length === 1 ? subscriptions[0].reported() : undefined;
}

/**
 * The part of an observation this execution may retain.
 *
 * Asked under the execution that produced the Prompt, before the record is
 * serialized. An identifier its policy will not disclose becomes null; the
 * recovery fact stays.
 */
export function* retainablePromptRecovery(recovery: PromptRecovery): Operation<PromptRecovery> {
  const id = recovery.abandonedAcpSessionId;
  if (id === null || (yield* retainsOptionalText(id))) {
    return recovery;
  }
  return { kind: recovery.kind, abandonedAcpSessionId: null };
}
