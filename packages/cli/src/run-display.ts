/**
 * What one `xmd run` or `xmd plan` shows, and who has its terminal while it does.
 *
 * Everything the command writes goes through here, because a question is drawn
 * under the output so far and nothing may be written into it. While a question
 * is on the screen the rest of the document may still be running, so what it
 * writes is kept back, in order, and shown when the question is over.
 *
 * The keyboard has one owner at a time as well. Two questions asked at once are
 * shown one after the other, and an Agent's permission prompt waits its turn:
 * it reads the same keyboard and echoes what is typed, which would put a
 * password on the screen.
 */

import { Stdio } from "@effectionx/process";
import { Agent } from "@executablemd/agent/api";
import { ensure, type Operation, resource, type Result, scoped, withResolvers } from "effection";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { writeThrough } from "./repl/terminal-host.ts";
import { deliverWhole, type DeliverySink } from "./stdout-delivery.ts";

export interface RunDisplay {
  /** Write to standard output, now or once the question on the screen is over. */
  out(text: string): Operation<void>;
  /** The same, for standard error. */
  err(text: string): Operation<void>;
  /** Show bytes through the write given, in the same order as everything else. */
  show(bytes: string | Uint8Array, write: () => Operation<void>): Operation<void>;
  /** Wait for the keyboard, and keep it for the calling scope. */
  turn(): Operation<void>;
  /**
   * Keep back what is written until the calling scope ends.
   *
   * Everything written before has reached the terminal by then. Returns the
   * line breaks that put one blank line under it.
   */
  hold(): Operation<string>;
}

export function createRunDisplay(): RunDisplay {
  let held: (() => Operation<void>)[] | undefined;
  let owner: object | undefined;
  const waiting = new Set<() => void>();
  const decoder = new TextDecoder();
  // The last characters shown, which say how far down the next line starts.
  let tail = "\n\n";

  function* shown(bytes: string | Uint8Array, write: () => Operation<void>): Operation<void> {
    const text = typeof bytes === "string" ? bytes : decoder.decode(bytes, { stream: true });
    tail = (tail + stripVTControlCharacters(text).replaceAll("\r", "")).slice(-2);
    yield* write();
  }

  function* show(bytes: string | Uint8Array, write: () => Operation<void>): Operation<void> {
    if (held !== undefined) {
      held.push(() => shown(bytes, write));
      return;
    }
    yield* shown(bytes, write);
  }

  return {
    show,
    *out(text) {
      yield* show(text, function* () {
        process.stdout.write(text);
      });
    },
    *err(text) {
      yield* show(text, function* () {
        process.stderr.write(text);
      });
    },
    turn() {
      return resource<void>(function* (provide) {
        const own = {};
        yield* ensure(() => {
          if (owner === own) {
            owner = undefined;
            for (const wake of waiting) {
              wake();
            }
          }
        });
        while (owner !== undefined) {
          const free = withResolvers<void>();
          waiting.add(free.resolve);
          try {
            yield* free.operation;
          } finally {
            waiting.delete(free.resolve);
          }
        }
        owner = own;
        yield* provide();
      });
    },
    hold() {
      return resource<string>(function* (provide) {
        const own: (() => Operation<void>)[] = [];
        yield* ensure(function* () {
          if (held !== own) {
            return;
          }
          // Still held while these are written, so nothing gets in front of them.
          for (let next = own.shift(); next !== undefined; next = own.shift()) {
            yield* next();
          }
          held = undefined;
        });
        held = own;
        const nothing = new Uint8Array();
        yield* writeThrough((chunk, done) => process.stdout.write(chunk, done), nothing);
        yield* writeThrough((chunk, done) => process.stderr.write(chunk, done), nothing);
        const gap = tail === "\n\n" ? "" : tail.endsWith("\n") ? "\r\n" : "\r\n\r\n";
        // A question leaves one blank line under itself.
        tail = "\n\n";
        yield* provide(gap);
      });
    },
  };
}

/**
 * Deliver text in the display's order, and answer with what its write came to.
 *
 * Text kept back by a question has not been taken by anyone yet, so this waits
 * for it: a stream that refuses it afterwards still fails its caller.
 */
export function* deliverShown(
  display: RunDisplay,
  text: string,
  sink: DeliverySink,
): Operation<Result<void>> {
  const written = withResolvers<Result<void>>();
  yield* display.show(text, function* () {
    written.resolve(yield* deliverWhole(text, sink));
  });
  return yield* written.operation;
}

/** Send what commands print through this display, and permission prompts to its keyboard. */
export function* installRunDisplay(display: RunDisplay): Operation<void> {
  // Beneath whatever a command's own scope puts around its output. Those layers
  // end with the command, and what is kept back here is written after that.
  yield* Stdio.around(
    {
      *stdout([bytes], next) {
        yield* display.show(bytes, () => next(bytes));
      },
      *stderr([bytes], next) {
        yield* display.show(bytes, () => next(bytes));
      },
    },
    { at: "min" },
  );
  yield* Agent.around({
    *requestPermission([request], next) {
      return yield* scoped(function* () {
        yield* display.turn();
        return yield* next(request);
      });
    },
  });
}
