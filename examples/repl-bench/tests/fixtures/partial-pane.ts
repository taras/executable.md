/**
 * Exercises `useDriver` directly at its `Bun.spawn` PTY boundary so one paint
 * arrives in caller-chosen fragments after `read-round-pane` is already
 * waiting.
 */
import { action, ensure, main, scoped, spawn } from "effection";
import process from "node:process";
import { z } from "zod";
import { useDriver } from "../../lib/driver-bun.ts";
import { launch } from "../../lib/protocol.ts";

interface PtyHandle {
  write(input: string | Uint8Array): void;
  resize(columns: number, rows: number): void;
  close(): void;
}
interface TerminalCallbacks {
  readonly data: (terminal: PtyHandle, bytes: Uint8Array) => void;
  readonly exit: () => void;
}
interface SpawnedChild {
  pid: number;
  terminal: PtyHandle;
  exited: Promise<number>;
  signalCode: string | null;
  kill(signal: number): void;
}
interface SpawnOptions {
  terminal?: TerminalCallbacks;
}
declare const Bun: {
  spawn(args: string[], options: SpawnOptions): SpawnedChild;
};

const scenarioSchema = z.object({
  text: z.string().min(1),
  head: z.array(z.string()).min(1),
  tail: z.array(z.string()).min(1),
});

function microtask() {
  return action<void>((resolve) => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        resolve();
      }
    });
    return () => {
      active = false;
    };
  });
}

main(function* ([rawOptions, rawScenario]) {
  const options = launch.parse(JSON.parse(rawOptions ?? ""));
  const scenario = scenarioSchema.parse(JSON.parse(rawScenario ?? ""));
  const encoder = new TextEncoder();
  let deliver: ((chunk: string) => void) | undefined;
  let pane: unknown;

  yield* scoped(function* () {
    const realSpawn = Bun.spawn.bind(Bun);
    yield* ensure(() => {
      Bun.spawn = realSpawn;
    });
    Bun.spawn = (args, spawnOptions) => {
      const callbacks = spawnOptions.terminal;
      if (callbacks === undefined) {
        return realSpawn(args, spawnOptions);
      }
      const { data, exit } = callbacks;
      let ended = false;
      let resolveExited: ((code: number) => void) | undefined;
      const exited = new Promise<number>((resolve) => {
        resolveExited = resolve;
      });
      function finish(): void {
        if (ended) {
          return;
        }
        ended = true;
        resolveExited?.(0);
        exit();
      }
      const pty: PtyHandle = {
        write() {},
        resize() {},
        close() {
          finish();
        },
      };
      deliver = (chunk: string) => {
        if (!ended) {
          data(pty, encoder.encode(chunk));
        }
      };
      return {
        pid: process.pid,
        terminal: pty,
        exited,
        signalCode: null,
        kill() {
          finish();
        },
      };
    };

    const driver = yield* useDriver(options);
    if (deliver === undefined) {
      throw new Error("useDriver did not open a PTY");
    }
    const reading = yield* spawn(() =>
      driver.execute({ action: "read-round-pane", text: scenario.text }),
    );
    for (const chunk of scenario.head) {
      deliver(chunk);
      yield* microtask();
    }
    for (const chunk of scenario.tail) {
      deliver(chunk);
      yield* microtask();
    }
    pane = yield* reading;
  });

  process.stdout.write(`${JSON.stringify(pane)}\n`);
});
