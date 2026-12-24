import { SIDEKICK_TABS } from "./support/screen-journeys.ts";
import { Plugin } from "@executablemd/core/api";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import {
  createSignal,
  ensure,
  Err,
  Ok,
  scoped,
  suspend,
  withResolvers,
  type Operation,
} from "effection";
import {
  defineReplTab,
  type ReplCaret,
  type ReplTokenRun,
  type ReplPluginInstallation,
  type TabPart,
} from "../api.ts";
import { installPlugins } from "../src/plugin-host.ts";
import { usePluginProgram } from "./support/plugin-program.ts";
import { useReplPage, type ReplPage } from "./support/repl-page.ts";

type Input = "record" | "submit" | "cancel" | "fail" | "hold";
type Model = { readonly label: string; readonly list: TabPart<Input> };
type State = { readonly status: string; readonly caret?: ReplCaret };

function probe(id: string, count: number) {
  const events = createSignal<void, never>();
  const started = withResolvers<void>();
  const held = withResolvers<void>();
  const counts = { open: 0, close: 0, label: 0, view: 0, itemRuns: 0, update: 0, perform: 0 };
  const actions: string[] = [];
  const itemKey = (index: number) => `["${id}",${index}]:action:up`;
  const list: TabPart<Input> = {
    kind: "list",
    key: "rows",
    controls: [
      { name: "short", label: "GO" },
      { name: "long", label: "MORE 界" },
    ],
    items: Array.from({ length: count }, (_, index) => ({
      key: itemKey(index),
      get runs(): readonly ReplTokenRun[] {
        counts.itemRuns++;
        return [
          {
            token: "source",
            text: `${id}-${String(index).padStart(2, "0")} ${"界e\u0301 wrapped ".repeat(index === 1 ? 120 : 13)}end-${index}`,
          },
        ];
      },
      on: { activate: "record", space: "record" },
      trailing: { short: "record", long: "record" },
    })),
  };
  let model: Model = { label: id.toUpperCase(), list };
  const tab = defineReplTab<Model, State, Input, string, string>({
    id,
    decodeAction(value) {
      switch (value) {
        case "record":
        case "submit":
        case "cancel":
        case "fail":
        case "hold":
          return value;
      }
    },
    *open({ workspace }) {
      expect(workspace.length).toBeGreaterThan(0);
      counts.open++;
      yield* ensure(() => {
        counts.close++;
      });
      return {
        initial: { status: "ready" },
        current: () => model,
        changes: events,
        *perform(intent) {
          counts.perform++;
          if (intent === "hold") {
            yield* ensure(() => held.resolve());
            started.resolve();
            yield* suspend();
          }
          return intent === "fail" ? Err(new Error("Probe refused")) : Ok(intent);
        },
      };
    },
    label(value) {
      counts.label++;
      return value.label;
    },
    view(value, state) {
      counts.view++;
      return [
        value.list,
        {
          kind: "row",
          key: "status",
          runs: [{ token: "source", text: `${id} status ${state.status}` }],
        },
        {
          kind: "field",
          key: "edit",
          prompt: `${id} edit: `,
          value: state.caret?.value ?? "",
          caret: state.caret,
          submit: "submit",
          cancel: "cancel",
        },
        {
          kind: "row",
          key: "fail",
          runs: [{ token: "source", text: `${id} fail` }],
          on: { activate: "fail" },
        },
        {
          kind: "row",
          key: "hold",
          runs: [{ token: "source", text: `${id} hold` }],
          on: { activate: "hold" },
        },
      ];
    },
    update(state, event, value) {
      counts.update++;
      if (event.kind === "field") {
        expect(event.key).toBe("edit");
        return { state: { ...state, caret: event.caret } };
      }
      if (event.kind === "completed") {
        return event.result.ok
          ? {
              state: { ...state, status: `${value.label} saved ${event.result.value}` },
              clearRefusal: true,
            }
          : { state, refusal: event.result.error.message };
      }
      switch (event.action) {
        case "record":
          actions.push(event.item ?? "");
          return {
            state: { ...state, status: String(actions.length) },
            ...(event.item === undefined
              ? {}
              : { reveal: { kind: "item", list: "rows", key: event.item } }),
          };
        case "submit":
          return { state, intent: state.caret?.value ?? "" };
        case "cancel":
          return { state, reveal: { kind: "header" } };
        case "fail":
        case "hold":
          return { state, intent: event.action };
      }
    },
  });
  const plugin = Plugin({
    name: id,
    // deno-lint-ignore require-yield
    *install(): Operation<ReplPluginInstallation> {
      return { repl: { tabs: [tab] } };
    },
  });
  return {
    plugin,
    tab,
    counts,
    actions,
    itemKey,
    held,
    started,
    rename(label: string) {
      model = { ...model, label };
      events.send();
    },
  };
}

function* focusShortcut(page: ReplPage, digit: "1" | "6", label?: string) {
  yield* page.key("Ctrl+G");
  yield* page.until("focus hints", (screen) =>
    screen.rows.some((row) => /─ 6 [─━]|━ 6 [─━]/.test(row)),
  );
  if (label !== undefined) {
    const screen = page.screen();
    expect(screen.shows(" 6 ")).toBe(true);
  }
  yield* page.type(digit);
}

describe("Public Sidekick tabs", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-sidekick-tabs.test.ts"));

  it("focuses the built-in Sidekick tab without contributed tabs", function* () {
    const page = yield* useReplPage({ withoutTodo: true });
    yield* page.until("Message focused", (screen) => screen.composer?.focused === true);
    yield* page.key("Ctrl+G");
    yield* page.until("focus hints", (screen) =>
      screen.rows.some((row) => /─ 6 [─━]|━ 6 [─━]/.test(row)),
    );
    expect(page.screen().shows(" 6 ")).toBe(true);
    const before = page.screen().index;
    yield* page.type("6");
    yield* page.after(before);
    expect(page.screen().focuses("Sidekick")).toBe(true);
  });

  it("offers and focuses the first eligible tab from another narrow outlet", function* () {
    const alpha = probe("alpha", 0);
    const beta = probe("beta", 0);
    const page = yield* useReplPage({
      plugins: [alpha.plugin, beta.plugin],
      withoutTodo: true,
      size: { columns: 112, rows: 20 },
    });
    yield* page.until("narrow Sidekick", (screen) => screen.composer?.focused === true);
    yield* page.type("\x074");
    yield* page.until("outside Sidekick", (screen) => screen.composer === undefined);
    yield* page.key("Ctrl+G");
    yield* page.until("focus hints", (screen) =>
      screen.rows.some((row) => /─ 6 [─━]|━ 6 [─━]/.test(row)),
    );
    expect(page.screen().shows(" 6 ")).toBe(true);
    expect([alpha.counts.view, alpha.counts.itemRuns]).toEqual([0, 0]);
    yield* page.key("Escape");
    yield* page.until(
      "focus hints dismissed",
      (screen) => !screen.rows.some((row) => /─ 6 [─━]|━ 6 [─━]/.test(row)),
    );
    expect([alpha.counts.view, alpha.counts.itemRuns]).toEqual([0, 0]);
    yield* page.key("Ctrl+G");
    yield* page.until("focus hints reopened", (screen) =>
      screen.rows.some((row) => /─ 6 [─━]|━ 6 [─━]/.test(row)),
    );
    yield* page.type("6");
    yield* page.until("Sidekick outlet", (screen) => screen.shows("ALPHA"));
    yield* page.press("ALPHA", SIDEKICK_TABS);
    yield* page.until(
      "Alpha header focused in Sidekick",
      (screen) => screen.focuses("ALPHA") && screen.shows("alpha status ready"),
    );
    expect(beta.counts.view).toBe(0);
  });

  it("mounts selected content, owns measured input, and retains independent state and offsets", function* () {
    const alpha = probe("alpha", 42);
    const beta = probe("beta", 24);
    yield* scoped(function* () {
      const page = yield* useReplPage({
        plugins: [alpha.plugin, beta.plugin],
        withoutTodo: true,
        size: { columns: 160, rows: 40 },
      });
      yield* page.until(
        "both ordered tab labels",
        (screen) => screen.shows("ALPHA") && screen.shows("BETA"),
      );
      expect([alpha.counts.open, beta.counts.open]).toEqual([1, 1]);
      expect([
        alpha.counts.view,
        beta.counts.view,
        alpha.counts.itemRuns,
        beta.counts.itemRuns,
      ]).toEqual([0, 0, 0, 0]);
      yield* page.press("ALPHA", SIDEKICK_TABS);
      yield* focusShortcut(page, "6", "ALPHA");
      yield* page.until(
        "the first eligible tab",
        (screen) => screen.focuses("ALPHA") && screen.shows("alpha-00"),
      );
      expect(page.screen().shows("end-0")).toBe(true);
      expect(alpha.counts.view).toBe(1);
      expect(alpha.counts.itemRuns).toBe(42);
      const before = { ...alpha.counts };
      const beforeBeta = { ...beta.counts };
      yield* focusShortcut(page, "1");
      yield* page.until(
        "composer focused over Alpha",
        (screen) => screen.composer?.focused === true && screen.shows("alpha-00"),
      );
      const composer = page.screen().composer;
      const fixed = page.screen().locate("alpha status").row;
      let typed = "";
      for (const char of "abcdefghijklmnopqrstuvwxyzabcd") {
        typed += char;
        yield* page.type(char);
        yield* page.until(`composer shows ${typed}`, (screen) => screen.shows(typed));
      }
      yield* page.wheel("down", page.screen().locate("alpha-00"), 19);
      yield* page.until(
        "wheel reaches later items",
        (screen) => !screen.shows("alpha-00") && screen.shows("alpha-08"),
      );
      expect(page.screen().composer).toEqual(composer);
      expect(page.screen().locate("alpha status").row).toBe(fixed);
      expect(alpha.counts).toEqual(before);
      expect(beta.counts).toEqual(beforeBeta);

      const shown = page.screen();
      const matched = shown.rows.join("\n").match(/alpha-(\d\d)/);
      if (matched === null) {
        throw new Error(page.describe());
      }
      yield* page.press(matched[0]);
      yield* page.until("clicked item action", (screen) => screen.shows("alpha status 1"));
      expect(alpha.actions).toEqual([alpha.itemKey(Number(matched[1]))]);
      yield* page.until("trailing controls on the focused family", (screen) =>
        screen.shows("MORE 界"),
      );
      const focused = { ...alpha.counts };
      const previous = page.screen().index;
      yield* page.key("ArrowRight");
      yield* page.after(previous);
      expect(alpha.counts).toEqual(focused);
      yield* page.press("MORE 界");
      yield* page.until("trailing action", (screen) => screen.shows("alpha status 2"));
      expect(alpha.actions).toEqual([
        alpha.itemKey(Number(matched[1])),
        alpha.itemKey(Number(matched[1])),
      ]);

      yield* page.press("BETA");
      yield* page.until(
        "second body",
        (screen) => screen.focuses("BETA") && screen.shows("beta-00"),
      );
      expect(page.screen().shows("alpha status")).toBe(false);
      expect(beta.counts.itemRuns).toBe(24);
      const inactive = { ...alpha.counts };
      alpha.rename("ALPHA NEW");
      yield* page.until("inactive label refreshed", (screen) => screen.shows("ALPHA NEW"));
      expect(alpha.counts).toEqual({ ...inactive, label: inactive.label + 1 });

      yield* page.press("Sidekick", { onRow: "BETA" });
      yield* page.until(
        "explicit Sidekick focuses Message",
        (screen) => screen.composer?.focused === true && !screen.shows("beta-00"),
      );
      yield* page.press("BETA", SIDEKICK_TABS);
      yield* focusShortcut(page, "6", "BETA");
      yield* page.until(
        "Beta is the remembered destination",
        (screen) => screen.focuses("BETA") && screen.shows("beta-00"),
      );
      expect(beta.counts.view).toBe(1);
      yield* page.press("ALPHA NEW");
      yield* page.until(
        "Alpha keeps its earlier offset and state",
        (screen) => screen.shows("alpha status 2") && screen.shows(matched[0]),
      );
      expect(alpha.counts.view).toBe(inactive.view + 1);
      expect(alpha.counts.itemRuns).toBe(inactive.itemRuns);

      const beforeResize = { ...alpha.counts };
      yield* page.resize({ columns: 160, rows: 39 });
      expect(alpha.counts).toEqual(beforeResize);
      yield* page.resize({ columns: 161, rows: 39 });
      expect(alpha.counts.view).toBe(beforeResize.view);
      expect(alpha.counts.itemRuns - beforeResize.itemRuns).toBe(42);

      yield* page.press("alpha edit:");
      yield* page.until("field focused", (screen) => screen.focuses("alpha edit:"));
      yield* page.type("succes界");
      yield* page.until("field consumes text", (screen) => screen.shows("succes界"));
      yield* page.key("Backspace");
      yield* page.type("s");
      yield* page.until("field retains a whole grapheme caret", (screen) =>
        screen.shows("success"),
      );
      yield* page.key("Enter");
      yield* page.until("typed completion", (screen) => screen.shows("ALPHA NEW saved success"));
      expect(alpha.counts.perform).toBe(1);
      const composerBeforeRefusal = page.screen().composer;
      yield* page.press("alpha fail");
      yield* page.until("known refusal is displayed", (screen) => screen.shows("× Probe refused"));
      expect(page.screen().composer).toEqual(composerBeforeRefusal);
      yield* page.press("BETA");
      yield* page.until("second tab is active", (screen) => screen.shows("beta-00"));
      expect(page.screen().shows("Probe refused")).toBe(false);
      yield* page.press("Sidekick", { onRow: "BETA" });
      yield* page.until("Conversation is active", (screen) => screen.composer?.focused === true);
      expect(page.screen().shows("Probe refused")).toBe(false);
      yield* page.press("ALPHA NEW");
      yield* page.until("returning reveals the current refusal", (screen) =>
        screen.shows("× Probe refused"),
      );
      expect(alpha.counts.perform).toBe(2);
      expect(page.screen().shows("ALPHA NEW saved success")).toBe(true);
      yield* page.press("alpha edit:");
      yield* page.until("field focused after refusal", (screen) => screen.focuses("alpha edit:"));
      yield* page.key("Enter");
      yield* page.until(
        "successful completion clears the refusal",
        (screen) => !screen.shows("Probe refused"),
      );
      expect(alpha.counts.perform).toBe(3);
    });
    expect([alpha.counts.close, beta.counts.close]).toEqual([1, 1]);
  });

  it("keeps a short and empty list above the same composer and joins a held effect on shutdown", function* () {
    const short = probe("short", 1);
    const empty = probe("empty", 0);
    yield* scoped(function* () {
      const page = yield* useReplPage({ plugins: [short.plugin, empty.plugin], withoutTodo: true });
      yield* page.until("tabs offered", (screen) => screen.shows("SHORT") && screen.shows("EMPTY"));
      yield* page.press("SHORT");
      yield* page.until("short tab", (screen) => screen.shows("end-0"));
      const composer = page.screen().composer?.top;
      const fixed = page.screen().locate("short status").row;
      yield* page.press("EMPTY", SIDEKICK_TABS);
      yield* page.until("empty tab", (screen) => screen.shows("empty status"));
      expect(page.screen().composer?.top).toBe(composer);
      expect(page.screen().locate("empty status").row).toBe(fixed);
      yield* page.press("empty hold");
      // The source's effect holds this input pass. Its cleanup resolves on scope exit.
      yield* empty.started.operation;
      expect(empty.counts.perform).toBe(1);
    });
    yield* empty.held.operation;
    expect([short.counts.close, empty.counts.close]).toEqual([1, 1]);
    expect(empty.counts.update).toBe(1);
  });

  it("shares the narrow outlet with Todo and preserves the digit 6 destination", function* () {
    const extra = probe("extra", 5);
    const page = yield* useReplPage({ plugins: [extra.plugin], size: { columns: 112, rows: 20 } });
    yield* page.until("the narrow surface bar", (screen) => screen.shows("Sidekick"));
    yield* page.press("Sidekick", { onRow: "Sessions" });
    yield* page.press("Todo", SIDEKICK_TABS);
    yield* focusShortcut(page, "6", "Todo");
    yield* page.until("Todo fallback opens the narrow outlet", (screen) => screen.focuses("Todo"));
    expect(extra.counts.view).toBe(0);
    yield* page.press("EXTRA", SIDEKICK_TABS);
    yield* page.until(
      "extra uses that outlet",
      (screen) => screen.focuses("EXTRA") && screen.shows("extra-00"),
    );
    yield* page.type("\x074");
    yield* page.until("right reading masks the plugin body", (screen) => !screen.shows("extra-00"));
    yield* focusShortcut(page, "6", "EXTRA");
    yield* page.until(
      "returns to explicitly picked tab",
      (screen) => screen.focuses("EXTRA") && screen.shows("extra-00"),
    );
    expect(extra.counts.view).toBe(1);
    expect(extra.counts.itemRuns).toBe(5);
  });

  it("opens a tab after its initializer and joins it before returning a later open failure", function* () {
    const order: string[] = [];
    const broken = defineReplTab<null, null, never, never, never>({
      id: "broken",
      decodeAction() {
        return undefined;
      },
      *open() {
        yield* ensure(() => {
          order.push("broken cleanup");
        });
        order.push("broken open");
        throw new Error("later tab refused to open");
      },
      label: () => "Broken",
      view: () => [],
      update: (state) => ({ state }),
    });
    const first = defineReplTab<null, null, never, never, never>({
      id: "first",
      decodeAction() {
        return undefined;
      },
      *open() {
        expect(order).toEqual(["initializer"]);
        order.push("first open");
        yield* ensure(() => {
          order.push("first cleanup");
        });
        return {
          initial: null,
          current: () => null,
          changes: createSignal<void, never>(),
          *perform(intent) {
            yield* suspend();
            return Ok(intent);
          },
        };
      },
      label: () => "First",
      view: () => [],
      update: (state) => ({ state }),
    });
    const plugin = Plugin({
      name: "setup",
      // deno-lint-ignore require-yield
      *install(): Operation<ReplPluginInstallation> {
        return {
          repl: {
            *initialize() {
              order.push("initializer");
              yield* ensure(() => {
                order.push("initializer cleanup");
              });
            },
            tabs: [first, broken],
          },
        };
      },
    });
    let failed = "";
    try {
      yield* scoped(() => usePluginProgram({ plugins: [plugin], withoutTodo: true }));
    } catch (error) {
      failed = String(error);
    }
    expect(failed).toContain("later tab refused to open");
    expect(order).toEqual([
      "initializer",
      "first open",
      "broken open",
      "broken cleanup",
      "first cleanup",
      "initializer cleanup",
    ]);
  });

  it("rejects duplicate IDs and malformed descriptors before opening any source", function* () {
    const first = probe("repeated", 0);
    const second = probe("repeated", 0);
    const malformed = Plugin({
      name: "malformed",
      // deno-lint-ignore require-yield
      *install() {
        return { components: [], repl: { tabs: [{ id: "bad id" }] } };
      },
    });
    for (const [plugins, message] of [
      [
        [
          first.plugin,
          Plugin({
            name: "duplicate",
            // deno-lint-ignore require-yield
            *install(): Operation<ReplPluginInstallation> {
              return { repl: { tabs: [second.tab] } };
            },
          }),
        ],
        "Duplicate REPL tab ID",
      ],
      [[first.plugin, malformed], "descriptors from defineReplTab"],
    ] as const) {
      let failure = "";
      try {
        yield* scoped(() => installPlugins(plugins, { command: "repl", args: [] }));
      } catch (error) {
        failure = String(error);
      }
      expect(failure).toContain(message);
    }
    expect([first.counts.open, second.counts.open]).toEqual([0, 0]);
  });
});
