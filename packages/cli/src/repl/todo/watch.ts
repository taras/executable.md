import {
  createContext,
  createSignal,
  ensure,
  race,
  resource,
  spawn,
  until,
  withResolvers,
} from "effection";
import type { Operation, Subscription } from "effection";
import { access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { FSWatcher } from "chokidar";

/**
 * How long after a notification a second read still catches an edit Chokidar
 * folded into it: it drops a change within 50 ms of the last one it reported,
 * and holds an unlink up to 100 ms waiting for a replacing add.
 */
export const TODO_WATCH_SETTLE_MS = 150;

export class TodoWatchError extends Error {
  override name = "TodoWatchError";
}

interface DirectoryWatch {
  base: string;
  target: string;
  ready(): void;
  changed(): void;
  failed(error: unknown): void;
}

type OpenDirectoryWatch = (watch: DirectoryWatch) => Operation<() => Operation<void>>;

export const TodoDirectoryWatch = createContext<OpenDirectoryWatch>(
  "executablemd:repl:TodoDirectoryWatch",
  openChokidarWatch,
);

function* openChokidarWatch(watch: DirectoryWatch): Operation<() => Operation<void>> {
  const watcher = new FSWatcher({
    depth: 0,
    ignored: (path) => path !== watch.base && path !== watch.target,
    ignoreInitial: true,
    persistent: true,
    usePolling: false,
    atomic: true,
  });
  const close = () => until(watcher.close());
  function changed(_event: string, path: string): void {
    if (path === watch.target) {
      watch.changed();
    }
  }
  yield* ensure(() => {
    watcher.off("error", watch.failed);
    watcher.off("ready", watch.ready);
    watcher.off("all", changed);
  });
  // Chokidar's environment override takes precedence over the option.
  if (watcher.options.usePolling) {
    throw new TodoWatchError(
      "CHOKIDAR_USEPOLLING enables polling, which the TODO watch does not use. " +
        "Unset it or set it to false and start the REPL again.",
    );
  }
  watcher.on("error", watch.failed);
  watcher.on("ready", watch.ready);
  watcher.on("all", changed);
  watcher.add(watch.base);
  return close;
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
    const open = yield* TodoDirectoryWatch.expect();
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
      const ready = withResolvers<void>();
      let close: (() => Operation<void>) | undefined;
      // Until the ready watch is handed back, this scope owns its cleanup.
      let armed = false;
      yield* ensure(function* () {
        if (!armed && close !== undefined) {
          yield* close();
        }
      });
      const final = next === undefined;
      close = yield* open({
        base,
        target: next ?? target,
        ready: () => ready.resolve(),
        changed() {
          if (final) {
            changes.send();
          } else {
            arrivals.send();
          }
        },
        failed(error) {
          failed.reject(
            new TodoWatchError("todo.md can no longer be watched for changes.", { cause: error }),
          );
        },
      });
      yield* race([ready.operation, failed.operation]);
      // Initial entries are not reported, so a component created between the
      // existence check and readiness would otherwise never arrive.
      if (next !== undefined && (yield* present(next))) {
        arrivals.send();
      }
      armed = true;
      return { final, close };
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
