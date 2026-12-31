import {
  createContext,
  createSignal,
  ensure,
  Err,
  Ok,
  scoped,
  spawn,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result, Subscription, Task, WithResolvers } from "effection";
import { API } from "@executablemd/runtime";
import type { Instruction } from "./gate.ts";
import type { MessageOrigin } from "./history.ts";
import { loopProblemText, screenMessage } from "./loop.ts";
import {
  SidekickLoopStopped,
  SidekickOwnerError,
  SidekickStopped,
  SidekickStoppedUnsent,
  WaitingAttachmentCancelled,
} from "./owner.ts";
import type {
  SidekickMessageOptions,
  SidekickOwner,
  SidekickReplyPolicy,
  SidekickTurn,
} from "./owner.ts";
import { SIDEKICK_QUEUE_CAPACITY, SIDEKICK_MESSAGE_BYTES } from "./repository.ts";
import type { SavedSidekickQueue } from "./repository.ts";
import type { RecoveryDecisionRecord } from "./recovery-record.ts";

/** Why a message is refused past feedback whose receipt is unknown. */
const UNKNOWN_RECEIPT =
  "Feedback receipt is unknown in this conversation. Send a new message from Message, or choose Start Sidekick for a waiting one.";

export const SidekickIdleSend = createContext<(text: string) => Operation<void>>(
  "executablemd.cli.repl.sidekick-idle-send",
);

export const SidekickOrigin = createContext<MessageOrigin>("executablemd.repl.sidekick-origin", {
  kind: "ui",
});

export const SidekickRecoveryCurrent = createContext<() => boolean>(
  "executablemd.repl.sidekick-recovery-current",
);

export interface MessageReservation {
  readonly instruction?: Instruction;
}
export interface ConfigurationReservation {
  readonly kind: "inspect" | "save" | "replace" | "recover";
  readonly conversation: string | undefined;
  task: Task<void> | undefined;
  readonly instruction?: Instruction;
}

export function createSidekickAdmission() {
  let message: MessageReservation | undefined;
  let configuration: ConfigurationReservation | undefined;
  let pending = 0;
  function occupied(
    kind: "message" | "inspect" | "save" | "replace" | "recover",
  ): string | undefined {
    if ((kind === "replace" || kind === "inspect") && pending > 0) {
      return "remove waiting Sidekick messages before changing or inspecting the conversation.";
    }
    if (kind !== "save" && kind !== "replace" && kind !== "recover" && message !== undefined) {
      return "the Sidekick is already working on a message.";
    }
    if (configuration === undefined) {
      return undefined;
    }
    if (kind === "save" && configuration.kind === "save") {
      return "the Sidekick is already saving a setting.";
    }
    return "the Sidekick is already doing something you asked for.";
  }
  return {
    get message() {
      return message;
    },
    get configuration() {
      return configuration;
    },
    occupied,
    pending(count: number): void {
      pending = count;
    },
    messageReservation(instruction?: Instruction): Result<MessageReservation> {
      const reason = occupied("message");
      if (reason !== undefined) {
        return Err(new Error(reason));
      }
      const held = Object.freeze({ ...(instruction === undefined ? {} : { instruction }) });
      message = held;
      return Ok(held);
    },
    releaseMessage(held: MessageReservation): void {
      if (message === held) {
        message = undefined;
      }
    },
    configure(
      kind: ConfigurationReservation["kind"],
      conversation: string | undefined,
      instruction?: Instruction,
    ): Result<ConfigurationReservation> {
      const reason = occupied(kind);
      if (reason !== undefined) {
        return Err(new Error(reason));
      }
      const held: ConfigurationReservation = { kind, conversation, task: undefined, instruction };
      configuration = held;
      return Ok(held);
    },
    releaseConfiguration(held: ConfigurationReservation): void {
      if (configuration === held) {
        configuration = undefined;
      }
    },
  };
}
export type SidekickAdmission = ReturnType<typeof createSidekickAdmission>;

export interface SidekickMessageReference {
  readonly execution: string;
  readonly conversation: string;
  readonly id: string;
}
export interface SidekickDispatchSnapshot {
  readonly origin: MessageOrigin;
  readonly state: "queued" | "active" | "settled";
  readonly held?: SidekickQueueSnapshot["held"];
  /** The messages Sidekick finishes before it starts this one, while this one waits. */
  readonly ahead?: number;
  readonly message: SidekickMessageReference | undefined;
  readonly reading: SidekickOwner["reading"];
  readonly live: SidekickOwner["live"];
  readonly preview: SidekickOwner["previewing"];
  readonly terminal: Result<SidekickTurn> | undefined;
}

export interface SidekickExchange {
  readonly snapshot: SidekickDispatchSnapshot;
  readonly completion: Operation<Result<SidekickTurn>>;
  observe(): Operation<{
    readonly snapshot: SidekickDispatchSnapshot;
    readonly changes: Subscription<SidekickDispatchSnapshot, never>;
  }>;
  cancel(reason?: "human"): Operation<void>;
}
export interface SidekickPendingMessage {
  readonly key: string;
  readonly text: string;
  readonly exchange: SidekickExchange;
}
export interface SidekickQueueSnapshot {
  readonly pending: readonly SidekickPendingMessage[];
  readonly held:
    | { readonly kind: "paused"; readonly reason?: never }
    | { readonly kind: "stopped"; readonly reason: string }
    | { readonly kind: "failure"; readonly reason: string }
    | undefined;
  /** Whether an exchange or its preparation is running, or still coming down after a Stop. */
  readonly working: boolean;
}
export interface SidekickSendOptions {
  readonly replyPolicy?: SidekickReplyPolicy;
  /** What the queue and the chat show in place of the text that is sent. */
  readonly display?: string;
  /** Every reply to this message, automatic follow-ups included, may read but not write. */
  readonly answerOnly?: true;
}
export interface SidekickDispatch {
  send(
    text: string,
    instruction?: Instruction,
    options?: SidekickSendOptions,
  ): Operation<Result<SidekickExchange>>;
  sendWhenIdle(text: string): Operation<Result<SidekickExchange>>;
  readonly current: SidekickExchange | undefined;
  readonly queue: SidekickQueueSnapshot;
  cancelWaitingAttachmentsOnExit(): void;
  hold(): void;
  /**
   * Human Stop Sidekick: hold the queue as stopped, even with nothing waiting,
   * so that no admission starts an exchange until {@link SidekickDispatch.start}.
   * A message still being prepared stays at the head and is not sent.
   */
  stop(): void;
  restoreQueue(saved: SavedSidekickQueue): Operation<void>;
  /** Return a message nobody has yet to the queue, for a clean Exit to save with it. */
  keepUnsent(): Operation<void>;
  closeQueue(): SavedSidekickQueue | undefined;
  /**
   * Start Sidekick: release the hold and start the next waiting message once,
   * or let the next local one start. A message started past feedback whose
   * receipt is unknown ends that interrupted exchange through a recovery
   * decision. Chosen while a Stop is still joining, it takes effect once that
   * join is over, unless a later Stop or Start replaces it.
   */
  start(): Operation<Result<void>>;
  follow(reference: SidekickMessageReference): Result<SidekickExchange>;
}

export function* useSidekickDispatch(options: {
  owner: SidekickOwner;
  idleEligible?: () => boolean;
  admission: SidekickAdmission;
  execution: string;
  workspace: string;
  changed(): void;
  /**
   * Settle and retain the complete unresolved Submit set before a waiting
   * instruction is bound past a human Stop. Without it such an instruction
   * stays refused.
   */
  reconcile?(): Operation<
    Result<
      | void
      | readonly {
          readonly intent: {
            readonly response: string;
            readonly order: number;
          };
        }[]
    >
  >;
}): Operation<SidekickDispatch> {
  const root = yield* useScope();
  const { owner, admission } = options;
  let current: SidekickExchange | undefined;
  let activeFamily: Running | undefined;
  const messages = new Map<string, SidekickExchange>();
  type Activated = { readonly text: string; readonly options: SidekickMessageOptions };
  interface Running {
    task: Task<void> | undefined;
    stopped: boolean;
    /** Whether a message nobody has returns to the queue when this is stopped. */
    keepUnsent: boolean;
    holdRequested: boolean;
    finish(result: Result<SidekickTurn>): void;
    /** Return the message to the head of the queue, where it may wait there. */
    putBack(): boolean;
    publishSnapshot(): void;
  }
  interface Prepared {
    readonly reservation: MessageReservation;
    readonly recovery: NonNullable<SidekickMessageOptions["recovery"]>;
  }
  interface Pending {
    readonly row: SidekickPendingMessage;
    /** Whether a human Start may end an exchange with an unknown receipt by sending this message. */
    readonly continues: boolean;
    /** Answered without the loop, so a stopped one does not hold it. */
    readonly direct: boolean;
    readonly saved?: SavedSidekickQueue["messages"][number];
    conversation(): string | undefined;
    publishSnapshot(): void;
    start(consent: boolean): void;
    activate(running: Running, prepared?: Prepared): Result<Activated>;
    dispose(withdrawn?: boolean): void;
  }
  const pending: Pending[] = [];
  const STOPPED = Object.freeze({
    kind: "stopped" as const,
    reason: "Held · Sidekick stopped",
  });
  /**
   * A human Stop holds until Start, whether or not anything waits. One an
   * earlier owner retained still holds here.
   */
  let humanStopped = owner.recoveryPending && owner.humanStop !== undefined;
  let held: SidekickQueueSnapshot["held"] = humanStopped ? STOPPED : undefined;
  /** Start's consent, kept only while no message has taken it. */
  let consented = false;
  /** Counts each Stop and Start, so that only the latest takes effect. */
  let choice = 0;
  let preparing:
    | { readonly entry: Pending; task: Task<void> | undefined; withdraw(): void }
    | undefined;
  let explicitRecovery: WithResolvers<void> | undefined;
  let live = true;
  let closing = false;
  let sequence = 0;
  let association = owner.reading.ok ? owner.reading.value.active : undefined;
  function updated(): void {
    admission.pending(pending.length);
    options.changed();
  }
  function sameHeld(
    left: SidekickQueueSnapshot["held"],
    right: SidekickQueueSnapshot["held"],
  ): boolean {
    return left?.kind === right?.kind && left?.reason === right?.reason;
  }
  function setHeld(next: SidekickQueueSnapshot["held"]): void {
    const changed = !sameHeld(held, next);
    held = next;
    if (changed) {
      moved();
    }
  }
  /** Tell every waiting message, whose place in the queue has moved. */
  function moved(): void {
    for (const one of pending) {
      one.publishSnapshot();
    }
  }
  function guard(continuing = false): Result<void> {
    if (!live) {
      return Err(new Error("The Sidekick dispatch owner has ended."));
    }
    const reading = owner.reading;
    if (!reading.ok) {
      return reading;
    }
    if (!continuing && owner.recoveryPending) {
      return Err(new Error(UNKNOWN_RECEIPT));
    }
    if (admission.configuration !== undefined) {
      return Err(new Error("the Sidekick is already doing something you asked for."));
    }
    return Ok(undefined);
  }
  function advance(): void {
    if (
      !live ||
      closing ||
      current !== undefined ||
      preparing !== undefined ||
      explicitRecovery !== undefined ||
      held !== undefined ||
      pending.length === 0
    ) {
      return;
    }
    // A direct request that has to end an interrupted exchange first keeps its turn.
    const next =
      owner.loopStopped === undefined
        ? pending[0]
        : pending.find((one) => one.direct && (one === pending[0] || !owner.recoveryPending));
    if (next === undefined) {
      return;
    }
    const consent = consented && next.continues;
    consented = false;
    const ready = guard(consent);
    if (!ready.ok) {
      setHeld(Object.freeze({ kind: "failure", reason: ready.error.message }));
      updated();
      return;
    }
    next.start(consent);
  }
  /**
   * Advance on a human Start, whose consent outlasts this call only with nothing
   * to take it: nothing waits, or what waits needs a loop that is stopped.
   */
  function advanceConsented(): void {
    consented = true;
    advance();
    consented =
      consented &&
      current === undefined &&
      (pending.length === 0 || owner.loopStopped !== undefined);
  }
  /**
   * What a Start has to wait for: whatever the hold over it is still bringing down.
   *
   * The exchange's task rather than its completion, because a message nobody has
   * returns to the queue unfinished.
   */
  function joining(): Operation<unknown> | undefined {
    if (humanStopped && activeFamily?.task !== undefined) {
      return activeFamily.task;
    }
    return held === undefined ? undefined : (preparing?.task ?? explicitRecovery?.operation);
  }
  const ownerChanges = yield* owner.changes;
  yield* spawn(function* () {
    let stopped = owner.loopStopped !== undefined;
    while (true) {
      yield* ownerChanges.next();
      const now = owner.loopStopped !== undefined;
      if (stopped && !now) {
        advance();
      }
      stopped = now;
    }
  });
  yield* ensure(function* () {
    live = false;
    while (pending.length > 0) {
      pending[0].dispose();
    }
    messages.clear();
  });
  function idleEligible(): boolean {
    return (
      live &&
      !closing &&
      !owner.busy &&
      explicitRecovery === undefined &&
      preparing === undefined &&
      current === undefined &&
      held === undefined &&
      owner.loopStopped === undefined &&
      pending.length === 0 &&
      options.idleEligible?.() === true
    );
  }

  function idleRefusal(): Result<SidekickExchange> {
    return Err(new Error("The Sidekick is not available for an idle message."));
  }

  const dispatch = {
    get current() {
      return current;
    },
    get queue() {
      return Object.freeze({
        pending: Object.freeze(pending.map((one) => one.row)),
        held,
        working: current !== undefined || preparing !== undefined || explicitRecovery !== undefined,
      });
    },
    *restoreQueue(saved: SavedSidekickQueue): Operation<void> {
      if (!owner.reading.ok || saved.conversation !== (owner.reading.value.active ?? null)) {
        return;
      }
      setHeld(Object.freeze({ kind: "paused" }));
      for (const message of saved.messages) {
        const staged =
          typeof message === "string"
            ? yield* enqueue(message, undefined, { restoring: true })
            : yield* enqueue(message.text, undefined, {
                restoring: true,
                display: message.display,
                answerOnly: true,
              });
        if (!staged.ok) {
          throw staged.error;
        }
      }
    },
    *keepUnsent(): Operation<void> {
      const family = activeFamily;
      if (family?.task === undefined || family.stopped || !owner.unsent) {
        return;
      }
      family.stopped = true;
      family.keepUnsent = true;
      yield* owner.stop();
      yield* family.task;
    },
    closeQueue() {
      live = false;
      const reading = owner.reading;
      if (!reading.ok) {
        return undefined;
      }
      const conversation = reading.value.active;
      const texts = pending.flatMap((one) =>
        one.saved !== undefined && one.conversation() === conversation ? [one.saved] : [],
      );
      return texts.length === 0
        ? undefined
        : { conversation: conversation ?? null, messages: texts };
    },
    cancelWaitingAttachmentsOnExit() {
      closing = true;
      for (const entry of pending.slice()) {
        if (entry.row.exchange.snapshot.origin.kind === "acp") {
          entry.dispose(true);
        }
      }
    },
    hold() {
      if (activeFamily !== undefined) {
        activeFamily.holdRequested = true;
      }
      if (held === undefined && pending.length > 0) {
        setHeld(STOPPED);
      }
      updated();
    },
    stop() {
      choice += 1;
      consented = false;
      humanStopped = true;
      setHeld(STOPPED);
      updated();
    },
    *start() {
      choice += 1;
      const chosen = choice;
      for (let join = joining(); join !== undefined; join = joining()) {
        yield* join;
        if (choice !== chosen) {
          return Ok(undefined);
        }
      }
      if (closing) {
        return Err(new Error("The Sidekick dispatch is closing."));
      }
      if (explicitRecovery !== undefined) {
        return Err(new Error("The Sidekick is preparing a recovery message."));
      }
      if (pending.length > 0) {
        const ready = guard(pending[0].continues);
        if (!ready.ok) {
          return ready;
        }
      }
      if (activeFamily !== undefined) {
        activeFamily.holdRequested = false;
      }
      humanStopped = false;
      setHeld(undefined);
      updated();
      // Start is the deliberate act that lets a head end an exchange whose
      // feedback receipt is unknown; automatic advancement is not.
      advanceConsented();
      return Ok(undefined);
    },
    follow(reference): Result<SidekickExchange> {
      if (!live) {
        return Err(new Error("The Sidekick dispatch owner has ended."));
      }
      const exchange = messages.get(reference.id);
      const saved = exchange?.snapshot.message;
      return exchange !== undefined &&
        saved?.execution === reference.execution &&
        saved.conversation === reference.conversation
        ? Ok(exchange)
        : Err(new Error("This live owner has no established association for that message."));
    },
    sendWhenIdle: (text): Operation<Result<SidekickExchange>> =>
      enqueue(text, undefined, { idleOnly: true }),
    send(
      text: string,
      instruction?: Instruction,
      sendOptions?: SidekickSendOptions,
    ): Operation<Result<SidekickExchange>> {
      return enqueue(text, instruction, { ...sendOptions });
    },
  } satisfies SidekickDispatch;

  function* enqueue(
    text: string,
    instruction?: Instruction,
    sendOptions: SidekickSendOptions & {
      readonly idleOnly?: boolean;
      readonly restoring?: boolean;
    } = {},
  ): Operation<Result<SidekickExchange>> {
    const { idleOnly = false, restoring = false, replyPolicy, display, answerOnly } = sendOptions;
    if (explicitRecovery !== undefined) {
      return Err(new Error("The Sidekick is preparing a recovery message."));
    }
    if (idleOnly && !idleEligible()) {
      return idleRefusal();
    }
    const origin: MessageOrigin = restoring
      ? { kind: "ui" }
      : Object.freeze({ ...(yield* SidekickOrigin.expect()) });
    if (idleOnly && !idleEligible()) {
      return idleRefusal();
    }
    if (origin.kind !== "ui" && owner.loopStopped !== undefined) {
      return Err(
        new SidekickLoopStopped(`Sidekick's loop stopped. ${loopProblemText(owner.loopStopped)}`),
      );
    }
    const recoveryCurrent = restoring ? undefined : yield* SidekickRecoveryCurrent.get();
    if (closing) {
      return Err(new Error("The Sidekick dispatch is closing."));
    }
    if (idleOnly && !idleEligible()) {
      return idleRefusal();
    }
    if (recoveryCurrent !== undefined && !owner.recoveryPending) {
      return Err(new Error("The recovery message is no longer current."));
    }
    const direct = replyPolicy !== undefined || answerOnly === true;
    // While stopped or behind an older message, even a recovery instruction waits its turn.
    const recover =
      origin.kind === "ui" &&
      instruction?.from === "composer" &&
      recoveryCurrent !== undefined &&
      !humanStopped &&
      pending.length === 0 &&
      owner.recoveryPending;
    const local = origin.kind === "ui" && instruction?.from !== "saved";
    const retry = instruction?.from === "saved" ? instruction : undefined;
    const retryWhileHeld =
      origin.kind === "ui" &&
      retry !== undefined &&
      held !== undefined &&
      current === undefined &&
      preparing === undefined &&
      !owner.busy;
    if (!recover && !restoring) {
      // A local message may wait for Start, or take one already given; it never
      // starts past unknown feedback on admission alone.
      const ready = guard(local && (held !== undefined || pending.length > 0 || consented));
      if (!ready.ok) {
        return ready;
      }
      if (!retryWhileHeld && held?.kind === "failure") {
        return Err(new Error(held.reason));
      }
    }
    if (text.trim().length === 0 || (origin.kind === "acp" && origin.attachment.length === 0)) {
      return Err(new Error("A Sidekick dispatch requires text and an identified origin."));
    }
    if (new TextEncoder().encode(text).length > SIDEKICK_MESSAGE_BYTES) {
      return Err(new Error("A Sidekick message may contain at most 65536 UTF-8 bytes."));
    }
    if (
      answerOnly === true &&
      (display === undefined ||
        display.trim().length === 0 ||
        new TextEncoder().encode(display).length > SIDEKICK_MESSAGE_BYTES)
    ) {
      return Err(new Error("A Sidekick question must show 1 to 65536 UTF-8 bytes of text."));
    }
    if (!recover && !restoring && !retryWhileHeld && pending.length >= SIDEKICK_QUEUE_CAPACITY) {
      return Err(
        new Error("The Sidekick queue is full (16 waiting messages). Remove one before sending."),
      );
    }
    const agent = owner.agent;
    const selected = owner.reading;
    const conversation = selected.ok ? selected.value.active : undefined;
    if (retry !== undefined && retry.conversation !== conversation) {
      return Err(new Error("The selected Sidekick conversation changed before dispatch."));
    }
    const captured = instruction === undefined ? undefined : Object.freeze({ ...instruction });
    const answer = withResolvers<Result<SidekickTurn>>();
    const changed = createSignal<SidekickDispatchSnapshot, never>();
    let message: SidekickMessageReference | undefined;
    let terminal: Result<SidekickTurn> | undefined;
    let completed: SidekickDispatchSnapshot | undefined;
    let state: SidekickDispatchSnapshot["state"] = "queued";
    let stopped = false;
    let running: Running | undefined;
    function ahead(): number {
      const at = pending.indexOf(entry);
      return Math.max(0, at) + (current === undefined ? 0 : 1);
    }
    function snapshot(): SidekickDispatchSnapshot {
      return (
        completed ??
        Object.freeze({
          origin,
          state,
          ...(state === "queued" && held !== undefined ? { held } : {}),
          ...(state === "queued" ? { ahead: ahead() } : {}),
          message,
          reading: owner.reading,
          live: state === "active" ? owner.live : undefined,
          preview: state === "active" ? owner.previewing : undefined,
          terminal,
        })
      );
    }
    function publishSnapshot(): void {
      changed.send(snapshot());
    }
    function publish(): void {
      publishSnapshot();
      updated();
    }
    function settle(result: Result<SidekickTurn>): void {
      if (terminal !== undefined) {
        return;
      }
      const { held: _held, ...final } = snapshot();
      state = "settled";
      terminal = result;
      completed = Object.freeze({ ...final, state, terminal });
      publish();
      answer.resolve(result);
    }
    function dispose(withdrawn = false): void {
      const index = pending.indexOf(entry);
      if (index !== -1) {
        pending.splice(index, 1);
        if (pending.length === 0 && !humanStopped) {
          setHeld(undefined);
        }
        moved();
        const reason = "The Sidekick exchange was cancelled before sending.";
        settle(
          Err(
            withdrawn && origin.kind === "acp"
              ? new WaitingAttachmentCancelled(reason)
              : new SidekickOwnerError(reason),
          ),
        );
      }
    }
    const exchange: SidekickExchange = {
      get snapshot() {
        return snapshot();
      },
      completion: answer.operation,
      *observe() {
        const changes = yield* changed;
        return { snapshot: snapshot(), changes };
      },
      *cancel(reason?: "human"): Operation<void> {
        const binding = preparing?.entry === entry ? preparing : undefined;
        if (state === "queued" && binding !== undefined) {
          binding.withdraw();
          if (binding.task !== undefined) {
            yield* binding.task;
          }
        }
        if (state === "queued") {
          dispose(true);
          if (binding !== undefined) {
            // The Start that chose this message has not been taken by it.
            advanceConsented();
          }
          return;
        }
        if (terminal !== undefined) {
          return;
        }
        if (!stopped && current === exchange) {
          stopped = true;
          if (running !== undefined) {
            running.stopped = true;
            // The editor waits for its own request to end.
            running.keepUnsent = reason === "human" && !direct;
          }
          yield* owner.stop(reason);
        }
        if (running?.task !== undefined) {
          yield* running.task;
        }
      },
    };
    const entry: Pending = {
      row: Object.freeze({ key: `pending-${++sequence}`, text: display ?? text, exchange }),
      continues: origin.kind !== "todo",
      direct,
      saved:
        answerOnly === true && display !== undefined
          ? restoring || (origin.kind === "ui" && instruction === undefined)
            ? { text, display }
            : undefined
          : restoring || (origin.kind === "ui" && instruction?.from === "composer")
            ? text
            : undefined,
      conversation: () => conversation ?? association,
      publishSnapshot,
      dispose,
      activate(family: Running, prepared?: Prepared): Result<Activated> {
        const now = owner.reading;
        if (
          !now.ok ||
          (recover
            ? now.value.active !== conversation
            : (conversation ?? association) !== undefined &&
              now.value.active !== (conversation ?? association)) ||
          owner.agent !== agent
        ) {
          if (prepared !== undefined) {
            admission.releaseMessage(prepared.reservation);
          }
          const reason = "The selected Sidekick conversation changed before dispatch.";
          setHeld(Object.freeze({ kind: "failure", reason }));
          updated();
          return Err(new Error(reason));
        }
        const reserved =
          prepared === undefined
            ? admission.messageReservation(captured)
            : Ok(prepared.reservation);
        if (!reserved.ok) {
          setHeld(Object.freeze({ kind: "failure", reason: reserved.error.message }));
          updated();
          return reserved;
        }
        const index = pending.indexOf(entry);
        if (index !== -1) {
          pending.splice(index, 1);
        }
        state = "active";
        current = exchange;
        activeFamily = family;
        running = family;
        family.publishSnapshot = publishSnapshot;
        family.putBack = () => {
          // Another program is told now, and a recovery keeps its text in the message box.
          if (origin.kind !== "ui" || recover || !live) {
            return false;
          }
          admission.releaseMessage(reserved.value);
          current = undefined;
          activeFamily = undefined;
          running = undefined;
          stopped = false;
          state = "queued";
          // A first message's conversation can have opened since it was accepted.
          association ??= owner.reading.ok ? owner.reading.value.active : undefined;
          pending.unshift(entry);
          // The Start that chose this message has not been taken by it either.
          consented = prepared !== undefined && !family.stopped;
          publish();
          moved();
          return true;
        };
        family.finish = (result) => {
          admission.releaseMessage(reserved.value);
          if (current === exchange) {
            current = undefined;
            activeFamily = undefined;
          }
          settle(result);
          moved();
        };
        publish();
        moved();
        return Ok({
          text,
          options: {
            origin,
            ...(replyPolicy === undefined ? {} : { replyPolicy }),
            ...(display === undefined ? {} : { display }),
            ...(answerOnly === true ? { answerOnly: true } : {}),
            ...(prepared === undefined
              ? {}
              : {
                  recovery: prepared.recovery,
                  acknowledgeRecovery: true,
                }),
            saved(conversation, id) {
              association = conversation;
              message = Object.freeze({ execution: options.execution, conversation, id });
              messages.set(id, exchange);
              publish();
            },
          },
        });
      },
      start(consent): void {
        if (owner.recoveryPending && consent) {
          prepare();
        } else {
          launch(undefined);
        }
      },
    };
    // Bound while still waiting at the head, so a refusal leaves it there and
    // sends nothing.
    function prepare(): void {
      const reserved = admission.messageReservation(captured);
      if (!reserved.ok) {
        setHeld(Object.freeze({ kind: "failure", reason: reserved.error.message }));
        updated();
        return;
      }
      let withdrawn = false;
      const bound = () =>
        live &&
        !closing &&
        !withdrawn &&
        held === undefined &&
        pending[0] === entry &&
        owner.recoveryPending;
      const marker: NonNullable<typeof preparing> = {
        entry,
        task: undefined,
        withdraw() {
          withdrawn = true;
        },
      };
      preparing = marker;
      updated();
      marker.task = root.run(function* (): Operation<void> {
        let prepared: Result<{
          readonly decision: RecoveryDecisionRecord;
          readonly account: string;
        }> = Err(new Error("The stopped conversation changed before dispatch."));
        let returned = false;
        try {
          prepared = yield* bindContinuation(bound);
          returned = true;
        } finally {
          if (preparing === marker) {
            preparing = undefined;
          }
          if (!returned) {
            live = false;
            admission.releaseMessage(reserved.value);
          }
        }
        if (!prepared.ok || !bound()) {
          admission.releaseMessage(reserved.value);
          // A Stop during preparation keeps its own hold over the waiting head.
          if (live && !withdrawn && held === undefined && pending.includes(entry)) {
            setHeld(
              Object.freeze({
                kind: "failure",
                reason: prepared.ok
                  ? "The stopped conversation changed before dispatch."
                  : prepared.error.message,
              }),
            );
          }
          updated();
          return;
        }
        launch({
          reservation: reserved.value,
          recovery: { decision: prepared.value.decision, account: prepared.value.account },
        });
      });
    }
    function bindContinuation(bound: () => boolean): Operation<Result<Prepared["recovery"]>> {
      return scoped(function* (): Operation<Result<Prepared["recovery"]>> {
        // The decision saves this text before the conversation's document can
        // refuse it. The editor's requests do not go through that document.
        if (!direct) {
          const screened = yield* screenMessage(text);
          if (!screened.ok) {
            return screened;
          }
        }
        const review = yield* owner.reviewRecovery();
        if (!review.ok) {
          return review;
        }
        if (options.reconcile === undefined) {
          return Err(new Error("Submit reconciliation is unavailable to this dispatch."));
        }
        const reconciled = yield* options.reconcile();
        if (!reconciled.ok) {
          return reconciled;
        }
        if (!bound()) {
          return Err(new Error("The stopped conversation changed before dispatch."));
        }
        const resolved = new Set(
          (reconciled.value ?? []).map((one) => `${one.intent.response}\0${one.intent.order}`),
        );
        return yield* owner.prepareContinuation(
          text,
          { current: bound },
          {
            ...review.value,
            controls: review.value.controls.filter(
              (one) => !resolved.has(`${one.response}\0${one.order}`),
            ),
          },
        );
      });
    }
    function launch(prepared: Prepared | undefined): Result<void> {
      const family: Running = {
        task: undefined,
        stopped: false,
        keepUnsent: false,
        holdRequested: false,
        finish() {},
        putBack: () => false,
        publishSnapshot() {},
      };
      const first = entry.activate(family, prepared);
      if (!first.ok) {
        return first;
      }
      family.task = root.run(function* (): Operation<void> {
        let result: Result<SidekickTurn> = Err(
          new SidekickStoppedUnsent("The Sidekick exchange was cancelled."),
        );
        let returned = false;
        try {
          result = yield* scoped(function* (): Operation<Result<SidekickTurn>> {
            yield* API.Env.around({
              *cwd() {
                return options.workspace;
              },
            });
            const changes = yield* owner.changes;
            yield* spawn(function* () {
              while (true) {
                yield* changes.next();
                // The REPL already listens to the owner for these changes.
                family.publishSnapshot();
              }
            });
            if (family.stopped) {
              return result;
            }
            const checked =
              recover && prepared !== undefined ? owner.reading : guard(prepared !== undefined);
            if (!checked.ok) {
              return checked;
            }
            const selected = owner.reading;
            if (!selected.ok) {
              return selected;
            }
            if (
              (recover
                ? selected.value.active !== conversation
                : (conversation ?? association) !== undefined &&
                  selected.value.active !== (conversation ?? association)) ||
              owner.agent !== agent
            ) {
              return Err(new Error("The selected Sidekick conversation changed before dispatch."));
            }
            const sent = yield* owner.message(first.value.text, {
              ...first.value.options,
              *advance(settled) {
                if (
                  recover ||
                  family.stopped ||
                  !live ||
                  closing ||
                  held !== undefined ||
                  owner.loopStopped !== undefined ||
                  pending.length === 0 ||
                  owner.recoveryPending
                ) {
                  return Ok(undefined);
                }
                const ready = guard();
                if (!ready.ok) {
                  return ready;
                }
                family.finish(Ok(settled));
                return pending[0].activate(family);
              },
            });
            if (sent.ok && sent.value.failure !== undefined) {
              return Err(new SidekickOwnerError(sent.value.failure, sent.value, sent.value));
            }
            return sent;
          });
          returned = true;
        } catch (error) {
          // Thrown owner failures retain command authority rather than becoming resumable holds.
          result = Err(error instanceof Error ? error : new Error(String(error)));
          throw error;
        } finally {
          const loopStopped = !result.ok && result.error instanceof SidekickLoopStopped;
          if (!returned) {
            live = false;
          } else if (
            !result.ok &&
            !loopStopped &&
            !family.stopped &&
            held === undefined &&
            pending.length > 0
          ) {
            setHeld(
              Object.freeze({
                kind: "failure",
                reason:
                  result.error instanceof SidekickOwnerError &&
                  result.error.partial?.failure !== undefined
                    ? "Held · Sidekick reply failed"
                    : result.error.message,
              }),
            );
          }
          const unsent =
            loopStopped || (!result.ok && result.error instanceof SidekickStoppedUnsent);
          const kept = unsent && (!family.stopped || family.keepUnsent) && family.putBack();
          if (!kept) {
            family.finish(result);
          } else if (family.stopped) {
            setHeld(STOPPED);
            updated();
          }
          advance();
        }
      });
      return Ok(undefined);
    }
    if (recover) {
      if (!selected.ok) {
        return selected;
      }
      if (preparing !== undefined || admission.configuration !== undefined) {
        return Err(new Error("The Sidekick is already doing something you asked for."));
      }
      // Only an exchange already stopping can lend this Send a join to wait for.
      const previous = current;
      if (previous !== undefined && activeFamily?.stopped !== true) {
        return Err(new Error("The Sidekick is already working on a message."));
      }
      const joined = withResolvers<void>();
      explicitRecovery = joined;
      consented = false;
      setHeld(undefined);
      updated();
      const bound = () =>
        live &&
        !closing &&
        held === undefined &&
        recoveryCurrent() &&
        owner.reading.ok &&
        owner.reading.value.active === conversation;
      const refused = (
        failure = new Error("The recovery message or conversation changed before dispatch."),
      ): Result<never> =>
        Err(
          humanStopped
            ? new SidekickStopped("Sidekick was stopped before this message was sent.")
            : failure,
        );
      try {
        if (previous !== undefined) {
          yield* previous.completion;
        }
        if (!bound()) {
          return refused();
        }
        const reservation = admission.messageReservation(captured);
        if (!reservation.ok) {
          return reservation;
        }
        let activated = false;
        try {
          const prepared = yield* bindContinuation(bound);
          if (!prepared.ok) {
            return refused(prepared.error);
          }
          if (!bound()) {
            return refused();
          }
          const launched = launch({ reservation: reservation.value, recovery: prepared.value });
          if (!launched.ok) {
            return launched;
          }
          activated = true;
          return Ok(exchange);
        } finally {
          if (!activated) {
            admission.releaseMessage(reservation.value);
          }
        }
      } finally {
        explicitRecovery = undefined;
        updated();
        joined.resolve();
      }
    }
    if (retryWhileHeld) {
      const launched = launch(undefined);
      return launched.ok ? Ok(exchange) : launched;
    }
    if (pending.length === 0 && current === undefined) {
      association = owner.reading.ok ? owner.reading.value.active : association;
    }
    if (held === undefined && activeFamily?.holdRequested === true) {
      setHeld(STOPPED);
    }
    pending.push(entry);
    publish();
    advance();
    return Ok(exchange);
  }
  return dispatch;
}
