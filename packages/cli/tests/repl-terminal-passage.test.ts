/**
 * Command text in a Round's Output, read the way a terminal shows it.
 *
 * The readings are asserted as text and styles, and the sessions are real ones
 * over a real stream: what a live, a reopened and a resumed Round each show is
 * what the same record says. Hand-made records appear only where no current
 * session writes one.
 */

import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { INLINE_SOURCE_PATH, isJsonObject, useTempFileCompiler } from "@executablemd/core";
import type { TerminalPassage } from "@executablemd/core/host";
import { InMemoryStream, serializeDurableEvent } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";
import { API } from "@executablemd/runtime";
import { writeTextFile } from "@effectionx/fs";
import { scoped, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { join } from "node:path";

import { fixed, open, close, text } from "../generated/tty/mod.js";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { awaited } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import { pasteDraft, RAIL, railMark } from "./support/screen-journeys.ts";
import { REPL_TERMINAL_PASSAGES } from "../src/repl/entries.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import { lightFrame } from "../src/repl/light-palette.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { createMarkdownStore, markdownLines, outputLines } from "../src/repl/markdown.ts";
import type { ReplMarkdownLine } from "../src/repl/markdown.ts";
import { projectRepl } from "../src/repl/model.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { PagedHistory } from "../src/repl/paged-history.ts";
import { REPL_PALETTE, terminalColour, terminalInk } from "../src/repl/presentation-style.ts";
import { openReplSession } from "../src/repl/session.ts";
import type { ReplSession } from "../src/repl/session.ts";
import { entryReading } from "../src/repl/source-reading.ts";
import { decodeFormatted, projectTerminalPassage } from "../src/repl/terminal-passage.ts";
import type { TerminalLine } from "../src/repl/terminal-passage.ts";

const OWNER = "packages/cli/tests/repl-terminal-passage.test.ts";
const SUITE = "Command text in a Round's Output";
const DAMAGE: readonly [string, (output: string) => Json][] = [
  ["not an object", () => "text"],
  ["another version", () => ({ version: 2, passages: [[0, 1]] })],
  ["an extra member", () => ({ version: 1, passages: [[0, 1]], more: true })],
  ["past the output", ({ length }) => ({ version: 1, passages: [[0, length + 1]] })],
  ["empty", () => ({ version: 1, passages: [[1, 1]] })],
  [
    "overlapping",
    () => ({
      version: 1,
      passages: [
        [0, 4],
        [3, 6],
      ],
    }),
  ],
  ["not whole numbers", () => ({ version: 1, passages: [[0.5, 4]] })],
  ["inside a line", () => ({ version: 1, passages: [[2, 5]] })],
  ["from the leading blank lines into a line", () => ({ version: 1, passages: [[0, 2]] })],
  [
    "one good and one inside a line",
    (output) => {
      const start = output.indexOf(BYTES);
      const inside = output.indexOf("Example") + 2;
      return {
        version: 1,
        passages: [
          [start, start + BYTES.length],
          [inside, inside + 3],
        ],
      };
    },
  ],
  [
    "two on one line",
    (output) => {
      const start = output.indexOf(BYTES);
      return {
        version: 1,
        passages: [
          [start, start + 2],
          [start + 2, start + 7],
        ],
      };
    },
  ],
];

function value<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function projected(source: string): readonly TerminalLine[] {
  return value(projectTerminalPassage(source));
}

function written(source: string): string[] {
  return projected(source).map((line) => line.map((run) => run.text).join(""));
}

/** The memory of every engine `body` starts, with `changed` over the engine's exports. */
function engines(
  body: (started: readonly WebAssembly.Memory[]) => void,
  changed: Record<string, () => number> = {},
): readonly WebAssembly.Memory[] {
  const real = WebAssembly.Instance;
  const started: WebAssembly.Memory[] = [];
  WebAssembly.Instance = new Proxy(real, {
    construct(target, [module]) {
      const { exports } = new target(module);
      if (!(exports["memory"] instanceof WebAssembly.Memory)) {
        throw new Error("the engine exports no memory");
      }
      started.push(exports["memory"]);
      return { exports: { ...exports, ...changed } };
    },
  });
  try {
    body(started);
  } finally {
    WebAssembly.Instance = real;
  }
  return started;
}

/** One line of `count` tab-separated columns, and how a terminal shows it. */
function columned(count: number): { source: string; drawn: string } {
  const cells = Array.from({ length: count }, (_, at) => `c${at}`);
  const drawn = cells.map((cell) => cell.padEnd(8)).join("");
  return { source: cells.join("\t"), drawn: drawn.trimEnd() };
}

/** Leaves more history than an engine kept for the next passage may hold. */
const OVERSIZED = "\x1b[24;1H" + "\x1bD".repeat(200_000);

function reason(source: string): string | undefined {
  const result = projectTerminalPassage(source);
  return result.ok ? undefined : result.error.message;
}

describe("one terminal passage", () => {
  it("advances tabs to eight-cell stops after wide characters", function* () {
    expect(written("界\tVALUE\nab\tc")).toEqual(["界      VALUE", "ab      c"]);
  });

  it("keeps tab stops and the line's start past the default width", function* () {
    const { source, drawn } = columned(20);
    expect(written(source)).toEqual([drawn]);
    expect(written(`${source}\rY`)).toEqual([`Y${drawn.slice(1)}`]);
  });

  it("refuses a line whose tabs or start lie past the widest terminal", function* () {
    const { source, drawn } = columned(125);
    expect(written(source)).toEqual([drawn]);
    expect(reason(columned(126).source)).toBe("it is too long");
    const full = "x".repeat(1000);
    expect(written(`${full}\rY`)).toEqual([`Y${full.slice(1)}`]);
    expect(reason(`${full}x\rY`)).toBe("it is too long");
    // Neither a tab nor a return has to reach across these wraps.
    expect(written(`a\t${full}${full}\r\nb`)).toEqual([`a       ${full}${full}`, "b"]);
  });

  it("refuses a wide line among more rows than fit beside it", function* () {
    const { source, drawn } = columned(125);
    // 993 cells place the last column, and 8,462 such rows fit.
    expect(written(source + "\n".repeat(8_438))[0]).toBe(drawn);
    expect(reason(source + "\n".repeat(8_439))).toBe("it is too long");
  });

  it("holds a wide passage to the cell budget however it scrolls", function* () {
    const { source, drawn } = columned(125);
    const scrolled = (rows: number) => `${source}\x1b[24;1H${"\x1bD".repeat(rows)}end`;
    reason(OVERSIZED);
    const [memory] = engines(() => {
      const shown = written(scrolled(8_000));
      expect([shown[0], shown.at(-1)]).toEqual([drawn, "end"]);
      expect(texts(output(`«${scrolled(20_000)}»`))[0]).toBe(
        "Shown without terminal layout: it is too long.",
      );
    });
    // 8.4 million cells of eight bytes, a page over, and what the engine adds.
    expect(memory!.buffer.byteLength).toBeLessThan(80_000_000);
  });

  it("refuses a passage that changes the terminal's own width", function* () {
    // Rows discarded at 80 columns, and too few left to tell at 132.
    const lines = `${"x".repeat(100)}\x1bE`.repeat(6_000);
    expect(reason(`${columned(125).source}\x1b[?40h\x1b[?3l${lines}\x1b[?3h`)).toBe(
      "it uses an unsupported terminal feature",
    );
    expect(written("\x1b[?3l\x1b[?3hplain")).toEqual(["plain"]);
  });

  it("overwrites and erases a line from its start", function* () {
    expect(written("job 10%\rjob 90%\rjob done\x1b[K\r\nnext\n")).toEqual(["job done", "next"]);
    const long = "x".repeat(200);
    expect(written(`${long}\rY\n`)).toEqual([`Y${long.slice(1)}`]);
    // Fewer characters than the terminal is wide, and more cells.
    for (const count of [60, 61, 70, 120]) {
      expect(written(`${"界".repeat(count)}\rY`)).toEqual([`Y ${"界".repeat(count - 1)}`]);
    }
  });

  it("keeps a line longer than the terminal whole", function* () {
    const long = "word ".repeat(700).trimEnd();
    expect(written(`${long}\nshort`)).toEqual([long, "short"]);
  });

  it("keeps attributes and indexed and exact colours, across writes and lines", function* () {
    expect(
      projected("\x1b[1;31mred\x1b[0m \x1b[38;5;245mgray\n\x1b[38;2;1;2;3;44mexact\x1b[0m"),
    ).toEqual([
      [
        { text: "red", style: { bold: true, fg: { index: 1 } } },
        { text: " ", style: {} },
        { text: "gray", style: { fg: { index: 245 } } },
      ],
      [{ text: "exact", style: { fg: { rgb: 0x010203 }, bg: { index: 4 } } }],
    ]);
    const [line] = projected("\x1b[2;3;4;7;9mall\x1b[0m");
    expect(line?.[0]?.style).toEqual({
      faint: true,
      italic: true,
      underline: true,
      inverse: true,
      struck: true,
    });
  });

  it("clears only its own screen and performs nothing a control asks for", function* () {
    expect(written("old\n\x1b[2J\x1b[Hfresh output\n")).toContain("fresh output");
    expect(written("\x1b]52;c;c2VjcmV0\x07\x1b]0;title\x07\x1b[6n\x1b[?1049hhere")).toEqual([
      "here",
    ]);
    expect(written("after")).toEqual(["after"]);
  });

  it("says why it cannot show a passage", function* () {
    expect(reason("x".repeat(1024 * 1024 + 1))).toBe("it is too long");
    expect(reason("\n".repeat(70_001))).toBe("it is too long");
    // Few input lines, and more rows than the engine keeps.
    expect(reason(OVERSIZED)).toBe("it is too long");
  });

  it("reads one passage after another in one engine, and frees each", function* () {
    // Leaves no engine behind, so the first passage below starts one.
    expect(reason(OVERSIZED)).toBe("it is too long");
    const passages = ["\x1b[1;31mred\x1b[?1049h\ttab", "界\rY", `${"wide ".repeat(150)}\rW`, ""];
    const alone = passages.map((one) => {
      reason(OVERSIZED);
      return projected(one);
    });
    reason(OVERSIZED);
    const sizes: number[] = [];
    const started = engines((running) => {
      for (let round = 0; round < 100; round += 1) {
        expect(passages.map(projected)).toEqual(alone);
        sizes.push(running[0]!.buffer.byteLength);
      }
    });
    expect(started).toHaveLength(1);
    expect(new Set(sizes.slice(1)).size).toBe(1);
  });

  it("starts another engine after one that stopped or grew too large", function* () {
    reason(OVERSIZED);
    const stopped = engines(
      () => {
        expect(reason("a")).toBe("the terminal engine stopped");
        expect(reason("a")).toBe("the terminal engine stopped");
      },
      {
        ghostty_terminal_vt_write: () => {
          throw new WebAssembly.RuntimeError("unreachable");
        },
      },
    );
    expect(stopped).toHaveLength(2);
    const after = engines(() => {
      expect(written("a\tb")).toEqual(["a       b"]);
      expect(reason(OVERSIZED)).toBe("it is too long");
      expect(written("a\tb")).toEqual(["a       b"]);
    });
    expect(after).toHaveLength(2);
  });

  it("leaves out every erased run at the end of a line", function* () {
    const erased = "\x1b[48;5;1m\x1b[5X\x1b[5C\x1b[48;5;4m\x1b[5X\x1b[5C\x1b[0m";
    expect(decodeFormatted(erased, 120)).toEqual([[]]);
    expect(written("a\x1b[41m\x1b[K\x1b[5C\x1b[44m\x1b[K\nb")).toEqual(["a", "b"]);
    expect(decodeFormatted(`${erased}\r\n${erased}x`, 120)).toEqual([
      [],
      [
        { text: "     ", style: { bg: { index: 1 } } },
        { text: "     ", style: { bg: { index: 4 } } },
        { text: "x", style: {} },
      ],
    ]);
  });

  it("reads nothing but the formatter's own grammar", function* () {
    expect(decodeFormatted("a\x1b[2Jb", 120)).toBeUndefined();
    expect(decodeFormatted("\x1b[38;5;300mb", 120)).toBeUndefined();
    expect(decodeFormatted("\x1b[38;5;ma", 120)).toBeUndefined();
    expect(decodeFormatted("\x1b[38;2;1;;3ma", 120)).toBeUndefined();
    expect(decodeFormatted("a\x1b[121C", 120)).toBeUndefined();
    expect(decodeFormatted("a\x07", 120)).toBeUndefined();
  });
});

/** One source and the ranges of it between `«` and `»`. */
function marked(source: string): { source: string; passages: TerminalPassage[] } {
  const passages: TerminalPassage[] = [];
  let read = "";
  for (const [at, part] of source.split(/[«»]/).entries()) {
    if (at % 2 === 1) {
      passages.push({ start: read.length, end: read.length + part.length });
    }
    read += part;
  }
  return { source: read, passages };
}

function output(source: string): readonly ReplMarkdownLine[] {
  const { source: read, passages } = marked(source);
  return outputLines(read, "output", true, passages);
}

function texts(lines: readonly ReplMarkdownLine[]): string[] {
  return lines.map((line) => line.text);
}

describe("an Output with command text in it", () => {
  it("draws passages as written and the rest as Markdown", function* () {
    const lines = output("**Before**\n\n«# not a heading\n  *a*\tb\n»\n\nLiteral `\\x1b[31m`.\n");
    expect(texts(lines)).toEqual([
      "Before",
      "",
      "# not a heading",
      "  *a*   b",
      "",
      "Literal \\x1b[31m.",
      "",
    ]);
    expect(lines[0]?.runs[0]?.token).toBe("markdown-strong");
  });

  it("keeps the blank lines a command wrote and starts each passage afresh", function* () {
    expect(texts(output("«\n\none\x1b[31m\n\n»\n  «two»  \nafter"))).toEqual([
      "",
      "",
      "one",
      "two",
      "after",
    ]);
    const [, , , two] = output("«\n\none\x1b[31m\n\n»\n  «two»  \nafter");
    expect(two?.runs).toEqual([{ text: "two", token: "output" }]);
  });

  it("resolves a link defined on the other side of a passage", function* () {
    expect(texts(output("[label][one]\n\n«x»\n\n[one]: https://example.test/a\n"))[0]).toContain(
      "https://example.test/a",
    );
  });

  it("reads text inside a line as ordinary Output", function* () {
    const { source, passages } = marked("Value: «a\tb» here");
    expect(outputLines(source, "output", true, passages)).toEqual(
      markdownLines(source, "output", true, true, true),
    );
  });

  it("says so beside a passage it cannot show, and shows it the ordinary way", function* () {
    const long = `a\tb ${"x".repeat(1024 * 1024)}`;
    const lines = output(`Before\n\n«${long}»\n\nAfter`);
    expect(lines.map((line) => line.text.slice(0, 60))).toEqual([
      "Before",
      "",
      "Shown without terminal layout: it is too long.",
      `a\\x09b ${"x".repeat(53)}`,
      "",
      "After",
    ]);
    expect(lines[2]?.runs[0]?.token).toBe("metadata");
  });

  it("reads a passage it cannot show as part of the same settled Output", function* () {
    const long = `[here][one] and **more**\n[two]: https://example.test/b\n${"x".repeat(1024 * 1024)}`;
    const source = `[there][two]\n\n«${long}»\n\n[one]: https://example.test/a\n`;
    const { source: read, passages } = marked(source);
    for (const settled of [true, false]) {
      const [there, , notice, ...rest] = outputLines(read, "output", settled, passages);
      const [plainThere, , ...plain] = markdownLines(read, "output", true, settled, true);
      expect(notice?.text).toBe("Shown without terminal layout: it is too long.");
      expect(there).toEqual(plainThere);
      expect(rest[0]).toEqual(plain[0]);
      expect(rest[0]?.text).toContain("https://example.test/a");
      expect(rest[0]?.flowWords).toBe(settled ? true : undefined);
    }
  });

  it("keeps one reading for one Output and its ranges", function* () {
    const store = createMarkdownStore();
    const { source, passages } = marked("«a\tb»\n");
    const first = store.output(source, "output", true, passages);
    expect(store.output(source, "output", true, [...passages])).toBe(first);
    expect(store.output(source, "output", true, [])).not.toBe(first);
  });
});

function rgb(colour: number | undefined): number {
  return (colour ?? 0) & 0xffffff;
}

describe("the colours a command wrote", () => {
  const ground = terminalColour(REPL_PALETTE.applicationSurface);
  function light(style: Parameters<typeof terminalInk>[0]) {
    const ops = lightFrame([
      open("row", { bg: ground, layout: { width: fixed(4), height: fixed(1) } }),
      text("x", terminalInk(style, REPL_PALETTE.output, 0, undefined)),
      close(),
    ]);
    const [, drawn] = ops;
    if (drawn?.directive !== 3) {
      throw new Error("the text went missing");
    }
    return drawn;
  }

  it("follow the theme for the base sixteen alone", function* () {
    for (let index = 0; index < 16; index += 1) {
      const dark = terminalInk({ fg: { index } }, REPL_PALETTE.output, 0, undefined);
      expect(rgb(light({ fg: { index } }).color)).not.toBe(rgb(dark.color));
    }
    // Exactly a palette colour, asked for by value.
    const asked = { rgb: REPL_PALETTE.ansiRed };
    const dark = terminalInk({ fg: asked, bg: asked }, REPL_PALETTE.output, 0, undefined);
    const drawn = light({ fg: asked, bg: asked });
    expect([drawn.color, drawn.bg]).toEqual([dark.color, dark.bg]);
  });

  it("read the indexed cube and grays as the terminal defines them", function* () {
    const cube = [16, 21, 67, 231, 232, 255].map((index) =>
      rgb(terminalInk({ fg: { index } }, REPL_PALETTE.output, 0, undefined).color),
    );
    expect(cube).toEqual([0x000000, 0x0000ff, 0x5f87af, 0xffffff, 0x080808, 0xeeeeee]);
  });
});

const BYTES = "界\tVALUE\njob 10%\rjob 90%\rjob done\x1b[K\n\x1b[31mred\x1b[0m\n";
const SHOWN = ["Before", "", "界      VALUE", "job done", "red", "", "Example \\x1b[31m", ""];

/** A Round whose command writes `stdout`, and whose Output is `body`. */
function round(body: string, stdout = BYTES): string {
  const octal = [...new TextEncoder().encode(stdout)]
    .map((byte) => `\\${byte.toString(8).padStart(3, "0")}`)
    .join("");
  return `\`\`\`sh exec as="run"\nprintf '${octal}'\n\`\`\`\n<Output>${body}</Output>\n`;
}

const MIXED = "\n**Before**\n\n{run.stdout}{run.stderr}\n\nExample `\\x1b[31m`\n";

function captureEntry(name: string, body: (holder: ReplExecution) => Operation<void>) {
  return captureReplEntry(
    { owner: OWNER, suite: SUITE, name },
    "passages",
    INLINE_SOURCE_PATH,
    body,
  );
}

function* submitted(session: ReplSession, source: string): Operation<void> {
  value(yield* session.submit(source));
}

/**
 * Keep a Round's document result waiting at its stream until it is released.
 *
 * Only a result: a Round that is stopped instead writes its close as it goes.
 */
function holdClose(stream: ReplExecution["stream"]): () => void {
  const released = withResolvers<void>();
  const append = stream.append.bind(stream);
  stream.append = function* (event, retained) {
    if (event.type === "close" && event.coroutineId === "root" && event.result.status === "ok") {
      yield* released.operation;
    }
    yield* append(event, retained);
  };
  return released.resolve;
}

function* ran(holder: ReplExecution, source: string) {
  const session = value(yield* openReplSession({ execution: holder }));
  yield* submitted(session, source);
  yield* session.join();
  return { session, events: yield* holder.stream.readAll() };
}

/** What the Output of a model's only Round shows, live or settled. */
function shown(
  model: ReplModel,
  live: { output: string; passages?: readonly TerminalPassage[] } = { output: "" },
): string[] {
  const [entry] = model.entries;
  if (entry === undefined) {
    throw new Error("no Round was recorded");
  }
  const reading = entryReading({
    tab: "output",
    entry,
    lifecycle: NO_LIFECYCLE,
    live: live.output,
    livePassages: live.passages,
    inspected: false,
  });
  return (reading.output?.lines ?? []).map((line) => line.text);
}

function modelOf(events: readonly DurableEvent[]): ReplModel {
  return value(projectRepl(events));
}

function documentResult(events: readonly DurableEvent[]): { [key: string]: Json } {
  const closing = events.findLast(
    (event) => event.type === "close" && event.coroutineId === "root",
  );
  const result = closing?.result.status === "ok" ? closing.result.value : undefined;
  if (!isJsonObject(result)) {
    throw new Error("the Round recorded no document result");
  }
  return { ...result };
}

/** The same record with another passage member, or without one. */
function withMember(events: readonly DurableEvent[], member: Json | undefined): DurableEvent[] {
  const { [REPL_TERMINAL_PASSAGES]: _dropped, ...rest } = documentResult(events);
  const result = member === undefined ? rest : { ...rest, [REPL_TERMINAL_PASSAGES]: member };
  return events.map((event) =>
    event.type === "close" && event.coroutineId === "root"
      ? { ...event, result: { status: "ok", value: result } }
      : event,
  );
}

describe(SUITE, () => {
  beforeAll(() => useTempFileCompiler());

  it("shows the same reading settled, reopened and paged, and records the bytes", () =>
    captureEntry("settled and reopened", function* (holder) {
      const { session, events } = yield* ran(holder, round(MIXED));
      expect(shown(session.model)).toEqual(SHOWN);

      const recorded = documentResult(events);
      const start = String(recorded["output"]).indexOf(BYTES);
      expect(start).toBeGreaterThan(0);
      expect(recorded[REPL_TERMINAL_PASSAGES]).toEqual({
        version: 1,
        passages: [[start, start + BYTES.length]],
      });

      const stream = new InMemoryStream([...events]);
      const reopened = value(yield* openReplSession({ execution: { id: "passages", stream } }));
      expect(shown(reopened.model)).toEqual(SHOWN);
      expect(yield* stream.readAll()).toEqual(events);

      const path = join(yield* useTempDirectory("xmd-terminal-passages-"), "entries.jsonl");
      yield* writeTextFile(path, events.map(serializeDurableEvent).join(""));
      const paged = value(yield* (yield* PagedHistory.open(path)).attend(undefined, undefined));
      expect(shown(paged)).toEqual(SHOWN);
    }));

  it("shows a running Round's command text, and shows it again once resumed", () =>
    captureEntry("live and resumed", function* (holder) {
      // Everything a Round's Output holds is printed at once, right before the
      // Round's closing record, so holding that record holds the live reading.
      const cut = yield* scoped(function* () {
        holdClose(holder.stream);
        const session = value(yield* openReplSession({ execution: holder }));
        yield* submitted(session, round(MIXED));
        yield* awaited("the Output printing", () => session.overlay.output !== "");
        expect(session.model.entries[0]?.terminal).toBeUndefined();
        expect(shown(session.model, session.overlay)).toEqual(SHOWN);
        return yield* holder.stream.readAll();
      });
      expect(modelOf(cut).entries[0]?.terminal).toBeUndefined();

      yield* API.Process.around({
        // deno-lint-ignore require-yield
        *exec(): Operation<never> {
          throw new Error("a recorded command ran again");
        },
      });
      const stream = new InMemoryStream([...cut]);
      const release = holdClose(stream);
      const execution = { id: "passages", stream };
      const resumed = value(yield* openReplSession({ execution }, "manual"));
      yield* resumed.resumeUnfinished();
      yield* awaited("the Output printing again", () => resumed.overlay.output !== "");
      expect(resumed.model.entries[0]?.terminal).toBeUndefined();
      expect(shown(resumed.model, resumed.overlay)).toEqual(SHOWN);
      release();
      yield* resumed.join();
      expect(shown(resumed.model)).toEqual(SHOWN);
      expect(shown(modelOf(yield* stream.readAll()))).toEqual(SHOWN);
    }));

  it("shows a body of nothing else, however its last style was left", () =>
    captureEntry("only command text", function* (holder) {
      const { session } = yield* ran(holder, round("{run.stdout}", "a\tb\n\x1b[31mred"));
      expect(shown(session.model)).toEqual(["a       b", "red"]);
    }));

  it("records only the command text that has rows of its own", () =>
    captureEntry("beside other Output", function* (holder) {
      const beside = "<Output>{run.stdout}</Output><Output>{run.stdout}</Output>";
      const { session, events } = yield* ran(
        holder,
        `${round("\n{run.stdout}\n", "a\tb")}${beside}`,
      );
      expect(documentResult(events)[REPL_TERMINAL_PASSAGES]).toEqual({
        version: 1,
        passages: [[0, 3]],
      });
      expect(shown(session.model)).toEqual(["a       b", "a\\x09ba\\x09b"]);
    }));

  it("reads a record without ranges, or with ranges it cannot use, as it always has", () =>
    captureEntry("older and damaged records", function* (holder) {
      const { events } = yield* ran(holder, round(MIXED));
      const older = shown(modelOf(withMember(events, undefined)));
      expect(older.join("\n")).toContain("界\\x09VALUE");
      const recorded = String(documentResult(events)["output"]);
      for (const [label, member] of DAMAGE) {
        const model = modelOf(withMember(events, member(recorded)));
        expect({ label, shown: shown(model) }).toEqual({ label, shown: older });
        expect(model.entries[0]?.terminal?.status).toBe("ok");
      }
    }));
});

describe("command text on the screen", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const colour of [true, false]) {
    it(`${colour ? "draws its colours" : "draws no colour under NO_COLOR"} and keeps its attributes`, function* () {
      yield* API.Env.around({
        *env([name], next) {
          return name === "NO_COLOR" ? (colour ? "" : "1") : yield* next(name);
        },
      });
      const page = yield* useReplPage({ size: { columns: 160, rows: 44 } });
      const bytes = "界\tVALUE\n\x1b[1;31mred\x1b[0m \x1b[38;2;17;34;51;48;5;67mexact\x1b[0m\n";
      yield* pasteDraft(page, round("\n**Before**\n\n{run.stdout}\n", bytes));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the Round finishing", (one) => railMark(one, 1) === RAIL.ok);
      const seen = yield* page.until("its output", (one) => one.shows("red exact"));
      expect(seen.shows("VALUE")).toBe(true);
      expect(seen.shows("\\x")).toBe(false);
      const { screen } = page.repl.terminal;
      const row = seen.rows.findIndex((one) => one.includes("red exact"));
      const styleOf = (part: string) => screen?.styleAt(seen.rows[row]!.indexOf(part), row);
      const red = styleOf("red");
      const exact = styleOf("exact");
      expect(red?.attrs).toContain(1);
      expect([red?.foreground, exact?.foreground, exact?.background]).toEqual(
        colour ? [REPL_PALETTE.ansiRed, 0x112233, 0x5f87af] : [undefined, undefined, undefined],
      );
    });
  }
});
