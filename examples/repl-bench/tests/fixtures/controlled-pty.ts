/**
 * Replaces the driver's child and its PTY at the `Bun.spawn` boundary, so a
 * test decides what the terminal prints and which end signal comes first.
 */
import { ensure, type Operation } from "effection";
import process from "node:process";

interface PtyHandle {
  write(input: string | Uint8Array): void;
  resize(columns: number, rows: number): void;
  close(): void;
}
interface SpawnedChild {
  pid: number;
  terminal: PtyHandle;
  exited: Promise<number>;
  signalCode: string | null;
  kill(signal: number): void;
}
interface SpawnOptions {
  terminal?: {
    readonly data: (terminal: PtyHandle, bytes: Uint8Array) => void;
    readonly exit: () => void;
  };
}
declare const Bun: {
  spawn(args: string[], options: SpawnOptions): SpawnedChild;
};

export interface ControlledPty {
  deliver(chunk: string): void;
  /** End the terminal, as its EOF does, without an exit status. */
  eof(): void;
  /** Exit the child without ending its terminal. */
  exit(code: number): void;
}

/** Control the next child spawned with a terminal in this scope. */
export function* useControlledPty(): Operation<ControlledPty> {
  const encoder = new TextEncoder();
  const exited = Promise.withResolvers<number>();
  let terminal: SpawnOptions["terminal"];
  let ended = false;
  function eof(): void {
    if (!ended) {
      ended = true;
      terminal?.exit();
    }
  }
  function finish(): void {
    exited.resolve(0);
    eof();
  }
  const handle: PtyHandle = { write() {}, resize() {}, close: finish };
  const realSpawn = Bun.spawn.bind(Bun);
  yield* ensure(() => {
    Bun.spawn = realSpawn;
  });
  Bun.spawn = (args, options) => {
    if (options.terminal === undefined) {
      return realSpawn(args, options);
    }
    terminal = options.terminal;
    return {
      pid: process.pid,
      terminal: handle,
      exited: exited.promise,
      signalCode: null,
      kill: finish,
    };
  };
  return {
    deliver(chunk) {
      if (terminal === undefined) {
        throw new Error("useDriver did not open a PTY");
      }
      if (!ended) {
        terminal.data(handle, encoder.encode(chunk));
      }
    },
    eof,
    exit: (code) => exited.resolve(code),
  };
}
