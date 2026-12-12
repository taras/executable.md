import {
  createContext,
  createSignal,
  ensure,
  race,
  resource,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation, Subscription, Task } from "effection";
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

type OpenDirectoryWatch = (watch: DirectoryWatch) => Operation<void>;

export const TodoDirectoryWatch = createContext<OpenDirectoryWatch>(
  "executablemd:repl:TodoDirectoryWatch",
  openChokidarWatch,
);

function* openChokidarWatch(watch: DirectoryWatch): Operation<void> {
  let watcher: FSWatcher | undefined;
  const { ready, failed } = watch;
  function changed(_event: string, path: string): void {
    if (path === watch.target) {
      watch.changed();
    }
  }
  yield* ensure(function* () {
    if (watcher !== undefined) {
      try {
        yield* until(watcher.close());
      } finally {
        watcher.off("error", failed);
        watcher.off("ready", ready);
        watcher.off("all", changed);
      }
    }
  });
  watcher = new FSWatcher({
    depth: 0,
    ignored: (path) => path !== watch.base && path !== watch.target,
    ignoreInitial: true,
    persistent: true,
    usePolling: false,
    atomic: true,
  });
  // Chokidar's environment override takes precedence over the option.
  if (watcher.options.usePolling) {
    throw new TodoWatchError(
      "CHOKIDAR_USEPOLLING enables polling, which the TODO watch does not use. " +
        "Unset it or set it to false and start the REPL again.",
    );
  }
  watcher.on("error", failed);
  watcher.on("ready", ready);
  watcher.on("all", changed);
  watcher.add(watch.base);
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
    yield* ensure(() => {
      arrivals.close();
      changes.close();
    });

    function* arm(): Operation<{ final: boolean; owner: Task<void> }> {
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
      const final = next === undefined;
      const owner = yield* spawn(function* () {
        yield* open({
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
        yield* suspend();
      });
      yield* race([ready.operation, failed.operation]);
      // Initial entries are not reported, so a component created between the
      // existence check and readiness would otherwise never arrive.
      if (next !== undefined && (yield* present(next))) {
        arrivals.send();
      }
      return { final, owner };
    }

    const initialized = withResolvers<void>();
    yield* spawn(function* () {
      let current = yield* arm();
      initialized.resolve();
      while (!current.final) {
        const arrival = yield* race([arrived.next(), failed.operation]);
        if (arrival.done) {
          return;
        }
        // Make the deeper watch ready before releasing the previous one.
        const previous = current;
        current = yield* arm();
        yield* previous.owner.halt();
        if (current.final) {
          changes.send();
        }
      }
      yield* suspend();
    });
    yield* initialized.operation;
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
