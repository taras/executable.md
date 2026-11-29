import { createSignal, ensure, race, resource, spawn, until, withResolvers } from "effection";
import type { Operation, Subscription } from "effection";
import { access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { watch } from "chokidar";

/**
 * How long after a notification a second read still catches an edit Chokidar
 * folded into it: it drops a change within 50 ms of the last one it reported,
 * and holds an unlink up to 100 ms waiting for a replacing add.
 */
export const TODO_WATCH_SETTLE_MS = 150;

export class TodoWatchError extends Error {
  override name = "TodoWatchError";
}

/**
 * Notifications that `todo.md` in one workspace may have changed.
 *
 * The file may be missing when the watch starts and appear, be replaced
 * atomically, disappear and reappear later. The workspace directory itself may
 * be missing too: a legacy execution has no paired directory until its first
 * explicit Sidekick message publishes one, and creating it here would turn that
 * execution into a broken pair. Until it exists, the nearest existing ancestor
 * is watched for the next missing component, one level at a time.
 * The subscription exists before the watcher reports ready, so a read taken
 * after this returns sees every edit that no later notification announces.
 */
export function* useTodoWatch(workspace: string): Operation<Subscription<void, void>> {
  return yield* resource<Subscription<void, void>>(function* (provide) {
    const changes = createSignal<void, void>();
    const subscription = yield* changes;
    const arrivals = createSignal<void, void>();
    const arrived = yield* arrivals;
    const failed = withResolvers<never>();
    const directory = resolve(workspace);
    const target = join(directory, "todo.md");
    let current: { readonly final: boolean; close(): Operation<void> } | undefined;
    // Registered before any watcher or transition exists, so it runs after
    // all of them have stopped: closing a watcher removes its listeners at
    // once, and only then do both streams end, with nothing left to send.
    yield* ensure(function* () {
      if (current !== undefined) {
        yield* current.close();
      }
      arrivals.close();
      changes.close();
    });

    // One non-recursive watch of the nearest existing directory on the way to
    // the workspace, passing only the one path that moves this watch forward:
    // todo.md once the workspace exists, the next missing component before.
    function* arm(): Operation<{ readonly final: boolean; close(): Operation<void> }> {
      let base = directory;
      let next: string | undefined;
      while (!(yield* present(base))) {
        next = base;
        base = dirname(base);
        if (base === next) {
          throw new TodoWatchError(`no ancestor of ${directory} exists to watch.`);
        }
      }
      const awaited = next ?? target;
      const watcher = watch(base, {
        depth: 0,
        ignored: (path) => path !== base && path !== awaited,
        ignoreInitial: true,
        persistent: true,
        usePolling: false,
        atomic: true,
      });
      const close = () => until(watcher.close());
      // Closed by the scope that armed it unless it is handed back, because a
      // failure or a halt before then leaves it with no other owner.
      let armed = false;
      yield* ensure(function* () {
        if (!armed) {
          yield* close();
        }
      });
      // Chokidar lets CHOKIDAR_USEPOLLING override the option above for every
      // watcher in the process; polling is what this watch exists to replace.
      if (watcher.options.usePolling) {
        throw new TodoWatchError(
          "CHOKIDAR_USEPOLLING enables polling, which the TODO watch does not use. " +
            "Unset it or set it to false and start the REPL again.",
        );
      }
      const ready = withResolvers<void>();
      watcher.on("error", (error) => {
        failed.reject(
          new TodoWatchError("todo.md can no longer be watched for changes.", { cause: error }),
        );
      });
      watcher.on("ready", () => ready.resolve());
      watcher.on("all", (_event, path) => {
        if (path !== awaited) {
          return;
        }
        if (next === undefined) {
          changes.send();
        } else {
          arrivals.send();
        }
      });
      yield* race([ready.operation, failed.operation]);
      // Initial entries are not reported, so a component created between the
      // existence check and readiness would otherwise never arrive.
      if (next !== undefined && (yield* present(next))) {
        arrivals.send();
      }
      armed = true;
      return { final: next === undefined, close };
    }

    current = yield* arm();
    if (!current.final) {
      yield* spawn(function* () {
        while (current !== undefined && !current.final) {
          const arrival = yield* race([arrived.next(), failed.operation]);
          if (arrival.done) {
            return;
          }
          // The deeper watch is ready before the shallower one closes, and
          // the notification after it covers whatever the workspace gained
          // while neither watch was looking at it.
          const previous = current;
          current = yield* arm();
          yield* previous.close();
          if (current.final) {
            changes.send();
          }
        }
      });
    }
    yield* provide({
      next: () => race([subscription.next(), failed.operation]),
    });
  });
}

function present(path: string): Operation<boolean> {
  return until(
    access(path).then(
      () => true,
      () => false,
    ),
  );
}
