/**
 * Tier SLP — `<Sleep>` (spec §6.24).
 *
 * Every row drives core's registered component through `execute()`, because the
 * prop boundary, invocation-form dispatch and the durable effect are what an
 * author reaches.
 *
 * Ordering is read from the journal rather than from a clock. `<Mark>` records,
 * at the moment it runs, how many `sleep` events the run's stream already
 * holds, so "the sibling after it started once the wait committed" is a count a
 * scheduler cannot reorder. Every stream is wrapped to record what this run
 * appended, which is what tells a wait restored from history from one performed
 * live. Pending waits are proved by what has *not* happened once a sibling
 * running beside them has signalled; a halted wait is proved by the absence of
 * any commit and, where the host reports pending timers, by its timer being
 * gone once the halt returns.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { scoped, sleep, spawn, suspend, withResolvers } from "effection";
import type { Operation } from "effection";
import { forEach } from "@effectionx/stream-helpers";
import { timebox } from "@effectionx/timebox";
import { useStubFs } from "@executablemd/runtime/test";
import process from "node:process";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, DurableStream } from "@executablemd/durable-streams";
import { execute } from "../src/execute.ts";
import { registerComponents } from "../src/components/registration.ts";
import type { Json } from "../src/types.ts";

const OWNER = "packages/core/tests/sleep-component.test.ts";

/** What one `<Mark>` saw when it ran. */
interface Seen {
  name: string;
  /** Committed `sleep` events the stream already held. */
  slept: number;
  /** `Date.now()` when it ran; compared only as a lower bound. */
  at: number;
}

interface Run {
  output: string;
  failure: string;
  marks: Seen[];
  /** What this run appended, separate from history it was handed. */
  appended: DurableEvent[];
}

/**
 * How many timers the host reports pending, or `undefined` where it reports none.
 *
 * Calibrated with a timer of its own, because Bun answers an empty list whatever
 * is pending; there a halted wait is proved by its absent commit alone.
 */
function pendingTimers(): number | undefined {
  const probe = setTimeout(() => {}, 60_000);
  const reported = process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  clearTimeout(probe);
  return reported === 0 ? undefined : reported - 1;
}

/** The marks without their clock readings, for exact comparison. */
function seen(marks: readonly Seen[]): Array<{ name: string; slept: number }> {
  return marks.map(({ name, slept }) => ({ name, slept }));
}

function sleeps(events: readonly DurableEvent[]): DurableEvent[] {
  return events.filter(
    (event) =>
      event.type === "yield" && event.description.type === "sleep" && event.result.status === "ok",
  );
}

/** `inner`, with every append this run makes recorded and optionally held. */
function recording(
  inner: DurableStream,
  appended: DurableEvent[],
  hold?: (event: DurableEvent) => Operation<void>,
): DurableStream {
  return {
    readAll: () => inner.readAll(),
    *append(event: DurableEvent): Operation<void> {
      if (hold !== undefined) {
        yield* hold(event);
      }
      appended.push(event);
      yield* inner.append(event);
    },
  };
}

interface Options {
  stream?: DurableStream;
  /** Resolved by the `<Mark>` of that name, each time it runs. */
  signals?: Record<string, () => void>;
  marks?: Seen[];
  hold?: (event: DurableEvent) => Operation<void>;
  props?: Record<string, string>;
}

function run(source: string, options: Options = {}): Operation<Run> {
  return scoped(function* () {
    const marks = options.marks ?? [];
    const appended: DurableEvent[] = [];
    const inner = options.stream ?? (yield* useJournalStream("doc.md"));
    const stream = recording(inner, appended, options.hold);

    yield* useStubFs({ "doc.md": source });
    yield* registerComponents([
      {
        name: "Mark",
        origin: "tier-slp",
        props: {
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
          additionalProperties: false,
        },
        *fn(props: Record<string, Json>): Operation<string> {
          const name = String(props.name);
          marks.push({ name, slept: sleeps(yield* inner.readAll()).length, at: Date.now() });
          options.signals?.[name]?.();
          return `[${name}]`;
        },
      },
    ]);

    const execution = yield* execute({
      path: "doc.md",
      stream,
      ...(options.props === undefined ? {} : { props: options.props }),
    });
    const output = yield* forEach(function* () {}, execution.output);
    const outcome = yield* execution;
    return {
      output,
      failure: outcome.ok ? "" : outcome.error.message,
      marks,
      appended,
    };
  });
}

/** The journal without the root's close, which is what makes the next run replay. */
function partial(events: readonly DurableEvent[]): InMemoryStream {
  return new InMemoryStream(
    events.filter((event) => !(event.type === "close" && event.coroutineId === "root")),
  );
}

const SEQUENCE = '<Mark name="before" /><Sleep duration="30ms" /><Mark name="after" />';

/**
 * The same sequence with its duration supplied as a root prop.
 *
 * A continuation runs the root body its journal retained, so only a prop — which
 * is not restored — can make a resumed run ask for a different duration.
 */
const PROPPED = [
  "---",
  "props:",
  "  wait: { type: string }",
  "---",
  '<Mark name="before" /><Sleep duration={props.wait} /><Mark name="after" />',
].join("\n");

describe("Tier SLP — the wait suspends its own sequence", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("SLP1: the next sibling starts after the wait commits, and nothing is rendered", function* () {
    const result = yield* run(SEQUENCE);

    expect(result.failure).toBe("");
    expect(result.output).toBe("[before][after]");
    expect(seen(result.marks)).toEqual([
      { name: "before", slept: 0 },
      { name: "after", slept: 1 },
    ]);
    // A lower bound only: a timer never fires meaningfully early, while an
    // upper bound would measure the machine.
    const [before, after] = result.marks;
    expect((after?.at ?? 0) - (before?.at ?? 0)).toBeGreaterThanOrEqual(25);

    const [event] = sleeps(result.appended);
    if (event?.type !== "yield") {
      throw new Error("the run committed no sleep event");
    }
    expect(event.description.name.startsWith("sleep:")).toBe(true);
    expect(event.description.input).toEqual({ ms: 30 });
    expect(event.description["executablemd.source-position"]).toMatchObject({ path: "doc.md" });
    expect(event.result).toEqual({ status: "ok", value: null });
  });

  it("SLP2: work beside the wait in <All> carries on while it is pending", function* () {
    const beside = withResolvers<void>();
    const marks: Seen[] = [];

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        run(
          [
            "<All>",
            '<Spawn><Sleep duration="1min" /><Mark name="slept" /></Spawn>',
            '<Spawn><Mark name="beside" /></Spawn>',
            "</All>",
          ].join("\n"),
          { marks, signals: { beside: () => beside.resolve() } },
        ),
      );
      yield* beside.operation;
      yield* running.halt();
    });

    expect(seen(marks)).toEqual([{ name: "beside", slept: 0 }]);
  });

  it("SLP3: the longest admitted wait is pending, and cancelling it commits nothing and starts nothing", function* () {
    const before = withResolvers<void>();
    const marks: Seen[] = [];
    const appended: DurableEvent[] = [];
    const stream = recording(new InMemoryStream(), appended);
    const idle = pendingTimers();

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        run('<Mark name="before" /><Sleep duration="2147483647ms" /><Mark name="after" />', {
          stream,
          marks,
          signals: { before: () => before.resolve() },
        }),
      );
      yield* before.operation;
      // Time for a delay the host timer had overflowed to one millisecond to
      // fire. Waiting longer can only hide a fault, never invent one.
      yield* sleep(50);
      expect(marks.map((mark) => mark.name)).toEqual(["before"]);
      if (idle !== undefined) {
        expect(pendingTimers()).toBe(idle + 1);
      }
      yield* running.halt();
      if (idle !== undefined) {
        expect(pendingTimers()).toBe(idle);
      }
    });

    yield* sleep(20);
    expect(marks.map((mark) => mark.name)).toEqual(["before"]);
    expect(sleeps(appended)).toHaveLength(0);
  });
});

describe("Tier SLP — replay", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("SLP4: a partial replay restores the committed wait without waiting again, whatever the duration now says", function* () {
    const first = yield* run(PROPPED, { stream: new InMemoryStream(), props: { wait: "30ms" } });
    expect(first.failure).toBe("");
    const committed = sleeps(first.appended);
    expect(committed).toHaveLength(1);

    // The continuation asks for a minute. Identity is the effect's type and
    // name, so the recorded 30ms wait answers for it; a replay that waited live
    // would still be waiting when the bound below expires.
    const history = partial(first.appended);
    const again = yield* timebox(10_000, () =>
      run(PROPPED, { stream: history, props: { wait: "1min" } }),
    );
    if (again.timeout) {
      throw new Error("the replay waited live instead of restoring the recorded wait");
    }

    expect(again.value.failure).toBe("");
    expect(again.value.output).toBe(first.output);
    expect(sleeps(again.value.appended)).toHaveLength(0);
    expect(sleeps(yield* history.readAll())).toEqual(committed);
    expect(seen(again.value.marks)).toEqual([
      { name: "before", slept: 1 },
      { name: "after", slept: 1 },
    ]);
  });

  it("SLP4b: a completed root replays its output without expanding the wait", function* () {
    const first = yield* run(SEQUENCE, { stream: new InMemoryStream() });
    expect(first.failure).toBe("");

    const again = yield* run(SEQUENCE, { stream: new InMemoryStream(first.appended) });

    expect(again.failure).toBe("");
    expect(again.output).toBe(first.output);
    expect(again.marks).toEqual([]);
    expect(again.appended).toEqual([]);
  });

  it("SLP4c: a recorded wait does not admit an invalid duration on a continuation", function* () {
    const first = yield* run(PROPPED, { stream: new InMemoryStream(), props: { wait: "30ms" } });
    expect(first.failure).toBe("");

    const again = yield* run(PROPPED, { stream: partial(first.appended), props: { wait: "0s" } });

    // Validation refuses before the operation, so the recorded wait is never
    // reached, and the continuation reports that unreached record.
    expect(again.failure).toContain("Divergence");
    expect(again.failure).toContain("first unreached entry is sleep(");
    expect(seen(again.marks)).toEqual([{ name: "before", slept: 1 }]);
    expect(sleeps(again.appended)).toHaveLength(0);
  });

  it("SLP5: a wait interrupted before its commit leaves no record, and a continuation waits again", function* () {
    const blocked = new InMemoryStream();
    const reached = withResolvers<void>();

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        run(SEQUENCE, {
          stream: blocked,
          *hold(event: DurableEvent): Operation<void> {
            if (event.type === "yield" && event.description.type === "sleep") {
              reached.resolve();
              yield* suspend();
            }
          },
        }),
      );
      yield* reached.operation;
      yield* running.halt();
    });

    expect(sleeps(yield* blocked.readAll())).toHaveLength(0);

    const continued = yield* run(SEQUENCE, {
      stream: new InMemoryStream(yield* blocked.readAll()),
    });

    expect(continued.failure).toBe("");
    expect(continued.output).toBe("[before][after]");
    expect(sleeps(continued.appended)).toHaveLength(1);
    expect(seen(continued.marks).at(-1)).toEqual({ name: "after", slept: 1 });
  });
});

/** The grammar's refusal, as `parseDuration` words it for this prop. */
function grammar(text: string): string {
  return `<Sleep duration> must be a duration like 500ms, 30s, or 5min, got ${JSON.stringify(text)}`;
}

/** The refusal for a duration no host timer holds. */
function limit(text: string): string {
  return (
    `<Sleep duration> must be at most 2147483647ms (about 24 days), the longest wait a timer ` +
    `holds, got ${JSON.stringify(text)}. Write consecutive <Sleep /> elements for a longer wait.`
  );
}

describe("Tier SLP — refused invocations", () => {
  beforeEach(journalBeforeEach(OWNER));

  const ENORMOUS = "9".repeat(400);

  const REFUSED: Array<[string, string, string]> = [
    ["a blank duration", '<Sleep duration="" />', grammar("")],
    ["a zero duration", '<Sleep duration="0s" />', grammar("0s")],
    ["a negative duration", '<Sleep duration="-5s" />', grammar("-5s")],
    ["an invalid duration", '<Sleep duration="5 seconds" />', grammar("5 seconds")],
    ["digits beyond any number", `<Sleep duration="${ENORMOUS}ms" />`, grammar(`${ENORMOUS}ms`)],
    ["one millisecond past the timer", '<Sleep duration="2147483648ms" />', limit("2147483648ms")],
    [
      "a finite number far past the timer",
      '<Sleep duration="99999999999999999999ms" />',
      limit("99999999999999999999ms"),
    ],
    [
      "content",
      '<Sleep duration="1s"><Mark name="inside" /></Sleep>',
      '<Sleep> is self-closing and has no content: write <Sleep duration="5s" /> instead.',
    ],
    [
      "`as`",
      '<Sleep duration="1s" as="waited" />',
      "<Sleep> waits and produces no value, so `as` is not accepted.",
    ],
  ];

  for (const [what, element, message] of REFUSED) {
    it(`SLP6: refuses ${what} before any wait, naming what to write`, function* () {
      const result = yield* run(`${element}<Mark name="after" />`);

      expect(result.failure).toContain(message);
      expect(result.failure).toContain("Sleep");
      expect(result.marks).toEqual([]);
      expect(sleeps(result.appended)).toHaveLength(0);
    });
  }

  const INVALID_PROPS: Array<[string, string]> = [
    ["a missing duration", "<Sleep />"],
    ["a non-string duration", "<Sleep duration={5} />"],
    ["an unknown prop", '<Sleep duration="1s" until="later" />'],
  ];

  for (const [what, element] of INVALID_PROPS) {
    it(`SLP7: prop validation refuses ${what} before any wait`, function* () {
      const result = yield* run(`${element}<Mark name="after" />`);

      expect(result.failure).toContain("Sleep");
      expect(result.marks).toEqual([]);
      expect(sleeps(result.appended)).toHaveLength(0);
    });
  }
});
