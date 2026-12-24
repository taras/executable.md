import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { formatSource } from "@executablemd/core";
import type { Operation } from "effection";
import { admitted, filled, initialState, NO_AGENT, reduceRepl } from "../src/repl/application.ts";
import type { ReplAction, ReplLive, ReplState } from "../src/repl/application.ts";
import { reindentedCaret } from "../src/repl/caret.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { reindentedWindow } from "../src/repl/program.ts";
import type { ReplDraftWindow } from "../src/repl/program.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { mountedReading } from "./support/mounted-repl.ts";
import { DETAILS_BUTTON } from "./support/repl-frame.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { intoComposer, intoDraft, sidekickIdle, typed } from "./support/screen-journeys.ts";

const WIDE = { columns: 160, rows: 36 };
const MEDIUM = { columns: 120, rows: 30 };
const NARROW = { columns: 72, rows: 20 };

const RAW = "<If condition={true}>\n<Output>\nmarker one\n</Output>\n</If>";
const FORMATTED = "<If condition={true}>\n  <Output>\n    marker one\n  </Output>\n</If>";

const LIVE: ReplLive = {
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
};

function editing(draft: string, changed: Partial<ReplState> = {}): ReplState {
  return { ...filled(initialState("parcel-demo"), draft), ...changed };
}

function act(state: ReplState, action: ReplAction, model: ReplModel): ReplState {
  return reduceRepl(state, action, model, LIVE).state;
}

/** The editor's drawn lines, without its outline or trailing room. */
function editorLines(reading: ScreenReading): string[] {
  const heading = reading.rows.findIndex((row) => row.includes("New round draft"));
  const from = reading.rows.findIndex((row, at) => at > heading && row.includes("┌"));
  const to = reading.rows.findIndex((row, at) => at > from && row.includes("└"));
  const left = reading.rows[from].indexOf("┌", 0);
  const right = reading.rows[from].indexOf("┐", left);
  return reading.rows.slice(from + 1, to).map((row) =>
    row
      .slice(left + 1, right)
      .replace(/^ /, "")
      .trimEnd(),
  );
}

function shownDraft(reading: ScreenReading): string {
  return editorLines(reading).join("\n").trimEnd();
}

function inkAt(page: ReplPage, text: string): number | undefined {
  const { row, column } = page.screen().locate(text);
  return page.repl.terminal.screen?.styleAt(column, row).foreground;
}

function* drafted(page: ReplPage, text: string, last: string): Operation<void> {
  yield* intoDraft(page);
  yield* page.type(text);
  yield* page.until("the typed draft", (one) => shownDraft(one).endsWith(last));
}

describe("a caret carried through formatting", () => {
  it("moves each end by its own line's indentation and keeps its direction", function* () {
    const at = (text: string, find: string): number => text.indexOf(find);
    const backward = {
      value: RAW,
      offset: at(RAW, "Output>") + 2,
      anchor: at(RAW, "one"),
    };
    expect(reindentedCaret(backward, FORMATTED)).toEqual({
      value: FORMATTED,
      offset: at(FORMATTED, "Output>") + 2,
      anchor: at(FORMATTED, "one"),
    });
    const forward = { value: RAW, offset: backward.anchor, anchor: backward.offset };
    expect(reindentedCaret(forward, FORMATTED)).toEqual({
      value: FORMATTED,
      offset: at(FORMATTED, "one"),
      anchor: at(FORMATTED, "Output>") + 2,
    });
    expect(reindentedCaret({ value: RAW, offset: RAW.length }, FORMATTED).offset).toBe(
      FORMATTED.length,
    );
  });

  it("counts UTF-16 units, CRLF lines and removed indentation", function* () {
    for (const [before, after, from, to] of [
      ["<A>\r\n👍🏽x\r\n</A>", "<A>\r\n  👍🏽x\r\n</A>", 9, 11],
      ["a\n    \nb", "a\n\nb", 4, 2],
      ["a\n    \nb", "a\n\nb", 7, 3],
      ["a\rb\rc", "a\r  b\r  c", 5, 9],
      ["a\nb\n", "a\n  b\n", 4, 6],
    ] satisfies [string, string, number, number][]) {
      expect(reindentedCaret({ value: before, offset: from }, after).offset).toBe(to);
    }
  });
});

describe("Format as one edit", () => {
  it("formats through core and undoes text, selection direction and window once", function* () {
    const model = yield* journalModel(["Prior.\n"]);
    const caret = { value: RAW, offset: RAW.indexOf("Output>"), anchor: RAW.indexOf("one") };
    const before = editing(RAW, { draftCaret: caret });
    const window: ReplDraftWindow = {
      from: 2,
      manual: true,
      count: 2,
      length: 5,
      draft: RAW,
      caret: caret.offset,
    };
    const reduced = act(before, { kind: "format-draft" }, model);
    const formatted = reindentedWindow(before, reduced, window);
    const core = formatSource(RAW);
    expect(formatted.draft).toBe(core.ok && core.value);
    expect(formatted.route.draft).toBe(FORMATTED);
    expect(formatted.revisions.draft).toBe(before.revisions.draft + 1);
    expect(formatted.takenOver).toBe(true);
    expect(formatted.draftCaret).toEqual(reindentedCaret(caret, FORMATTED));
    expect(window).toMatchObject({ from: 2, manual: true, draft: FORMATTED });
    expect(window.caret).toBe(formatted.draftCaret?.offset);

    window.from = 0;
    window.manual = false;
    const moved = { ...formatted, draftCaret: { value: FORMATTED, offset: 0 } };
    const undone = reindentedWindow(moved, act(moved, { kind: "undo-format" }, model), window);
    expect(undone.draft).toBe(RAW);
    expect(undone.draftCaret).toEqual(caret);
    expect(undone.revisions.draft).toBe(formatted.revisions.draft + 1);
    expect(window).toMatchObject({ from: 2, manual: true, draft: RAW, caret: caret.offset });
    expect(act(undone, { kind: "undo-format" }, model)).toBe(undone);
  });

  it("leaves malformed and already formatted drafts in their exact state", function* () {
    const model = yield* journalModel(["Prior.\n"]);
    const caret = { value: FORMATTED, offset: 9, anchor: 3 };
    const unchanged = editing(FORMATTED, { draftCaret: caret });
    const same = act(unchanged, { kind: "format-draft" }, model);
    expect(same).toEqual(unchanged);
    expect(same.formatUndo).toBeUndefined();

    const malformed = editing("<Agent>\n<Session>\nwork", { takenOver: false });
    const refused = act(malformed, { kind: "format-draft" }, model);
    expect(refused).toEqual({
      ...malformed,
      refusalOwner: "round",
      refusal: "Format: Incomplete XMD element <Session> at 2:1",
    });
  });

  it("drops the undo when the draft is edited, replaced, discarded or admitted", function* () {
    const model = yield* journalModel(["Prior.\n"]);
    const formatted = act(editing(RAW), { kind: "format-draft" }, model);
    expect(formatted.formatUndo?.draft).toBe(RAW);
    const typedOver = act(formatted, { kind: "type", text: "x", purpose: "draft" }, model);
    const discarded = act(
      act(formatted, { kind: "close-round-draft" }, model),
      { kind: "confirm-discard" },
      model,
    );
    for (const state of [typedOver, discarded, filled(formatted, RAW), admitted(formatted)]) {
      expect(state.formatUndo).toBeUndefined();
      const after = act(state, { kind: "undo-format" }, model);
      expect([after.draft, after.revisions]).toEqual([state.draft, state.revisions]);
    }
    const selected = act(formatted, { kind: "move-caret", key: "Home", purpose: "draft" }, model);
    expect(selected.formatUndo).toBeDefined();
  });
});

describe("the mounted Round editor", () => {
  for (const size of [WIDE, NARROW]) {
    it(`highlights unfinished source across lines at ${size.columns}`, function* () {
      const page = yield* useReplPage({ size });
      const text = '<Prompt\nname="parcel"\nthrowOnError={true}';
      yield* drafted(page, text, "throwOnError={true}");
      expect(inkAt(page, "Prompt")).toBe(REPL_PALETTE.focus);
      expect(inkAt(page, "name=")).toBe(REPL_PALETTE.attribute);
      expect(inkAt(page, '"parcel"')).toBe(REPL_PALETTE.quoted);
      expect(inkAt(page, "throwOnError")).toBe(REPL_PALETTE.attribute);
      expect(shownDraft(page.screen())).toBe(text);

      yield* page.type(">\nname=plain");
      yield* page.until("the closed tag", (one) => one.shows("name=plain"));
      expect(inkAt(page, "name=plain")).toBe(REPL_PALETTE.source);
    });

    it(`formats by pointer, keeps focus in the editor and undoes at ${size.columns}`, function* () {
      const page = yield* useReplPage({ size });
      yield* drafted(page, RAW, "</If>");
      yield* page.press("Format", { onRow: "Discard" });
      const formatted = yield* page.until("the formatted draft", (one) => one.shows("Undo format"));
      expect(shownDraft(formatted)).toBe(FORMATTED);
      expect(formatted.focuses("New round draft")).toBe(true);
      expect(formatted.rows.some((row) => /Undo format +Discard +Submit/.test(row))).toBe(true);
      yield* page.press("Undo format");
      const undone = yield* page.until("the original draft", (one) => !one.shows("Undo format"));
      expect(shownDraft(undone)).toBe(RAW);
      yield* typed(page, "~");
      expect(shownDraft(page.screen())).toBe(`${RAW}~`);
    });
  }

  for (const size of [WIDE, MEDIUM, NARROW]) {
    it(`reaches Format from Discard and undoes from the same control at ${size.columns}`, function* () {
      const page = yield* useReplPage({ size });
      yield* drafted(page, RAW, "</If>");
      yield* page.key("Tab");
      yield* page.until("Discard focused", (one) => one.focuses("Discard"));
      yield* page.key("ArrowLeft");
      yield* page.until("Format focused", (one) => one.focuses("Format"));
      yield* page.key("Enter");
      const formatted = yield* page.until("Undo focused", (one) => one.focuses("Undo format"));
      expect(shownDraft(formatted)).toBe(FORMATTED);
      yield* page.key("Enter");
      const undone = yield* page.until("Format again", (one) => one.focuses("Format"));
      expect(shownDraft(undone)).toBe(RAW);
      yield* page.key("Tab");
      yield* page.until("Submit after the pair", (one) => one.focuses("Submit"));
      yield* page.key("Backtab");
      yield* page.until("back to Discard", (one) => one.focuses("Discard"));
      yield* page.key("Backtab");
      yield* page.until("back to the editor", (one) => one.focuses("New round draft"));
    });
  }

  for (const undo of [false, true]) {
    it(`keeps a dragged selection through Format${undo ? " and its undo" : ""}`, function* () {
      const page = yield* useReplPage({ size: WIDE });
      yield* drafted(page, RAW, "</If>");
      const marker = page.screen().locate("marker one");
      const from = { ...marker, column: marker.column + "marker ".length };
      const tag = page.screen().locate("<Output>");
      yield* page.drag(from, { ...tag, column: tag.column + 1 });
      yield* page.press("Format", { onRow: "Discard" });
      yield* page.until("the formatted draft", (one) => one.shows("Undo format"));
      if (undo) {
        yield* page.press("Undo format");
        yield* page.until("the original draft", (one) => !one.shows("Undo format"));
      }
      yield* page.type("X");
      const source = undo ? RAW : FORMATTED;
      // The pressed cell belongs to a leftward drag, so the "o" goes with it.
      const rest = source.slice(source.indexOf("ne\n"));
      const expected = `${source.slice(0, source.indexOf("Output>"))}X${rest}`;
      yield* page.until("the replaced selection", (one) => shownDraft(one) === expected);
    });
  }

  it("holds a wheeled window through Format and restores it on undo", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const lines = Array.from({ length: 60 }, (_, at) => `line ${at} end`);
    const source = ["<If condition={true}>", ...lines, "</If>"].join("\n");
    yield* drafted(page, source, "</If>");
    const first = (): string => editorLines(page.screen())[0].trim();
    const at = page.screen().locate("line 50 end");
    const before = page.screen().index;
    yield* page.wheel("up", at, 4);
    yield* page.after(before);
    const held = first();
    expect(page.screen().shows("</If>")).toBe(false);
    yield* page.press("Format", { onRow: "Discard" });
    yield* page.until("the formatted draft", (one) => one.shows("Undo format"));
    expect(first()).toBe(held);
    expect(editorLines(page.screen())[0]).toBe(`  ${held}`);

    const formatted = page.screen().index;
    yield* page.wheel("up", at, 3);
    yield* page.after(formatted);
    expect(first()).not.toBe(held);
    yield* page.press("Undo format");
    yield* page.until("the original draft", (one) => !one.shows("Undo format"));
    expect(editorLines(page.screen())[0]).toBe(held);
  });

  it("offers no Format for an empty draft and says why an unfinished one is unchanged", function* () {
    const page = yield* useReplPage({ size: NARROW });
    yield* intoDraft(page);
    const empty = page.screen().index;
    yield* page.press("Format", { onRow: "Discard" });
    yield* page.type("<Agent>\n<Session>");
    yield* page.until("the draft", (one) => one.index > empty && one.shows("<Session>"));
    yield* page.press("Format", { onRow: "Discard" });
    const refused = yield* page.until("the diagnostic", (one) =>
      one.shows("Format: Incomplete XMD element <Session> at 2:1"),
    );
    expect(shownDraft(refused)).toBe("<Agent>\n<Session>");
    expect(refused.shows("Undo format")).toBe(false);
  });

  for (const undo of [false, true]) {
    it(`submits exactly what the editor holds, ${undo ? "undone" : "unformatted"}`, function* () {
      const page = yield* useReplPage({ size: WIDE });
      yield* drafted(page, RAW, "</If>");
      if (undo) {
        yield* page.press("Format", { onRow: "Discard" });
        yield* page.until("the formatted draft", (one) => one.shows("Undo format"));
        yield* page.press("Undo format");
        yield* page.until("the original draft", (one) => !one.shows("Undo format"));
      }
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the Round's Output", (one) => one.shows("marker one") && one.shows("✓"));
      const saved = yield* mountedReading(page.repl);
      expect(saved.model.entries.map((entry) => entry.source)).toEqual([RAW]);
    });
  }

  it("highlights a Sidekick fill, and Format takes it over", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const { fake } = page.repl;
    const filling = `<Let as="code" select="code">\n\`\`\`xmd\n${RAW}\n\`\`\`\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n`;
    fake.script({ reply: filling });
    fake.script({ reply: "<Output>Fill read.</Output>" });
    yield* intoComposer(page);
    yield* page.type("Draft it.");
    yield* page.key("Enter");
    const shown = yield* page.until(
      "the fill",
      (one) => one.shows("Fill read.") && sidekickIdle(one),
    );
    expect(shownDraft(shown)).toBe(RAW);
    expect(inkAt(page, "If condition")).toBe(REPL_PALETTE.focus);
    yield* page.press("Format", { onRow: "Discard" });
    yield* page.until("the formatted draft", (one) => one.shows("Undo format"));

    fake.script({ reply: "<REPL.EntryInput>replacement</REPL.EntryInput>" });
    fake.script({ reply: "<Output>Replacement read.</Output>" });
    yield* intoComposer(page);
    yield* page.type("Replace it.");
    yield* page.key("Enter");
    const replaced = yield* page.until(
      "the replacement",
      (one) => one.shows("Replacement read.") && sidekickIdle(one),
    );
    expect(shownDraft(replaced)).toBe("replacement");
    expect(replaced.shows("Undo format")).toBe(false);
  });

  for (const size of [MEDIUM, NARROW]) {
    it(`keeps every compact control whole beside Undo format at ${size.columns}`, function* () {
      const page = yield* useReplPage({ size });
      yield* drafted(page, "```sh exec\nsleep 30\n```", "```");
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the running Round", (one) => one.shows("● Round 1  Shell"));
      yield* drafted(page, RAW, "</If>");
      yield* page.press("Format", { onRow: "Discard" });
      const shown = yield* page.until("the formatted draft", (one) => one.shows(" Undo format "));
      const row = shown.rows.findIndex((one) => one.includes(" Undo format "));
      expect(shown.rows[row]).toMatch(/ Undo format +Discard +Submit/);
      expect(shown.shows(DETAILS_BUTTON)).toBe(true);
      // The row naming the Round at work stands between the two groups.
      if (size === MEDIUM) {
        expect(shown.rows[row + 1]).toContain("────────");
      }
      const running = row + (size === MEDIUM ? 2 : 1);
      expect(shown.rows[running]).toContain("● Round 1");
      const controls = running + (size === MEDIUM ? 2 : 1);
      expect(shown.rows[controls]).toMatch(/Pause +Stop/);
      yield* page.press("Stop", { onRow: shown.rows[controls] });
      yield* page.until("the Round stopped", (one) => !one.shows("Stop"));
    });
  }
});
