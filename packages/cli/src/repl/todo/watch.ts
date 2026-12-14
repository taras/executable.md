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
  openTodoDirectory,
  todoDirectoryIdentity,
  type TodoDirectoryEvents,
} from "../../node-todo-watch.ts";

export const TODO_WATCH_SETTLE_MS = 150;

export class TodoWatchError extends Error {
  override name = "TodoWatchError";
}

export const TodoDirectoryWatch = createContext<(events: TodoDirectoryEvents) => Operation<void>>(
  "executablemd:repl:TodoDirectoryWatch",
  openTodoDirectory,
);

interface WatchLocation {
  base: string;
  identity: string;
  name: string;
}

function* locate(workspace: string): Operation<WatchLocation> {
  let base = workspace;
  let name = "todo.md";
  while (true) {
    const identity = yield* todoDirectoryIdentity(base);
    if (identity !== undefined) {
      return { base, identity, name };
    }
    const parent = dirname(base);
    if (parent === base) {
      throw new TodoWatchError(`No ancestor of ${workspace} exists to watch.`);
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
  return resource(function* (provide) {
    const open = yield* TodoDirectoryWatch.expect();
    const changes = createSignal<void, void>();
    const subscription = yield* changes;
    const failed = withResolvers<never>();
    const ready = withResolvers<void>();
    const directory = resolve(workspace);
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
      let location = yield* locate(directory);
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
          function* watchDirectory(
            base: string,
            name: string,
            changed: () => void,
          ): Operation<void> {
            const watching = withResolvers<void>();
            yield* open({
              base,
              name,
              ready() {
                registered = true;
                watching.resolve();
              },
              changed,
              failed(cause) {
                problem ??= new TodoWatchError("todo.md cannot be watched for changes.", { cause });
                watching.resolve();
                recheck();
              },
            });
            yield* watching.operation;
          }

          yield* watchDirectory(location.base, location.name, wake);
          const parent = dirname(location.base);
          // A watch can stick to a moved inode without reporting its own rename.
          if (problem === undefined && parent !== location.base) {
            yield* watchDirectory(parent, basename(location.base), recheck);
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
        const next = yield* locate(directory);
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
          actual = yield* locate(directory);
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
