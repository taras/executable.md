/**
 * What an entry's own authored instructions completed with, carried in its
 * root document result (#1706).
 *
 * Real sessions over a real stream run each entry; what is asserted is the
 * record the stream acknowledged and what the model, the paged reader and the
 * settled Source reading make of it. Hand-made histories only appear where the
 * case is a history no current session writes: an older result without the
 * member, a frozen prefix, and a record somebody damaged.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { INLINE_SOURCE_PATH, useTempFileCompiler } from "@executablemd/core";
import { InMemoryStream, serializeDurableEvent } from "@executablemd/durable-streams";
import type { Close, DurableEvent, Json } from "@executablemd/durable-streams";
import { writeTextFile } from "@effectionx/fs";
import { sleep, spawn, suspend, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { openReplSession } from "../src/repl/session.ts";
import type { ReplSession } from "../src/repl/session.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import { projectRepl } from "../src/repl/model.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { PagedHistory } from "../src/repl/paged-history.ts";
import { EntrySegmentStream, REPL_INSTRUCTION_OUTCOMES, ROOT_IMPORT } from "../src/repl/entries.ts";
import { createSourceInspectionStore, entryReading } from "../src/repl/source-reading.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { ReplClock } from "../src/repl/frame.ts";

const OWNER = "packages/cli/tests/repl-instruction-outcomes.test.ts";
const SUITE = "Instruction outcomes in the root document result";
const FIXTURES = fileURLToPath(new URL("./fixtures/repl/instruction-outcomes", import.meta.url));

const MIXED = '<Json value={1} />\n\n<Fail message="B failed." />\n\n<Json value={3} />\n';
const FAIL_AT = MIXED.indexOf("<Fail");

function captureEntry(name: string, body: (holder: ReplExecution) => Operation<void>) {
  return captureReplEntry(
    { owner: OWNER, suite: SUITE, name },
    "outcomes",
    INLINE_SOURCE_PATH,
    body,
  );
}

function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function* ran(holder: ReplExecution, source: string, includes?: string[]) {
  const session = opened(
    yield* openReplSession({ execution: holder, ...(includes ? { includes } : {}) }),
  );
  const submitted = yield* session.submit(source);
  if (!submitted.ok) {
    throw submitted.error;
  }
  yield* session.join();
  yield* sleep(0);
  return { session, events: yield* holder.stream.readAll() };
}

function occurrence(id: string, offset: number, outcome: string) {
  return { id, source: INLINE_SOURCE_PATH, offset, outcome };
}

function closing(result: Close["result"]): Close {
  return { type: "close", coroutineId: "root", result };
}

function rootClose(events: readonly DurableEvent[]): Close {
  const close = events.findLast(
    (event): event is Close => event.type === "close" && event.coroutineId === "root",
  );
  if (close === undefined) {
    throw new Error("the entry recorded no root close");
  }
  return close;
}

function recorded(events: readonly DurableEvent[]): Json | undefined {
  const close = rootClose(events);
  if (close.result.status !== "ok") {
    return undefined;
  }
  const value = close.result.value as { [key: string]: Json };
  return value[REPL_INSTRUCTION_OUTCOMES];
}

function projected(events: readonly DurableEvent[], selection?: string): ReplModel {
  const model = projectRepl(events, selection);
  if (!model.ok) {
    throw model.error;
  }
  return model.value;
}

/** The root close's document result with its instruction member replaced. */
function withMember(events: readonly DurableEvent[], member: Json | undefined): DurableEvent[] {
  return events.map((event) => {
    if (event.type !== "close" || event.coroutineId !== "root" || event.result.status !== "ok") {
      return event;
    }
    const { [REPL_INSTRUCTION_OUTCOMES]: _dropped, ...rest } = event.result.value as {
      [key: string]: Json;
    };
    return {
      ...event,
      result: {
        status: "ok",
        value: member === undefined ? rest : { ...rest, [REPL_INSTRUCTION_OUTCOMES]: member },
      },
    };
  });
}

/** The colour role of each bracketed Source line of an entry's settled reading. */
function sourceBrackets(model: ReplModel): (readonly [string, string])[] {
  const entry = model.entries[0];
  const reading = entryReading({
    tab: "source",
    entry,
    lifecycle: NO_LIFECYCLE,
    live: "",
    inspected: false,
    sourceInspections: createSourceInspectionStore(),
  });
  return reading.source.lines.flatMap((line) => {
    const bracket = line.runs.find((run) => run.text.startsWith("<"));
    return bracket === undefined ? [] : [[line.text.trim(), bracket.token] as const];
  });
}

describe(SUITE, () => {
  beforeAll(() => useTempFileCompiler());

  it("records a returned, a failed and an unexecuted instruction as ok, err and absent", () =>
    captureEntry("mixed success, failure and unexecuted", function* (holder) {
      const { session, events } = yield* ran(holder, MIXED);
      expect(recorded(events)).toEqual({
        version: 1,
        occurrences: [
          { id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" },
          { id: "entry-1#2", source: INLINE_SOURCE_PATH, offset: FAIL_AT, outcome: "err" },
        ],
      });
      // An authored failure is a document result in a durable return; its
      // output and failure are kept beside the new member.
      const close = rootClose(events);
      expect(close.result.status).toBe("ok");
      const terminal = session.model.entries[0]?.terminal;
      expect(terminal?.status).toBe("err");
      expect(terminal?.message).toBe("B failed.");
      expect(terminal?.instructions).toEqual([
        { offset: 0, outcome: "ok" },
        { offset: FAIL_AT, outcome: "err" },
      ]);
      expect(sourceBrackets(session.model)).toEqual([
        ["<Json value={1} />", "successful-outcome"],
        ['<Fail message="B failed." />', "failed-outcome"],
        // Never reached, because the failure before it ended the Round: dim.
        ["<Json value={3} />", "inactive"],
      ]);
      // A cold projection of the same file reads the same outcomes.
      expect(projected(events).entries[0]?.terminal?.instructions).toEqual(terminal?.instructions);
    }));

  it("records a completion its observer has not read yet when the root closes", () =>
    captureEntry("slow phase observers", function* (holder) {
      // Each observer reads the clock as its call becomes active. Holding that
      // read keeps every observer behind its call, so the root closes while
      // they still say "running", and only waiting for them records anything.
      yield* ReplClock.around({
        *now() {
          yield* sleep(40);
          return 0;
        },
      });
      const { events } = yield* ran(holder, MIXED);
      expect(recorded(events)).toEqual({
        version: 1,
        occurrences: [
          { id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" },
          { id: "entry-1#2", source: INLINE_SOURCE_PATH, offset: FAIL_AT, outcome: "err" },
        ],
      });
    }));

  it("colours a successful sequential Round green throughout", () =>
    captureEntry("successful sequential Round", function* (holder) {
      const source = '<Json value={1} />\n\n<Json value={2} as="two" />\n';
      const { session } = yield* ran(holder, source);
      expect(session.model.entries[0]?.terminal?.status).toBe("ok");
      expect(sourceBrackets(session.model)).toEqual([
        ["<Json value={1} />", "successful-outcome"],
        ['<Json value={2} as="two" />', "successful-outcome"],
      ]);
    }));

  it("records nested authored calls, and a repeated call by each observation", () =>
    captureEntry("nested and repeated calls", function* (holder) {
      const source = '<Each in={[1, 2]} let="n">\n  <Json value={n} />\n</Each>\n';
      const inner = source.indexOf("<Json");
      const { session, events } = yield* ran(holder, source);
      expect(recorded(events)).toEqual({
        version: 1,
        occurrences: [
          { id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" },
          { id: "entry-1#2", source: INLINE_SOURCE_PATH, offset: inner, outcome: "ok" },
          { id: "entry-1#3", source: INLINE_SOURCE_PATH, offset: inner, outcome: "ok" },
        ],
      });
      expect(session.model.entries[0]?.terminal?.instructions).toEqual([
        { offset: 0, outcome: "ok" },
        { offset: inner, outcome: "ok" },
      ]);
      expect(sourceBrackets(session.model)).toEqual([
        ['<Each in={[1, 2]} let="n">', "successful-outcome"],
        ["<Json value={n} />", "successful-outcome"],
        ["</Each>", "successful-outcome"],
      ]);
    }));

  it("attributes nothing from an imported definition whose offset coincides", () =>
    captureEntry("coincident imported offset", function* (holder) {
      // Part.md's own `<Json>` also starts at offset 0.
      const { events } = yield* ran(holder, "<Part />\n", [FIXTURES]);
      expect(recorded(events)).toEqual({
        version: 1,
        occurrences: [{ id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" }],
      });
    }));

  it("records an element whose cleanup failed as failed", () =>
    captureEntry("cleanup failure", function* (holder) {
      const { session, events } = yield* ran(holder, "<CleanupFails />\n", [FIXTURES]);
      expect(recorded(events)).toEqual({
        version: 1,
        occurrences: [{ id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "err" }],
      });
      expect(session.model.entries[0]?.terminal?.status).toBe("err");
    }));

  it("reads an older result without the member exactly as before", () =>
    captureEntry("legacy settled result", function* (holder) {
      const { events } = yield* ran(holder, MIXED);
      const legacy = projected(withMember(events, undefined));
      const terminal = legacy.entries[0]?.terminal;
      expect(terminal?.status).toBe("err");
      expect(terminal?.message).toBe("B failed.");
      expect(terminal?.instructions).toBeUndefined();
      expect(sourceBrackets(legacy).map(([, role]) => role)).toEqual([
        "xmd-delimiter",
        "xmd-delimiter",
        "xmd-delimiter",
      ]);
    }));

  it("shows a history position before the close none of its later evidence", () =>
    captureEntry("frozen prefix", function* (holder) {
      const { events } = yield* ran(holder, MIXED);
      const whole = projected(events);
      const before = whole.checkpoints.at(-2)?.marker;
      expect(before).toBeDefined();
      const prefix = projected(events, before);
      expect(prefix.entries[0]?.terminal).toBeUndefined();
      expect(sourceBrackets(prefix).map(([, role]) => role)).toEqual([
        "xmd-delimiter",
        "xmd-delimiter",
        "xmd-delimiter",
      ]);
    }));

  it("refuses a record whose evidence this version cannot vouch for", () =>
    captureEntry("malformed evidence", function* (holder) {
      const { events } = yield* ran(holder, MIXED);
      const good = { id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" };
      const damaged: [string, Json][] = [
        ["not an object", "ok"],
        ["another version", { version: 2, occurrences: [] }],
        ["an extra member", { version: 1, occurrences: [], more: true }],
        ["another entry's call", { version: 1, occurrences: [{ ...good, id: "entry-2#1" }] }],
        ["a repeated call", { version: 1, occurrences: [good, good] }],
        ["calls out of order", { version: 1, occurrences: [{ ...good, id: "entry-1#2" }, good] }],
        ["another source", { version: 1, occurrences: [{ ...good, source: "Part.md" }] }],
        ["no opening delimiter there", { version: 1, occurrences: [{ ...good, offset: 1 }] }],
        ["past the source", { version: 1, occurrences: [{ ...good, offset: MIXED.length }] }],
        ["an unknown outcome", { version: 1, occurrences: [{ ...good, outcome: "cancelled" }] }],
      ];
      for (const [label, member] of damaged) {
        const model = projectRepl(withMember(events, member));
        expect({ label, ok: model.ok }).toEqual({ label, ok: false });
        if (!model.ok) {
          expect(model.error.message).toContain("recorded outcome of this entry cannot be read");
        }
      }
    }));

  it("colours a repeated call only where its observations agree", () =>
    captureEntry("disagreeing repeated observations", function* (holder) {
      const { events } = yield* ran(holder, MIXED);
      const model = projected(
        withMember(events, {
          version: 1,
          occurrences: [
            occurrence("entry-1#1", 0, "ok"),
            occurrence("entry-1#2", 0, "err"),
            occurrence("entry-1#3", FAIL_AT, "err"),
          ],
        }),
      );
      expect(model.entries[0]?.terminal?.instructions).toEqual([
        { offset: FAIL_AT, outcome: "err" },
      ]);
    }));

  it("reads the same evidence through the paged cold reader", () =>
    captureEntry("paged cold projection", function* (holder) {
      const { events } = yield* ran(holder, MIXED);
      const directory = yield* useTempDirectory("xmd-instruction-outcomes-");
      const path = join(directory, "entries.jsonl");
      yield* writeTextFile(path, events.map(serializeDurableEvent).join(""));
      const paged = yield* (yield* PagedHistory.open(path)).attend(undefined, undefined);
      if (!paged.ok) {
        throw paged.error;
      }
      expect(paged.value.entries[0]?.terminal?.instructions).toEqual(
        projected(events).entries[0]?.terminal?.instructions,
      );
    }));
});

describe("the root close an entry segment writes", () => {
  const admission: DurableEvent = {
    type: "yield",
    coroutineId: "root",
    description: { type: "import_component", name: ROOT_IMPORT },
    result: {
      status: "ok",
      value: { kind: "inline", path: INLINE_SOURCE_PATH, content: "<A />\n" },
    },
  };
  const documentResult = closing({ status: "ok", value: { status: "ok", output: "A ran." } });
  const evidence = {
    version: 1 as const,
    occurrences: [
      { id: "entry-1#1", source: INLINE_SOURCE_PATH, offset: 0, outcome: "ok" as const },
    ],
  };

  it("carries the evidence inside the document result, asked before the physical append", function* () {
    const order: string[] = [];
    const physical = new InMemoryStream();
    const view = new EntrySegmentStream({
      *append(event) {
        order.push(`append:${event.type}`);
        yield* physical.append(event);
      },
    });
    let asked: string | undefined;
    view.attest(function* (source) {
      asked = source;
      order.push("evidence");
      // Whatever else the evidence object carries is not part of the format.
      return {
        ...evidence,
        occurrences: evidence.occurrences.map((one) => ({ ...one, extra: true })),
      };
    });
    yield* view.append(admission);
    yield* view.append(documentResult);
    expect(order).toEqual(["append:yield", "evidence", "append:close"]);
    expect(asked).toBe(INLINE_SOURCE_PATH);
    expect((yield* physical.readAll()).at(-1)).toEqual(
      closing({
        status: "ok",
        value: { status: "ok", output: "A ran.", [REPL_INSTRUCTION_OUTCOMES]: evidence },
      }),
    );
    expect(view.settled).toBe(true);
  });

  it("leaves every other close as it was, and asks nothing for it", function* () {
    const untouched: [string, Close, boolean][] = [
      ["a protocol failure", closing({ status: "err", error: { message: "boom" } }), true],
      ["a cancellation", closing({ status: "cancelled" }), true],
      ["a result that is not a document result", closing({ status: "ok", value: "text" }), true],
      [
        "a result that already carries the member",
        closing({
          status: "ok",
          value: { status: "ok", output: "", [REPL_INSTRUCTION_OUTCOMES]: evidence },
        }),
        true,
      ],
      ["a document result nobody attested", documentResult, false],
    ];
    for (const [label, close, attested] of untouched) {
      const physical = new InMemoryStream();
      const view = new EntrySegmentStream(physical);
      let asked = false;
      if (attested) {
        view.attest(function* () {
          asked = true;
          return evidence;
        });
      }
      yield* view.append(admission);
      yield* view.append(close);
      expect({ label, asked, close: (yield* physical.readAll()).at(-1) }).toEqual({
        label,
        asked: false,
        close,
      });
    }
    // A child coroutine's close is not the entry's result.
    const physical = new InMemoryStream();
    const view = new EntrySegmentStream(physical);
    view.attest(function* () {
      throw new Error("a child close asked for evidence");
    });
    yield* view.append(admission);
    const child: Close = { ...documentResult, coroutineId: "root.0" };
    yield* view.append(child);
    expect((yield* physical.readAll()).at(-1)).toEqual(child);
  });

  it("closes as before when the session has no evidence to give", function* () {
    const physical = new InMemoryStream();
    const view = new EntrySegmentStream(physical);
    view.attest(function* () {
      return undefined;
    });
    yield* view.append(admission);
    yield* view.append(documentResult);
    expect((yield* physical.readAll()).at(-1)).toEqual(documentResult);
  });

  it("publishes nothing when the physical append fails", function* () {
    const physical = new InMemoryStream();
    const view = new EntrySegmentStream(physical);
    view.attest(function* () {
      return evidence;
    });
    yield* view.append(admission);
    physical.injectFailure = new Error("the file could not be written");
    let raised: unknown;
    try {
      yield* view.append(documentResult);
    } catch (error) {
      raised = error;
    }
    expect(String(raised)).toContain("could not be written");
    expect(view.settled).toBe(false);
    expect(yield* view.readAll()).toEqual([admission]);
    expect(projected(yield* physical.readAll()).entries[0]?.terminal).toBeUndefined();
  });

  it("publishes nothing when the close is cancelled while its evidence is gathered", function* () {
    const physical = new InMemoryStream();
    const view = new EntrySegmentStream(physical);
    const asked = withResolvers<void>();
    view.attest(function* () {
      asked.resolve();
      yield* suspend();
      return evidence;
    });
    yield* view.append(admission);
    const appending = yield* spawn(() => view.append(documentResult));
    yield* asked.operation;
    yield* appending.halt();
    expect(view.settled).toBe(false);
    expect(yield* physical.readAll()).toEqual([admission]);
  });

  it("attests a resumed segment from the admission it already holds, adding no record", function* () {
    const step: DurableEvent = {
      type: "yield",
      coroutineId: "root",
      description: { type: "sleep", name: "sleep" },
      result: { status: "ok", value: null },
    };
    const physical = new InMemoryStream([admission, step]);
    const view = new EntrySegmentStream(physical, { retained: [admission, step], final: true });
    view.attest(function* (source) {
      expect(source).toBe(INLINE_SOURCE_PATH);
      return evidence;
    });
    yield* view.append(documentResult);
    const held = yield* physical.readAll();
    expect(held.length).toBe(3);
    expect(held[2]).toEqual(
      closing({
        status: "ok",
        value: { status: "ok", output: "A ran.", [REPL_INSTRUCTION_OUTCOMES]: evidence },
      }),
    );
  });
});
