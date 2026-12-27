/**
 * Turn event normalization (specs/acp-client-spec.md §Prompt).
 *
 * `consumeTurn` receives an already-started ACPX turn and the resolved
 * identity, and produces the normalized public event sequence: exactly
 * one `started`, then `text_delta` events for output-stream deltas only,
 * then exactly one `terminal`, then the channel closes with the complete
 * concatenated text, including partial text on failure. Bounded activity
 * and XMD input outcomes travel alongside reply text.
 *
 * A successfully completed turn may also name itself. When the adapter said
 * which turn this was, that name is associated with the exact terminal event
 * this produces, through the coordinator core delivered to this provider — never
 * as a property on the event, which every holder of the event could read and
 * every builder of one could write. A turn that was cancelled, failed, or
 * refused by the host names nothing.
 *
 * Usage is read on the same pass, by the same reader: a live update is offered
 * to the turn's collector as it arrives, and the terminal result — whichever
 * way the turn ended — settles it before the terminal event is sent. The
 * collector never throws, and it is consulted outside the failure handling
 * below, so observing a turn cannot cancel, close or fail it.
 */

import { clearsLiveOutput } from "@executablemd/core/host";
import { each, race, stream, until } from "effection";
import type { Channel, Operation } from "effection";
import type { AgentPromptCheckpoint, AgentPromptEvent, Session } from "@executablemd/agent/api";
import type {
  AcpRuntimeTurn,
  AcpRuntimeTurnResult,
  AcpRuntimeTurnResultError,
} from "./acpx-runtime.ts";
import { checkpointFromResult } from "./checkpoint.ts";
import { XmdResponse, XMD_RESPONSE, xmdPromptEvent } from "./xmd-response.ts";
import type { Registration } from "./permission-bridge.ts";
import type { TurnUsage } from "./usage.ts";

const MAX_TOOL_CALL_ID = 512;
const MAX_ACTIVITY_TITLE = 160;
const UNSUITABLE_TITLE = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const XMD_NOTICE_TITLE = /^XMD[\s:_-]+(?:question|permission)\b/iu;

function activityId(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length <= MAX_TOOL_CALL_ID &&
    value.trim().length !== 0 &&
    !UNSUITABLE_TITLE.test(value)
    ? value
    : undefined;
}

function* activityLabel(value: unknown): Operation<string> {
  if (
    typeof value !== "string" ||
    value.length > MAX_ACTIVITY_TITLE ||
    UNSUITABLE_TITLE.test(value)
  ) {
    return "Working";
  }
  const title = value.trim();
  return title === "" || title === "tool call" || !(yield* clearsLiveOutput(title))
    ? "Working"
    : title;
}

export interface TurnIdentity {
  agent: string;
  session: Session;
  sessionName?: string;
}

/**
 * What the host decided about this turn, whatever the adapter reported.
 *
 * A refusal the host authored — a denied native permission request — outranks
 * the adapter's own result: an adapter that carries on after being told no would
 * otherwise report a turn the host had already refused as completed.
 */
export type TurnRefusal = () => Error | undefined;

/**
 * How this turn says which provider turn it was.
 *
 * Supplied by the caller that holds this provider's delivered coordinator, and by
 * nothing else. A turn consumed without one — an embedder driving the provider
 * directly — names no turn, which retains nothing.
 */
export type TurnCheckpoint = (terminal: AgentPromptEvent, token: AgentPromptCheckpoint) => void;

export function* consumeTurn(
  turn: AcpRuntimeTurn,
  identity: TurnIdentity,
  channel: Channel<AgentPromptEvent, string>,
  markCompleted: () => void,
  refused?: TurnRefusal,
  checkpoint?: TurnCheckpoint,
  inputs?: Registration,
  closeFailed?: () => Operation<void>,
  usage?: TurnUsage,
): Operation<void> {
  yield* channel.send({ type: "started", ...identity });
  let text = "";
  let terminal: AgentPromptEvent;
  let named: AgentPromptCheckpoint | undefined;
  let settled: AcpRuntimeTurnResult | undefined;
  try {
    const reading = function* (): Operation<void> {
      const notices = new Set<string>();
      const compactions = new Set<string>();
      const shells = new Map<string, "active" | "exited">();
      for (const event of yield* each(stream(turn.events))) {
        usage?.observe(event);
        if (
          event.type === "status" &&
          event.tag === "compaction_update" &&
          event.compaction?.status === "completed"
        ) {
          const id = event.compaction.compactionId;
          if (!compactions.has(id)) {
            compactions.add(id);
            yield* channel.send({ type: "context_compacted" });
          }
        }
        if (event.type === "text_delta" && (event.stream ?? "output") === "output") {
          text += event.text;
          yield* channel.send({ type: "text_delta", text: event.text });
        }
        const rawOutput = event.type === "tool_call" ? event.rawOutput : undefined;
        const notice =
          rawOutput !== null && typeof rawOutput === "object" && XMD_RESPONSE in rawOutput;
        if (event.type === "tool_call") {
          const id = activityId(event.toolCallId);
          if (
            id !== undefined &&
            (notice || (typeof event.title === "string" && XMD_NOTICE_TITLE.test(event.title)))
          ) {
            notices.add(id);
          }
          if (id !== undefined && !notices.has(id)) {
            if (
              event.tag === "tool_call" &&
              event.status === "in_progress" &&
              event.kind === "execute" &&
              !shells.has(id) &&
              event.content?.some((item) => item?.type === "terminal" && item.terminalId === id)
            ) {
              shells.set(id, "active");
              yield* channel.send({ type: "shell_activity", toolCallId: id, phase: "entered" });
            } else if (
              event.tag === "tool_call_update" &&
              (event.status === "completed" || event.status === "failed") &&
              shells.get(id) === "active"
            ) {
              shells.set(id, "exited");
              yield* channel.send({ type: "shell_activity", toolCallId: id, phase: "exited" });
            }
            yield* channel.send({
              type: "tool_activity",
              toolCallId: id,
              label: yield* activityLabel(event.title),
            });
          }
        }
        if (notice) {
          const response = XmdResponse.parse(Reflect.get(rawOutput, XMD_RESPONSE));
          if (response.event === "retired") {
            if (inputs !== undefined) {
              yield* inputs.retire(response.presentationId);
            }
          } else {
            const mapped = xmdPromptEvent(response);
            if (mapped !== undefined) {
              yield* channel.send(mapped);
            }
          }
        }
        yield* each.next();
      }
    };
    if (inputs === undefined) {
      yield* reading();
    } else {
      yield* race([
        reading(),
        (function* (): Operation<never> {
          throw yield* inputs.failed;
        })(),
      ]);
    }
    const result = yield* until(turn.result);
    settled = result;
    terminal = mapResult(result, turn.requestId);
    // Read from the result rather than from the mapped event: a turn ACP
    // reported as completed under a stop reason this host treats as a failure
    // is a failure here, and a failure names no turn.
    if (terminal.type === "terminal" && terminal.status === "completed") {
      named = checkpointFromResult(result);
    }
  } catch (error) {
    const original = error instanceof Error ? error : new Error(String(error));
    const cleanup: Error[] = [];
    for (const finish of [
      () => until(turn.cancel()),
      function* (): Operation<void> {
        settled = yield* until(turn.result);
      },
      ...(closeFailed === undefined ? [] : [closeFailed]),
    ]) {
      try {
        yield* finish();
      } catch (cause) {
        cleanup.push(cause instanceof Error ? cause : new Error(String(cause)));
      }
    }
    terminal = {
      type: "terminal",
      status: "failed",
      error:
        cleanup.length === 0
          ? original
          : new AggregateError([original, ...cleanup], original.message, { cause: original }),
    };
  }
  const refusal = refused?.();
  if (refusal) {
    terminal = { type: "terminal", status: "failed", error: refusal };
    // The host already refused this turn. Whatever the adapter went on to call
    // it, there is no completion here to continue from.
    named = undefined;
  }
  if (named !== undefined) {
    checkpoint?.(terminal, named);
  }
  usage?.settle(settled);
  yield* channel.send(terminal);
  markCompleted();
  yield* channel.close(text);
}

function mapResult(result: AcpRuntimeTurnResult, requestId: string): AgentPromptEvent {
  if (result.status === "completed") {
    // ACP defines end_turn as the only successful stop reason. An absent
    // stop reason on a completed turn is treated as end_turn — some
    // adapters omit it on normal completion.
    const stopReason = result.stopReason ?? "end_turn";
    if (stopReason === "end_turn") {
      return { type: "terminal", status: "completed", stopReason };
    }
    return {
      type: "terminal",
      status: "failed",
      stopReason,
      error: new Error(`agent prompt failed with stop reason "${stopReason}"`),
    };
  }
  if (result.status === "cancelled") {
    const terminal: AgentPromptEvent = { type: "terminal", status: "cancelled" };
    if (result.stopReason !== undefined) {
      terminal.stopReason = result.stopReason;
    }
    return terminal;
  }
  return {
    type: "terminal",
    status: "failed",
    error: withPromptDiagnostic(new Error(result.error.message), result.error, {
      stage: "runtime-turn",
      requestId,
    }),
  };
}

export type PromptDiagnosticSource =
  | { stage: "runtime-turn"; requestId: string }
  | { stage: "held-session-ensure" | "prompt-ensure" | "session-ensure" };

export function withPromptDiagnostic(
  failure: Error,
  facts: AcpRuntimeTurnResultError,
  source: PromptDiagnosticSource,
): Error {
  Object.defineProperty(failure, "executablemd.agent.prompt-diagnostic", {
    value: {
      provider: "acp",
      // Ordinary Session resolution names the logical ensure, not the wire
      // method: the runtime chooses resume or load and reports neither.
      operation: source.stage === "session-ensure" ? "session/ensure" : "session/prompt",
      ...source,
      ...(facts.code === undefined ? {} : { code: facts.code }),
      ...(facts.detailCode === undefined ? {} : { detailCode: facts.detailCode }),
      ...(facts.retryable === undefined ? {} : { retryable: facts.retryable }),
      ...(facts.origin === undefined ? {} : { origin: facts.origin }),
      ...(facts.acp === undefined
        ? {}
        : {
            acp: {
              code: facts.acp.code,
              message: facts.acp.message,
              // The saved diagnostic stays flat: the runtime's selected
              // `data.message` is the agent's reason, beside its details.
              ...(facts.acp.data?.message === undefined ? {} : { reason: facts.acp.data.message }),
              ...(facts.acp.data?.details === undefined ? {} : { details: facts.acp.data.details }),
            },
          }),
    },
  });
  return failure;
}
