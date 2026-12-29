/**
 * Who is asked, and who has the terminal, while a run asks with fields
 * (spec §6.16.1).
 *
 * Each row runs a document in this process over a recorded terminal, so it can
 * change the window's size, end the input, or have something else want the
 * keyboard. What a person sees of the real command is in `run-form-pty.test.ts`.
 */

import { Agent, type PermissionRequest } from "@executablemd/agent/api";
import {
  collect,
  Elicitation,
  execute,
  inlineSource,
  useTempFileCompiler,
} from "@executablemd/core";
import { InMemoryStream } from "@executablemd/durable-streams";
import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, type Operation, sleep, spawn, type Task, withResolvers } from "effection";
import { ReplTerminal, type ReplTerminalSize } from "../src/repl/terminal.ts";
import {
  createRunDisplay,
  deliverShown,
  installRunDisplay,
  type RunDisplay,
} from "../src/run-display.ts";
import { installRunForms } from "../src/run-form.ts";
import { awaited, recordingTerminal } from "./support/mounted-repl.ts";

const VERSION = [
  '<Elicit as="release">',
  "Which version ships to the people who asked to have it before anyone else does?",
  "",
  '<Form.Input name="version" label="Version" required />',
  "</Elicit>",
  "",
  "Ship {release.version}.",
].join("\n");

const APART = [
  "<All>",
  "<Spawn>",
  "",
  '<Elicit as="one">',
  "The first question?",
  "",
  '<Form.Input name="value" label="Value" />',
  "</Elicit>",
  "",
  "</Spawn>",
  "<Spawn>",
  "",
  '<Elicit as="two">',
  "The second question?",
  "",
  '<Form.Secret name="value" label="Value" />',
  "</Elicit>",
  "",
  "</Spawn>",
  "</All>",
].join("\n");

/** What a host asks with a schema, which a document cannot state. */
function askSchema() {
  return Elicitation.operations.elicit({
    message: "Which version ships?",
    schema: { type: "object", properties: { version: { type: "string" } } },
  });
}

const PERMISSION: PermissionRequest = {
  session: { sessionKey: "session", cwd: "/" },
  toolCall: { toolCallId: "call", title: "Run a command", kind: "execute" },
  options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }],
};

interface Host {
  readonly terminal: ReturnType<typeof recordingTerminal>["terminal"];
  readonly display: RunDisplay;
  /** What the provider beneath was asked, for a question with no fields. */
  readonly beneath: string[];
  /** How often a question took the host's terminal. */
  taken(): number;
  /** Everything written while the terminal was being given back. */
  left(): string;
  rows(): string[];
}

/** What `xmd run` installs, over a recorded terminal. */
function* useHost(
  size?: ReplTerminalSize,
  beneathHandler?: () => Operation<void>,
  terminal: "person" | "piped" | "none" = "person",
): Operation<Host> {
  const recording = recordingTerminal(size);
  const beneath: string[] = [];
  const display = createRunDisplay();
  let taken = 0;
  let left = "";
  yield* recording.install();
  yield* ReplTerminal.around({
    writeNow([bytes], next) {
      left += new TextDecoder().decode(bytes);
      next(bytes);
    },
  });
  yield* installRunDisplay(display);
  yield* Elicitation.around(
    {
      *elicit([request]) {
        beneath.push(request.message.trim());
        if (beneathHandler) {
          yield* beneathHandler();
        }
        return { version: "3.0.0" };
      },
    },
    { at: "min" },
  );
  yield* installRunForms(
    display,
    terminal === "none"
      ? undefined
      : function* () {
          taken += 1;
          if (terminal === "piped") {
            // deno-lint-ignore require-yield
            yield* ReplTerminal.around({
              *interactive() {
                return false;
              },
            });
          }
        },
  );
  return {
    terminal: recording.terminal,
    display,
    beneath,
    taken: () => taken,
    left: () => left,
    rows: () => recording.terminal.screen?.rows() ?? [],
  };
}

function* ran(source: string): Operation<string> {
  return String(
    yield* collect(yield* execute({ ...inlineSource(source), stream: new InMemoryStream() })),
  );
}

function running(source: string): Operation<Task<string>> {
  return spawn(() => ran(source));
}

function shows(host: Host, text: string): Operation<void> {
  return awaited(`the screen showing ${text}`, () =>
    host.rows().some((line) => line.includes(text)),
  );
}

describe("xmd run: asking in the terminal", () => {
  beforeAll(() => useTempFileCompiler());

  it("draws the form again at each size, with its draft", function* () {
    const host = yield* useHost({ columns: 48, rows: 24 });
    const run = yield* running(VERSION);
    yield* shows(host, "Submit");
    host.terminal.feed("2.4.0");
    yield* shows(host, "▎ 2.4.0");

    for (const size of [
      { columns: 100, rows: 24 },
      { columns: 100, rows: 8 },
      { columns: 120, rows: 30 },
    ]) {
      const { drawn } = host.terminal;
      host.terminal.resized(size);
      yield* host.terminal.after(drawn);
      yield* shows(host, "Submit");
      const text = host.rows().join("\n");
      expect(text.match(/\? Which version/g)).toHaveLength(1);
      expect(text.match(/▎ 2\.4\.0/g)).toHaveLength(1);
    }

    // This emulator moves the cursor down for each row that wraps below it, and
    // leaves the top of the earlier drawing above the new one. Only what is
    // drawn last says anything here.
    const { drawn } = host.terminal;
    host.terminal.resized({ columns: 40, rows: 30 });
    yield* host.terminal.after(drawn);
    const narrowed = host.rows();
    const from = narrowed.findLastIndex((line) => line.startsWith("? "));
    expect(narrowed.slice(from).join(" ")).toMatch(/else does\?.*▎ 2\.4\.0.*Submit.*Ctrl\+C stop/);
    expect(
      host.terminal.presented.some((bytes) =>
        new TextDecoder().decode(bytes).includes("\x1b[?2026"),
      ),
    ).toBe(false);

    host.terminal.feed("\r\r");
    expect(yield* run).toContain("Ship 2.4.0.");
    expect(host.left()).toContain("Version 2.4.0");
    expect([host.terminal.readers, host.terminal.listeners]).toEqual([0, 0]);
    expect(host.terminal.raw).toEqual([true, false]);
  });

  it("fills the field and the button to their own width", function* () {
    const host = yield* useHost({ columns: 100, rows: 24 });
    const run = yield* running(VERSION);
    yield* shows(host, "Submit");
    host.terminal.feed("2.4.0");
    yield* shows(host, "▎ 2.4.0");
    const { screen } = host.terminal;
    if (screen === undefined) {
      throw new Error("the recorded terminal has no screen");
    }
    /** The cells of a row that are filled apart from the form's own background. */
    const filled = (text: string): readonly [number, number] => {
      const row = host.rows().findIndex((line) => line.includes(text));
      const fills = Array.from(
        { length: 100 },
        (_, column) => screen.styleAt(column, row).background,
      );
      return [
        fills.findIndex((one) => one !== fills[0]),
        fills.findLastIndex((one) => one !== fills[0]),
      ];
    };
    expect(filled("▎ 2.4.0")).toEqual([2, 30]);
    expect(filled(" Submit")).toEqual([91, 98]);
    yield* run.halt();
  });

  it("shows questions asked together one after the other", function* () {
    const host = yield* useHost();
    const run = yield* running(APART);
    yield* shows(host, "Submit");
    yield* sleep(50);
    // Nothing says which of two siblings asks first.
    const other = host.rows().join("\n").includes("The first question?") ? "second" : "first";
    expect(host.rows().join("\n")).not.toContain(`The ${other} question?`);
    expect(host.taken()).toBe(1);
    expect(host.terminal.readers).toBe(1);

    host.terminal.feed("typed\r\r");
    yield* shows(host, `The ${other} question?`);
    expect(host.taken()).toBe(2);
    expect(host.terminal.readers).toBe(1);
    host.terminal.feed("typed\r\r");
    yield* run;
    expect(host.left().match(/✓/g)).toHaveLength(2);
  });

  it("fails the caller whose kept-back text the stream refuses", function* () {
    const display = createRunDisplay();
    const taken: string[] = [];
    const sink = {
      write(text: string, done: (error?: Error | null) => void) {
        taken.push(text);
        done(new Error("the pipe closed"));
      },
      on() {},
      off() {},
    };
    const asking = yield* spawn(function* () {
      yield* display.hold();
      yield* sleep(50);
      expect(taken).toEqual([]);
    });
    yield* sleep(10);
    const written = yield* deliverShown(display, "## Next", sink);
    yield* asking;
    expect(taken).toEqual(["## Next"]);
    expect(written.ok ? "" : written.error.message).toBe("the pipe closed");
  });

  it("makes a permission prompt wait for the question on the screen", function* () {
    const host = yield* useHost();
    const asked: number[] = [];
    yield* Agent.around(
      {
        // deno-lint-ignore require-yield
        *requestPermission() {
          asked.push(host.terminal.readers);
          return { outcome: "cancelled" };
        },
      },
      { at: "min" },
    );
    const run = yield* running(VERSION);
    yield* shows(host, "Submit");

    const cancelled = yield* spawn(() => Agent.operations.requestPermission(PERMISSION));
    const permission = yield* spawn(() => Agent.operations.requestPermission(PERMISSION));
    yield* sleep(20);
    yield* cancelled.halt();
    yield* sleep(20);
    expect(asked).toEqual([]);

    host.terminal.feed("2.4.0\r\r");
    yield* run;
    yield* permission;
    expect(asked).toEqual([0]);
  });

  it("leaves a question with a schema to the provider beneath, and the terminal alone", function* () {
    const host = yield* useHost();
    expect(yield* askSchema()).toEqual({ version: "3.0.0" });
    expect(host.beneath).toEqual(["Which version ships?"]);
    expect(host.taken()).toBe(0);
    expect(host.terminal.raw).toEqual([]);
  });

  it("refuses fields when the run has no terminal, or one that is not a person's", function* () {
    for (const installs of [false, true]) {
      const host = yield* useHost(undefined, undefined, installs ? "piped" : "none");
      const refused = yield* spawn(function* () {
        try {
          return yield* ran(VERSION);
        } catch (error) {
          return String(error);
        }
      });
      expect(yield* refused).toContain("Run the document in a terminal, or supply the answer");
      expect(host.beneath).toEqual([]);
      expect(host.terminal.raw).toEqual([]);
      expect(host.rows().join("")).not.toContain("Submit");
    }
  });

  it("reaches core's missing-provider refusal for schema-only requests when no provider is beneath", function* () {
    const display = createRunDisplay();
    yield* installRunDisplay(display);
    yield* installRunForms(display, undefined);
    const failed = yield* spawn(function* () {
      try {
        yield* askSchema();
        return "answered";
      } catch (error) {
        return String(error);
      }
    });
    expect(yield* failed).toContain("no elicitation provider configured");
  });

  for (const queued of [false, true]) {
    const when = queued ? "queued behind a form" : "asked first";
    it(`keeps the keyboard free through delegated schema cleanup when the schema is ${when}`, function* () {
      const announce = withResolvers<void>();
      const warn = withResolvers<void>();
      const readers: number[] = [];
      const host = yield* useHost(undefined, function* () {
        yield* announce.operation;
        readers.push(host.terminal.readers);
        yield* spawn(function* () {
          yield* warn.operation;
          readers.push(host.terminal.readers);
        });
        yield* ensure(function* () {
          yield* sleep(0);
          readers.push(host.terminal.readers);
        });
        yield* awaited("the delegated warning", () => readers.length === 2);
      });
      let attempts = 0;
      const { turn } = host.display;
      host.display.turn = () => {
        attempts += 1;
        return turn();
      };

      const first = queued ? yield* running(VERSION) : undefined;
      if (first) {
        yield* shows(host, "Submit");
      }
      const schema = yield* spawn(askSchema);
      yield* awaited("the schema requesting its turn", () => attempts === (queued ? 2 : 1));
      const last = yield* running(VERSION);
      yield* awaited("the last form requesting its turn", () => attempts === (queued ? 3 : 2));
      if (first) {
        expect(host.beneath).toEqual([]);
        host.terminal.feed("1.0.0\r\r");
        yield* first;
      }
      yield* awaited("the delegated provider", () => host.beneath.length === 1);
      announce.resolve();
      yield* awaited("the delegated announcement", () => readers.length === 1);
      warn.resolve();
      expect(yield* schema).toEqual({ version: "3.0.0" });
      expect(readers).toEqual([0, 0, 0]);

      yield* shows(host, "Submit");
      host.terminal.feed("2.4.0\r\r");
      expect(yield* last).toContain("Ship 2.4.0.");
      expect([host.terminal.readers, host.terminal.listeners]).toEqual([0, 0]);
    });
  }

  it("fails without an answer when the terminal closes", function* () {
    const host = yield* useHost();
    const failed = yield* spawn(function* () {
      try {
        return yield* ran(VERSION);
      } catch (error) {
        return String(error);
      }
    });
    yield* shows(host, "Submit");
    host.terminal.end();
    expect(yield* failed).toContain("The terminal closed before this question was answered");
    expect(host.left()).toContain("Stopped. No answer was submitted.");
    expect([host.terminal.readers, host.terminal.listeners]).toEqual([0, 0]);
  });
});
