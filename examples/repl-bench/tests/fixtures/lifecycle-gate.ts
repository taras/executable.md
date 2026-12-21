/**
 * Preloaded into the real Bun driver to hold back part of what Bun delivers
 * for a PTY child.
 *
 * Bun otherwise delivers a child's two end signals together.
 * `REPL_BENCH_HOLD=eof` delays the terminal's exit callback and
 * `REPL_BENCH_HOLD=exit` delays the process's `exited`, each by
 * `REPL_BENCH_HOLD_MS`.
 *
 * `REPL_BENCH_HOLD=output` splits the first PTY read that contains
 * `REPL_BENCH_HOLD_AFTER`: the driver receives that read up to the end of the
 * text, and the rest of it `REPL_BENCH_HOLD_MS` later, as one paint that spans
 * two reads.
 *
 * The child, its terminal and its output stay real; only when the driver
 * learns of what was held changes.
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
  terminal?: { data?: (terminal: unknown, bytes: Uint8Array) => void; exit?: () => void };
}
declare const Bun: { spawn(args: string[], options: SpawnOptions): Spawned };

const hold = process.env.REPL_BENCH_HOLD;
const delay = Number(process.env.REPL_BENCH_HOLD_MS ?? "0");

function later<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), delay));
}

/** Where the first occurrence of `text` ends in `bytes`, or -1. */
function endOf(bytes: Uint8Array, text: Uint8Array): number {
  for (let start = 0; start + text.length <= bytes.length; start++) {
    if (text.every((byte, offset) => bytes[start + offset] === byte)) {
      return start + text.length;
    }
  }
  return -1;
}

if (hold === "eof" || hold === "exit" || hold === "output") {
  const after = new TextEncoder().encode(process.env.REPL_BENCH_HOLD_AFTER ?? "");
  let split = false;
  const spawn = Bun.spawn.bind(Bun);
  Bun.spawn = (args, options) => {
    const terminal = options.terminal;
    if (terminal === undefined) {
      return spawn(args, options);
    }
    const { data: read, exit: ended } = terminal;
    const child = spawn(args, {
      ...options,
      terminal: {
        ...terminal,
        data(pty, bytes) {
          const end = hold === "output" && !split && after.length > 0 ? endOf(bytes, after) : -1;
          if (end < 0 || end === bytes.length) {
            read?.(pty, bytes);
            return;
          }
          split = true;
          const rest = bytes.slice(end);
          // Scheduled before the head is delivered, so the rest follows it
          // before any timer the driver starts on seeing the head.
          later(undefined).then(
            () => read?.(pty, rest),
            () => undefined,
          );
          read?.(pty, bytes.slice(0, end));
        },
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
