import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { ensure, resource, until, withResolvers, type Operation } from "effection";

export interface TodoDirectoryEvents {
  base: string;
  name: string;
  changed(): void;
  failed(error: unknown): void;
}

export function useTodoDirectory(events: TodoDirectoryEvents): Operation<void> {
  return resource(function* (provide) {
    let watcher: FSWatcher | undefined;
    let closing = false;
    let closed = false;
    const ended = withResolvers<void>();

    function change(kind: string, filename: string | null): void {
      // Some backends name only the source of a rename over todo.md.
      if (
        !closing &&
        (kind === "rename" ||
          !filename ||
          filename === events.name ||
          filename === basename(events.base))
      ) {
        events.changed();
      }
    }

    function error(cause: unknown): void {
      if (!closing) {
        events.failed(cause);
      }
    }

    function close(): void {
      closed = true;
      ended.resolve();
      if (!closing) {
        events.failed(new Error("TODO directory watcher closed"));
      }
    }

    yield* ensure(function* () {
      closing = true;
      if (watcher !== undefined) {
        try {
          if (!closed) {
            watcher.close();
            yield* ended.operation;
          }
        } finally {
          watcher.off("change", change);
          watcher.off("error", error);
          watcher.off("close", close);
        }
      }
    });

    watcher = watch(events.base, { recursive: false, encoding: "utf8" });
    watcher.on("close", close);
    watcher.on("error", error);
    watcher.on("change", change);
    yield* provide(undefined);
  });
}

export function* todoDirectoryIdentity(path: string): Operation<string | undefined> {
  try {
    const info = yield* until(stat(path, { bigint: true }));
    return info.isDirectory() ? `${info.dev}:${info.ino}` : undefined;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return undefined;
    }
    throw error;
  }
}
