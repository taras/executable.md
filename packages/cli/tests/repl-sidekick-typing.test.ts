import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation } from "effection";
import type { ReplPage, PageKey, ScreenReading } from "./support/repl-page.ts";
import {
  applyConfigure,
  composerAt,
  composerShown,
  draftShows,
  draftText,
  newestNumber,
  numberFocused,
  intoComposer,
  intoDraft,
  openConfigure,
  paneLines,
  replaceAgent,
  selectPane,
  SIDEKICK_CONTROLS,
  sidekickShows,
  sidekickStopShown,
  typed,
  groupHeaded,
} from "./support/screen-journeys.ts";

function* completedKey(page: ReplPage, key: PageKey): Operation<void> {
  const before = page.screen().index;
  yield* page.key(key);
  yield* page.until("the completed key write", (one) => one.index > before);
}
import type { ReplView, ReplSidekickChatRow } from "../src/repl/application.ts";
import type { ReplAgentTurn } from "../src/repl/model.ts";
import type { ReplLiveTurn } from "../src/repl/agent.ts";
import { projectRepl } from "../src/repl/model.ts";
import {
  createChatPreparationStore,
  nextActivitySecond,
  SIDEKICK_WINDOW,
  SESSIONS_WINDOW,
  withWorkspace,
} from "../src/repl/application.ts";
import { createFitStore, createPlainFitStore } from "../src/repl/fitting.ts";
import { createMarkdownStore, parseMarkdown } from "../src/repl/markdown.ts";
import type { ReplMarkdownLine, ReplMarkdownStore } from "../src/repl/markdown.ts";
import { initialState } from "../src/repl/application.ts";
import { prepareFrame } from "../src/repl/program.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import {
  OTHER_MOUNTED_AGENT,
  awaited,
  mountedExecution,
  useMountedHost,
} from "./support/mounted-repl.ts";
import { decodeLocation } from "../src/repl/route.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import { generateTypingHistory, typingReading, typingView } from "./support/typing-history.ts";

const OWNER = "packages/cli/tests/repl-sidekick-typing.test.ts";

const WIDE = { columns: 160, rows: 36 };

describe("1048 — prepare only admitted chat descriptions", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("1895 correction: mounted cached preparation follows count-only updates and withdrawal", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 1, 1);
    const original = typingView(read, WIDE);
    const source = original.live.sidekick;
    if (!source) {
      throw new Error("No chat");
    }
    const renderer = yield* useReplRenderer(WIDE);
    for (const workspace of [true, false]) {
      const store = createChatPreparationStore(createPlainFitStore());
      for (const text of ["", "Partial reply"]) {
        for (const contextCompactions of [undefined, 1, 2, undefined, 1, undefined]) {
          const chat = [
            {
              ...source.chat[0],
              kind: "preview" as const,
              text,
              hasOutput: text.length > 0,
              contextCompactions,
            },
          ];
          const { workspace: _, ...plain } = original;
          const view = {
            ...(workspace ? original : plain),
            live: { ...original.live, sidekick: { ...source, chat } },
          };
          const cached = yield* store.prepare(view, renderer, 48);
          const fresh = yield* createChatPreparationStore(createPlainFitStore()).prepare(
            view,
            renderer,
            48,
          );
          expect(cached).toEqual(fresh);
          if (!cached.ok) {
            throw cached.error;
          }
          const labels = cached.value.rows.flatMap((row) =>
            row.kind === "text" ? [row.label] : [],
          );
          expect(labels.filter((label) => label.includes("Context compacted"))).toHaveLength(
            contextCompactions ?? 0,
          );
          if (text === "") {
            expect(labels.some((label) => label.includes("(preview)"))).toBe(false);
          }
        }
      }
    }
  });

  it("constructs the admitted range over all passes independently of off-screen history", function* () {
    const counts: number[] = [];
    for (const rounds of [2, 12]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size: WIDE });
        const read = yield* generateTypingHistory(page, rounds, 1, false, 32);
        const view = typingView(read, WIDE);
        const renderer = yield* useReplRenderer(WIDE);
        const store = createChatPreparationStore(createPlainFitStore());
        const warm = yield* prepareFrame(renderer, view, undefined, store);
        if (!warm.ok) {
          throw warm.error;
        }
        const keys: string[] = [];
        const sessionKeys: string[] = [];
        const sessionBuild = store.sessions.materialize;
        store.sessions.materialize = (one, claim) => {
          sessionKeys.push(one.key);
          return sessionBuild(one, claim);
        };
        const build = store.materialize;
        store.materialize = (one) => {
          keys.push(one.key);
          return build(one);
        };
        const next = yield* prepareFrame(
          renderer,
          { ...view, state: { ...view.state, message: "x" } },
          undefined,
          store,
        );
        if (!next.ok) {
          throw next.error;
        }
        const window = next.value.admission.windows.get(SIDEKICK_WINDOW);
        const sequence = next.value.context.chatSequence;
        if (window === undefined || sequence === undefined) {
          throw new Error("The prepared chat has no admitted window.");
        }
        const admitted = sequence.rows
          .slice(window.from, window.from + window.count)
          .map((one) => one.key);
        const sessions = next.value.context.sessions;
        const sessionWindow = next.value.admission.windows.get(SESSIONS_WINDOW);
        if (sessions === undefined || sessionWindow === undefined) {
          throw new Error("The Transcript has no prepared window.");
        }
        const admittedSessions = sessions.rows
          .slice(sessionWindow.from, sessionWindow.from + sessionWindow.count)
          .map((one) => one.key);
        expect(sessionKeys).toEqual(admittedSessions);
        console.log(
          JSON.stringify({
            rounds,
            sessionRows: sessions.rows.length,
            admittedSessions: admittedSessions.length,
            sessionDescriptions: sessionKeys.length,
          }),
        );
        expect(sessions).toBe(warm.value.context.sessions);
        expect(keys).toEqual(admitted);
        expect(sequence).toBe(warm.value.context.chatSequence);
        expect(window.from).toBeGreaterThan(32);
        counts.push(keys.length);
        const configuring = yield* prepareFrame(renderer, {
          ...view,
          focused: "drawer:configure:agent",
          state: {
            ...view.state,
            configuring: { ...view.state.configuring, open: true },
          },
        });
        if (!configuring.ok) {
          throw configuring.error;
        }
        expect(configuring.value.context.editors?.has("drawer:configure:agent")).toBe(true);
      });
    }
    expect(counts[1]).toBe(counts[0]);
  });
});

describe("1048 — selected chat preparation", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("measures only the changing Prompt row at 72×20 regardless of frozen history", function* () {
    const size = { columns: 72, rows: 20 };
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 1, 1);
    const state = initialState(read.execution);
    const view = typingView(read, size, { ...state, route: { ...state.route, view: "sidekick" } });
    const renderer = yield* useReplRenderer(size);
    const originalMeasure = renderer.measure;
    let measured = 0;
    renderer.measure = (ops, dimensions) => {
      measured++;
      return originalMeasure(ops, dimensions);
    };
    const results: number[] = [];
    for (const frozen of [0, 499]) {
      const slots = Array.from({ length: frozen + 1 }, (_, order) => ({
        key: `probe-${order}`,
        entry: read.model.entries[0].key,
        order,
        last: undefined,
        durable: undefined,
        activity:
          order === frozen
            ? { agent: "Reviewer", label: "Running focused tests", started: 1000 }
            : { agent: "Reviewer", label: "Completed", started: 0, finished: order },
      }));
      const sample = {
        ...view,
        live: { ...view.live, agent: { ...view.live.agent, slots } },
        frameAt: 1000,
      };
      const store = createChatPreparationStore(createPlainFitStore());
      const warm = yield* store.prepare(sample, renderer, 68);
      if (!warm.ok) {
        throw warm.error;
      }
      measured = 0;
      const start = performance.now();
      const tick = yield* store.prepare({ ...sample, frameAt: 1001 }, renderer, 68);
      console.log(
        JSON.stringify({
          viewport: "72x20",
          frozen,
          measurements: measured,
          milliseconds: performance.now() - start,
        }),
      );
      results.push(measured);
      if (!tick.ok) {
        throw tick.error;
      }
      expect(
        tick.value.rows.some(
          (row) =>
            row.kind === "text" && row.label.includes("Reviewer · Running focused tests · 1s"),
        ),
      ).toBe(true);
      if (frozen === 0) {
        const visible = yield* prepareFrame(renderer, sample, undefined, store);
        if (!visible.ok) {
          throw visible.error;
        }
        expect(nextActivitySecond(sample, visible.value.admission)).toBe(1001);
        const hidden = {
          ...sample,
          state: { ...sample.state, route: { ...sample.state.route, view: undefined } },
        };
        const offscreen = yield* prepareFrame(renderer, hidden, undefined, store);
        if (!offscreen.ok) {
          throw offscreen.error;
        }
        expect(nextActivitySecond(hidden, offscreen.value.admission)).toBeUndefined();
      }
    }
    expect(results[1]).toBe(results[0]);
  });

  it("measures no finished Round's heading again while other rows change", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 12, 1);
    const view = typingView(read, WIDE);
    const renderer = yield* useReplRenderer(WIDE);
    const measure = renderer.measure;
    let measured = 0;
    renderer.measure = (ops, dimensions) => {
      measured++;
      return measure(ops, dimensions);
    };
    const counts: number[] = [];
    for (const known of [0, 12]) {
      const roundSeconds = new Map(
        read.model.entries.slice(0, known).map((entry) => [entry.key, 200]),
      );
      const activity = { agent: "Reviewer", label: "Running focused tests", started: 1000 };
      const slot = { key: "probe", entry: read.model.entries[0].key, order: 0, activity };
      const slots = [{ ...slot, last: undefined, durable: undefined }];
      const sample = {
        ...view,
        live: { ...view.live, roundSeconds, agent: { ...view.live.agent, slots } },
        frameAt: 1000,
      };
      const store = createChatPreparationStore(createPlainFitStore());
      const warm = yield* store.prepare(sample, renderer, 68);
      if (!warm.ok) {
        throw warm.error;
      }
      measured = 0;
      const next = yield* store.prepare({ ...sample, frameAt: 1001 }, renderer, 68);
      if (!next.ok) {
        throw next.error;
      }
      counts.push(measured);
      expect(
        next.value.rows.filter((row) => row.kind === "text" && row.label.endsWith("  3m 20s")),
      ).toHaveLength(known);
    }
    expect(counts[1]).toBe(counts[0]);
  });

  it("shows a permission receipt on the first frame after the decision", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 1, 1);
    const view = typingView(read, WIDE);
    const work = view.workspace?.work[0];
    if (work === undefined) {
      throw new Error("The conversation has no submitted Round.");
    }
    const store = createChatPreparationStore(createPlainFitStore());
    const renderer = yield* useReplRenderer(WIDE);
    const warm = yield* store.prepare(view, renderer, 68);
    if (!warm.ok) {
      throw warm.error;
    }
    const decision = {
      entry: work.entry,
      request: "audit",
      turn: "turn-1",
      toolCallId: "call-1",
      title: "Run audit",
      command: undefined,
      denied: true,
      choice: "Deny once",
      by: "sidekick" as const,
    };
    const updated = yield* store.prepare(
      { ...view, live: { ...view.live, agent: { ...view.live.agent, decisions: [decision] } } },
      renderer,
      68,
    );
    if (!updated.ok) {
      throw updated.error;
    }
    expect(
      updated.value.rows.some(
        (row) => row.kind !== "form" && row.label.includes("decided by Sidekick"),
      ),
    ).toBe(true);
  });

  it("draws a new streamed and then acknowledged reply after warming the retained rows", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* generateTypingHistory(page, 2, 32);
    yield* intoComposer(page);
    yield* typed(page, "one more reply");
    yield* page.until("the warmed composer frame", (one) => one.shows("one more reply"));

    page.repl.fake.script({
      deltas: ["<Output>Streaming witness", " complete.</Output>\n"],
      holdsEachPiece: true,
    });
    yield* page.key("Enter");
    yield* page.repl.fake.streamingTurns(1);
    yield* page.until("the first preview", (one) => one.shows("(preview): Streaming witness"));
    page.repl.fake.releaseDeltas();
    yield* page.until(
      "the newly acknowledged reply",
      (one) => one.shows("Streaming witness complete.") && !one.shows("(preview)"),
    );

    yield* typed(page, "next draft");
    yield* page.until(
      "typing beside the newly retained reply",
      (one) => one.shows("next draft") && one.shows("Streaming witness complete."),
    );
  });

  it("skips retained row facts and still invalidates on changed feedback", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 1);
    const projected = projectSidekick(read.chat);
    if (!projected.ok) {
      throw projected.error;
    }

    let serializations = 0;
    const usageDetails = new Proxy(Object.freeze(["Saved usage details"]), {
      get(target, key, receiver) {
        if (key === "toJSON") {
          serializations++;
        }
        return Reflect.get(target, key, receiver);
      },
    });
    const reading = typingReading(read);
    const chat = Object.freeze(reading.chat.map((row) => Object.freeze({ ...row, usageDetails })));
    const source = {
      ...reading,
      immutableChat: true,
      chat,
      feedback: projected.value.feedback,
    } satisfies NonNullable<ReplView["live"]["sidekick"]>;
    const state = { ...initialState(read.execution), showUsage: true };
    const original = typingView(read, WIDE, state, source);
    const workspace = original.workspace;
    if (workspace?.feedback === undefined || workspace.feedback.length === 0) {
      throw new Error("The fixture has no recorded feedback.");
    }

    const store = createChatPreparationStore(createPlainFitStore());
    const renderer = yield* useReplRenderer(WIDE);
    function* prepare(view: ReplView, preparations = store) {
      const held = yield* preparations.prepare(view, renderer, 48);
      if (!held.ok) {
        throw held.error;
      }
      return held.value;
    }

    const first = yield* prepare(original);
    expect(serializations).toBeGreaterThan(0);
    const afterWarmup = serializations;
    const draft = { ...original, state: { ...original.state, message: "draft edit" } };
    expect(yield* prepare(draft)).toBe(first);
    expect(serializations).toBe(afterWarmup);

    // A recorded fact the Sidekick rows draw: a start failure replaces the Round result row.
    const label = "Updated feedback";
    const changed = withWorkspace(draft, {
      ...workspace,
      feedback: workspace.feedback.map((packet) => ({
        ...packet,
        entries: [],
        startFailure: label,
      })),
    });
    const updated = yield* prepare(changed);
    expect(updated).not.toBe(first);
    expect(updated.rows.some((row) => row.kind !== "form" && row.label.includes(label))).toBe(true);
    expect(serializations).toBe(afterWarmup);
    expect(updated).toEqual(
      yield* prepare(changed, createChatPreparationStore(createPlainFitStore())),
    );

    const equalProjection = withWorkspace(
      typingView(read, WIDE, draft.state, { ...source, chat: Object.freeze([...chat]) }),
      changed.workspace ?? workspace,
    );
    expect(yield* prepare(equalProjection)).toBe(updated);
  });

  it("shares settled chat rows through append and retains their cuts on a full rebuild", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 1);
    const original = typingView(read, WIDE);
    const reading = original.live.sidekick;
    const seed = reading?.chat[0];
    if (reading === undefined || seed === undefined) {
      throw new Error("The fixture has no settled chat.");
    }
    const source = reading;
    const renderer = yield* useReplRenderer(WIDE);
    const cuts = createPlainFitStore();
    const held = cuts.held;
    let lookups = 0;
    let wrappingText: string | undefined;
    const keep = cuts.keep;
    cuts.held = (text, room, size) => {
      if (text === wrappingText) {
        lookups++;
      }
      return held(text, room, size);
    };
    cuts.keep = (text, room, size, pieces) => {
      if (text.includes("Settled wrapping")) {
        wrappingText = text;
      }
      keep(text, room, size, pieces);
    };
    const store = createChatPreparationStore(cuts);
    const settled: ReplSidekickChatRow = {
      ...seed,
      key: "settled-wrap",
      kind: "reply",
      text: "Settled wrapping ".repeat(12).trimEnd(),
      hasOutput: true,
    };
    const person: ReplSidekickChatRow = {
      ...seed,
      key: "settled-person",
      kind: "person",
      text: "Inspect this settled message",
    };
    const request: ReplSidekickChatRow = { ...seed, key: "current-request", kind: "person" };
    // This composed key can also be generated as a logical line of the live reply.
    const duplicate = "current-answer::8";
    function viewOf(
      text: string,
      { older = false, inspected = false, size = WIDE, busy = true } = {},
    ) {
      const live: ReplSidekickChatRow = {
        ...settled,
        key: "current-answer",
        kind: busy ? "preview" : "reply",
        text,
      };
      return typingView(
        read,
        size,
        {
          ...original.state,
          inspection: inspected ? { kind: "person", key: person.key } : undefined,
        },
        {
          ...source,
          busy,
          chat: [
            ...source.chat,
            { ...settled, key: "older", text: older ? "Changed earlier reply" : "Earlier reply" },
            settled,
            person,
            { ...settled, key: duplicate, text: "Settled key owner" },
            request,
            live,
          ],
        },
      );
    }
    function* prepare(view: ReplView, room = 48, preparations = store) {
      const result = yield* preparations.prepare(view, renderer, room);
      if (!result.ok) {
        throw result.error;
      }
      return result.value;
    }
    function* fresh(view: ReplView, room = 48) {
      return yield* prepare(view, room, createChatPreparationStore(createPlainFitStore()));
    }
    function* checked(view: ReplView, room = 48) {
      const warm = yield* prepare(view, room);
      expect(warm).toEqual(yield* fresh(view, room));
      return warm;
    }

    const text = "An early [label][late-reference] here.\n\nThe live paragraph";
    const first = yield* checked(viewOf(text));
    const firstRow = first.rows.find((row) => row.key === "sidekick:settled-wrap");
    const firstFit = first.fitted?.find((row) => row.line === "sidekick:settled-wrap");
    if (firstRow === undefined || firstFit === undefined || wrappingText === undefined) {
      throw new Error("The fixture did not fit its settled reply.");
    }
    const originalCuts = held(wrappingText, 48, WIDE);
    expect(originalCuts?.length).toBeGreaterThan(1);
    lookups = 0;
    const append = yield* checked(viewOf(text + " grows."));
    expect(append.rows.find((row) => row.key === firstRow.key)).toBe(firstRow);
    expect(append.fitted?.find((row) => row.key === firstFit.key)).toBe(firstFit);
    expect(lookups).toBe(0);
    expect(held(wrappingText, 48, WIDE)).toBe(originalCuts);
    const late = text + " grows.\n\n[late-reference]: https://example.com/reference";
    const reflow = yield* checked(viewOf(late));
    expect(
      reflow.rows.some((row) => row.kind !== "form" && row.label.includes("An early label here.")),
    ).toBe(true);
    expect(reflow.rows.find((row) => row.key === firstRow.key)).toBe(firstRow);
    expect(lookups).toBe(0);

    const personKey = `sidekick:${person.key}`;
    const previousPerson = reflow.rows.find((row) => row.key === personKey);
    if (previousPerson?.kind !== "text") {
      throw new Error("The settled person row did not fit.");
    }
    expect(previousPerson.item.style.selected).toBe(false);
    const grown = late + "\n\nMore live output.";
    const inspectedView = viewOf(grown, { inspected: true });
    const inspected = yield* prepare(inspectedView);
    const selectedPerson = inspected.rows.find((row) => row.key === personKey);
    if (selectedPerson?.kind !== "text") {
      throw new Error("The inspected person row did not fit.");
    }
    expect(selectedPerson.item.style.selected).toBe(true);
    expect(selectedPerson).not.toBe(previousPerson);
    expect(selectedPerson.key).toBe(previousPerson.key);
    expect(selectedPerson.label).toBe(previousPerson.label);
    expect(lookups).toBeGreaterThan(0);
    expect(inspected).toEqual(yield* fresh(inspectedView));
    expect(held(wrappingText, 48, WIDE)).toBe(originalCuts);

    lookups = 0;
    const changed = yield* checked(viewOf(grown, { inspected: true, older: true }));
    expect(
      changed.rows.some(
        (row) => row.kind !== "form" && row.label.includes("Changed earlier reply"),
      ),
    ).toBe(true);
    const changedWrap = changed.rows.find((row) => row.key === firstRow.key);
    expect(changedWrap).not.toBe(inspected.rows.find((row) => row.key === firstRow.key));
    expect(lookups).toBeGreaterThan(0);
    expect(held(wrappingText, 48, WIDE)).toBe(originalCuts);

    const duplicateKey = `sidekick:${duplicate}`;
    const cutsAt = (sequence: typeof first) =>
      sequence.fitted?.filter((row) => row.line === duplicateKey).map((row) => row.text);
    expect(cutsAt(changed)?.map((text) => text.trim())).toEqual(["Settled key owner"]);
    lookups = 0;
    const longer =
      grown + Array.from({ length: 8 }, (_, at) => `\n\nLive paragraph ${at}.`).join("");
    const collidingView = viewOf(longer, { inspected: true, older: true });
    const collided = yield* prepare(collidingView);
    expect(collided.rows.find((row) => row.key === firstRow.key)).not.toBe(changedWrap);
    expect(lookups).toBeGreaterThan(0);
    const sharedKeyTexts = cutsAt(collided)?.map((text) => text.trim()) ?? [];
    expect(sharedKeyTexts[0]).toBe("Settled key owner");
    expect(sharedKeyTexts[1]).toMatch(/^Live paragraph /);
    const rebuiltCollision = yield* fresh(collidingView);
    expect(collided).toEqual(rebuiltCollision);
    expect([...collided.positions]).toEqual([...rebuiltCollision.positions]);
    expect(held(wrappingText, 48, WIDE)).toBe(originalCuts);

    const seeded = yield* checked(viewOf(grown, { inspected: true, older: true }));
    lookups = 0;
    const resumed = yield* checked(viewOf(grown + " Again.", { inspected: true, older: true }));
    const resumedWrap = resumed.rows.find((row) => row.key === firstRow.key);
    expect(resumedWrap).toBe(seeded.rows.find((row) => row.key === firstRow.key));
    expect(lookups).toBe(0);

    const finished = yield* checked(viewOf(grown, { inspected: true, older: true, busy: false }));
    expect(finished.rows.find((row) => row.key === firstRow.key)).not.toBe(resumedWrap);
    expect(lookups).toBeGreaterThan(0);
    expect(held(wrappingText, 48, WIDE)).toBe(originalCuts);
    const narrow = { columns: 120, rows: 30 };
    renderer.resize(narrow);
    const resized = yield* checked(
      viewOf(grown, {
        inspected: true,
        older: true,
        busy: false,
        size: narrow,
      }),
      35,
    );
    expect(resized.rows.find((row) => row.key === firstRow.key)).not.toBe(
      finished.rows.find((row) => row.key === firstRow.key),
    );
    expect(held(wrappingText, 48, WIDE)).toBeUndefined();
    expect(held(wrappingText, 35, narrow)).not.toBe(originalCuts);
  });

  it("matches fresh preparation after changed source facts and keeps one geometry", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 32);
    const original = typingView(read, WIDE);
    const renderer = yield* useReplRenderer(WIDE);
    const cuts = createPlainFitStore();
    const retained = new Map<string, unknown>();
    const settle = cuts.settle;
    const keep = cuts.keep;
    cuts.keep = (text, room, size, pieces) => {
      retained.set(text, pieces);
      keep(text, room, size, pieces);
    };
    cuts.settle = (texts, room, size) => {
      for (const text of retained.keys()) {
        if (!texts.includes(text) || cuts.held(text, room, size) === undefined) {
          retained.delete(text);
        }
      }
      settle(texts, room, size);
    };
    const store = createChatPreparationStore(cuts);
    const reading = original.live.sidekick;
    if (reading === undefined) {
      throw new Error("The fixture did not produce a chat.");
    }
    const first = yield* store.prepare(original, renderer, 48);
    if (!first.ok) {
      throw first.error;
    }
    const inventory = retained.size;
    for (let edit = 0; edit < 100; edit++) {
      const edited = yield* store.prepare(
        { ...original, state: { ...original.state, message: String(edit) } },
        renderer,
        48,
      );
      expect(edited).toEqual(first);
      if (edited.ok) {
        expect(edited.value).toBe(first.value);
      }
      expect(retained.size).toBe(inventory);
    }
    for (let at = 0; at < 20; at++) {
      const size = [WIDE, { columns: 120, rows: 30 }, { columns: 72, rows: 20 }][at % 3];
      renderer.resize(size);
      const chat = reading.chat.map<ReplSidekickChatRow>((one, index) =>
        index === reading.chat.length - 1
          ? {
              ...one,
              kind: at % 2 === 0 ? "preview" : "reply",
              text: `revision-${at}`,
              hasOutput: true,
            }
          : one,
      );
      const changed = typingView(
        read,
        size,
        { ...original.state, message: "saved", draft: "draft" },
        {
          ...reading,
          chat,
          current: at % 3 !== 0,
          reading: at % 2 === 0 ? reading.reading : "other-chat",
        },
      );
      const room = size.columns === 72 ? 68 : 48;
      const warmed = yield* store.prepare(changed, renderer, room);
      const fresh = yield* createChatPreparationStore(createPlainFitStore()).prepare(
        changed,
        renderer,
        room,
      );
      expect(warmed).toEqual(fresh);
      expect(retained.size).toBeLessThanOrEqual(inventory + 1);
      if (warmed.ok) {
        expect(
          warmed.value.rows.some(
            (one) => one.kind === "text" && one.label.includes(`revision-${at - 1}`),
          ),
        ).toBe(false);
      }
    }
    renderer.resize(WIDE);
    const opened = yield* page.repl.repository.open(read.execution);
    const prefix = projectRepl(
      yield* opened.stream.readAll(),
      read.model.entries[0].checkpoints.at(-2)?.marker,
    );
    if (!prefix.ok) {
      throw prefix.error;
    }
    const retry: ReplSidekickChatRow = {
      ...reading.chat[0],
      key: "retry-example",
      kind: "incomplete",
      text: "equal text",
      failure: "stopped",
      retry: { conversation: reading.reading ?? "", message: 1 },
    };
    const variants = [
      typingView({ ...read, model: prefix.value }, WIDE, {
        ...original.state,
        route: { ...original.state.route, at: prefix.value.selection },
      }),
      original,
      typingView(read, WIDE, original.state, { ...reading, chat: [...reading.chat, retry] }),
      typingView(read, WIDE, original.state, {
        ...reading,
        chat: [...reading.chat, { ...retry, retry: undefined }],
      }),
      typingView(read, WIDE, original.state, {
        ...reading,
        chat: [
          ...reading.chat,
          { ...reading.chat[0], key: "equal-text-one", text: "equal text" },
          { ...reading.chat[0], key: "equal-text-two", text: "equal text" },
        ],
      }),
    ];
    for (const variant of variants) {
      const warmed = yield* prepareFrame(renderer, variant, undefined, store);
      const fresh = yield* prepareFrame(renderer, variant);
      expect(warmed.ok).toBe(true);
      if (warmed.ok && fresh.ok) {
        expect(warmed.value.context.chatSequence).toEqual(fresh.value.context.chatSequence);
        expect(warmed.value.admission).toEqual(fresh.value.admission);
      } else if (!fresh.ok) {
        throw fresh.error;
      }
    }
    const failed = yield* store.prepare(
      {
        ...original,
        live: {
          ...original.live,
          sidekick: { ...reading, chat: [{ ...reading.chat[0], text: "界" }] },
        },
      },
      renderer,
      1,
    );
    expect(failed.ok).toBe(false);
    expect(retained.size).toBe(0);
    const recovered = yield* store.prepare(original, renderer, 48);
    expect(recovered).toEqual(first);
  });
});

describe("1048 — generated retained output", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("reads early, middle and tail output after resizing without consuming either draft", function* () {
    const host = yield* useMountedHost();
    const page = yield* useReplPage({ host, size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 32, true);
    yield* intoComposer(page);
    yield* typed(page, "ab界");
    yield* completedKey(page, "ArrowLeft");
    for (const size of [WIDE, { columns: 120, rows: 30 }, { columns: 72, rows: 20 }]) {
      if (page.screen().size.columns !== size.columns) {
        yield* page.resize(size);
      }
      for (const [entry, label, direction] of [
        [1, "R000", "up"],
        [2, "TAIL", "down"],
      ] as const) {
        yield* page.key("Ctrl+G");
        yield* page.key("1");
        yield* page.until("the Sidekick composer", composerShown);
        const link = `Round ${entry} · ✓ completed ›`;
        const composer = composerAt(page.screen());
        for (let step = 0; step < 20 && !page.screen().shows(link); step++) {
          const before = page.screen().index;
          yield* page.wheel(direction, { column: composer.column + 4, row: composer.row - 3 });
          yield* page.until("the completed chat scroll", (one) => one.index > before);
        }
        yield* page.press(link);
        const title = `Round ${entry}`;
        // Output stands under its own heading below the Round's Source, which
        // shows the same sentinels as written.
        const headingOf = (one: ScreenReading) =>
          one.rows.findIndex((row) => /Output ─{4,}/.test(row));
        const selected = yield* page.until(
          `${title} selected`,
          (one) => one.rows[2]?.includes(title) === true && headingOf(one) > 2,
        );
        const heading = headingOf(selected);
        const cell = { column: selected.rows[heading].indexOf("Output"), row: heading + 1 };
        for (
          let step = 0;
          step < 100 &&
          !page.screen().rows[cell.row].slice(cell.column).startsWith(`${label}-BEGIN`);
          step++
        ) {
          const before = page.screen().index;
          yield* page.wheel("up", cell);
          yield* page.until("the completed Output scroll", (one) => one.index > before);
        }
        const remaining = new Set(["BEGIN", "MIDDLE", "END"]);
        for (let step = 0; step < 100 && remaining.size > 0; step++) {
          for (const row of page.screen().rows.slice(cell.row)) {
            const output = row.slice(cell.column, cell.column + 15);
            // Output ends on the rule above the Round's status.
            if (output.startsWith("─")) {
              break;
            }
            for (const sentinel of remaining) {
              if (output.startsWith(`${label}-${sentinel}`)) {
                remaining.delete(sentinel);
              }
            }
          }
          if (remaining.size > 0) {
            const before = page.screen().index;
            yield* page.wheel("down", cell);
            yield* page.until("the completed Output scroll", (one) => one.index > before);
          }
        }
        expect([...remaining]).toEqual([]);
      }
    }
    yield* page.resize(WIDE);
    yield* page.key("Ctrl+G");
    yield* page.key("1");
    yield* page.type("!");
    yield* page.until("the saved middle Message caret", (one) => one.shows("ab!界"));
    yield* draftText(page, "draft");
    yield* page.until("the editor holding the draft", (one) => draftShows(one, "draft"));
    yield* completedKey(page, "ArrowLeft");
    yield* page.type("!");
    yield* page.until("the middle Draft caret before History", (one) => draftShows(one, "draf!t"));
    yield* page.key("Backspace");
    yield* page.until("the Draft probe erased", (one) => draftShows(one, "draft"));
    // The timeline takes focus away from the editor without changing the reading.
    expect(newestNumber(page.screen())).toBe(2);
    yield* page.key("Ctrl+G");
    yield* page.type("3");
    yield* page.until("the selected number focused", (one) => numberFocused(one, 2));
    yield* intoDraft(page);
    yield* page.type("!");
    yield* page.until("the saved middle Draft caret", (one) => draftShows(one, "draf!t"));
    const after = yield* settledReading(page.repl);
    expect(after).toEqual(read);
    expect(page.repl.fake.prompts).toHaveLength(4);
    // Private Sidekick turns stay in Sidekick rather than appearing in Sessions
    // or Transcript; the Transcript keeps only each Round's recorded feedback
    // receipt under that Round.
    yield* selectPane(page, "bindings");
    yield* page.press("Transcript");
    yield* page.until(
      "Transcript stays separate from private Sidekick",
      (one) =>
        one.focuses("Transcript") &&
        groupHeaded(one, 1) &&
        one.shows("Round 1 result sent to") &&
        one.shows("Round 2 result sent to"),
    );
    expect(page.screen().shows("Ask R000")).toBe(false);
    yield* selectPane(page, "sidekick");
    yield* openConfigure(page);
    yield* replaceAgent(page, OTHER_MOUNTED_AGENT);
    yield* applyConfigure(page);
    yield* page.until(
      "the replacement's empty chat",
      (one) => one.shows("No messages yet.") && !one.shows("Refresh"),
    );
    const replaced = yield* settledReading(page.repl);
    const projected = projectSidekick(replaced.chat);
    if (!projected.ok) {
      throw projected.error;
    }
    const olderId = projected.value.conversations[0]?.id ?? "";
    const execution = yield* mountedExecution(page.repl);
    yield* intoComposer(page);
    yield* page.type("?");
    yield* page.until("the Message caret after replacing agent", (one) => one.shows("ab!?界"));
    expect(page.screen().shows("draf!t")).toBe(true);
    expect(yield* settledReading(page.repl)).toEqual(replaced);
    expect(page.repl.fake.prompts).toHaveLength(4);
    yield* page.leave();
    yield* awaited("the journey's location", () => page.repl.outcome() !== undefined);
    const outcome = page.repl.outcome();
    if (outcome === undefined || !outcome.ok) {
      throw new Error("The journey did not return its location.");
    }
    const location = decodeLocation(outcome.value.location);
    if (!location.ok) {
      throw location.error;
    }
    expect(location.value.draft).toBe("draf!t");
    expect(location.value.at).toBeUndefined();
    expect(location.value.scopes).toEqual(["entry-2"]);
    // Reopen the older saved chat read-only through the live ?sidekick= route,
    // verify its evaluated reply is visible without a composer, and return home.
    const olderPage = yield* useReplPage({
      host,
      size: WIDE,
      location: `xmd://repl/${execution}/entries/entry-2?view=sidekick&sidekick=${encodeURIComponent(olderId)}`,
    });
    yield* olderPage.until(
      "the saved chat read-only",
      (one) => one.shows("Back to current chat") && !composerShown(one),
    );
    expect(olderPage.screen().shows("Submitted.")).toBe(true);
    yield* olderPage.press("Back to current chat");
    yield* olderPage.until(
      "back to current empty chat",
      (one) => !one.shows("Back to current chat") && one.shows("No messages yet."),
    );
    expect(composerShown(olderPage.screen())).toBe(true);
    expect(yield* settledReading(olderPage.repl)).toEqual(replaced);
    expect(host.fake.prompts).toHaveLength(4);
  });
});

describe("1048 — reuse Transcript facts", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("invalidates consumed source facts while retaining only the current sequence", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 32);
    const original = typingView(read, WIDE);
    const store = createChatPreparationStore(createPlainFitStore()).sessions;
    const first = store.prepare(original, 48);
    for (let edit = 0; edit < 100; edit++) {
      expect(
        store.prepare(
          {
            ...original,
            focused: "sidekick:message",
            state: { ...original.state, message: String(edit), draft: "draft" },
          },
          48,
        ),
      ).toBe(first);
    }
    const sidekick = original.live.sidekick;
    if (sidekick === undefined) {
      throw new Error("The generated fixture has no Sidekick.");
    }
    // In staged compact mode (#1748), unrelated Sidekick turn edits do not
    // invalidate the Round Sessions/Transcript cache.
    expect(
      store.prepare(
        {
          ...original,
          live: {
            ...original.live,
            sidekick: {
              ...sidekick,
              turns: sidekick.turns.map((one, at) =>
                at === 0 ? { ...one, text: "unrelated sidekick stream" } : one,
              ),
            },
          },
        },
        48,
      ),
    ).toBe(first);
    type LiveTurn = ReplView["live"]["agent"]["turns"][number];
    const baseAgentTurn: LiveTurn = {
      key: "entry-turn-0",
      entry: "entry-1",
      prompt: "entry request",
      state: "active",
      text: "entry reply",
      agent: "entry agent",
      sessionKey: "entry-session",
      agentSessionId: undefined,
      status: undefined,
      stopReason: undefined,
      failure: undefined,
    };
    const withAgentTurn = (overrides: Partial<LiveTurn>): ReplView => ({
      ...original,
      state: { ...original.state, conversationTab: "transcript" },
      live: {
        ...original.live,
        agent: {
          ...original.live.agent,
          turns: [{ ...baseAgentTurn, ...overrides }],
          slots: [
            {
              key: overrides.key ?? baseAgentTurn.key,
              entry: baseAgentTurn.entry,
              order: 1,
              durable: undefined,
              last: undefined,
            },
          ],
        },
      },
    });
    const agentBase = withAgentTurn({});
    const cases: readonly { readonly base: ReplView; readonly changed: ReplView }[] = [
      { base: original, changed: agentBase },
      { base: agentBase, changed: withAgentTurn({ prompt: "changed entry request" }) },
      {
        base: agentBase,
        changed: withAgentTurn({ text: "streaming entry update", state: "active" }),
      },
      { base: agentBase, changed: withAgentTurn({ status: "failed", failure: "entry failed" }) },
      { base: agentBase, changed: withAgentTurn({ key: "replacement-entry-key" }) },
      {
        base: agentBase,
        changed: withAgentTurn({ agent: "different agent", sessionKey: "other-entry-session" }),
      },
      {
        base: original,
        changed: {
          ...original,
          state: { ...original.state, conversationTab: "sessions" },
        },
      },
      {
        base: original,
        changed: {
          ...original,
          state: {
            ...original.state,
            conversationTab: "transcript",
            route: { ...original.state.route, session: "absent" },
          },
        },
      },
      { base: original, changed: { ...original, live: { ...original.live, running: true } } },
      { base: original, changed: { ...original, workspace: undefined } },
    ];
    for (const { base, changed } of cases) {
      const primed = store.prepare(base, 48);
      const cached = store.prepare(changed, 48);
      const fresh = createChatPreparationStore(createPlainFitStore()).sessions.prepare(changed, 48);
      expect(cached).toEqual(fresh);
      expect(cached).not.toBe(primed);
      expect(store.prepare(changed, 48)).toBe(cached);
    }
    // Width change is verified as its own explicit invalidation case.
    const wideAgent = store.prepare(agentBase, 48);
    const narrowAgent = store.prepare(agentBase, 31);
    const freshNarrow = createChatPreparationStore(createPlainFitStore()).sessions.prepare(
      agentBase,
      31,
    );
    expect(narrowAgent).toEqual(freshNarrow);
    expect(narrowAgent).not.toBe(wideAgent);
    expect(store.prepare(agentBase, 31)).toBe(narrowAgent);
    const liveTurn = {
      key: "entry-turn",
      entry: "entry-1",
      prompt: "entry request",
      state: "active" as const,
      text: "partial reply",
      agent: "entry agent",
      sessionKey: "entry-session",
      agentSessionId: undefined,
      status: undefined,
      stopReason: undefined,
      failure: undefined,
    };
    const live: ReplView = {
      ...original,
      live: {
        ...original.live,
        agent: {
          ...original.live.agent,
          turns: [liveTurn],
          slots: [
            {
              key: liveTurn.key,
              entry: liveTurn.entry,
              order: 1,
              durable: undefined,
              last: undefined,
            },
          ],
          requests: [
            {
              key: "permission",
              turn: liveTurn.key,
              toolCallId: "tool",
              title: "May I read?",
              kind: "read",
              choices: [],
              command: undefined,
            },
          ],
        },
      },
    };
    for (const changed of [
      live,
      {
        ...live,
        live: {
          ...live.live,
          agent: {
            ...live.live.agent,
            requests: [],
            turns: [
              {
                ...liveTurn,
                text: "completed reply",
                state: "terminal" as const,
                status: "completed" as const,
                stopReason: "finished",
              },
            ],
          },
        },
      },
      {
        ...live,
        state: { ...live.state, route: { ...live.state.route, surface: "entries" as const } },
        workspace: undefined,
      },
    ]) {
      expect(store.prepare(changed, 48)).toEqual(
        createChatPreparationStore(createPlainFitStore()).sessions.prepare(changed, 48),
      );
    }
    const notices: ReplLiveTurn["inputResults"] = [
      {
        type: "question_answer_result",
        questionId: "question",
        inputId: "input",
        result: { status: "invalid", reason: "response-format" },
      },
      {
        type: "permission_decision_result",
        permissionId: "permission",
        inputId: "decision",
        result: { status: "stale" },
      },
    ];
    const withNotice = {
      ...live,
      live: {
        ...live.live,
        agent: { ...live.live.agent, turns: [{ ...liveTurn, inputResults: notices }] },
      },
    };
    expect(store.prepare(withNotice, 48)).toEqual(
      createChatPreparationStore(createPlainFitStore()).sessions.prepare(withNotice, 48),
    );
    const recorded: ReplAgentTurn = {
      marker: "recorded-turn",
      entry: "entry-1",
      sequence: 1,
      name: "Prompt",
      input: "saved request",
      scope: "root",
      position: { path: undefined, generatedSource: undefined, offset: 0, line: 1, column: 1 },
      agent: "recorded agent",
      sessionKey: "saved-session",
      agentSessionId: undefined,
      status: "completed",
      stopReason: "finished",
      text: "saved reply",
      failure: undefined,
      error: undefined,
      configuration: undefined,
      permissions: [
        {
          toolCallId: "read",
          title: "Read file",
          kind: "read",
          options: [{ optionId: "yes", name: "Allowed", kind: "allow_once" }],
          outcome: "selected",
          selected: "yes",
        },
      ],
    };
    for (const turn of [
      recorded,
      {
        ...recorded,
        marker: "new-marker",
        input: "changed request",
        text: "changed reply",
        agent: "other",
        sessionKey: "other-session",
        failure: "failure",
      },
      {
        ...recorded,
        permissions: recorded.permissions.map((one) => ({
          ...one,
          selected: "no",
          title: "Changed title",
        })),
      },
    ]) {
      const changed = { ...original, model: { ...original.model, turns: [turn] } };
      expect(store.prepare(changed, 48)).toEqual(
        createChatPreparationStore(createPlainFitStore()).sessions.prepare(changed, 48),
      );
    }
    for (const size of [WIDE, { columns: 120, rows: 30 }, { columns: 72, rows: 20 }]) {
      const changed = { ...original, size };
      const sequence = store.prepare(changed, 31);
      expect(sequence).toEqual(
        createChatPreparationStore(createPlainFitStore()).sessions.prepare(changed, 31),
      );
      expect(sequence.rows.some((one) => one.label.includes("streaming update"))).toBe(false);
    }
    expect(store.prepare(original, 48)).toEqual(first);
  });
});

/**
 * #1342 — a written body is formatted once for as long as frames keep asking.
 *
 * The bodies a frame formats are held by the owner of that frame's preparation:
 * the reading's fit store for the selected entry's Output, the chat
 * preparation store for conversation bodies. A spy over the real store records
 * every answer it gives. The formatter returns a new array each time it reads a
 * body, so an answer that is the same object as an earlier one was not read
 * again — which a count of renders or a warm machine could not show.
 */
describe("1342 — formatted bodies are kept for the frames that ask again", () => {
  beforeEach(journalBeforeEach(OWNER));
  function spied() {
    const previewTrees: ReturnType<typeof parseMarkdown>[] = [];
    const real = createMarkdownStore((text, fragments) => {
      const tree = parseMarkdown(text, fragments);
      previewTrees.push(tree);
      return tree;
    });
    const answers: { readonly source: string; readonly lines: readonly ReplMarkdownLine[] }[] = [];
    const store: ReplMarkdownStore = {
      lines(source, role, showDestinations, streamKey) {
        const lines = real.lines(source, role, showDestinations, streamKey);
        answers.push({ source, lines });
        return lines;
      },
      output(source, role, settledDocument, passages) {
        const lines = real.output(source, role, settledDocument, passages);
        answers.push({ source, lines });
        return lines;
      },
      settle: () => real.settle(),
    };
    return { answers, previewTrees, store };
  }

  /** The answers since `from` for the one body holding this marker. */
  function answered(
    answers: readonly { readonly source: string; readonly lines: readonly ReplMarkdownLine[] }[],
    from: number,
    marker: string,
  ): readonly (readonly ReplMarkdownLine[])[] {
    return answers.slice(from).flatMap((one) => (one.source.includes(marker) ? [one.lines] : []));
  }

  it("keeps the selected entry's Output across Draft-only frames and drops it once unselected", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 32);
    const renderer = yield* useReplRenderer(WIDE);
    const { answers, store: formatted } = spied();
    const store = { ...createFitStore(), formatted };
    const base = initialState(read.execution);
    const at = (entry: string, draft: string) =>
      typingView(read, WIDE, {
        ...base,
        draft,
        route: { ...base.route, scopes: [entry] },
      });
    const [first, second] = read.model.entries;

    const frame = function* (view: ReplView) {
      const from = answers.length;
      const prepared = yield* prepareFrame(renderer, view, store);
      if (!prepared.ok) {
        throw prepared.error;
      }
      return from;
    };
    const one = yield* frame(at(first.key, "a"));
    const [cold] = answered(answers, one, "R000-BEGIN");
    expect(cold).not.toBe(undefined);
    for (const draft of ["ab", "abc", "abcd"]) {
      const next = yield* frame(at(first.key, draft));
      const again = answered(answers, next, "R000-BEGIN");
      expect(again.length).toBeGreaterThan(0);
      for (const lines of again) {
        expect(lines).toBe(cold);
      }
    }
    // Another entry's Output, and then the first again: the first was dropped
    // when a frame stopped asking for it, so it is read anew.
    const other = yield* frame(at(second.key, "abcd"));
    expect(answered(answers, other, "TAIL-BEGIN").length).toBeGreaterThan(0);
    expect(answered(answers, other, "R000-BEGIN")).toEqual([]);
    const back = yield* frame(at(first.key, "abcd"));
    const [reread] = answered(answers, back, "R000-BEGIN");
    expect(reread).toEqual(cold);
    expect(reread).not.toBe(cold);
  });

  it("reuses decoration only for the same body, role and lead while composing current row metadata", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 1, 1);
    const original = typingView(read, WIDE);
    const { workspace, ...plain } = original;
    const reading = original.live.sidekick;
    if (workspace === undefined || reading === undefined) {
      throw new Error("The fixture has no Sidekick workspace.");
    }
    const renderer = yield* useReplRenderer(WIDE);
    const store = createChatPreparationStore(createPlainFitStore());
    const source = reading;
    const body = "Body [reference](https://example.com/guide)";
    function* prepared(view: ReplView, row: ReplSidekickChatRow, agent = "scribe") {
      const result = yield* store.prepare(
        {
          ...view,
          live: { ...view.live, sidekick: { ...source, agent, chat: [row] } },
        },
        renderer,
        62,
      );
      if (!result.ok) {
        throw result.error;
      }
      const item = result.value.rows.find(
        (one) => one.kind === "text" && one.label.includes("Body"),
      );
      if (item?.kind !== "text" || item.item.lines === undefined) {
        throw new Error("The prepared body is missing.");
      }
      return { ...item.item, lines: item.item.lines };
    }
    const preview: ReplSidekickChatRow = {
      ...reading.chat[0],
      key: "first",
      kind: "preview",
      hasOutput: true,
      text: body,
      conversation: reading.reading ?? "",
    };
    const first = yield* prepared(plain, preview);
    const originalRuns = first.lines.map((line) => line.runs);
    const same = yield* prepared(plain, { ...preview, key: "next" });
    expect(same.lines).toBe(first.lines);
    expect(same.key).not.toBe(first.key);
    const named = yield* prepared(plain, { ...preview, key: "next" }, "reviewer");
    expect(named.text).toContain("reviewer (preview): Body");
    expect(named.lines).not.toBe(first.lines);
    const gutter = yield* prepared(original, preview, "reviewer");
    expect(gutter.text).not.toBe(named.text);
    expect(gutter.lines).not.toBe(named.lines);
    const changed = yield* prepared(original, { ...preview, text: body + " changed" }, "reviewer");
    expect(changed.text).toContain("changed");
    const settled = yield* prepared(original, { ...preview, kind: "reply" });
    expect(settled.text).toContain("https://example.com/guide");
    expect(first.text).not.toContain("https://example.com/guide");
    expect(settled.style.role).not.toBe(first.style.role);
    expect(first.lines.map((line) => line.runs)).toEqual(originalRuns);
    expect(first.text).toContain("scribe (preview): Body");
  });

  it("keeps formatted chat through a streamed append, resize and return to follow", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* intoComposer(page);
    const rows = Array.from({ length: 100 }, (_, at) => `Held row ${at}`).join("\n");
    const table = "| Heading | Value |\n| --- | --- |\n| Zebra cell | Blue cell |";
    page.repl.fake.script({
      deltas: [
        `<Output>${rows}\n\nSee [guide link](https://example.com/guide)\n\n${table}`,
        "\n\nFirst append.",
        "\n\nLast append.</Output>",
      ],
      holdsEachPiece: true,
    });
    yield* typed(page, "Read the streaming table");
    yield* page.key("Enter");
    yield* page.repl.fake.streamingTurns(1);
    const has = (reading: ReturnType<ReplPage["screen"]>, text: string) =>
      sidekickShows(reading, text);
    const preview = yield* page.until(
      "formatted preview table",
      (one) => has(one, "Zebra cell") && has(one, "Blue cell") && has(one, "guide link"),
    );
    expect(has(preview, "https://example.com/guide")).toBe(false);
    const point = preview.locate("Zebra cell");
    yield* page.wheel("up", { column: point.column, row: point.row - 5 }, 8);
    const anchor = (one: ReturnType<ReplPage["screen"]>) =>
      paneLines(one)
        .join("\n")
        .match(/Held row (\d+)/)?.[1];
    const held = yield* page.until(
      "older live rows",
      (one) => anchor(one) !== undefined && anchor(one) !== anchor(preview),
    );
    const first = anchor(held);
    page.repl.fake.releaseDeltas();
    yield* page.repl.fake.streamingTurns(1);
    const resized = yield* page.resize({ columns: 120, rows: 30 });
    expect(anchor(resized)).toBe(first);
    expect(has(resized, "First append.")).toBe(false);
    const displayed = resized.locate(`Held row ${first}`);
    yield* page.wheel("down", { column: displayed.column, row: displayed.row + 4 }, 40);
    const followed = yield* page.until(
      "newly appended and fitted table",
      (one) => has(one, "First append.") && has(one, "Zebra cell") && has(one, "guide link"),
    );
    const previewCell = followed.locate("First append.");
    const previewInk = page.repl.terminal.screen?.styleAt(
      previewCell.column,
      previewCell.row,
    ).foreground;
    page.repl.fake.releaseDeltas();
    const settled = yield* page.until(
      "followed tail with acknowledged Markdown",
      (one) =>
        has(one, "Last append.") &&
        has(one, "https://example.com/guide") &&
        !sidekickStopShown(one),
    );
    expect(has(settled, "Blue cell")).toBe(true);
    const savedCell = settled.locate("First append.");
    const savedInk = page.repl.terminal.screen?.styleAt(savedCell.column, savedCell.row).foreground;
    expect(previewInk).toBeDefined();
    expect(savedInk).toBeDefined();
    expect(savedInk).not.toBe(previewInk);
    expect(has(preview, "Last append.")).toBe(false);
    expect(has(preview, "https://example.com/guide")).toBe(false);
  });

  it("formats only the reply a streamed delta changed, and nothing on a Draft-only frame", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const read = yield* generateTypingHistory(page, 2, 32);
    const renderer = yield* useReplRenderer(WIDE);
    const { answers, previewTrees, store: formatted } = spied();
    const store = createChatPreparationStore(createPlainFitStore(), formatted);
    const original = typingView(read, WIDE);
    const reading = original.live.sidekick;
    if (reading === undefined) {
      throw new Error("The fixture did not produce a chat.");
    }
    const streamed = (said: string) =>
      typingView(read, WIDE, original.state, {
        ...reading,
        chat: [
          ...reading.chat,
          {
            ...reading.chat[reading.chat.length - 1],
            key: "streaming-reply",
            kind: "preview",
            text: said,
            hasOutput: true,
          },
        ],
      });
    const prefix = "Earlier **styled** prose. ".repeat(76) + "\n\n";
    const body = prefix + "# Streamed **reply**";
    const grown = body + "\n\n- [ ] and a task";
    const first = yield* store.prepare(streamed(body), renderer, 48);
    expect(first.ok).toBe(true);
    const cold = new Map(answers.map((one) => [one.source, one.lines]));
    expect(cold.size).toBeGreaterThan(2);

    const from = answers.length;
    const delta = yield* store.prepare(streamed(grown), renderer, 48);
    expect(delta.ok).toBe(true);
    const asked = answers.slice(from);
    const changed = asked.filter((one) => !cold.has(one.source));
    expect(changed.map((one) => one.source)).toEqual([grown]);
    expect(previewTrees).toHaveLength(2);
    const previousBlock = previewTrees[0].topNode.firstChild?.tree;
    expect(previousBlock).not.toBe(undefined);
    expect(previewTrees[1].topNode.firstChild?.tree).toBe(previousBlock);
    for (const one of asked.filter((each) => cold.has(each.source))) {
      expect([one.source, one.lines]).toEqual([one.source, cold.get(one.source)]);
      expect(one.lines).toBe(cold.get(one.source));
    }

    // A frame that moved only the Draft composes nothing, so asks for nothing.
    const quiet = answers.length;
    const drafted = streamed(grown);
    const redraw = yield* store.prepare(
      { ...drafted, state: { ...drafted.state, draft: "typed" } },
      renderer,
      48,
    );
    expect(redraw.ok).toBe(true);
    expect(answers.length).toBe(quiet);
  });
});
