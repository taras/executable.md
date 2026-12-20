/**
 * Preloaded into the real Bun driver to hold back one of the two signals a
 * PTY child's end produces, which Bun otherwise delivers together.
 *
 * `REPL_BENCH_HOLD=eof` delays the terminal's exit callback and
 * `REPL_BENCH_HOLD=exit` delays the process's `exited`, each by
 * `REPL_BENCH_HOLD_MS`. The child, its terminal and its output stay real; only
 * when the driver learns of the held signal changes.
 */
import process from "node:process";

interface Spawned {
  readonly pid: number;
  readonly terminal: unknown;
  readonly exited: Promise<number>;
  readonly signalCode: string | null;
  kill(signal: number): void;
}
interface SpawnOptions {
  terminal?: { exit?: () => void };
}
declare const Bun: { spawn(args: string[], options: SpawnOptions): Spawned };

const hold = process.env.REPL_BENCH_HOLD;
const delay = Number(process.env.REPL_BENCH_HOLD_MS ?? "0");

function later<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), delay));
}

if (hold === "eof" || hold === "exit") {
  const spawn = Bun.spawn.bind(Bun);
  Bun.spawn = (args, options) => {
    const terminal = options.terminal;
    if (terminal === undefined) {
      return spawn(args, options);
    }
    const ended = terminal.exit;
    const child = spawn(args, {
      ...options,
      terminal: {
        ...terminal,
        exit() {
          if (hold === "eof") {
            later(undefined).then(
              () => ended?.(),
              () => undefined,
            );
          } else {
            ended?.();
          }
        },
      },
    });
    const exited = hold === "exit" ? child.exited.then(later) : child.exited;
    return {
      pid: child.pid,
      terminal: child.terminal,
      exited,
      get signalCode() {
        return child.signalCode;
      },
      kill: (signal: number) => child.kill(signal),
    };
  };
}
