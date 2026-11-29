import { createSignal, ensure, race, resource, until, withResolvers } from "effection";
import type { Operation, Subscription } from "effection";
import { join } from "node:path";
import { watch } from "chokidar";

export class TodoWatchError extends Error {
  override name = "TodoWatchError";
}

/**
 * Notifications that `todo.md` in one workspace may have changed.
 *
 * The file is watched by its direct path so it may be missing when the watch
 * starts and appear, be replaced atomically, disappear and reappear later.
 * The subscription exists before the watcher reports ready, so a read taken
 * after this returns sees every edit that no later notification announces.
 */
export function* useTodoWatch(workspace: string): Operation<Subscription<void, never>> {
  return yield* resource<Subscription<void, never>>(function* (provide) {
    const changes = createSignal<void, never>();
    const subscription = yield* changes;
    const ready = withResolvers<void>();
    const failed = withResolvers<never>();
    const watcher = watch(join(workspace, "todo.md"), {
      ignoreInitial: true,
      persistent: true,
      usePolling: false,
      atomic: true,
    });
    yield* ensure(function* () {
      yield* until(watcher.close());
    });
    // Chokidar lets CHOKIDAR_USEPOLLING override the option above for every
    // watcher in the process; polling is what this watch exists to replace.
    if (watcher.options.usePolling) {
      throw new TodoWatchError(
        "CHOKIDAR_USEPOLLING enables polling, which the TODO watch does not use. " +
          "Unset it or set it to false and start the REPL again.",
      );
    }
    watcher.on("error", (error) => {
      failed.reject(
        new TodoWatchError("todo.md can no longer be watched for changes.", { cause: error }),
      );
    });
    watcher.on("ready", () => ready.resolve());
    watcher.on("all", () => changes.send());
    yield* race([ready.operation, failed.operation]);
    yield* provide({
      next: () => race([subscription.next(), failed.operation]),
    });
  });
}
