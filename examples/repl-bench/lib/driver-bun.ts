import { ensureDir, exists, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { keyToAnsi, parseKey, screenshotSvg } from "@termless/core";
import { createXtermBackend } from "@termless/xtermjs";
import {
  all,
  ensure,
  type Operation,
  race,
  resource,
  sleep,
  scoped,
  spawn,
  until,
  withResolvers,
} from "effection";
import process from "node:process";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { ReplClock } from "../../../packages/cli/src/repl/frame.ts";
import { decodeLocation } from "../../../packages/cli/src/repl/route.ts";
import {
  privateDataEnvironment,
  type DriverCommand,
  type Launch,
  type Point,
  type WaitOptions,
} from "./protocol.ts";
import { readyTimeoutMessage, viewport } from "./screen.ts";

interface Pty {
  write(input: string | Uint8Array): void;
  resize(columns: number, rows: number): void;
  close(): void;
}
interface PtyChild {
  pid: number;
  terminal: Pty;
  exited: Promise<number>;
  signalCode: string | null;
  kill(signal: number): void;
}
// Bun's PTY API is confined to this runtime entry point. Deno typechecks its consumers too.
declare const Bun: {
  spawn(
    args: string[],
    options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      terminal: {
        cols: number;
        rows: number;
        data(terminal: Pty, bytes: Uint8Array): void;
        exit(): void;
      };
    },
  ): PtyChild;
  write(path: string, data: Uint8Array): Promise<number>;
};

const START_TIMEOUT = 15_000;
// What an attached launch does before its first frame, one after the other. On a
// REPL slowed six times these take up to 13, 21 and 1 seconds. Together they allow
// 50 seconds, which a Test around an attached launch has to outlast.
const ATTACHED_START = { terminal: 15_000, attachment: 30_000, frame: 5_000 };
const ACTION_TIMEOUT = 5_000;
// Give ACPX's bounded active-turn and agent retirement time to finish before forcing REPL exit.
const SCRIPTED_STOP_GRACE = 10_000;

// How much of a child's final words an exit report quotes.
const FINAL_OUTPUT_LIMIT = 4_000;
// How long an exit report waits for the end it has not yet seen, so a late
// exit code or final output can join it without either end being required.
const EXIT_DRAIN = 500;
const SYNC_MODE = 2026;
const MAX_PENDING_CSI = 64;

/** Whether a DEC private mode CSI (`ESC [ ? <params> h/l`) names mode 2026. */
function namesSyncMode(sequence: readonly number[]): boolean {
  let value = 0;
  let hasDigits = false;
  for (let index = 3; index < sequence.length - 1; index += 1) {
    const byte = sequence[index];
    if (byte === 0x3b) {
      if (hasDigits && value === SYNC_MODE) {
        return true;
      }
      value = 0;
      hasDigits = false;
    } else {
      value = value * 10 + (byte - 0x30);
      hasDigits = true;
    }
  }
  return hasDigits && value === SYNC_MODE;
}

/**
 * Buffers DEC mode 2026 synchronized updates (`CSI ?2026h` .. `CSI ?2026l`)
 * across arbitrary PTY byte chunks so the emulator applies each frame whole
 * when its closing `CSI ?2026l` arrives.
 */
function createSyncOutputBuffer(onReady: (bytes: Uint8Array) => void) {
  let synchronized = false;
  let pending: number[] = [];
  let held: number[] = [];

  function emitHeld(): boolean {
    if (held.length === 0) {
      return false;
    }
    const batch = Uint8Array.from(held);
    held = [];
    onReady(batch);
    return true;
  }

  function appendPending(immediate: number[]): void {
    const target = synchronized ? held : immediate;
    for (const byte of pending) {
      target.push(byte);
    }
    pending = [];
  }

  return {
    push(bytes: Uint8Array): boolean {
      let emitted = false;
      let immediate: number[] = [];
      function flushImmediate(): void {
        if (immediate.length === 0) {
          return;
        }
        const batch = Uint8Array.from(immediate);
        immediate = [];
        onReady(batch);
        emitted = true;
      }

      for (const byte of bytes) {
        if (pending.length === 0) {
          if (byte === 0x1b) {
            pending.push(byte);
          } else if (synchronized) {
            held.push(byte);
          } else {
            immediate.push(byte);
          }
          continue;
        }
        if (pending.length === 1) {
          if (byte === 0x5b) {
            pending.push(byte);
            continue;
          }
          appendPending(immediate);
          if (byte === 0x1b) {
            pending.push(byte);
          } else if (synchronized) {
            held.push(byte);
          } else {
            immediate.push(byte);
          }
          continue;
        }
        if (pending.length === 2) {
          if (byte === 0x3f) {
            pending.push(byte);
            continue;
          }
          appendPending(immediate);
          if (byte === 0x1b) {
            pending.push(byte);
          } else if (synchronized) {
            held.push(byte);
          } else {
            immediate.push(byte);
          }
          continue;
        }
        if ((byte >= 0x30 && byte <= 0x39) || byte === 0x3b) {
          pending.push(byte);
          if (pending.length >= MAX_PENDING_CSI) {
            appendPending(immediate);
          }
          continue;
        }
        if (byte === 0x68 || byte === 0x6c) {
          pending.push(byte);
          if (namesSyncMode(pending)) {
            if (byte === 0x68) {
              if (!synchronized) {
                flushImmediate();
                synchronized = true;
              }
              appendPending(immediate);
            } else if (synchronized) {
              appendPending(immediate);
              synchronized = false;
              if (emitHeld()) {
                emitted = true;
              }
            } else {
              appendPending(immediate);
            }
          } else {
            appendPending(immediate);
          }
          continue;
        }
        appendPending(immediate);
        if (byte === 0x1b) {
          pending.push(byte);
        } else if (synchronized) {
          held.push(byte);
        } else {
          immediate.push(byte);
        }
      }
      if (!synchronized) {
        flushImmediate();
      }
      return emitted;
    },
    flush(): boolean {
      const target: number[] = [];
      appendPending(target);
      if (synchronized) {
        synchronized = false;
        return emitHeld();
      }
      if (target.length === 0) {
        return false;
      }
      onReady(Uint8Array.from(target));
      return true;
    },
  };
}

/** What the child printed after releasing the alternate buffer. */
function afterRestore(raw: string): string {
  // The restore screen previews the command in the alternate buffer. The
  // CLI prints the labelled reopen hint, or the reason it failed, after
  // releasing that buffer.
  const restoreBuffer = "\u001b[?1049l";
  const restoredAt = raw.lastIndexOf(restoreBuffer);
  return restoredAt === -1 ? raw : raw.slice(restoredAt + restoreBuffer.length);
}

/** Why the child says it exited, as plain text, or nothing. */
function finalOutput(raw: string): string {
  const said = stripVTControlCharacters(afterRestore(raw)).replaceAll("\r", "").trim();
  return said.length > FINAL_OUTPUT_LIMIT ? `…${said.slice(-FINAL_OUTPUT_LIMIT)}` : said;
}

function reopenLocation(raw: string): string | null {
  const output = afterRestore(raw);
  const hint =
    /(?:^|\n)(?:Reopen this view with:\r?\n  .+ repl |Reopen command unavailable\. Saved view location:\r?\n  )'(xmd:\/\/repl\/[^'\r\n]+)'(?:\r?\n)?$/u;
  const location = hint.exec(output)?.[1];
  return location !== undefined && decodeLocation(location).ok ? location : null;
}

export function useDriver(options: Launch) {
  return resource(function* (
    provide: (value: { execute(command: DriverCommand): Operation<unknown> }) => Operation<void>,
  ) {
    const { directory, cwd, home } = options;
    let size = { columns: options.columns, rows: options.rows };
    let child: PtyChild | undefined;
    let screen = "";
    let exited = false;
    let exitCode: number | undefined;
    let ptyEnded = false;
    let step = "launch REPL";
    const chunks: Uint8Array[] = [];
    const eof = withResolvers<void>();
    const lastFrame = () => viewport(backend, size, options.noColor === true);
    let changed = withResolvers<void>();
    function update(): void {
      const previous = changed;
      changed = withResolvers<void>();
      previous.resolve();
    }
    const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
    const syncOutput = createSyncOutputBuffer((ready) => {
      backend.feed(ready);
      if (backend.getMode("altScreen")) {
        // Keep the last application screen when the child restores the normal buffer.
        screen = backend.getText();
      }
    });
    let stopped = false;

    function* save(): Operation<string> {
      syncOutput.flush();
      const text = screen || lastFrame().text;
      yield* writeTextFile(join(directory, "screen.txt"), `${text}\n`);
      const raw = Buffer.concat(chunks);
      yield* until(Bun.write(join(directory, "terminal.ansi"), raw));
      return raw.toString("utf8");
    }

    function* stop(): Operation<void> {
      if (stopped) {
        return;
      }
      const owned = child;
      let joined = false;
      let providerQuiescent = false;
      yield* scoped(function* () {
        yield* ensure(function* () {
          try {
            yield* save();
          } finally {
            owned?.terminal.close();
            stopped = true;
          }
          yield* writeTextFile(
            join(directory, "closed.json"),
            JSON.stringify({ pid: owned?.pid, step, joined, providerQuiescent }),
          );
        });
        if (owned === undefined) {
          return;
        }
        if (!exited) {
          owned.kill(15);
        }
        const closed = all([until(owned.exited), eof.operation]);
        const timely = yield* race([
          closed,
          (function* () {
            yield* sleep(options.attachment === undefined ? 2_000 : SCRIPTED_STOP_GRACE);
            return null;
          })(),
        ]);
        if (timely === null) {
          owned.kill(9);
          yield* closed;
        } else {
          const [code] = timely;
          // Effection main exits normally with 130 or 143 after joining signal cleanup.
          providerQuiescent = owned.signalCode === null && [0, 130, 143].includes(code);
        }
        joined = true;
      });
    }

    yield* ensure(function* () {
      try {
        yield* stop();
      } finally {
        backend.destroy();
      }
    });
    try {
      yield* ensureDir(home);
      child = Bun.spawn(options.command, {
        cwd,
        env: {
          ...process.env,
          HOME: home,
          XMD_SIDEKICK_SCENARIO: options.scenario,
          ...(options.denoDir === undefined ? {} : { DENO_DIR: options.denoDir }),
          ...privateDataEnvironment(home),
          XDG_CONFIG_HOME: join(home, ".config"),
          XDG_STATE_HOME: join(home, ".local", "state"),
          XDG_CACHE_HOME: join(home, ".cache"),
          TERM: "xterm-256color",
          // Stated, so a run draws the same whatever the caller's own says.
          NO_COLOR: options.noColor === true ? "1" : "",
        },
        terminal: {
          cols: size.columns,
          rows: size.rows,
          data(_terminal, bytes) {
            chunks.push(Uint8Array.from(bytes));
            if (syncOutput.push(bytes)) {
              update();
            }
          },
          exit() {
            ptyEnded = true;
            syncOutput.flush();
            eof.resolve();
            update();
          },
        },
      });
      yield* writeTextFile(join(directory, "pid"), `${child.pid}\n`);
    } catch (error) {
      throw new Error(`${step} failed. Evidence in ${directory}`, { cause: error });
    }
    const owned = child;
    yield* spawn(function* () {
      exitCode = yield* until(owned.exited);
      exited = true;
      update();
    });

    /**
     * A child that exited mid-action: its exit code, then what it printed on
     * the way out.
     *
     * The REPL reports its own failure on stderr after releasing the alternate
     * buffer, so that text is in the PTY stream but never on a screen this
     * driver reads.
     */
    function* exitedDuring(during: string): Operation<Error> {
      // Bounded, and either end may never come: the end already seen is the
      // failure, and the other only adds what it brings in time.
      yield* race([
        (function* () {
          while (true) {
            const next = changed;
            if (exited && ptyEnded) {
              return;
            }
            yield* next.operation;
          }
        })(),
        sleep(EXIT_DRAIN),
      ]);
      const headline =
        exitCode === undefined ? `REPL exited ${during}` : `REPL exited (${exitCode}) ${during}`;
      const said = finalOutput(Buffer.concat(chunks).toString("utf8"));
      return new Error(said === "" ? headline : `${headline}\n${said}`);
    }

    function send(input: string | Uint8Array): void {
      owned.terminal.write(input);
    }
    function click({ row, column }: Point): void {
      send(`\x1b[<0;${column + 1};${row + 1}M\x1b[<0;${column + 1};${row + 1}m`);
    }
    function* wait<T>(
      label: string,
      read: (frame: ReturnType<typeof viewport>) => T | undefined,
      ms: number,
      /** Why the last frame failed, where that is something other than the label. */
      missing?: (frame: ReturnType<typeof viewport>) => string | undefined,
    ): Operation<T> {
      const outcome = yield* race([
        (function* (): Operation<{ readonly found: T } | undefined> {
          while (true) {
            const next = changed;
            if (exited || ptyEnded) {
              return undefined;
            }
            const found = read(lastFrame());
            if (found !== undefined) {
              return { found };
            }
            yield* next.operation;
          }
        })(),
        (function* (): Operation<never> {
          yield* ReplClock.operations.wait(ms / 1000);
          throw new Error(missing?.(lastFrame()) ?? `Timed out waiting for ${label}`);
        })(),
      ]);
      if (outcome === undefined) {
        // Reported after the action's own deadline has been left behind, so a
        // child that has gone is never reported as a timeout.
        throw yield* exitedDuring(`while waiting for ${label}`);
      }
      return outcome.found;
    }
    function firstFrame(ms: number): Operation<true> {
      return wait(
        "the REPL screen",
        (frame) => (frame.ready ? true : undefined),
        ms,
        (frame) =>
          readyTimeoutMessage(frame, {
            receivedOutput: chunks.some((chunk) => chunk.byteLength > 0),
            altScreen: backend.getMode("altScreen"),
          }),
      );
    }
    /**
     * The first frame of an attached REPL, which opens its terminal, joins the
     * Sidekick's initialization message and publishes the attachment before it
     * draws. Its screen stays blank for that whole provider turn.
     */
    function* attachedFrame(attachment: string): Operation<true> {
      const terminal = "the REPL to open its terminal";
      yield* wait(
        terminal,
        () => (backend.getMode("altScreen") ? true : undefined),
        ATTACHED_START.terminal,
        () =>
          `Timed out waiting for ${terminal}: ` +
          (chunks.some((chunk) => chunk.byteLength > 0)
            ? "PTY output received without the alternate screen"
            : "no PTY output received"),
      );
      yield* scoped(function* () {
        let published = false;
        yield* spawn(function* () {
          while (!(yield* exists(attachment))) {
            yield* sleep(25);
          }
          published = true;
          update();
        });
        yield* wait(
          "the Sidekick attachment",
          () => published || undefined,
          ATTACHED_START.attachment,
          (frame) =>
            "Timed out waiting for the Sidekick attachment: " +
            (frame.text.trim() === ""
              ? "the Sidekick has not finished its initialization message"
              : "the REPL stopped at a screen of its own"),
        );
      });
      return yield* firstFrame(ATTACHED_START.frame);
    }
    function waitFor(query: WaitOptions) {
      const {
        text,
        region,
        at,
        row,
        column,
        count,
        present = true,
        unique = false,
        bold,
        endOfLine,
        holdsFocus,
        focused,
        timeout = ACTION_TIMEOUT,
      } = query;
      const expected = count ?? (present ? (unique ? 1 : undefined) : 0);
      const quantity =
        count === undefined ? (present ? "" : "absence of ") : `${count} matches for `;
      const label =
        `${quantity}${JSON.stringify(text)} in ${region ?? "viewport"}` +
        (at === undefined
          ? (row === undefined ? "" : ` at row ${row}`) +
            (column === undefined ? "" : ` at column ${column}`)
          : ` at row ${at.row}, column ${at.column}`);
      return wait(
        label,
        (frame) => {
          const box = frame.box(region);
          if (box === undefined || (focused !== undefined && frame.composerFocused !== focused)) {
            return undefined;
          }
          const hits = [...frame.matches(text, box)].filter(
            (hit) =>
              (row === undefined || row === hit.row) &&
              (column === undefined || column === hit.column) &&
              (at === undefined || (at.row === hit.row && at.column === hit.column)) &&
              (bold === undefined || frame.bold(hit) === bold) &&
              (holdsFocus === undefined || frame.holdsFocus(hit) === holdsFocus) &&
              (!endOfLine || frame.textAfter(hit) === text),
          );
          if (expected !== undefined && hits.length !== expected) {
            return undefined;
          }
          return expected === 0 ? null : hits[0];
        },
        timeout,
        // A region that was never found is a different failure from text that
        // was never shown inside it, and says so.
        (frame) =>
          region !== undefined && frame.box(region) === undefined
            ? `Timed out waiting for the ${region} region to be found, so ${label} was never checked`
            : focused !== undefined && frame.composerFocused !== focused
              ? `Timed out waiting for the ${region} region to be ${focused ? "focused" : "unfocused"}, so ${label} was never checked`
              : undefined,
      );
    }

    function* exit() {
      const [code] = yield* all([until(owned.exited), eof.operation]);
      return { exitCode: code, location: reopenLocation(yield* save()) };
    }

    yield* provide({
      *execute(command) {
        step = command.action;
        try {
          switch (command.action) {
            case "ready":
              return yield* options.attachment === undefined
                ? firstFrame(START_TIMEOUT)
                : attachedFrame(options.attachment);
            case "read-round-pane": {
              const read = (frame: ReturnType<typeof viewport>) => {
                const reading = frame.readRoundPane();
                const brackets = command.brackets;
                if (brackets === undefined) {
                  return reading?.body.includes(command.text) ? reading : undefined;
                }
                // A call's state is the colour of its angle brackets.
                return reading?.brackets.some(
                  (one) => one.line.includes(command.text) && one.foreground === brackets,
                )
                  ? reading
                  : undefined;
              };
              const timeout = command.timeout ?? ACTION_TIMEOUT;
              const label = `Round pane containing ${JSON.stringify(command.text)}`;
              return yield* race([
                (function* () {
                  while (true) {
                    const found = yield* wait(label, read, timeout);
                    // A completed paint may be followed by the state change the
                    // action requested. Read the same complete pane after a tick.
                    yield* sleep(25);
                    const settled = read(lastFrame());
                    if (
                      settled &&
                      found.heading === settled.heading &&
                      found.body === settled.body &&
                      found.bar === settled.bar
                    ) {
                      return settled;
                    }
                  }
                })(),
                (function* () {
                  yield* sleep(timeout);
                  throw new Error(`Timed out waiting for ${label}`);
                })(),
              ]);
            }
            case "read-composer": {
              const reading = lastFrame().readComposer();
              if (reading === undefined) {
                throw new Error("The Sidekick composer is not visible");
              }
              return reading;
            }
            case "focus": {
              const current = lastFrame();
              if (current.composerFocused) {
                return null;
              }
              if (current.sidekickControl() !== undefined) {
                click(
                  yield* wait(
                    "the Sidekick control",
                    (frame) => frame.sidekickControl(),
                    ACTION_TIMEOUT,
                  ),
                );
              } else if (current.composerCell !== undefined) {
                click(current.composerCell);
              }
              return yield* wait(
                "keyboard focus in the Sidekick composer",
                (frame) => (frame.composerFocused ? true : undefined),
                ACTION_TIMEOUT,
              );
            }
            case "focus-shortcut": {
              const { digit, timeout = ACTION_TIMEOUT } = command;
              function* offered() {
                if (lastFrame().focusHints() === undefined) {
                  send(keyToAnsi(parseKey("Ctrl+G")));
                }
                const hints = yield* wait(
                  `the numbered focus hints for shortcut [${digit}]`,
                  (frame) => frame.focusHints(),
                  timeout,
                );
                // The first hint can arrive in an earlier PTY chunk than the rest.
                yield* sleep(25);
                return lastFrame().focusHints() ?? hints;
              }
              function* enter(digit: string, hints: readonly string[]) {
                if (!hints.includes(digit)) {
                  throw new Error(
                    `Focus shortcut [${digit}] is unavailable. Offered: ${hints.join(", ")}`,
                  );
                }
                send(digit);
                return yield* wait(
                  `the REPL to accept focus shortcut [${digit}]`,
                  (frame) => (frame.focusHints() === undefined ? true : undefined),
                  timeout,
                );
              }
              let hints = yield* offered();
              if (
                digit !== "4" &&
                hints.length === 1 &&
                hints[0] === "4" &&
                [...lastFrame().matches("No Round yet")].length > 0
              ) {
                // The initial Sessions-only hints can precede workspace admission.
                send(keyToAnsi(parseKey("Escape")));
                yield* wait(
                  "the initial focus hints to close",
                  (frame) => (frame.focusHints() === undefined ? true : undefined),
                  timeout,
                );
                hints = yield* offered();
              }
              if (
                command.tab === "Bindings" &&
                [...lastFrame().matches("Rounds")].some(({ row }) => row === 0)
              ) {
                throw new Error("The Bindings tab is unavailable.");
              }
              if (command.draft && !hints.includes("2")) {
                yield* enter("5", hints);
                if ([...lastFrame().matches("New round draft")].length > 0) {
                  return null;
                }
                hints = yield* offered();
              }
              const editor =
                command.draft && [...lastFrame().matches("New round draft")].length > 0;
              const accepted = yield* enter(editor ? "5" : command.digit, hints);
              const label = command.tab;
              if (label !== undefined) {
                const at = [...lastFrame().matches(label)].find(({ row }) => row === 2);
                if (at === undefined) {
                  throw new Error(`The ${label} tab is unavailable.`);
                }
                click(at);
                yield* enter("6", yield* offered());
              }
              if (command.read) {
                send(keyToAnsi(parseKey("ArrowDown")));
              }
              return accepted;
            }
            case "activate-sidekick": {
              const { timeout = ACTION_TIMEOUT } = command;
              const tab = yield* wait(
                "the Sidekick tab",
                (frame) => frame.sidekickControl(),
                timeout,
              );
              if (lastFrame().composerFocused) {
                throw new Error(
                  "Move focus out of the Sidekick composer before testing tab activation",
                );
              }
              click(tab);
              return yield* wait(
                "the Sidekick composer to gain focus after clicking its tab",
                (frame) => (frame.composerFocused ? true : undefined),
                timeout,
              );
            }
            case "open-sidekick-answer": {
              const { timeout = ACTION_TIMEOUT } = command;
              const answer = yield* waitFor({ text: "Answer Sidekick", unique: true, timeout });
              if (answer === null || lastFrame().sidekickAnswerFocused) {
                throw new Error("Expected a pending Sidekick question with its editor closed");
              }
              click(answer);
              return yield* wait(
                "the Sidekick answer field to gain focus",
                (frame) => (frame.sidekickAnswerFocused ? true : undefined),
                timeout,
              );
            }
            case "type":
              if (command.text.includes("\x1b[201~")) {
                throw new Error("Text contains the terminal’s paste delimiter");
              }
              send(`\x1b[200~${command.text}\x1b[201~`);
              return null;
            case "key": {
              const key = parseKey(command.key);
              const encoded = backend.encodeKey(key);
              const input = encoded.length > 0 ? encoded : keyToAnsi(key);
              if (input.length === 0) {
                throw new Error(`Unknown key ${command.key}`);
              }
              send(input);
              return null;
            }
            case "hover":
              if (command.at.row >= size.rows || command.at.column >= size.columns) {
                throw new Error("Hover cell is outside the viewport");
              }
              send(`\x1b[<35;${command.at.column + 1};${command.at.row + 1}M`);
              return null;
            case "click":
              if (command.at.row >= size.rows || command.at.column >= size.columns) {
                throw new Error("Click cell is outside the viewport");
              }
              click(command.at);
              return null;
            case "scroll": {
              if (command.delta === 0) {
                return null;
              }
              const box =
                command.region === undefined ? undefined : lastFrame().box(command.region);
              if (
                (command.region !== undefined && box === undefined) ||
                (command.at === undefined && box === undefined) ||
                command.region === "sidekick-composer"
              ) {
                throw new Error(`No visible scroll target in ${command.region ?? "viewport"}`);
              }
              const target = box ?? { left: 0, right: size.columns, top: 0, bottom: size.rows };
              const at = command.at ?? { row: target.top + 1, column: target.left + 1 };
              if (
                at.row < target.top ||
                at.row >= target.bottom ||
                at.column < target.left ||
                at.column >= target.right
              ) {
                throw new Error(`Wheel cell is outside ${command.region ?? "the viewport"}`);
              }
              const button = command.delta < 0 ? 64 : 65;
              send(
                `\x1b[<${button};${at.column + 1};${at.row + 1}M`.repeat(Math.abs(command.delta)),
              );
              return null;
            }
            case "pause":
              yield* sleep(command.ticks * command.tick);
              return null;
            case "wait":
              return yield* waitFor(command);
            case "resize":
              size = { columns: command.columns, rows: command.rows };
              backend.resize(size.columns, size.rows);
              owned.terminal.resize(size.columns, size.rows);
              return null;
            case "screenshot": {
              const path = join(directory, `${command.name}.svg`);
              const { viewportTop, totalRows, screenRows } = backend.getScrollback();
              const cursor = backend.getCursor();
              const cursorRow = cursor.row + totalRows - screenRows - viewportTop;
              const svg = screenshotSvg({
                ...backend,
                getRows: () =>
                  Array.from({ length: screenRows }, (_, row) => backend.getRow(viewportTop + row)),
                getCursor: () => ({
                  ...cursor,
                  row: cursorRow,
                  visible: cursor.visible && cursorRow >= 0 && cursorRow < screenRows,
                }),
              });
              yield* writeTextFile(path, svg);
              if (command.format !== "png") {
                return path;
              }
              const png = join(directory, `${command.name}.png`);
              yield* exec("rsvg-convert", { arguments: ["--output", png, path] }).expect();
              return png;
            }
            case "exit":
              return yield* exit();
          }
        } catch (error) {
          throw new Error(
            `${step} failed: ${error instanceof Error ? error.message : String(error)}\nEvidence: ${directory}\n${screen || lastFrame().text}`,
          );
        }
      },
    });
  });
}
