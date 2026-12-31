import { ensure, scoped, withResolvers } from "effection";
import type { Operation } from "effection";

/**
 * Run each piece of work alone, in the order it was asked for.
 *
 * A caller halted while it waits gives up its place, and one halted during its
 * turn hands the next one on once its work has come down.
 */
export function turns(): <T>(work: () => Operation<T>) => Operation<T> {
  const waiting: { owning: boolean; readonly ready: ReturnType<typeof withResolvers<void>> }[] = [];
  let taken = false;
  return (work) =>
    scoped(function* () {
      const turn = { owning: !taken, ready: withResolvers<void>() };
      yield* ensure(() => {
        if (!turn.owning) {
          waiting.splice(waiting.indexOf(turn), 1);
          return;
        }
        const next = waiting.shift();
        taken = next !== undefined;
        if (next !== undefined) {
          next.owning = true;
          next.ready.resolve();
        }
      });
      if (taken) {
        waiting.push(turn);
        yield* turn.ready.operation;
      }
      taken = true;
      return yield* scoped(work);
    });
}
