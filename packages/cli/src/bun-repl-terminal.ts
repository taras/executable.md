/**
 * The REPL's terminal on Bun.
 *
 * Named for its runtime because every line of it is a Node-compatible capability Bun implements: the
 * stream's own reported width and height, `setRawMode` on the tty read stream,
 * the `SIGWINCH` process event, and the two writes. Nothing registers it —
 * `bun-host.ts` installs it when the REPL opens, or when a command asks a
 * question in its terminal, so one that asks nothing never touches raw mode.
 *
 * Standard input is a single source, so one subscriber consumes it; a second
 * would be a second decoder racing the first for the same bytes, which is not
 * something this REPL does.
 */

import { writeSync } from "node:fs";
import process from "node:process";
import type { Operation, Stream } from "effection";
import {
  installReplTerminal,
  nodeInputStream,
  type TerminalOutput,
  writeThrough,
} from "./repl/terminal-host.ts";
import type { ReplTerminalSize } from "./repl/terminal.ts";

/** Install the Bun-backed terminal for the calling scope. */
export function useBunReplTerminal(output: TerminalOutput = "stdout"): Operation<void> {
  const drawn = process[output];
  return installReplTerminal({
    interactive(): boolean {
      // Both ends, because the REPL reads keys from one and draws frames on
      // the other: a redirected half is a half this product cannot run on.
      return process.stdin.isTTY === true && drawn.isTTY === true;
    },
    size(): ReplTerminalSize {
      return { columns: drawn.columns, rows: drawn.rows };
    },
    write(bytes: Uint8Array): Operation<void> {
      return writeThrough((chunk, done) => drawn.write(chunk, done), bytes);
    },
    writeNow(bytes: Uint8Array): void {
      // Synchronous on purpose: the final reset must land as one uninterrupted
      // act, and a suspension here would let another teardown step write over a
      // half-restored terminal. Written to the descriptor rather than the stream
      // because the stream may still be holding buffered output of its own.
      // oxlint-disable-next-line local/no-sync-filesystem
      writeSync(output === "stdout" ? 1 : 2, bytes);
    },
    setRaw(raw: boolean): void {
      process.stdin.setRawMode(raw);
    },
    input(): Stream<Uint8Array, void> {
      return nodeInputStream(process.stdin);
    },
    onResize(listener: () => void): () => void {
      process.on("SIGWINCH", listener);
      return () => {
        process.off("SIGWINCH", listener);
      };
    },
  });
}
