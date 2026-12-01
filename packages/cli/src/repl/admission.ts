/**
 * What admits a provisional session: work that went beyond the retained prefix.
 *
 * A session reconstructing from history is provisional until something proves
 * the run reached new work — a queued Agent turn, a question, a fresh record.
 * The announcement that proves it is sent on a `Signal`, and a Signal delivers
 * only to subscriptions that are already active: whatever it sends before one
 * exists is dropped, not buffered.
 *
 * `spawn()` returns before its child body has run, so a consumer that
 * subscribes as its first act subscribes a turn too late. The subscription
 * therefore belongs to the caller, which creates it before starting the work
 * that can announce; this consumer only iterates what it was handed. Values
 * sent after `yield* stream` returns are queued for that active subscription
 * even while the consumer has not begun reading, which is exactly the window
 * this closes.
 */

import type { Operation, Subscription } from "effection";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { DurableContext, ephemeral } from "@executablemd/durable-streams";
import { Component } from "@executablemd/core";

/** Check the entry’s own replay position when its authored work starts. */
export function resumedEntryAdmission(
  admit: () => void,
): ExecutionInstallation & { entering(): void } {
  let root: DurableContext | undefined;
  function entering(): void {
    if (
      root !== undefined &&
      root.durability?.failure === undefined &&
      root.replayIndex.peekYield(root.coroutineId) === undefined &&
      root.replayIndex.firstUnaligned(root.coroutineId) === undefined
    ) {
      root = undefined;
      admit();
    }
  }
  return {
    entering,
    *prepare() {
      // A nested execution or a child coroutine can enter a block. The prefix
      // that must have replayed belongs to the entry's own root.
      root = yield* ephemeral(DurableContext.expect());
    },
    *install() {
      yield* Component.around({
        applyModifiers(args, next) {
          entering();
          return next(...args);
        },
        applyBoundModifiers(args, next) {
          entering();
          return next(...args);
        },
      });
    },
  };
}

/**
 * Drain an already-active subscription, admitting once per value it carries.
 *
 * Generic on purpose: what counts as admitting work is decided by filtering
 * the stream before it is subscribed, which is the caller's business and
 * happens in the caller's scope. This only reads what it was handed.
 *
 * Takes the subscription rather than the stream, so there is no way to write
 * the consumer that creates its own: the race this exists to prevent cannot be
 * reintroduced without changing the signature.
 */
export function consumeAdmissions<T>(
  subscription: Subscription<T, never>,
  admit: () => void,
): () => Operation<void> {
  return function* (): Operation<void> {
    let next = yield* subscription.next();
    while (!next.done) {
      admit();
      next = yield* subscription.next();
    }
  };
}
