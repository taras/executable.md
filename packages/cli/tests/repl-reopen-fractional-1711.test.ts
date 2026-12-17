import { join } from "node:path";
import { exists, rm } from "@effectionx/fs";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { scoped } from "effection";
import type { Operation } from "effection";

import {
  AT_TOP,
  NO_AGENT,
  SIDEKICK_WINDOW,
  stateFor,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type {
  ReplLive,
  ReplSidekickChatRow,
  ReplSidekickReading,
  ReplState,
  ReplView,
  ReplWorkspace,
} from "../src/repl/application.ts";
import type { ReplBounds } from "../src/repl/layout.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { usePresenter, viewportBounds, windowOf } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { MountedHistory } from "./support/mounted-history.ts";
import { awaited, useMountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import { entrySettles, pasteDraft, sendMessage, sidekickIdle } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-reopen-fractional-1711.test.ts";
const REOPEN_LOCATION = "xmd://repl/reopen-1711/entries/entry-1?view=output&right=sidekick";
const REPRO_SIZE: ReplTerminalSize = { columns: 149, rows: 70 };

const IDLE: ReplLive = Object.freeze({
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
});

function longChat(conversation: string, pairs: number): readonly ReplSidekickChatRow[] {
  const rows: ReplSidekickChatRow[] = [];
  for (let index = 1; index <= pairs; index += 1) {
    rows.push(
      {
        key: `chat:${conversation}:person:${index}`,
        conversation,
        turn: index,
        kind: "person",
        text: `Question ${index}`,
        hasOutput: true,
        failure: undefined,
      },
      {
        key: `chat:${conversation}:reply:${index}`,
        conversation,
        turn: index,
        kind: "reply",
        text: `Reply ${index}`,
        hasOutput: true,
        failure: undefined,
      },
    );
  }
  return rows;
}

function sidekickReading(options: {
  readonly busy: boolean;
  readonly chat: readonly ReplSidekickChatRow[];
  readonly requested?: { readonly model?: string; readonly effort?: string };
}): ReplSidekickReading {
  return {
    chat: options.chat,
    busy: options.busy,
    agent: "scribe",
    refusal: undefined,
    question: undefined,
    requested: options.requested,
    verified: undefined,
    conversation: "owned",
    reading: "owned",
    current: true,
    turns: [],
    availability: { chats: ["owned"], sessions: [], refusal: undefined },
  };
}

function reopenState(awayFromLatest: boolean): ReplState {
  const decoded = stateFor(REOPEN_LOCATION);
  if (!decoded.ok) {
    throw decoded.error;
  }
  if (!awayFromLatest) {
    return decoded.value;
  }
  return {
    ...decoded.value,
    viewports: {
      ...AT_TOP,
      sidekick: { owned: 0 },
      sidekickFollowing: { owned: false },
    },
  };
}

function reopenView(input: {
  readonly model: ReplModel;
  readonly state: ReplState;
  readonly live: ReplLive;
  readonly size: ReplTerminalSize;
  readonly workspace?: ReplWorkspace;
}): ReplView {
  const resolved = viewFor(
    input.state,
    input.model,
    input.live,
    input.size,
    undefined,
    navigationOf(input.model.checkpoints, "settled"),
  );
  if (!resolved.ok) {
    throw resolved.error;
  }
  return withWorkspace(
    resolved.value,
    input.workspace ?? workspaceOf(input.model, input.live.sidekick, undefined, true),
  );
}

function isWhole(bounds: ReplBounds): boolean {
  return (
    Number.isInteger(bounds.x) &&
    Number.isInteger(bounds.y) &&
    Number.isInteger(bounds.width) &&
    Number.isInteger(bounds.height)
  );
}

function within(outer: ReplBounds | undefined, inner: ReplBounds | undefined): boolean {
  if (outer === undefined || inner === undefined) {
    return false;
  }
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function expectWholeTrayControls(
  presenter: Presenter,
  observed: Observed,
  expected: Readonly<Record<string, string>>,
): ReadonlyMap<string, ReplBounds> {
  const tray = observed.regionOf("box:tray");
  if (tray === undefined) {
    throw new Error("expected committed box:tray geometry");
  }
  expect(isWhole(tray)).toBe(true);

  const byRow = new Map<number, ReplBounds[]>();
  const placed = new Map<string, ReplBounds>();
  for (const [key, label] of Object.entries(expected)) {
    const node = observed.nodeOf(key);
    const bounds = observed.boundsOf(key);
    if (node === undefined || bounds === undefined) {
      throw new Error(`expected mounted tray control ${key}`);
    }
    expect(isWhole(bounds)).toBe(true);
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBe(1);
    expect(within(tray, bounds)).toBe(true);
    expect(presenter.grid.textIn(bounds).join("")).toContain(label);
    expect(observed.committed.rendered.map.at(bounds.x, bounds.y)).toBe(node);
    expect(observed.committed.rendered.map.at(bounds.x + bounds.width - 1, bounds.y)).toBe(node);

    const row = byRow.get(bounds.y) ?? [];
    row.push(bounds);
    byRow.set(bounds.y, row);
    placed.set(key, bounds);
  }
  for (const row of byRow.values()) {
    const sorted = [...row].sort((a, b) => a.x - b.x);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index].x).toBeGreaterThanOrEqual(sorted[index - 1].x + sorted[index - 1].width);
    }
  }
  return placed;
}

describe("Issue #1711: whole-cell Sidekick tray layout and cold Output+Sidekick reopen", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("re-measures tray wrapping and chat viewport when sidekick:latest joins after admission", function* () {
    const model = yield* journalModel(["# Saved entry\n\nRetained output.\n"]);
    const state = reopenState(true);

    const busyLive: ReplLive = {
      ...IDLE,
      sidekick: sidekickReading({
        busy: true,
        chat: longChat("owned", 40),
        requested: { model: "claude-opus-4-6" },
      }),
    };
    const busyPresenter = yield* usePresenter(REPRO_SIZE);
    const busy = yield* busyPresenter.commit(
      reopenView({ model, state, live: busyLive, size: REPRO_SIZE }),
    );
    const busyControls = expectWholeTrayControls(busyPresenter, busy, {
      "sidekick:configure": "claude-opus-4-6",
      "sidekick:stop": "Stop",
      follow: "∞",
      "sidekick:send": "Enqueue",
      "sidekick:latest": "jump to latest",
    });
    expect(busyControls.get("sidekick:configure")?.y).toBeLessThan(
      busyControls.get("sidekick:latest")?.y ?? -1,
    );
    const busyViewport = viewportBounds(busy, SIDEKICK_WINDOW);
    if (busyViewport === undefined) {
      throw new Error("expected committed Sidekick viewport");
    }
    expect(isWhole(busyViewport)).toBe(true);
    const busyWindow = windowOf(busy.committed.admission, SIDEKICK_WINDOW);
    expect(busyWindow.more).toBe(true);
    expect(busyWindow.capacity).toBe(busyViewport.height);
    expect(busyWindow.count).toBe(busyViewport.height);

    const idleLive: ReplLive = {
      ...IDLE,
      sidekick: sidekickReading({
        busy: false,
        chat: longChat("owned", 40),
        requested: { model: "claude-opus-4-6", effort: "medium" },
      }),
    };
    const resizeSizes: readonly ReplTerminalSize[] = [
      { columns: 120, rows: 30 },
      { columns: 148, rows: 70 },
      REPRO_SIZE,
      { columns: 150, rows: 70 },
      { columns: 160, rows: 36 },
      { columns: 72, rows: 20 },
      REPRO_SIZE,
    ];
    const idlePresenter = yield* usePresenter(resizeSizes[0]);
    for (const size of resizeSizes) {
      idlePresenter.resize(size);
      const observed = yield* idlePresenter.commit(
        reopenView({ model, state, live: idleLive, size }),
      );
      if (size.columns < 120) {
        continue;
      }
      const controls = expectWholeTrayControls(idlePresenter, observed, {
        "sidekick:configure": "claude-opus-4-6 medium",
        follow: "∞",
        "sidekick:send": "Send",
        "sidekick:latest": "jump to latest",
      });
      if (size.columns < 160) {
        expect(controls.get("sidekick:configure")?.y).toBeLessThan(
          controls.get("sidekick:latest")?.y ?? -1,
        );
      }
    }
  });

  it("accounts for button padding, long configure labels and wrapped tray action rows", function* () {
    const model = yield* journalModel(["# Saved entry\n\nRetained output.\n"]);

    // 40-char button text plus 1 cell of right padding exceeds the 53-cell
    // medium tray row beside Follow and Send (41 + 4 + 9 = 54).
    const paddedLive: ReplLive = {
      ...IDLE,
      sidekick: sidekickReading({
        busy: false,
        chat: longChat("owned", 4),
        requested: { model: "claude-opus-4-6-20260514", effort: "high-reasoning" },
      }),
    };
    const presenter = yield* usePresenter(REPRO_SIZE);
    const padded = yield* presenter.commit(
      reopenView({ model, state: reopenState(false), live: paddedLive, size: REPRO_SIZE }),
    );
    const paddedControls = expectWholeTrayControls(presenter, padded, {
      "sidekick:configure": "claude-opus-4-6-20260514 high-reasoning",
      follow: "∞",
      "sidekick:send": "Send",
    });
    expect(paddedControls.get("sidekick:configure")?.width).toBe(41);
    expect(paddedControls.get("follow")?.width).toBe(3);
    expect(paddedControls.get("sidekick:send")?.width).toBe(6);
    expect(paddedControls.get("sidekick:configure")?.y).toBeLessThan(
      paddedControls.get("sidekick:send")?.y ?? -1,
    );

    const overflowLabelLive: ReplLive = {
      ...IDLE,
      sidekick: sidekickReading({
        busy: false,
        chat: longChat("owned", 4),
        requested: {
          model: "claude-opus-4-6-20260514-extended-provider-identifier",
          effort: "maximum-reasoning",
        },
      }),
    };
    const elided = yield* presenter.commit(
      reopenView({ model, state: reopenState(false), live: overflowLabelLive, size: REPRO_SIZE }),
    );
    expectWholeTrayControls(presenter, elided, {
      "sidekick:configure": "…",
      follow: "∞",
      "sidekick:send": "Send",
    });

    // Busy without Follow plus Resume queue and jump to latest needs 52 cells
    // of actions plus 2 cells for the leading spacer gap (54 > 53).
    const splitLive: ReplLive = {
      ...IDLE,
      sidekick: sidekickReading({
        busy: true,
        chat: longChat("owned", 40),
        requested: { model: "claude-opus-4-6" },
      }),
    };
    const splitWorkspace = workspaceOf(
      model,
      splitLive.sidekick,
      { pending: [], held: { kind: "paused" } },
      undefined,
    );
    const split = yield* presenter.commit(
      reopenView({
        model,
        state: reopenState(true),
        live: splitLive,
        size: REPRO_SIZE,
        workspace: splitWorkspace,
      }),
    );
    const splitControls = expectWholeTrayControls(presenter, split, {
      "sidekick:configure": "claude-opus-4-6",
      "sidekick:stop": "Stop",
      "sidekick:send": "Enqueue",
      "sidekick:resume": "[Resume queue]",
      "sidekick:latest": "jump to latest",
    });
    expect(splitControls.get("sidekick:latest")?.y).toBeGreaterThan(
      splitControls.get("sidekick:resume")?.y ?? -1,
    );
    const splitViewport = viewportBounds(split, SIDEKICK_WINDOW);
    if (splitViewport === undefined) {
      throw new Error("expected committed Sidekick viewport on split tray");
    }
    expect(windowOf(split.committed.admission, SIDEKICK_WINDOW).capacity).toBe(
      splitViewport.height,
    );
  });

  it("reopens a saved Output+Sidekick location cold with resize, no replay or prompts, and preserved history", function* () {
    const projectCwd = yield* useTemporary("xmd-repl-1711-project-");
    const host = yield* useMountedHost({ projectCwd });
    const effectFile = join(projectCwd, "effect.txt");
    const entrySource = '<File path="effect.txt">recorded once</File>\n\nSaved entry output.';
    const chatLines = Array.from({ length: 80 }, (_, index) => `- Chat line ${index + 1}`);
    const chatReply = `<Output>\n${chatLines.join("\n")}\n</Output>\n`;

    const saved = yield* scoped(function* (): Operation<{
      readonly execution: string;
      readonly entries: readonly { readonly key: string; readonly output: string | undefined }[];
      readonly chat: MountedHistory["chat"];
      readonly prompts: number;
    }> {
      const page = yield* useReplPage({ host, size: REPRO_SIZE });
      yield* pasteDraft(page, entrySource);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* entrySettles(page, 1, "ok");
      yield* page.until("saved entry output", (one) => one.shows("Saved entry output."));
      expect(yield* exists(effectFile)).toBe(true);
      yield* rm(effectFile);
      expect(yield* exists(effectFile)).toBe(false);

      host.fake.script({ reply: chatReply });
      yield* sendMessage(page, "Inspect the saved entry.");
      yield* page.until(
        "long Sidekick reply at rest",
        (one) => one.shows("Chat line 80") && sidekickIdle(one),
      );

      const history = yield* settledReading(page.repl);
      const prompts = host.fake.prompts.length;
      page.repl.terminal.end();
      yield* awaited("the initial command joined", () => page.repl.outcome() !== undefined);
      const outcome = page.repl.outcome();
      if (outcome === undefined || !outcome.ok) {
        throw new Error("the initial command failed");
      }
      return {
        execution: history.execution,
        entries: history.model.entries.map((entry) => ({
          key: entry.key,
          output: entry.terminal?.output,
        })),
        chat: history.chat,
        prompts,
      };
    });

    const location = `xmd://repl/${saved.execution}/entries/entry-1?view=output&right=sidekick`;
    const cold = yield* useReplPage({ host, size: REPRO_SIZE, location });
    yield* cold.until(
      "cold reopened Output and Sidekick",
      (one) => one.shows("Saved entry output.") && one.shows("Chat line 80") && sidekickIdle(one),
    );

    yield* cold.wheel("up", cold.screen().locate("Chat line 80"), 6);
    yield* cold.until("jump to latest after scrolling up", (one) => one.shows("jump to latest"));

    for (const nextSize of [
      { columns: 148, rows: 70 },
      { columns: 150, rows: 70 },
      { columns: 120, rows: 30 },
      { columns: 160, rows: 36 },
      { columns: 72, rows: 20 },
      REPRO_SIZE,
    ]) {
      yield* cold.resize(nextSize);
    }
    yield* cold.until(
      "reopened Output and Sidekick after resize",
      (one) => one.shows("Saved entry output.") && one.shows("jump to latest"),
    );

    expect(yield* exists(effectFile)).toBe(false);
    expect(host.fake.prompts).toHaveLength(saved.prompts);
    const reopened = yield* settledReading(cold.repl);
    expect(reopened.execution).toBe(saved.execution);
    expect(
      reopened.model.entries.map((entry) => ({
        key: entry.key,
        output: entry.terminal?.output,
      })),
    ).toEqual(saved.entries);
    expect(reopened.chat).toEqual(saved.chat);

    cold.repl.terminal.end();
    yield* awaited("the reopened command joined", () => cold.repl.outcome() !== undefined);
    expect(cold.repl.outcome()?.ok).toBe(true);
  });
});
