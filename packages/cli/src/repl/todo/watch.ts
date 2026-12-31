import {
  createContext,
  createSignal,
  ensure,
  race,
  resource,
  spawn,
  suspend,
  withResolvers,
  type Operation,
  type Subscription,
  type Task,
} from "effection";
import { basename, dirname, resolve } from "node:path";
import {
  useTodoDirectory,
  todoDirectoryIdentity,
  type TodoDirectoryEvents,
} from "../../node-todo-watch.ts";

export const TODO_WATCH_SETTLE_MS = 150;

export class TodoWatchError extends Error {
  override name = "TodoWatchError";
}

export const TodoDirectoryWatch = createContext<(events: TodoDirectoryEvents) => Operation<void>>(
  "executablemd:repl:TodoDirectoryWatch",
  useTodoDirectory,
);

interface WatchLocation {
  base: string;
  identity: string;
  name: string;
}

function* locate(directory: string, file: string): Operation<WatchLocation> {
  let base = directory;
  let name = file;
  while (true) {
    const identity = yield* todoDirectoryIdentity(base);
    if (identity !== undefined) {
      return { base, identity, name };
    }
    const parent = dirname(base);
    if (parent === base) {
      throw new TodoWatchError(`No ancestor of ${directory} exists to watch.`);
    }
    name = basename(base);
    base = parent;
  }
}

function sameLocation(left: WatchLocation, right: WatchLocation): boolean {
  return left.base === right.base && left.identity === right.identity;
}

// The native backend can drop a queued event when another session changes its registrations.
const registrations = createSignal<symbol, never>();

/** The subscription is installed before the first source read. */
export function useTodoWatch(workspace: string): Operation<Subscription<void, void>> {
  return useFileWatch(workspace, "todo.md");
}

/** Every change to one named file, however it is replaced and whether or not it exists yet. */
export function useFileWatch(
  containing: string,
  file: string,
): Operation<Subscription<void, void>> {
  return resource(function* (provide) {
    const watchDirectory = yield* TodoDirectoryWatch.expect();
    const changes = createSignal<void, void>();
    const subscription = yield* changes;
    const failed = withResolvers<never>();
    const ready = withResolvers<void>();
    const directory = resolve(containing);
    let queued = false;
    let pending = withResolvers<void>();
    let dirty = false;
    const recheck = () => pending.resolve();
    const wake = () => {
      dirty = true;
      recheck();
    };

    const session = Symbol();
    const peers = yield* registrations;
    yield* ensure(() => {
      changes.close();
    });
    yield* spawn(function* () {
      while (true) {
        const event = yield* peers.next();
        if (event.done) {
          return;
        }
        if (event.value !== session) {
          wake();
        }
      }
    });

    yield* spawn(function* () {
      let location = yield* locate(directory, file);
      let previous: Task<void> | undefined;
      while (true) {
        const opened = withResolvers<void>();
        let problem: TodoWatchError | undefined;
        const owner = yield* spawn(function* () {
          let registered = false;
          // Runs after the adapter closes and joins its native watcher.
          yield* ensure(() => {
            if (registered) {
              registrations.send(session);
            }
          });
          function reportFailure(cause: unknown): void {
            problem ??= new TodoWatchError(`${file} cannot be watched for changes.`, { cause });
            recheck();
          }

          try {
            yield* watchDirectory({
              base: location.base,
              name: location.name,
              changed: wake,
              failed: reportFailure,
            });
            registered = true;
            const parent = dirname(location.base);
            // A watch can stick to a moved inode without reporting its own rename.
            if (problem === undefined && parent !== location.base) {
              yield* watchDirectory({
                base: parent,
                name: basename(location.base),
                changed: recheck,
                failed: reportFailure,
              });
            }
          } catch (cause) {
            reportFailure(cause);
          }
          if (registered) {
            registrations.send(session);
          }
          opened.resolve();
          yield* suspend();
        });
        yield* opened.operation;
        if (previous !== undefined) {
          yield* previous.halt();
          previous = undefined;
        }
        const next = yield* locate(directory, file);
        if (sameLocation(location, next) && problem === undefined) {
          ready.resolve();
        }

        let actual = next;
        while (sameLocation(location, actual)) {
          if (problem !== undefined) {
            failed.reject(problem);
            return;
          }
          yield* pending.operation;
          pending = withResolvers<void>();
          const reread = dirty;
          dirty = false;
          actual = yield* locate(directory, file);
          if (problem === undefined && sameLocation(location, actual) && reread && !queued) {
            queued = true;
            changes.send();
          }
        }

        location = actual;
        previous = owner;
        // Handoff also covers changes made before the deeper registration.
        wake();
      }
    });

    yield* race([ready.operation, failed.operation]);
    yield* provide({
      *next() {
        const result = yield* race([subscription.next(), failed.operation]);
        queued = false;
        return result;
      },
    });
  });
}
