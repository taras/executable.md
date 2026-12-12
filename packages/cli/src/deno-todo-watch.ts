import { basename, join } from "node:path";
import { realpath } from "node:fs/promises";
import process from "node:process";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { ensure, run, until } from "effection";
import type { Operation } from "effection";
import { once } from "@effectionx/node/events";
import { z } from "zod";
import { TodoDirectoryWatch } from "./repl/todo/watch.ts";

const Failure = z.object({ error: z.string() });
const Request = z.object({ base: z.string(), target: z.string() });

interface DirectoryEvent {
  kind: string;
  paths: string[];
  flag?: "rescan";
}

interface WatchedDirectory extends AsyncIterable<DirectoryEvent> {
  close(): void;
}

interface DenoWatchHost {
  watchFs(path: string, options: { recursive: boolean }): WatchedDirectory;
}

function hasWatchFs(host: unknown): host is DenoWatchHost {
  return (
    typeof host === "object" && host !== null && typeof Reflect.get(host, "watchFs") === "function"
  );
}

export function* installDenoTodoWatch(): Operation<void> {
  if (process.platform !== "darwin") {
    return;
  }

  yield* TodoDirectoryWatch.set(function* (watch) {
    let worker: Worker | undefined;
    function message(value: unknown): void {
      if (value === "ready") {
        watch.ready();
      } else if (value === "changed") {
        watch.changed();
      } else {
        const result = Failure.safeParse(value);
        watch.failed(
          new Error(result.success ? result.data.error : "Unexpected TODO watcher message"),
        );
      }
    }

    let closing = false;
    function stopped(code: number): void {
      if (!closing) {
        watch.failed(new Error(`TODO directory watcher exited (${code})`));
      }
    }
    const failed = watch.failed;
    yield* ensure(function* () {
      if (worker !== undefined) {
        closing = true;
        try {
          yield* until(worker.terminate());
        } finally {
          worker.off("message", message);
          worker.off("error", failed);
          worker.off("exit", stopped);
        }
      }
    });
    // Deno shares an FSEvents stream inside an isolate. Adding or removing a
    // watch can lose pending events for other subscriptions on that stream.
    worker = new Worker(new URL(import.meta.url));
    worker.on("message", message);
    worker.on("error", failed);
    worker.on("exit", stopped);
    // Worker threads communicate with their own isolate, without an origin.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    worker.postMessage({ base: watch.base, target: watch.target });
  });
}

if (!isMainThread && parentPort !== null) {
  const port = parentPort;
  run(function* () {
    try {
      const [request] = yield* once<MessageEvent[]>(port, "message");
      const { base, target } = Request.parse(request.data);
      const host: unknown = Reflect.get(globalThis, "Deno");
      if (!hasWatchFs(host)) {
        throw new Error("The Deno directory watcher is unavailable");
      }
      const directory = yield* until(realpath(base));
      const path = join(directory, basename(target));
      let watcher: WatchedDirectory | undefined;
      yield* ensure(() => {
        watcher?.close();
      });
      watcher = host.watchFs(directory, { recursive: false });
      port.postMessage("ready");
      const events = watcher[Symbol.asyncIterator]();
      while (true) {
        const event = yield* until(events.next());
        if (event.done) {
          throw new Error("TODO directory watch ended");
        }
        const { kind, paths, flag } = event.value;
        if (
          kind !== "access" &&
          (flag === "rescan" || paths.includes(path) || paths.includes(directory))
        ) {
          port.postMessage("changed");
        }
      }
    } catch (error) {
      port.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
  });
}
