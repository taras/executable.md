/** The mounted REPL journey, driven by terminal input and visible outcomes. */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ReplClock } from "../src/repl/frame.ts";
import { ReplHost } from "../src/repl/host.ts";
import { Ok, sleep, scoped, spawn, suspend, ensure, withResolvers } from "effection";
import type { ReplOutcome } from "../src/repl/program.ts";
import { runReplProgram } from "../src/repl/program.ts";
import type { Result, Operation } from "effection";
import { Elicitation, Execution, useTempFileCompiler } from "@executablemd/core";
import { API } from "@executablemd/runtime";
import { Plugin, RootMetadata } from "@executablemd/core/api";
import { readTextFile, readdir, rm, writeTextFile, ensureDir } from "@effectionx/fs";
import type { ReplPluginInstallation } from "../api.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { recoveryPath } from "../src/repl/editor/recovery.ts";
import { ReplClipboard } from "../src/repl/clipboard.ts";
import type { ReplClipboardWrite } from "../src/repl/clipboard.ts";
import { serializeDurableEvent, parseDurableEvent } from "@executablemd/durable-streams";
import { frozenJournal, OWNER_DIRECTORY } from "./fixtures/repl/source-ownership.ts";
import { projectRepl, roundSteps } from "../src/repl/model.ts";
import { PAIRED_DIRECTORY, ENTRIES_FILE } from "../src/repl/sidekick/history.ts";
import { join } from "node:path";
import { encodeLocation, decodeLocation, resolveLocation } from "../src/repl/route.ts";
import {
  referenceEvents,
  referenceSource,
  REFERENCE_DIRECTORY,
} from "./fixtures/repl/reference.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  recordingTerminal,
  useMountedHost,
  mountedExecution,
  awaited,
  mountedReading,
} from "./support/mounted-repl.ts";
import type { MountedRepl } from "./support/mounted-repl.ts";

import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import { frameOpened } from "./support/repl-frame.ts";
import { executionPath } from "../src/repl/journal.ts";
import {
  chooseInlineRound,
  chooseOption,
  closeDrawer,
  COMPOSER_VALUE,
  composerHolds,
  composerShown,
  DRAFT_VALUE,
  draftOpen,
  draftShows,
  draftText,
  drawerLines,
  drawerOpen,
  entrySettles,
  formOpen,
  intoComposer,
  intoDraft,
  nestedLocation,
  newestNumber,
  numberFocused,
  pasteDraft,
  pressLive,
  pressNumber,
  RAIL,
  railMark,
  ROUND_RUNNING,
  selectPane,
  submitForm,
  tab,
  typed,
} from "./support/screen-journeys.ts";
import { openTab } from "./support/focused-control.ts";

const OWNER = "packages/cli/tests/repl-journey.test.ts";

const WIDE = { columns: 160, rows: 36 };
const NARROW = { columns: 72, rows: 20 };

describe("REPL journey: a person drives the running command", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("submits a Draft through the terminal and sees its settled History mark", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* pasteDraft(page, 'output("one done");');
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    expect(page.screen().shows("one done")).toBe(true);
    expect(railMark(page.screen(), 1)).toBe(RAIL.ok);
  });

  it("publishes no screen reading while a terminal write is held", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const terminal = page.repl.terminal;
    const before = page.screen().index;
    terminal.holdNextPresent();
    yield* page.type("held until released");
    yield* awaited("the held write", () => terminal.holdPresent !== undefined);
    expect(page.screen().index).toBe(before);
    expect(page.screen().shows("held until released")).toBe(false);
    terminal.holdPresent?.release();
    yield* page.until("the held write landing", (one) => one.shows("held until released"));
  });

  it("hands a failed presentation to the command owner unchanged", function* () {
    const failure = new Error("presentation failed");
    let mounted: MountedRepl | undefined;
    let caught: unknown;
    try {
      yield* scoped(function* (): Operation<void> {
        const page = yield* useReplPage({ size: WIDE });
        mounted = page.repl;
        yield* spawn(() => page.until("a screen that never arrives", () => false));
        yield* awaited(
          "a wait subscribed to the next frame",
          () => page.repl.terminal.waiting === 1,
        );
        page.repl.terminal.failNextPresent(failure);
        yield* page.key("Tab");
        yield* suspend();
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect(mounted?.outcome()).toBeUndefined();
  });
});

function* focusRegion(page: ReplPage, digit: string): Operation<void> {
  yield* page.type(`\x07${digit}`);
}

function* selectedWork(page: ReplPage): Operation<void> {
  if (page.screen().shows("New round draft")) {
    yield* focusRegion(page, "3");
  }
  yield* focusRegion(page, "5");
  yield* page.until("the reading in the Round pane", (one) => !one.shows("New round draft"));
}

function* focusExit(page: ReplPage): Operation<void> {
  yield* focusRegion(page, "3");
  yield* page.key("Tab");
  yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
}

function trail(one: ScreenReading): string {
  return one.rows[2] ?? "";
}

function* leaveWithLocation(page: ReplPage): Operation<string> {
  page.repl.terminal.end();
  yield* awaited("the command leaving", () => page.repl.outcome() !== undefined);
  const result = page.repl.outcome();
  if (result === undefined) {
    throw new Error("the command returned no outcome");
  }
  if (!result.ok) {
    throw result.error;
  }
  return result.value.location;
}

function route(location: string) {
  const parsed = decodeLocation(location);
  if (!parsed.ok) {
    throw parsed.error;
  }
  return parsed.value;
}

const FIRST_COLD = '```js eval\nconst token = "alpha";\n```\n\nOne: {token}\n';
const SECOND_COLD =
  '```js eval\nconst carried = `${token}-again`;\n```\n\nTwo: {carried}\n\n<Checklist title="Resize scope" steps={2} />\n';

describe("REPL retained readings across every terminal size", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("TL10: every size and a refusal keep the nested reading, and a cold open restores it", function* () {
    const dataRoot = yield* useTemporary("xmd-tl10-");
    let path = "";
    // The position where the second Round admitted its nested component, as
    // the journal retained it, saved in a location the way a person keeps one.
    const saved = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], size: WIDE });
      for (const [index, source] of [FIRST_COLD, SECOND_COLD].entries()) {
        yield* pasteDraft(page, source);
        yield* page.press("Submit", { onRow: "Discard" });
        yield* entrySettles(page, index + 1, "ok");
      }
      const { model } = yield* mountedReading(page.repl);
      const marker = model.entries[1]?.checkpoints.find(
        (one) => one.kind === "scope" && one.label.includes("Checklist"),
      )?.marker;
      if (marker === undefined) {
        throw new Error("the second Round retained no Checklist admission");
      }
      const base = route(yield* leaveWithLocation(page));
      return {
        marker,
        location: encodeLocation({
          ...base,
          scopes: ["entry-2", "Checklist-1"],
          at: marker,
          inspect: true,
        }),
      };
    });
    const standing = yield* scoped(function* () {
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        size: WIDE,
        location: saved.location,
      });
      expect(readsHistoryPosition(page.screen())).toBe(true);
      expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
      expect(newestNumber(page.screen())).toBeDefined();
      expect(trail(page.screen())).toContain("Checklist");
      yield* intoComposer(page);
      yield* typed(page, "and what changed");
      yield* draftText(page, "keep this draft");
      yield* selectedWork(page);
      const kept = function* (): Operation<void> {
        expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
        expect(trail(page.screen())).toContain("Checklist");
        expect(newestNumber(page.screen())).toBeDefined();
        yield* intoDraft(page);
        expect(page.screen().found("keep this draft", DRAFT_VALUE)).toBe(1);
        yield* selectedWork(page);
      };
      for (const size of [{ columns: 120, rows: 30 }, NARROW]) {
        const resized = yield* page.resize(size);
        expect(resized.rows).toHaveLength(size.rows);
        expect(resized.rows.filter((row) => row.trimEnd().length > size.columns)).toEqual([]);
        yield* kept();
      }
      const refused = yield* page.resize({ columns: 60, rows: 15 });
      expect(refused.shows("needs at least 72x20")).toBe(true);
      expect(newestNumber(refused)).toBeUndefined();
      expect(refused.shows("Checklist")).toBe(false);
      expect(refused.rows.filter((row) => /\[[^\]]*\]/.test(row))).toEqual([]);
      yield* page.resize(WIDE);
      yield* kept();
      expect(composerHolds(page.screen(), "and what changed")).toBe(true);
      const location = yield* leaveWithLocation(page);
      const where = route(location);
      expect(where.scopes).toEqual(["entry-2", "Checklist-1"]);
      expect(where.at).toBe(saved.marker);
      expect(where.inspect).toBe(true);
      expect(where.draft).toBe("keep this draft");
      expect(where.surface).toBe("entries");
      path = join(page.repl.root, "v1", where.execution, "entries.jsonl");
      return location;
    });
    const before = yield* readTextFile(path);
    yield* scoped(function* () {
      const performed = { reads: 0, compiles: 0, asked: 0 };
      yield* API.Fs.around({
        *readTextFile([file], next) {
          if (file.endsWith(".md")) {
            performed.reads += 1;
          }
          return yield* next(file);
        },
      });
      yield* API.Env.around({
        *compile([source, options], next) {
          performed.compiles += 1;
          return yield* next(source, options);
        },
      });
      yield* Elicitation.around({
        *elicit([request], next) {
          performed.asked += 1;
          return yield* next(request);
        },
      });
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        size: WIDE,
        location: standing,
      });
      yield* intoDraft(page);
      expect(page.screen().found("keep this draft", DRAFT_VALUE)).toBe(1);
      yield* selectedWork(page);
      expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
      expect(trail(page.screen())).toContain("Checklist");
      expect(newestNumber(page.screen())).toBeDefined();
      expect(readsHistoryPosition(page.screen())).toBe(true);
      expect(yield* leaveWithLocation(page)).toBe(standing);
      expect(performed).toEqual({ reads: 0, compiles: 0, asked: 0 });
      expect(page.repl.fake.created).toEqual([]);
      expect(page.repl.fake.ensured).toEqual([]);
      expect(page.repl.fake.prompts).toEqual([]);
      expect(page.repl.terminal.resets).toBe(1);
    });
    expect(yield* readTextFile(path)).toBe(before);
  });
});

describe("REPL startup below the minimum terminal size", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: a terminal below the minimum refuses, and recovers when it grows", function* () {
    const terminal = yield* scoped(function* () {
      const page = yield* useReplPage({ size: { columns: 40, rows: 10 } });
      const refusal = page.screen();
      expect(refusal.shows("needs at least 72x20")).toBe(true);
      expect(refusal.shows("Make the window")).toBe(true);
      expect(refusal.shows("press Escape")).toBe(true);
      expect(refusal.shows("[")).toBe(false);
      expect(refusal.shows("Sessions")).toBe(false);
      const grown = yield* page.resize(WIDE);
      expect(grown.shows("Transcript")).toBe(true);
      expect(grown.shows("XMD REPL")).toBe(true);
      yield* leaveWithLocation(page);
      return page.repl.terminal;
    });
    expect(terminal.resets).toBe(1);
    expect(terminal.readers).toBe(0);
  });
});

function* executionJournal(page: ReplPage): Operation<string> {
  const execution = yield* mountedExecution(page.repl);
  return join(page.repl.root, PAIRED_DIRECTORY, execution, ENTRIES_FILE);
}

function* journalRecords(page: ReplPage): Operation<string[]> {
  return (yield* readTextFile(yield* executionJournal(page)))
    .split("\n")
    .filter((line) => line.length > 0);
}

function* retainedModel(page: ReplPage) {
  const records = yield* journalRecords(page);
  const events = records.map((record) => {
    const parsed = parseDurableEvent(record);
    if (!parsed.ok) {
      throw parsed.error;
    }
    return parsed.value;
  });
  const projected = projectRepl(events);
  if (!projected.ok) {
    throw projected.error;
  }
  return projected.value;
}

function referencePage(): Operation<ReplPage> {
  return useReplPage({ size: WIDE, includes: [REFERENCE_DIRECTORY] });
}

function* referenceAsking(page: ReplPage): Operation<string> {
  const source = yield* referenceSource();
  yield* pasteDraft(page, source);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* page.until("the entry asking", (one) => one.shows("Answer"));
  return source;
}

function* answerReference(page: ReplPage): Operation<void> {
  yield* page.press("Answer");
  yield* page.until("the entry form", (one) => formOpen(one));
  yield* chooseOption(page, "approve");
  yield* submitForm(page);
  yield* entrySettles(page, 1, "ok");
}

function* commandReturned(page: ReplPage) {
  yield* awaited("the command returning", () => page.repl.outcome() !== undefined);
  const outcome = page.repl.outcome();
  if (outcome === undefined) {
    throw new Error("the command returned without an outcome");
  }
  return outcome;
}

function released(terminal: MountedRepl["terminal"]): void {
  expect(terminal.resets).toBe(1);
  expect(terminal.readers).toBe(0);
  expect(terminal.listeners).toBe(0);
  expect(terminal.raw.at(-1)).toBe(false);
}

describe("REPL original admission and terminal exit claims", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: pasting the reference entry puts all of it in the draft and the location", function* () {
    const page = yield* referencePage();
    const source = yield* referenceSource();
    yield* intoDraft(page);
    const before = page.repl.terminal.presented.length;
    yield* page.type(source);
    yield* page.until(
      "the pasted source",
      (one) => one.found(source.trimEnd().split("\n").at(-1) ?? "", DRAFT_VALUE) > 0,
    );
    expect(page.repl.terminal.presented.length - before).toBeLessThan(4);
    const tail = source.trimEnd().split("\n").at(-1) ?? "";
    expect(page.screen().found(tail, DRAFT_VALUE)).toBe(1);
    expect(source).toContain("\n\n");
    expect(yield* journalRecords(page)).toEqual([]);
    const location = route(yield* leaveWithLocation(page));
    expect(location.draft).toBe(source);
    expect(location.surface).toBe("entries");
    expect(location.at).toBeUndefined();
  });

  it("J1: submitting admits exactly that source, and the run settles", function* () {
    const terminal = yield* scoped(function* () {
      const page = yield* referencePage();
      const source = yield* referenceAsking(page);
      const records = yield* journalRecords(page);
      expect(records.length).toBeGreaterThan(0);
      for (const line of records) {
        expect(parseDurableEvent(line).ok).toBe(true);
      }
      const model = yield* retainedModel(page);
      expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
      expect(model.entries[0]?.source).toBe(source);
      expect(model.entries[0]?.settled).toBe(false);
      expect(page.screen().shows("Answer")).toBe(true);
      yield* leaveWithLocation(page);
      return page.repl.terminal;
    });
    released(terminal);
  });

  it("J1: the question is answered through the terminal, and the answer settles", function* () {
    const terminal = yield* scoped(function* () {
      const page = yield* referencePage();
      yield* referenceAsking(page);
      expect(page.screen().shows("○ approve")).toBe(false);
      yield* answerReference(page);
      const lines = yield* journalRecords(page);
      expect(lines.some((line) => line.includes('"type":"elicit"'))).toBe(true);
      for (let press = 0; press < 60 && !page.screen().shows("Decision: approve"); press += 1) {
        const before = page.screen().index;
        const draft = page.screen().locate("+ New Round");
        yield* page.wheel("down", { column: draft.column, row: draft.row - 2 });
        yield* page.until("the reading advancing", (one) => one.index > before);
      }
      expect(page.screen().shows("Decision: approve")).toBe(true);
      expect(page.screen().shows("Transcript")).toBe(true);
      expect(page.screen().rows[2].includes("Round 1")).toBe(true);
      expect((yield* retainedModel(page)).entries[0]?.settled).toBe(true);
      const location = yield* leaveWithLocation(page);
      expect(location).toContain("xmd://repl/");
      expect(route(location).drawers).toEqual([]);
      return page.repl.terminal;
    });
    released(terminal);
  });

  it("J1: starting with no location creates one execution and focuses Sidekick Message", function* () {
    const terminal = yield* scoped(function* () {
      const page = yield* referencePage();
      const files = yield* readdir(join(page.repl.root, PAIRED_DIRECTORY));
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
      expect(yield* journalRecords(page)).toEqual([]);
      for (const label of ["Sessions", "Transcript", "(none retained)", "No Round yet"]) {
        expect(page.screen().shows(label)).toBe(true);
      }
      expect(composerShown(page.screen())).toBe(true);
      yield* page.type("startup message");
      yield* page.until(
        "Sidekick Message taking the first text",
        (one) => one.found("startup message", COMPOSER_VALUE) === 1,
      );
      const location = route(yield* leaveWithLocation(page));
      expect(location.execution).toBe(files[0]);
      expect(location.draft ?? "").toBe("");
      expect(location.scopes).toEqual([]);
      return page.repl.terminal;
    });
    released(terminal);
  });

  it("J1: Control-C ends the command and prints the location", function* () {
    const terminal = yield* scoped(function* () {
      const page = yield* referencePage();
      const execution = yield* mountedExecution(page.repl);
      yield* page.type("\x03");
      const result = yield* commandReturned(page);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.location).toBe(`xmd://repl/${execution}/entries`);
        expect(result.value.refusal).toBeUndefined();
      }
      return page.repl.terminal;
    });
    released(terminal);
  });

  it("J1: input queued behind Control-C starts nothing and appends nothing", function* () {
    const page = yield* referencePage();
    yield* page.type("\x03# queued behind an interrupt\r");
    const outcome = yield* commandReturned(page);
    expect(outcome.ok).toBe(true);
    expect(yield* journalRecords(page)).toEqual([]);
    expect(page.repl.fake.prompts).toEqual([]);
    if (outcome.ok) {
      expect(route(outcome.value.location).draft).toBeUndefined();
    }
    released(page.repl.terminal);
  });

  it("J1: no other chord ends it, so what leaves is the key and not the modifier", function* () {
    const page = yield* referencePage();
    yield* intoDraft(page);
    yield* page.type("\x1ba\x08\x1b[15~");
    yield* page.type("z");
    yield* page.until("the following key arriving", (one) => one.found("z", DRAFT_VALUE) === 1);
    expect(page.repl.outcome()).toBeUndefined();
    expect(route(yield* leaveWithLocation(page)).draft).toBe("z");
  });

  it("J1: a control chord inserts nothing into the draft", function* () {
    const page = yield* referencePage();
    yield* intoDraft(page);
    yield* page.type("\x1ba\x08\x1b[15~");
    expect(route(yield* leaveWithLocation(page)).draft).toBeUndefined();
  });

  it("J1: a document that cannot be admitted leaves the draft and an empty journal", function* () {
    const page = yield* referencePage();
    yield* pasteDraft(page, "<Nowhere />");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until(
      "the admission refusal",
      (one) => one.shows("Nowhere") && one.shows("× this entry cannot run here"),
    );
    expect(yield* journalRecords(page)).toEqual([]);
    expect(page.screen().found("<Nowhere />", DRAFT_VALUE)).toBe(1);
    expect(route(yield* leaveWithLocation(page)).draft).toBe("<Nowhere />");
    released(page.repl.terminal);
  });

  it("J1: a second entry is refused, and history does not change", function* () {
    const page = yield* referencePage();
    yield* referenceAsking(page);
    const admitted = yield* journalRecords(page);
    expect(admitted.length).toBeGreaterThan(0);
    yield* pasteDraft(page, "<Json value={1} />");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the unfinished entry refusal", (one) => one.shows("has not finished"));
    expect(yield* journalRecords(page)).toEqual(admitted);
    expect(page.screen().found("<Json value={1} />", DRAFT_VALUE)).toBe(1);
    expect(route(yield* leaveWithLocation(page)).draft).toBe("<Json value={1} />");
  });
});

function* performedWork() {
  const reads: string[] = [];
  const performed = { reads, compiles: 0, asked: 0 };
  yield* API.Fs.around({
    *readTextFile([path], next) {
      performed.reads.push(path);
      return yield* next(path);
    },
  });
  yield* API.Env.around({
    *compile([source, options], next) {
      performed.compiles += 1;
      return yield* next(source, options);
    },
  });
  yield* Elicitation.around({
    *elicit([request], next) {
      performed.asked += 1;
      return yield* next(request);
    },
  });
  return performed;
}

function* corruptPage() {
  const host = yield* useMountedHost();
  yield* ensureDir(host.root);
  const path = join(host.root, "broken.jsonl");
  yield* writeTextFile(path, "{not a record}\n");
  const performed = yield* performedWork();
  const page = yield* useReplPage({ host, location: "xmd://repl/broken/entries" });
  return { page, path, performed };
}

function* leaveRefusal(page: ReplPage) {
  yield* page.press("Quit");
  return yield* commandReturned(page);
}

describe("REPL original refusals before replay and terminal ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: Control-C leaves a refusal, and it is still a refusal", function* () {
    const { page } = yield* corruptPage();
    expect(page.screen().shows("cannot read")).toBe(true);
    yield* page.type("\x03");
    expect((yield* commandReturned(page)).ok).toBe(false);
    released(page.repl.terminal);
  });

  it("J1: a corrupt history refuses atomically, with no append and no session", function* () {
    const { page, path, performed } = yield* corruptPage();
    expect(page.screen().shows("cannot read")).toBe(true);
    expect((yield* leaveRefusal(page)).ok).toBe(false);
    expect(performed).toEqual({ reads: [], compiles: 0, asked: 0 });
    expect(yield* readTextFile(path)).toBe("{not a record}\n");
    released(page.repl.terminal);
  });

  it("J1: a malformed location reaches no path, no file and no terminal", function* () {
    const dataRoot = yield* useTemporary("xmd-malformed-location-");
    const { terminal, install } = recordingTerminal();
    yield* install();
    const host = yield* useMountedHost({ dataRoot });
    const outcome = yield* runReplProgram({ location: "xmd://repl//repl", profile: host.profile });
    expect(outcome.ok).toBe(false);
    expect(yield* readdir(dataRoot)).toEqual([]);
    expect(terminal.raw).toEqual([]);
    expect(terminal.resets).toBe(0);
    expect(terminal.readers).toBe(0);
  });

  it("J1: a piped invocation refuses before a history file exists", function* () {
    const dataRoot = yield* useTemporary("xmd-piped-invocation-");
    const { terminal, install } = recordingTerminal(WIDE, false);
    yield* install();
    const host = yield* useMountedHost({ dataRoot });
    let outcome: Result<ReplOutcome> | undefined;
    yield* spawn(function* () {
      outcome = yield* runReplProgram({ profile: host.profile });
    });
    yield* awaited("the piped invocation refusing", () => outcome !== undefined);
    expect(outcome?.ok).toBe(false);
    if (outcome !== undefined && !outcome.ok) {
      expect(outcome.error.message).toContain("not available over a pipe");
    }
    expect(yield* readdir(dataRoot)).toEqual([]);
    expect(terminal.raw).toEqual([]);
    expect(terminal.presented).toEqual([]);
    expect(terminal.resets).toBe(0);
    terminal.end();
  });

  it("J1: a route naming a scope the history never had refuses before anything replays", function* () {
    const dataRoot = yield* useTemporary("xmd-invalid-scope-");
    let path = "";
    const location = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY] });
      yield* referenceAsking(page);
      path = yield* executionJournal(page);
      expect((yield* retainedModel(page)).settled).toBe(false);
      const base = route(yield* leaveWithLocation(page));
      return encodeLocation({ ...base, scopes: ["entry-1", "Nowhere-9"] });
    });
    const before = yield* readTextFile(path);
    const performed = yield* performedWork();
    const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], location });
    expect(page.screen().shows("holds no Nowhere-9")).toBe(true);
    expect((yield* leaveRefusal(page)).ok).toBe(false);
    expect(performed.asked).toBe(0);
    expect(performed.compiles).toBe(0);
    expect(yield* readTextFile(path)).toBe(before);
  });

  it("J1: a stale live-question URL refuses against a finished execution", function* () {
    const dataRoot = yield* useTemporary("xmd-stale-question-");
    let path = "";
    const location = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY] });
      yield* referenceAsking(page);
      yield* answerReference(page);
      expect((yield* retainedModel(page)).settled).toBe(true);
      path = yield* executionJournal(page);
      const base = route(yield* leaveWithLocation(page));
      return encodeLocation({ ...base, scopes: ["entry-1"], drawers: [{ kind: "live-elicit" }] });
    });
    expect(location).toContain("+elicit");
    const before = yield* readTextFile(path);
    const performed = yield* performedWork();
    const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], location });
    expect(page.screen().shows("nothing is being asked")).toBe(true);
    expect((yield* leaveRefusal(page)).ok).toBe(false);
    expect(performed.asked).toBe(0);
    expect(performed.compiles).toBe(0);
    expect(yield* readTextFile(path)).toBe(before);
  });

  it("J1: an answered history with its root still open refuses the same URL", function* () {
    yield* useTempFileCompiler();
    const events = yield* referenceEvents();
    expect(events.at(-1)?.type).toBe("close");
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    yield* ensureDir(host.root);
    const path = join(host.root, "unclosed.jsonl");
    const kept = events
      .slice(0, -1)
      .map((event) => serializeDurableEvent(event))
      .join("");
    yield* writeTextFile(path, kept);
    const projected = projectRepl(events.slice(0, -1));
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.settled).toBe(false);
    expect(projected.value.entries[0]?.scope.elicitations[0]?.answer).toEqual({
      decision: "approve",
    });
    const performed = yield* performedWork();
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/unclosed/entries/${projected.value.entries[0]?.key ?? ""}/+elicit`,
    });
    expect(page.screen().shows("nothing is being asked")).toBe(true);
    expect((yield* leaveRefusal(page)).ok).toBe(false);
    expect(yield* readTextFile(path)).toBe(kept);
    expect(performed.asked).toBe(0);
    expect(performed.compiles).toBe(0);
  });
});

function* noNewExecution(): Operation<void> {
  yield* ReplHost.around(
    {
      *identify(): Operation<string> {
        throw new Error("a cold open creates no execution identity");
      },
      *createExclusive(): Operation<void> {
        throw new Error("a cold open creates no history");
      },
    },
    { at: "max" },
  );
}

function* readTo(page: ReplPage, text: string): Operation<void> {
  if (page.screen().shows(text)) {
    return;
  }
  yield* page.resize(NARROW);
  for (let press = 0; press < 100 && !page.screen().shows(text); press += 1) {
    const before = page.screen().index;
    // Output's last body row: below it are the rule and the status row's place.
    const draft = page.screen().locate("+ New Round");
    yield* page.wheel("down", { column: draft.column, row: draft.row - 3 });
    yield* page.until("the retained reading moving", (one) => one.index > before);
  }
  expect(page.screen().shows(text)).toBe(true);
}

function* missingEntryRefusal() {
  const dataRoot = yield* useTemporary("xmd-missing-entry-");
  let path = "";
  const location = yield* scoped(function* () {
    const first = yield* useReplPage({ dataRoot });
    path = yield* executionJournal(first);
    return yield* leaveWithLocation(first);
  });
  const before = yield* readTextFile(path);
  const page = yield* useReplPage({ dataRoot, location: location + "/entry-9" });
  return { page, path, before };
}

describe("REPL original retained readings and navigation", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: a second process reconstructs the view from the URL and the journal alone", function* () {
    const dataRoot = yield* useTemporary("xmd-binding-cold-");
    let path = "";
    const location = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY] });
      yield* referenceAsking(page);
      yield* answerReference(page);
      path = yield* executionJournal(page);
      const model = yield* retainedModel(page);
      const entry = model.entries[0]?.scope;
      const binding = entry?.bindings[0];
      const nested = entry?.scopes[0];
      const marker = model.checkpoints.at(-1)?.marker;
      if (
        entry === undefined ||
        binding === undefined ||
        nested === undefined ||
        marker === undefined
      ) {
        throw new Error("the retained run needs an entry, nested scope, binding and checkpoint");
      }
      const base = route(yield* leaveWithLocation(page));
      released(page.repl.terminal);
      return {
        url: encodeLocation({
          ...base,
          scopes: [entry.key],
          drawers: [{ kind: "binding", name: binding.name }],
          at: marker,
          inspect: true,
          tab: "source",
        }),
        binding: binding.name,
        entry: entry.name,
        nested: nested.name,
      };
    });
    const before = yield* readTextFile(path);
    yield* scoped(function* () {
      yield* noNewExecution();
      const performed = yield* performedWork();
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        location: location.url,
      });
      expect(drawerOpen(page.screen())).toBe(true);
      expect(page.screen().shows(`Binding · ${location.binding}`)).toBe(true);
      expect(page.screen().shows('"title": "Ship the REPL"')).toBe(true);
      yield* page.key("Escape");
      yield* page.until("the binding drawer closing", (one) => !drawerOpen(one));
      expect(railMark(page.screen(), 1)).toBeDefined();
      expect(
        (yield* retainedModel(page)).entries
          .find((one) => one.scope.name === location.entry)
          ?.scope.scopes.map((one) => one.name),
      ).toContain(location.nested);
      expect(trail(page.screen())).toMatch(/(?:Entry|Round) 1\b/);
      yield* readTo(page, "Decision: approve");
      // Only closing the drawer changes the saved address.
      expect(yield* leaveWithLocation(page)).toBe(
        encodeLocation({ ...route(location.url), drawers: [] }),
      );
      expect(performed).toEqual({ reads: [], compiles: 0, asked: 0 });
      released(page.repl.terminal);
    });
    expect(yield* readTextFile(path)).toBe(before);
  });

  it("a saved step opens what it names at every size, and its Round's title leaves it", function* () {
    const projectCwd = yield* useTemporary("xmd-step-link-");
    yield* writeTextFile(join(projectCwd, "parts.md"), "hinge\nlatch\n");
    const host = yield* useMountedHost({ projectCwd });
    const saved = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE });
      yield* runSource(page, '<File path="parts.md" as="parts" />\n\nParts: {parts}\n');
      yield* entrySettles(page, 1, "ok");
      const entry = (yield* retainedModel(page)).entries[0];
      const read = entry && roundSteps(entry).find((one) => one.label === "File");
      if (read === undefined) {
        throw new Error("the Round recorded no file read");
      }
      const base = route(yield* leaveWithLocation(page));
      return encodeLocation({ ...base, tab: undefined, step: read.marker });
    });
    for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ host, size, location: saved });
        // The Round pane wraps this line at 120 columns.
        yield* page.until("the recorded read", (one) => one.shows("parts.md ·"));
        expect(page.screen().shows("Step ")).toBe(true);
        expect(page.screen().rows.at(-2)).not.toContain("File");
        const read = page.screen().rows;
        yield* pressNumber(page, 1);
        yield* sleep(100);
        expect(page.screen().rows).toEqual(read);
        expect(yield* leaveWithLocation(page)).toBe(saved);
      });
      yield* scoped(function* () {
        const page = yield* useReplPage({ host, size, location: saved });
        // The step reading keeps the whole pane; the Round's title returns to
        // its Source and Output.
        yield* page.press("Round 1", { onRow: "Round 1" });
        yield* page.until("the Round's Output", (one) => one.shows("Parts: hinge"));
        expect(page.screen().shows("parts.md ·")).toBe(false);
        expect(route(yield* leaveWithLocation(page)).step).toBeUndefined();
      });
    }
  });

  it("B3: an ancestor in the trail is a control, and it selects its own prefix", function* () {
    const page = yield* referencePage();
    yield* referenceAsking(page);
    // The running trail names the component at work below its Round.
    const before = trail(page.screen());
    expect(before).not.toContain("› Round");
    expect(before).toMatch(/Round 1\s+› \S/);
    yield* page.press("Round 1", { onRow: before });
    yield* page.until("the ancestor selecting its prefix", (one) =>
      /Round 1(?!\s+›)/.test(trail(one)),
    );
    expect(route(yield* leaveWithLocation(page)).scopes).toEqual(["entry-1"]);
  });

  it("UI2: below the minimum there is no exit to aim at, and Escape leaves", function* () {
    const page = yield* useReplPage({ size: { columns: 60, rows: 18 } });
    expect(page.screen().shows("60x18")).toBe(true);
    expect(page.screen().shows("larger")).toBe(true);
    expect(page.screen().shows("Escape")).toBe(true);
    expect(page.screen().shows("[")).toBe(false);
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.repl.outcome()).toBeUndefined();
    expect(page.repl.terminal.resets).toBe(0);
    yield* page.key("Escape");
    const result = yield* commandReturned(page);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.location).toContain("xmd://repl/");
    }
    released(page.repl.terminal);
  });

  it("UI2: a normal-sized refusal is left by its own visible control", function* () {
    const { page, path, before } = yield* missingEntryRefusal();
    expect(page.screen().shows("admitted")).toBe(true);
    expect(page.screen().shows("Session could not be opened")).toBe(true);
    expect(page.screen().shows("Quit")).toBe(true);
    expect(page.screen().shows("New round draft")).toBe(false);
    expect((yield* leaveRefusal(page)).ok).toBe(false);
    expect(yield* readTextFile(path)).toBe(before);
    released(page.repl.terminal);
  });

  it("UI2: focus starts on Retry, and Enter on Quit leaves", function* () {
    const { page, path, before } = yield* missingEntryRefusal();
    expect(page.screen().focuses("Retry")).toBe(true);
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Quit focused", (one) => one.focuses("Quit"));
    yield* page.key("Enter");
    expect((yield* commandReturned(page)).ok).toBe(false);
    expect(yield* readTextFile(path)).toBe(before);
    released(page.repl.terminal);
  });

  it("UI2: a refused opening shows safe details, and Retry opens it once the draft reads", function* () {
    const dataRoot = yield* useTemporary("xmd-refused-draft-");
    let draft = "";
    const location = yield* scoped(function* () {
      const first = yield* useReplPage({ dataRoot });
      const execution = yield* mountedExecution(first.repl);
      draft = `${executionPath(first.repl.root, execution)}.sidekick-draft`;
      return yield* leaveWithLocation(first);
    });
    yield* writeTextFile(draft, "SYNTHETIC_INVALID_DRAFT{");
    const page = yield* useReplPage({ dataRoot, location });
    const opening = page.screen();
    expect(opening.shows("Session could not be opened")).toBe(true);
    expect(opening.shows("The saved Sidekick draft is unreadable.")).toBe(true);
    expect(opening.shows("SYNTHETIC_INVALID_DRAFT")).toBe(false);
    expect(frameOpened(opening.rows)).toBe(false);
    expect(opening.focuses("Retry")).toBe(true);

    yield* page.press("Show details");
    const details = yield* page.until("the error details", (one) => one.shows("Error details"));
    const sections = details.rows.map((row) => row.trim());
    const decoded = decodeLocation(location);
    expect(
      decoded.ok && sections[sections.indexOf("Session") + 1] === decoded.value.execution,
    ).toBe(true);
    expect(sections[sections.indexOf("Reopen") + 1]).toContain("xmd repl 'xmd://repl/");
    expect(sections[sections.indexOf("Details") + 1]).toBe(
      "The saved Sidekick draft is unreadable.",
    );
    expect(details.shows("SYNTHETIC_INVALID_DRAFT")).toBe(false);
    yield* page.key("Escape");
    yield* page.until(
      "the error page again",
      (one) => one.shows("Session could not be opened") && one.focuses("Retry"),
    );
    expect(page.repl.outcome()).toBeUndefined();

    yield* writeTextFile(draft, '""');
    yield* page.key("Enter");
    yield* page.until("the workspace after Retry", (one) => frameOpened(one.rows));
    expect(yield* leaveWithLocation(page)).toContain("xmd://repl/");
    // Without a cold terminal the page owns its own screen, so the workspace
    // takes the terminal a second time; nothing is left reading or listening.
    const { terminal } = page.repl;
    expect([terminal.resets, terminal.readers, terminal.listeners]).toEqual([2, 0, 0]);
    expect(terminal.raw.at(-1)).toBe(false);
  });

  it("UI2: Error details keep Tab on Close, and a copy from them goes on closing and on time", function* () {
    const copied: string[] = [];
    yield* ReplClipboard.around(
      {
        *write([text]): Operation<Result<ReplClipboardWrite>> {
          copied.push(text);
          return Ok({ kind: "confirmed" });
        },
      },
      { at: "min" },
    );
    const dataRoot = yield* useTemporary("xmd-refused-details-");
    let draft = "";
    const location = yield* scoped(function* () {
      const first = yield* useReplPage({ dataRoot });
      draft = `${executionPath(first.repl.root, yield* mountedExecution(first.repl))}.sidekick-draft`;
      return yield* leaveWithLocation(first);
    });
    yield* writeTextFile(draft, "SYNTHETIC_INVALID_DRAFT{");
    const page = yield* useReplPage({ dataRoot, location });
    const reason = "The saved Sidekick draft is unreadable.";
    const copyFrom = function* () {
      yield* page.press("Show details");
      const details = yield* page.until("the error details", (one) => one.shows("Error details"));
      const from = details.locate(reason, { after: "Reopen" });
      yield* page.drag(from, { row: from.row, column: from.column + 8 });
      return yield* page.until("the copy receipt", (one) => one.shows("Copied 9 characters"));
    };

    yield* page.press("Show details");
    yield* page.until("the error details", (one) => one.shows("Error details"));
    yield* page.key("Tab");
    yield* page.until("Close focused", (one) => one.focuses("Close"));
    // A later frame of the same details leaves focus where Tab put it.
    yield* page.key("ArrowDown");
    yield* page.until("Close still focused after a redraw", (one) => one.focuses("Close"));
    yield* page.key("Enter");
    yield* page.until(
      "the error page after Close",
      (one) => !one.shows("Error details") && one.focuses("Retry"),
    );

    yield* copyFrom();
    expect(copied).toEqual(["The saved"]);
    yield* page.key("Escape");
    const closed = yield* page.until("the error page again", (one) => !one.shows("Error details"));
    expect(closed.shows("Copied ")).toBe(false);

    yield* copyFrom();
    expect(copied).toEqual(["The saved", "The saved"]);
    const expired = yield* page.until("the receipt to expire", (one) => !one.shows("Copied "));
    expect(expired.shows("Error details")).toBe(true);
    expect(page.repl.outcome()).toBeUndefined();
    yield* page.key("Escape");
    yield* page.until("the error page to leave from", (one) => one.shows("Quit"));
    yield* page.press("Quit");
  });

  it("UI2: a corrupt editor recovery file offers Retry, and Retry opens without initializing again", function* () {
    const dataRoot = yield* useTemporary("xmd-refused-recovery-");
    const initialized: string[] = [];
    const counted = Plugin({
      name: "counted-initialization",
      *install(): Operation<ReplPluginInstallation> {
        yield* sleep(0);
        return {
          repl: {
            *initialize({ workspace }) {
              if (workspace !== undefined) {
                initialized.push(workspace);
              }
              yield* sleep(0);
            },
          },
        };
      },
    });
    const plugins = [counted, editorPlugin];
    const location = yield* scoped(function* () {
      return yield* leaveWithLocation(yield* useReplPage({ dataRoot, plugins }));
    });
    const [workspace] = initialized;
    expect(initialized).toHaveLength(1);
    const recovery = recoveryPath(workspace);
    yield* writeTextFile(recovery, "SYNTHETIC_INVALID_RECOVERY{");
    initialized.length = 0;

    const page = yield* useReplPage({ dataRoot, location, plugins });
    const opening = page.screen();
    expect(opening.shows("Session could not be opened")).toBe(true);
    expect(opening.shows("× The saved unsaved-document recovery file is")).toBe(true);
    expect(opening.shows("unreadable.")).toBe(true);
    expect(opening.shows("SYNTHETIC_INVALID_RECOVERY")).toBe(false);
    expect(frameOpened(opening.rows)).toBe(false);
    expect(opening.focuses("Retry")).toBe(true);
    yield* page.press("Show details");
    const details = yield* page.until("the error details", (one) => one.shows("Error details"));
    const sections = details.rows.map((row) => row.trim());
    expect(sections[sections.indexOf("Details") + 1]).toBe(
      "The saved unsaved-document recovery file is unreadable.",
    );
    expect(details.shows("SYNTHETIC_INVALID_RECOVERY")).toBe(false);
    yield* page.key("Escape");
    yield* page.until(
      "the error page again",
      (one) => one.shows("Session could not be opened") && one.focuses("Retry"),
    );
    expect(initialized).toEqual([workspace]);

    yield* rm(recovery);
    yield* page.key("Enter");
    yield* page.until("the workspace after Retry", (one) => frameOpened(one.rows));
    expect(initialized).toEqual([workspace]);
    expect(yield* leaveWithLocation(page)).toBe(location);
  });
});

function longEntry(lines: number): string {
  return `${Array.from({ length: lines }, (_, at) => (at % 4 === 3 ? "" : `<Json value={{ ordinal: ${at}, note: "line ${at} of a long entry" }} as="n${at}" />`)).join("\n")}\n`;
}

function* interactionCost(
  page: ReplPage,
  send: () => Operation<void>,
  applied: (screen: ScreenReading) => boolean,
): Operation<number> {
  const terminal = page.repl.terminal;
  const before = terminal.sized;
  const fed = terminal.fed;
  const drawn = terminal.drawn;
  const index = page.screen().index;
  // The held write identifies the frame's reads before its result can be mistaken
  // for a later presentation; the completed screen must still show this input.
  terminal.holdNextPresent();
  yield* send();
  yield* awaited(
    "the interaction's presentation being held",
    () => terminal.holdPresent !== undefined,
  );
  expect(terminal.fed - fed).toBe(1);
  expect(terminal.drawn).toBe(drawn);
  expect(terminal.sized - before).toBe(4);
  terminal.holdPresent?.release();
  terminal.holdPresent = undefined;
  yield* page.until(
    "the interaction's completed presentation",
    (one) => one.index > index && applied(one),
  );
  return terminal.sized - before;
}

describe("REPL original interaction costs and visible exit routes", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const lines of [12, 222]) {
    it(`RS3: typing and traversing beside a ${lines}-line entry read the size a fixed number of times`, function* () {
      const page = yield* referencePage();
      yield* pasteDraft(page, longEntry(lines));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* entrySettles(page, 1, "ok");
      yield* chooseInlineRound(page, 1);
      yield* intoDraft(page);
      // Opening New Round can still publish its focus restoration. Begin
      // sampling once the editor has applied an actual edit.
      yield* page.type("q");
      yield* page.until("the first edit applied", (one) => draftShows(one, "q"));
      const typed = [
        yield* interactionCost(
          page,
          () => page.type("r"),
          (one) => draftShows(one, "qr"),
        ),
        yield* interactionCost(
          page,
          () => page.type("s"),
          (one) => draftShows(one, "qrs"),
        ),
      ];
      const erased = yield* interactionCost(
        page,
        () => page.key("Backspace"),
        (one) => !draftShows(one, "qrs") && draftShows(one, "qr"),
      );
      const forward = yield* interactionCost(
        page,
        () => page.key("Tab"),
        (one) => one.focuses("Discard"),
      );
      const backward = yield* interactionCost(
        page,
        () => page.key("Backtab"),
        (one) => one.focuses("New round draft"),
      );
      expect([lines, typed]).toEqual([lines, [4, 4]]);
      expect([lines, erased]).toEqual([lines, 4]);
      expect([lines, forward]).toEqual([lines, 4]);
      expect([lines, backward]).toEqual([lines, 4]);
      yield* leaveWithLocation(page);
    });
  }

  it("RS1: Tab moves the cue and the focus, and presents once", function* () {
    const release = withResolvers<void>();
    const tearingDown = withResolvers<void>();
    yield* ensure(() => release.resolve());
    yield* Execution.around({
      *document([request], next) {
        yield* ensure(function* () {
          tearingDown.resolve();
          yield* release.operation;
        });
        return yield* next(request);
      },
    });
    const page = yield* referencePage();
    yield* pasteDraft(page, FIRST_COLD);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    yield* tearingDown.operation;
    expect(page.screen().found("Stop", ROUND_RUNNING)).toBe(1);
    expect(page.screen().shows("New round draft")).toBe(false);
    // A retained outcome precedes teardown; Stop still occupies its traversal slot.
    release.resolve();
    yield* page.until("the joined entry", (one) => one.readyFor(2));
    yield* intoDraft(page);
    expect(page.screen().focuses("New round draft")).toBe(true);
    yield* page.type("q");
    yield* page.until("the editor applying the probe", (one) => draftShows(one, "q"));
    yield* page.key("Backspace");
    yield* page.until("the editor clearing the probe", (one) =>
      draftShows(one, "Executable Markdown"),
    );
    const before = page.repl.terminal.presented.length;
    const index = page.screen().index;
    yield* page.key("Tab");
    yield* page.until(
      "focus leaving Draft input",
      (one) => one.index > index && one.focuses("Discard"),
    );
    expect(page.repl.terminal.presented.length - before).toBe(1);
    const back = page.repl.terminal.presented.length;
    yield* page.key("Backtab");
    yield* page.until("focus returning to Draft input", (one) => one.focuses("New round draft"));
    expect(page.repl.terminal.presented.length - back).toBe(1);
    yield* page.type("returned draft");
    yield* page.until(
      "the returned field receiving input",
      (one) => one.found("returned draft", DRAFT_VALUE) === 1,
    );
    expect(route(yield* leaveWithLocation(page)).draft).toBe("returned draft");
  });

  it("UI2: Enter on Exit REPL ends the command without touching the history", function* () {
    const page = yield* referencePage();
    yield* intoDraft(page);
    const path = yield* executionJournal(page);
    const before = yield* readTextFile(path);
    yield* focusRegion(page, "4");
    yield* intoDraft(page, ["Backtab"]);
    yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
    yield* page.key("Enter");
    yield* page.until("Exit REPL focused", (one) => one.focuses("Exit REPL"));
    yield* page.key("Enter");
    const outcome = yield* commandReturned(page);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.refusal).toBeUndefined();
      expect(outcome.value.location).toContain("xmd://repl/");
    }
    expect(yield* readTextFile(path)).toBe(before);
    released(page.repl.terminal);
  });

  it("UI2: a pointer on Exit REPL is the same act as Enter on it", function* () {
    const page = yield* referencePage();
    yield* page.leave();
    const outcome = yield* commandReturned(page);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.refusal).toBeUndefined();
      expect(outcome.value.location).toContain("xmd://repl/");
    }
    released(page.repl.terminal);
  });
});

function preparationGate(startup = false) {
  const entered = withResolvers<void>();
  const gate = withResolvers<void>();
  let used = false;
  let holding = false;
  function* wait(): Operation<void> {
    used = true;
    holding = true;
    entered.resolve();
    try {
      yield* gate.operation;
    } finally {
      holding = false;
    }
  }
  return {
    reached: entered.operation,
    release: () => gate.resolve(),
    get holding() {
      return holding;
    },
    *install(): Operation<void> {
      yield* ensure(() => gate.resolve());
      if (startup) {
        yield* Execution.around({
          *document([request], next) {
            if (!used) {
              yield* wait();
            }
            return yield* next(request);
          },
        });
      } else {
        yield* API.Fs.around({
          *readTextFile([path], next) {
            if (!used && path.endsWith("Checklist.md")) {
              yield* wait();
            }
            return yield* next(path);
          },
        });
      }
    },
  };
}

function* authoredWork(): Operation<{ invoked: number }> {
  const counter = { invoked: 0 };
  let wrapped = false;
  yield* API.Env.around({
    *compile([source, options], next) {
      const block = yield* next(source, options);
      if (wrapped) {
        return block;
      }
      wrapped = true;
      return (env: Record<string, unknown>) => {
        counter.invoked += 1;
        return block(env);
      };
    },
  });
  return counter;
}

/** The row above the Round's actions that says what the Round at work is doing. */
function roundStatusOf(one: ScreenReading): string {
  return one.rows.find((row) => /[●?‖] Round \d+  /.test(row)) ?? "";
}

function* pausedAt(page: ReplPage, phase: string): Operation<void> {
  yield* page.until(`the submission ${phase}`, (one) => roundStatusOf(one).includes(phase));
}

function* requestPause(page: ReplPage): Operation<void> {
  yield* page.press("Pause", ROUND_RUNNING);
  yield* pausedAt(page, "Pausing…");
  expect(page.screen().shows("Resume")).toBe(false);
}

function* resumeOnce(
  page: ReplPage,
  authored: { invoked: number },
  performed: { asked: number },
): Operation<void> {
  yield* pausedAt(page, "Paused");
  expect(page.screen().shows("Resume")).toBe(true);
  expect(authored.invoked).toBe(0);
  expect(performed.asked).toBe(0);
  yield* page.press("Resume", ROUND_RUNNING);
  yield* page.until("the first authored question", (one) => one.shows("Answer"));
  expect(authored.invoked).toBe(1);
  expect(performed.asked).toBe(1);
  expect((yield* retainedModel(page)).entries.map((entry) => entry.key)).toEqual(["entry-1"]);
}

describe("REPL original pause-before-admission boundaries", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
    it(`PPA2/PPA5: Pause is offered, requested and applied to the exact entry at ${size.columns}x${size.rows}`, function* () {
      const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
      const performed = yield* performedWork();
      const authored = yield* authoredWork();
      const gate = preparationGate();
      yield* gate.install();
      const page = yield* useReplPage({ host, includes: [REFERENCE_DIRECTORY], size });
      const source = yield* referenceSource();
      yield* pasteDraft(page, source);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* gate.reached;
      yield* pausedAt(page, "preparing");
      expect(page.screen().rows).toHaveLength(size.rows);
      expect(page.screen().shows("Resume")).toBe(false);
      expect(yield* journalRecords(page)).toEqual([]);
      if (size.columns === WIDE.columns) {
        yield* focusRegion(page, "2");
        yield* page.key("ArrowRight");
        yield* page.until("Pause focused", (one) => one.focuses("Pause"));
        yield* page.key("Enter");
      } else {
        yield* page.press("Pause", ROUND_RUNNING);
      }
      yield* pausedAt(page, "Pausing…");
      expect(gate.holding).toBe(true);
      expect(yield* journalRecords(page)).toEqual([]);
      gate.release();
      yield* resumeOnce(page, authored, performed);
      expect((yield* retainedModel(page)).entries[0]?.source).toBe(source);
      yield* leaveWithLocation(page);
      released(page.repl.terminal);
    });
  }

  it("PPA1: one burst submits and requests the pause, with no frame in between", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const gate = preparationGate();
    yield* gate.install();
    const page = yield* useReplPage({ host, size: WIDE });
    yield* pasteDraft(page, yield* referenceSource());
    yield* page.type("\t\t\r\x1b[C\r");
    yield* gate.reached;
    yield* pausedAt(page, "Pausing…");
    expect(page.repl.outcome()).toBeUndefined();
    expect(page.screen().shows("Resume")).toBe(false);
    gate.release();
    yield* pausedAt(page, "Paused");
    expect(page.screen().shows("Resume")).toBe(true);
    expect((yield* retainedModel(page)).entries.map((entry) => entry.key)).toEqual(["entry-1"]);
    yield* leaveWithLocation(page);
  });

  it("PPA3(a): a refused preflight discards its pause request, and the next entry plays", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const performed = yield* performedWork();
    const gate = preparationGate();
    yield* gate.install();
    const page = yield* useReplPage({ host, includes: [REFERENCE_DIRECTORY], size: WIDE });
    const source = '<Checklist title="held" steps={1} />\n\n<Nowhere />';
    yield* pasteDraft(page, source);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* gate.reached;
    yield* pausedAt(page, "preparing");
    yield* requestPause(page);
    gate.release();
    yield* page.until(
      "the preflight refusal clearing preparation",
      (one) => one.shows("Nowhere") && roundStatusOf(one) === "",
    );
    expect(yield* journalRecords(page)).toEqual([]);
    expect(page.screen().shows("Resume")).toBe(false);
    yield* intoDraft(page);
    for (const _ of source) {
      yield* page.key("Backspace");
    }
    const valid = yield* referenceSource();
    yield* pasteDraft(page, valid);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the successor playing", (one) => one.shows("Answer"));
    expect(performed.asked).toBe(1);
    expect(page.screen().shows("Resume")).toBe(false);
    expect((yield* retainedModel(page)).entries.map((entry) => entry.source)).toEqual([valid]);
    yield* leaveWithLocation(page);
  });

  it("PPA3(b): an entry armed with no hold is disarmed by its own failure", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const performed = yield* performedWork();
    const authored = yield* authoredWork();
    const gate = preparationGate();
    yield* gate.install();
    let atSeam: number | undefined;
    let refused = false;
    yield* Execution.around({
      *document([request], next) {
        yield* RootMetadata.around({
          metadata(args, delegate) {
            if (refused) {
              return delegate(...args);
            }
            refused = true;
            atSeam = authored.invoked;
            throw new Error("runtime metadata refusal after root import");
          },
        });
        return yield* next(request);
      },
    });
    const page = yield* useReplPage({ host, includes: [REFERENCE_DIRECTORY], size: WIDE });
    const source = yield* referenceSource();
    yield* pasteDraft(page, source);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* gate.reached;
    yield* pausedAt(page, "preparing");
    yield* requestPause(page);
    gate.release();
    yield* entrySettles(page, 1, "err");
    yield* page.until("no failed mode remaining", (one) => roundStatusOf(one) === "");
    expect(atSeam).toBe(0);
    expect(performed.asked).toBe(0);
    expect(page.screen().shows("Resume")).toBe(false);
    yield* pasteDraft(page, source);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the next entry playing", (one) => one.shows("Answer"));
    expect(performed.asked).toBe(1);
    expect(authored.invoked).toBe(1);
    expect((yield* retainedModel(page)).entries.map((entry) => entry.key)).toEqual([
      "entry-1",
      "entry-2",
    ]);
    yield* leaveWithLocation(page);
  });

  it("PPA3(c): Pause during startup waits for the entry it names", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const performed = yield* performedWork();
    const authored = yield* authoredWork();
    const gate = preparationGate(true);
    yield* gate.install();
    const page = yield* useReplPage({ host, includes: [REFERENCE_DIRECTORY], size: WIDE });
    yield* pasteDraft(page, yield* referenceSource());
    yield* page.press("Submit", { onRow: "Discard" });
    yield* gate.reached;
    expect(yield* journalRecords(page)).toEqual([]);
    yield* pausedAt(page, "preparing");
    yield* requestPause(page);
    expect(yield* journalRecords(page)).toEqual([]);
    expect(authored.invoked).toBe(0);
    gate.release();
    yield* resumeOnce(page, authored, performed);
    yield* leaveWithLocation(page);
  });

  it("PPA4: the keyboard still works while a preflight is held, and closing discards the request", function* () {
    const dataRoot = yield* useTemporary("xmd-preflight-cold-");
    const source = '<Checklist title="held" steps={1} />';
    const location = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
      const performed = yield* performedWork();
      const gate = preparationGate();
      yield* gate.install();
      const page = yield* useReplPage({ host, includes: [REFERENCE_DIRECTORY], size: WIDE });
      yield* pasteDraft(page, source);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* gate.reached;
      yield* pausedAt(page, "preparing");
      yield* requestPause(page);
      yield* draftText(page, " and more");
      expect(gate.holding).toBe(true);
      const location = yield* leaveWithLocation(page);
      expect(gate.holding).toBe(false);
      expect(yield* journalRecords(page)).toEqual([]);
      expect(performed.asked).toBe(0);
      expect(route(location).draft).toBe(source + " and more");
      released(page.repl.terminal);
      return location;
    });
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const performed = yield* performedWork();
    const cold = yield* useReplPage({
      host,
      location,
      includes: [REFERENCE_DIRECTORY],
      size: WIDE,
    });
    for (const label of ["Pause", "Resume", "preparing", "Pausing…"]) {
      expect(cold.screen().shows(label)).toBe(false);
    }
    expect(cold.screen().shows(source + " and more")).toBe(true);
    expect(performed.asked).toBe(0);
    expect(performed.compiles).toBe(0);
    expect(yield* journalRecords(cold)).toEqual([]);
    expect(yield* leaveWithLocation(cold)).toBe(location);
  });
});

const JOURNEY_ONE = [
  "```js eval",
  'const token = "alpha";',
  "```",
  "",
  '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Ready?</Elicit>',
  "",
  "One: {token}/{answer.decision}",
  "",
].join("\n");

const JOURNEY_TWO = [
  "```js eval",
  "const seen = `${token}-two`;",
  "```",
  "",
  "Two: {seen}",
  "",
  "```js eval",
  "const lost = nothingDeclaredAnywhere;",
  "```",
  "",
].join("\n");

const JOURNEY_THREE = [
  "```js eval",
  "const after = `${token}-three`;",
  "```",
  "",
  "Three: {after}",
  "",
].join("\n");

const STOPPED_ENTRY = [
  "```js eval",
  'const token = "held";',
  'output("printed before the question");',
  "```",
  "",
  '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Go?</Elicit>',
  "",
  "One: {answer.decision}",
  "",
].join("\n");

const SIBLING_FAILS = [
  "<All>",
  "<Spawn>",
  '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Ready?</Elicit>',
  "</Spawn>",
  "<Spawn>",
  "```js eval",
  'yield* fetch("https://held.invalid/sibling");',
  "```",
  "</Spawn>",
  "</All>",
  "",
].join("\n");

const SHORT_QUESTION = [
  '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Go?</Elicit>',
  "",
  "Decision: {answer.decision}",
  "",
].join("\n");

const LONG_QUESTION = [
  '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>' +
    "Would you like to approve the plan that was drafted for this execution, " +
    "including every file it proposes to write and every command it proposes to run?" +
    "</Elicit>",
  "",
  "Decision: {answer.decision}",
  "",
].join("\n");

function* runSource(page: ReplPage, source: string): Operation<void> {
  yield* pasteDraft(page, source);
  yield* tab(page);
  yield* tab(page);
  yield* page.key("Enter");
}

function* answerGo(page: ReplPage): Operation<void> {
  yield* page.press("Answer");
  yield* page.until("the go question", (one) => formOpen(one));
  yield* chooseOption(page, "go");
  yield* submitForm(page);
  yield* entrySettles(page, 1, "ok");
}

describe("REPL Round editor within one input burst", () => {
  beforeEach(journalBeforeEach(OWNER));
  const size = { columns: 120, rows: 30 };
  const source = '<Let as="history6" value={6} />';
  const paste = `\x1b[200~${source}\x1b[201~`;

  function* onNewRound(page: ReplPage): Operation<void> {
    yield* page.key("Ctrl+G");
    yield* page.until("the focus hints", (one) => one.shows("move focus"));
    yield* page.type("2");
    yield* page.until(
      "+ New Round focused with the hints dismissed",
      (one) => one.focuses("+ New Round") && !one.shows("move focus"),
    );
  }

  function holding(reading: ScreenReading, text: string): boolean {
    return draftOpen(reading) && draftShows(reading, text) && !reading.shows("Executable Markdown");
  }

  it("opens the editor and takes the paste that arrived with its Enter", function* () {
    const page = yield* useReplPage({ size });
    yield* onNewRound(page);
    yield* page.type(`\r${paste}`);
    const opened = yield* page.until("the Round editor open", draftOpen);
    expect(holding(opened, "value={6}")).toBe(true);
  });

  it("opens the editor and takes the keys typed with its Enter", function* () {
    const page = yield* useReplPage({ size });
    yield* onNewRound(page);
    yield* page.type("\rabc");
    const opened = yield* page.until("the Round editor open", draftOpen);
    expect(holding(opened, "abc")).toBe(true);
  });

  it("offers Submit before the next keys in a paste and Tab burst", function* () {
    const page = yield* useReplPage({ size });
    yield* onNewRound(page);
    yield* page.key("Enter");
    yield* page.until("the Round editor focused", (one) => one.focuses("New round draft"));
    yield* page.type(`${paste}\t\t\r`);
    yield* entrySettles(page, 1, "ok");
    expect(draftOpen(page.screen())).toBe(false);
  });

  it("removes Submit before the next keys when the draft becomes empty", function* () {
    const page = yield* useReplPage({ size });
    yield* onNewRound(page);
    yield* page.key("Enter");
    yield* page.until("the Round editor focused", (one) => one.focuses("New round draft"));
    yield* page.type("ZQ");
    yield* page.until("Submit offered", (one) => draftShows(one, "ZQ"));
    yield* page.key("Backspace");
    yield* page.until(
      "the nonempty edit keeps editor focus",
      (one) => draftShows(one, "Z") && !draftShows(one, "ZQ") && one.focuses("New round draft"),
    );
    yield* page.type("\x7f\t\t\r");
    const after = yield* page.until("the emptied draft", (one) => !draftShows(one, "Z"));
    expect(draftOpen(after)).toBe(true);
    expect(draftShows(after, "Z")).toBe(false);
    expect(after.focuses("Submit")).toBe(false);
    expect(openTab(after.rows, "Bindings")).toBe(true);
  });

  it("closes the editor, reopens it and takes the paste, all in one burst", function* () {
    const page = yield* useReplPage({ size });
    yield* onNewRound(page);
    yield* page.key("Enter");
    yield* page.until("the Round editor focused", (one) => one.focuses("New round draft"));
    yield* page.key("Tab");
    yield* page.until("Discard focused", (one) => one.focuses("Discard"));
    yield* page.type(`\r\r${paste}`);
    const after = yield* page.until("the burst drawn", (one) => !one.focuses("Discard"));
    expect(holding(after, "value={6}")).toBe(true);
  });
});

describe("REPL question fields within one input burst", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("gives a password typed right behind Enter to the password's field", function* () {
    const page = yield* useReplPage({ host: yield* useMountedHost(), size: WIDE });
    yield* pasteDraft(
      page,
      '<Elicit as="release">\nWhich release ships?\n\n<Form.Input name="version" label="Version" />\n' +
        '<Form.Secret name="token" label="Release token" />\n</Elicit>',
    );
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the question waiting", (one) => one.shows("Answer"));
    yield* page.press("Answer");
    yield* page.until("the first field", (one) => one.shows("Round 1 asks"));

    yield* page.type("2.4.0\rdummy-7319");
    const typed = yield* page.until("the burst drawn", (one) => one.shows("2.4.0"));
    expect(typed.shows("▎ •••••••••• ")).toBe(true);
    expect(typed.shows("dummy")).toBe(false);
  });
});

describe("REPL original live output and entry lifecycle", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: text the Journal has not settled is drawn while the run is held", function* () {
    const host = yield* useMountedHost();
    const release = withResolvers<void>();
    yield* ensure(() => release.resolve());
    let held = false;
    yield* Elicitation.around({
      *elicit([request], next) {
        held = true;
        yield* release.operation;
        return yield* next(request);
      },
    });
    const page = yield* useReplPage({ host });
    const printed = "live-output-marker";
    const source = `${printed}\n\n<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="yes" value="yes" /></Form.Select1>Decide?</Elicit>\n`;
    yield* runSource(page, source);
    yield* awaited("the unpublished question held", () => held);
    yield* page.until("the unrecorded output", (one) => one.shows(printed));
    expect(page.screen().shows("Answer")).toBe(false);
    expect(page.screen().shows(printed)).toBe(true);
    release.resolve();
    yield* page.until("the question registering", (one) => one.shows("Answer"));
    expect((yield* journalRecords(page)).length).toBeGreaterThan(0);
  });

  it("EJ1: a draft survives a refusal, inherits, fails, and is followed", function* () {
    const page = yield* referencePage();
    yield* runSource(page, JOURNEY_ONE);
    yield* page.until("entry one's question", (one) => one.shows("Answer"));
    yield* pasteDraft(page, JOURNEY_TWO);
    const held = yield* journalRecords(page);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the retained successor refused", (one) => one.shows("has not finished"));
    expect(yield* journalRecords(page)).toEqual(held);
    yield* answerGo(page);
    yield* selectedWork(page);
    expect(page.screen().shows("One: alpha/go")).toBe(true);
    yield* intoDraft(page);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 2, "err");
    const failed = yield* retainedModel(page);
    expect(failed.entries[1]?.source).toBe(JOURNEY_TWO);
    expect(failed.entries[1]?.bindings.find((one) => one.name === "seen")?.value).toBe("alpha-two");
    expect(failed.entries[0]?.bindings.find((one) => one.name === "token")?.value).toBe("alpha");
    yield* runSource(page, JOURNEY_THREE);
    yield* entrySettles(page, 3, "ok");
    for (const [index, status] of ["ok", "err", "ok"].entries()) {
      expect(railMark(page.screen(), index + 1)).toBe(RAIL[status]);
    }
    yield* chooseInlineRound(page, 3);
    expect(page.screen().shows("Three: alpha-three")).toBe(true);
    const settled = yield* retainedModel(page);
    expect(settled.entries.map((one) => one.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
    expect(settled.entries.map((one) => one.terminal?.status)).toEqual(["ok", "err", "ok"]);
    yield* chooseInlineRound(page, 1);
    yield* page.until("the first entry restored", (one) => /(?:Entry|Round) 1\b/.test(trail(one)));
    // Its Output stands below its Source, with nothing to press.
    yield* page.until("the first Round’s Output", (one) => one.shows("One: alpha/go"));
    expect(page.screen().shows("Three: alpha-three")).toBe(false);
    yield* leaveWithLocation(page);
    released(page.repl.terminal);
  });

  it("EL2: Draft Stop admits no successor until the stopped entry's cleanup joins", function* () {
    const host = yield* useMountedHost();
    const release = withResolvers<void>();
    let entering = false;
    yield* Execution.around({
      *document([request], next) {
        yield* ensure(function* () {
          entering = true;
          yield* release.operation;
        });
        return yield* next(request);
      },
    });
    const page = yield* useReplPage({ host });
    yield* ensure(() => release.resolve());
    yield* runSource(page, STOPPED_ENTRY);
    yield* page.until("the stopped entry's question", (one) => one.shows("Answer"));
    yield* page.press("Stop", ROUND_RUNNING);
    yield* awaited("the entry's own held teardown", () => entering);
    yield* runSource(page, FIRST_COLD);
    yield* tab(page);
    expect((yield* retainedModel(page)).entries.map((one) => one.key)).toEqual(["entry-1"]);
    release.resolve();
    yield* page.until("joined and ready", (one) => one.readyFor(2));
    yield* intoDraft(page);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 2, "ok");
    const model = yield* retainedModel(page);
    expect(model.entries.map((one) => one.terminal?.status)).toEqual(["cancelled", "ok"]);
    expect(
      model.entries[0]?.transcript.some(
        (one) => one.kind === "output" && one.text.includes("printed before the question"),
      ),
    ).toBe(true);
    expect(model.entries[1]?.source).toBe(FIRST_COLD);
    yield* leaveWithLocation(page);
    released(page.repl.terminal);
  });

  it("UI3: a question that disappears takes its drawer, and answers nothing", function* () {
    const host = yield* useMountedHost();
    const release = withResolvers<void>();
    yield* ensure(() => release.resolve());
    yield* API.Fetch.around({
      *fetch(): Operation<never> {
        yield* release.operation;
        throw new Error("the sibling could not finish");
      },
    });
    const page = yield* useReplPage({ host });
    yield* runSource(page, SIBLING_FAILS);
    yield* page.until("the sibling's question", (one) => one.shows("Answer"));
    yield* page.press("Answer");
    yield* page.until("the live drawer", (one) => formOpen(one));
    release.resolve();
    yield* page.until("the question withdrawing", (one) => !drawerOpen(one));
    yield* entrySettles(page, 1, "err");
    expect((yield* journalRecords(page)).filter((one) => one.includes('"type":"elicit"'))).toEqual(
      [],
    );
    yield* runSource(page, FIRST_COLD);
    yield* entrySettles(page, 2, "ok");
  });
});

function* sessions(page: ReplPage): Operation<void> {
  if (page.screen().size.columns === 72) {
    yield* page.press("Sessions");
    yield* page.until(
      "the Transcript outlet",
      (one) => one.shows("Sessions") && one.shows("Transcript"),
    );
  } else {
    expect(page.screen().shows("Transcript")).toBe(true);
  }
}

function directions(one: ScreenReading): string {
  return one.rows.find((row) => row.includes("Tab regions Alt↑↓"))?.trim() ?? "";
}

describe("REPL original first-use paths and question ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [WIDE, NARROW]) {
    it(
      size.columns === 72
        ? "C1: submit, answer, dismiss, reopen, settle, Sessions, History, live and exit at 72x20"
        : "UI8: the whole first-use path, using only what the screen says",
      function* () {
        const dataRoot = yield* useTemporary("xmd-first-use-");
        const saved = yield* scoped(function* () {
          const page = yield* useReplPage({ dataRoot, size });
          yield* intoDraft(page);
          expect(page.screen().admitting).toBe(true);
          expect(newestNumber(page.screen())).toBeUndefined();
          yield* runSource(page, SHORT_QUESTION);
          yield* page.until("the waiting announcement", (one) => one.shows("Answer"));
          if (size.columns === 72) {
            expect(roundStatusOf(page.screen())).toContain("Waiting for you");
          }
          yield* sessions(page);
          expect(formOpen(page.screen())).toBe(false);
          yield* page.press("Answer");
          yield* page.until("the question field owning input", (one) => formOpen(one));
          yield* page.key("Escape");
          yield* page.until("the question dismissed", (one) => !drawerOpen(one));
          expect(page.screen().shows("Answer")).toBe(true);
          yield* page.key("Enter");
          yield* page.until("Enter reopening the unanswered question", (one) => formOpen(one));
          yield* page.key("Enter");
          yield* page.until("the go answer chosen", (one) => one.shows("◉ go"));
          yield* submitForm(page);
          yield* entrySettles(page, 1, "ok");
          expect(drawerOpen(page.screen())).toBe(false);
          expect(railMark(page.screen(), 1)).toBe(RAIL.ok);
          yield* sessions(page);
          if (size.columns === 72) {
            yield* page.press("Rounds");
            yield* page.until("the Round outlet", (one) => one.rows[2].includes("Round 1"));
          }
          yield* chooseInlineRound(page, 1);
          yield* draftText(page, "entry two");
          const admission = (yield* mountedReading(page.repl)).model.entries[0]?.checkpoints[0];
          expect(admission?.kind).toBe("entry");
          const base = route(yield* leaveWithLocation(page));
          released(page.repl.terminal);
          return encodeLocation({ ...base, at: admission?.marker, inspect: true });
        });
        // The saved location of Round 1's admission is the frozen reading.
        const frozen = yield* useReplPage({ dataRoot, size, location: saved });
        yield* frozen.until("the frozen Draft guidance", (one) => one.shows("Send unavailable"));
        expect(newestNumber(frozen.screen())).toBeDefined();
        expect(frozen.screen().shows("Reading history")).toBe(true);
        expect(frozen.screen().shows("entry two")).toBe(true);
        expect(frozen.screen().shows("Enter submits")).toBe(false);
        yield* pressLive(frozen);
        yield* frozen.until("the live head", (one) => !readsHistoryPosition(one));
        yield* intoDraft(frozen);
        yield* frozen.press("Submit", { onRow: "Discard" });
        yield* entrySettles(frozen, 2, "ok");
        expect((yield* retainedModel(frozen)).entries[1]?.source).toBe("entry two");
        expect(yield* leaveWithLocation(frozen)).toContain("xmd://repl/");
        released(frozen.repl.terminal);
      },
    );
  }

  it("UI1: the longest question still has a placed, targetable control at 72x20", function* () {
    const page = yield* useReplPage({ size: NARROW });
    yield* runSource(page, LONG_QUESTION);
    yield* page.until("the long question announcing", (one) => one.shows("Answer"));
    yield* sessions(page);
    const answer = page.screen().locate("Answer");
    expect(answer).toMatchObject({ row: NARROW.rows - 1, column: NARROW.columns - 8 });
    yield* page.press("Answer");
    yield* page.until("the long question's form", (one) => drawerOpen(one) && one.shows("○ go"));
    yield* closeDrawer(page);
    expect(trail(page.screen())).toMatch(/(?:Entry|Round) 1\b/);
    expect(railMark(page.screen(), 1)).toBe(RAIL.unfinished);
    yield* page.press("Answer");
    yield* page.until(
      "the long question still pending",
      (one) => drawerOpen(one) && one.shows("○ go"),
    );
  });

  it("UI4: a live question's drawer is refused wherever it cannot belong", function* () {
    const dataRoot = yield* useTemporary("xmd-frozen-question-");
    const saved = yield* scoped(function* () {
      const page = yield* referencePageFor(dataRoot);
      yield* runSource(page, SHORT_QUESTION);
      yield* page.until("the live question", (one) => one.shows("Answer"));
      const admission = (yield* mountedReading(page.repl)).model.entries[0]?.checkpoints[0];
      expect(admission?.kind).toBe("entry");
      const path = yield* executionJournal(page);
      const base = route(yield* leaveWithLocation(page));
      return {
        path,
        location: encodeLocation({ ...base, at: admission?.marker, inspect: true }),
      };
    });
    const before = yield* readTextFile(saved.path);
    const performed = yield* performedWork();
    const page = yield* useReplPage({
      dataRoot,
      includes: [REFERENCE_DIRECTORY],
      size: WIDE,
      location: saved.location,
    });
    yield* page.until(
      "the frozen question absent",
      (one) => readsHistoryPosition(one) && !one.shows("Answer"),
    );
    expect(formOpen(page.screen())).toBe(false);
    expect(performed.asked).toBe(0);
    yield* pressLive(page);
    yield* page.until(
      "the live question returning",
      (one) => one.shows("Answer") && !readsHistoryPosition(one),
    );
    expect(performed.asked).toBe(1);
    expect(yield* readTextFile(saved.path)).toBe(before);
    expect(formOpen(page.screen())).toBe(false);
  });

  it("UI6: the draft stays intact and is not editable through a drawer", function* () {
    for (const size of [WIDE, NARROW]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size });
        yield* runSource(page, SHORT_QUESTION);
        yield* page.until("the question waiting", (one) => one.shows("Answer"));
        yield* draftText(page, "next entry");
        yield* page.press("Answer");
        yield* page.until("the question field owning input", (one) => formOpen(one));
        yield* page.type("go");
        yield* page.key("Enter");
        yield* page.until("the form taking the keystrokes", (one) => one.shows("◉ go"));
        yield* closeDrawer(page);
        yield* intoDraft(page);
        expect(page.screen().found("next entry", DRAFT_VALUE)).toBe(1);
        expect(route(yield* leaveWithLocation(page)).draft).toBe("next entry");
      });
    }
  });

  it("UI7: leaving strips the drawers only this process could mount", function* () {
    const dataRoot = yield* useTemporary("xmd-live-drawer-exit-");
    const kept = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot });
      yield* runSource(page, SHORT_QUESTION);
      yield* page.until("the pending question", (one) => one.shows("Answer"));
      yield* page.press("Answer");
      yield* page.until("the live drawer", (one) => formOpen(one));
      const path = yield* executionJournal(page);
      const bytes = yield* readTextFile(path);
      yield* page.leave();
      const outcome = yield* commandReturned(page);
      if (!outcome.ok) {
        throw outcome.error;
      }
      const location = outcome.value.location;
      expect(location).not.toContain("+elicit");
      expect(location).not.toContain("+permission");
      expect(location).toContain("/entry-1");
      expect(yield* readTextFile(path)).toBe(bytes);
      expect((yield* retainedModel(page)).entries[0]?.terminal).toBeUndefined();
      expect(
        (yield* journalRecords(page)).filter((one) => one.includes('"type":"elicit"')),
      ).toEqual([]);
      return { location, path, bytes };
    });
    const cold = yield* useReplPage({ dataRoot, location: kept.location });
    expect(trail(cold.screen())).toMatch(/(?:Entry|Round) 1\b/);
    yield* leaveWithLocation(cold);
  });
});

describe("REPL original completed-screen lifecycle", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("reads typing, diffs and every profile off completed presentations", function* () {
    const page = yield* referencePage();
    yield* intoDraft(page);
    const terminal = page.repl.terminal;
    const top = page.screen().rows[0];
    // Chrome this typing leaves alone, so a diff never writes it again.
    const unchanged = "Show token usage";
    expect(page.screen().shows(unchanged)).toBe(true);
    expect(page.screen().found("abc", DRAFT_VALUE)).toBe(0);
    const before = terminal.drawn;
    terminal.holdNextPresent();
    let typingCompleted = false;
    const typing = yield* spawn(function* () {
      yield* page.type("abc");
      yield* page.until(
        "the completed Draft holding abc",
        (one) => one.found("abc", DRAFT_VALUE) === 1,
      );
      typingCompleted = true;
    });
    yield* awaited("the typing write being held", () => terminal.holdPresent !== undefined);
    expect(typingCompleted).toBe(false);
    expect(terminal.drawn).toBe(before);
    expect(page.screen().found("abc", DRAFT_VALUE)).toBe(0);
    terminal.holdPresent?.release();
    yield* typing;
    expect(page.screen().found("abc", DRAFT_VALUE)).toBe(1);
    expect(terminal.drawn).toBeGreaterThan(before);
    expect(
      terminal.presented.some((bytes) => new TextDecoder().decode(bytes).includes(unchanged)),
    ).toBe(true);
    expect(new TextDecoder().decode(terminal.presented.at(-1) ?? new Uint8Array())).not.toContain(
      unchanged,
    );
    expect(page.screen().rows[0]).toBe(top);
    for (const size of [{ columns: 120, rows: 30 }, NARROW, WIDE]) {
      const one = yield* page.resize(size);
      expect(one.rows).toHaveLength(size.rows);
      expect(one.rows.filter((row) => row.length > size.columns)).toEqual([]);
      expect(one.found("abc", DRAFT_VALUE)).toBe(1);
    }
    expect(page.repl.outcome()).toBeUndefined();
  });

  it("puts a held write on the screen only once it completes, and a cancelled one never", function* () {
    const page = yield* scoped(function* () {
      const page = yield* referencePage();
      const terminal = page.repl.terminal;
      yield* draftText(page, "abc");
      const before = page.screen().index;
      terminal.holdNextPresent();
      yield* page.type("x");
      yield* awaited("the first held write", () => terminal.holdPresent !== undefined);
      expect(page.screen().index).toBe(before);
      expect(page.screen().found("abcx", DRAFT_VALUE)).toBe(0);
      terminal.holdPresent?.release();
      yield* page.until("the released reading", (one) => one.found("abcx", DRAFT_VALUE) === 1);
      terminal.holdPresent = undefined;
      terminal.holdNextPresent();
      yield* page.type("y");
      yield* awaited("the cancelled held write", () => terminal.holdPresent !== undefined);
      yield* spawn(() => page.until("the cancelled reading", () => false));
      yield* awaited("the subscribed wait", () => terminal.waiting === 1);
      return { page, index: page.screen().index, drawn: terminal.drawn, fed: terminal.fed };
    });
    expect(page.page.screen().index).toBe(page.index);
    expect(page.page.repl.terminal.drawn).toBe(page.drawn);
    expect(page.page.repl.terminal.fed).toBe(page.fed);
    expect(page.page.screen().found("abcx", DRAFT_VALUE)).toBe(1);
    released(page.page.repl.terminal);
  });

  it("hands a failed write to the command's owner unchanged and releases the screen", function* () {
    const failure = new Error("this terminal stopped accepting writes");
    let terminal: MountedRepl["terminal"] | undefined;
    let fed = 0;
    let caught: unknown;
    try {
      yield* scoped(function* () {
        const page = yield* referencePage();
        terminal = page.repl.terminal;
        yield* spawn(() => page.until("a draft holding z", () => false));
        yield* awaited("a subscribed wait", () => page.repl.terminal.waiting === 1);
        terminal.failNextPresent(failure);
        yield* page.type("z");
        fed = terminal.fed;
        yield* suspend();
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect(terminal?.fed).toBe(fed);
    if (terminal === undefined) {
      throw new Error("the command never mounted its terminal");
    }
    released(terminal);
  });

  it("ends a wait the screen can no longer satisfy when the command exits", function* () {
    const page = yield* referencePage();
    const waiting = yield* spawn(function* () {
      try {
        yield* page.until("something never drawn", () => false);
      } catch (error) {
        return error;
      }
      return undefined;
    });
    yield* awaited("the subscribed wait", () => page.repl.terminal.waiting === 1);
    page.repl.terminal.end();
    expect(String(yield* waiting)).toContain("the command ended before something never drawn");
    expect(page.repl.outcome()?.ok).toBe(true);
    released(page.repl.terminal);
  });

  it("J2: a window dragged while a frame is being prepared keeps the command", function* () {
    const page = yield* referencePage();
    yield* draftText(page, "resize me");
    const execution = yield* mountedExecution(page.repl);
    const before = page.screen().index;
    page.repl.terminal.resizeAfterRead(3, NARROW);
    yield* page.type("!");
    const first = yield* page.until(
      "the first completed resized write",
      (one) => one.index > before,
    );
    expect(first.size).toEqual(NARROW);
    expect(first.found("resize me!", DRAFT_VALUE)).toBe(1);
    const churned = page.screen().index;
    page.repl.terminal.churnSize(60, NARROW);
    yield* page.type("?");
    yield* awaited("the drag ending", () => page.repl.terminal.churning() === 0);
    const last = yield* page.until(
      "the settled resize",
      (one) => one.found("resize me!?", DRAFT_VALUE) === 1,
    );
    expect(last.size).toEqual(NARROW);
    expect(last.index - churned).toBeLessThanOrEqual(1);
    expect(last.shows("needs at least")).toBe(false);
    expect(page.repl.outcome()).toBeUndefined();
    const location = route(yield* leaveWithLocation(page));
    expect(location.execution).toBe(execution);
    expect(location.draft).toBe("resize me!?");
    released(page.repl.terminal);
  });
});

/**
 * Read every Round from the newest down through inline History, ending at
 * Round 1.
 */
function* everyRound(page: ReplPage, newest: number): Operation<void> {
  for (let order = newest; order >= 1; order -= 1) {
    if (order === newest && trail(page.screen()).includes("New round draft")) {
      // The selected number preserves the open editor and its focus.
      yield* pressNumber(page, order);
      expect(trail(page.screen())).toContain("New round draft");
    } else {
      yield* chooseInlineRound(page, order);
    }
    // The newest number keeps an open editor open, so the newest Round's own trail may be
    // behind it; every older Round's choice puts the editor away.
    if (order < newest) {
      yield* page.until(`Round ${order} open`, (one) =>
        new RegExp(`(?:Entry|Round) ${order}\\b`).test(trail(one)),
      );
    }
  }
}
/** The Round numbers the footer row shows, oldest first. */
function numbersShown(one: ScreenReading): number[] {
  return [...(one.rows.at(-1) ?? "").matchAll(/(?:^|\s)(\d+) [✓×⠋●U-](?=\s|$)/g)].map((found) =>
    Number(found[1]),
  );
}
function historyBand(one: ScreenReading): string {
  return one.rows.at(-1)?.replace(/>/g, " ").trimEnd() ?? "";
}
function* fourEntries(page: ReplPage): Operation<void> {
  for (const [index, source] of [
    FIRST_COLD,
    SECOND_COLD,
    '```js eval\nconst third = "third";\n```\n\nThree: {third}\n',
    '```js eval\nconst fourth = "fourth";\n```\n\nFour: {fourth}\n',
  ].entries()) {
    yield* runSource(page, source);
    yield* entrySettles(page, index + 1, "ok");
  }
}

describe("REPL original complete History and cold selection", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("H5: inline History reaches every Round, and four resizes keep the reading", function* () {
    const page = yield* referencePage();
    yield* fourEntries(page);
    yield* draftText(page, "my next entry");
    yield* everyRound(page, 4);
    expect(newestNumber(page.screen())).toBeDefined();
    const band = historyBand(page.screen());
    for (const size of [{ columns: 120, rows: 30 }, NARROW, { columns: 40, rows: 10 }, WIDE]) {
      const shown = yield* page.resize(size);
      expect(shown.rows.filter((row) => row.length > size.columns)).toEqual([]);
      if (size.columns < 72) {
        expect(shown.shows("Make the window")).toBe(true);
        continue;
      }
      expect(trail(shown)).toMatch(/(?:Entry|Round) 1\b/);
      yield* intoDraft(page);
      expect(page.screen().found("my next entry", DRAFT_VALUE)).toBe(1);
      yield* selectedWork(page);
      expect(newestNumber(shown)).toBeDefined();
    }
    expect(historyBand(page.screen())).toBe(band);
    const recovered = yield* page.resize(NARROW);
    expect(newestNumber(recovered)).toBeDefined();
    yield* everyRound(page, 4);
    yield* leaveWithLocation(page);
    released(page.repl.terminal);
  });

  it("H6: the settled head, the prefix, the same rail, and no work at all", function* () {
    const dataRoot = yield* useTemporary("xmd-cold-position-order-");
    const sizes = [WIDE, { columns: 120, rows: 30 }, NARROW];
    const saved = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], size: WIDE });
      yield* fourEntries(page);
      yield* draftText(page, "my next entry");
      const admission = (yield* mountedReading(page.repl)).model.entries[0]?.checkpoints[0];
      expect(admission?.kind).toBe("entry");
      const path = yield* executionJournal(page);
      const base = route(yield* leaveWithLocation(page));
      return {
        path,
        location: encodeLocation({ ...base, scopes: [], at: admission?.marker, inspect: true }),
      };
    });
    // The first prefix, opened from its saved location and read at every size.
    const hot = yield* scoped(function* () {
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        size: WIDE,
        location: saved.location,
      });
      expect(newestNumber(page.screen())).toBeDefined();
      yield* selectedWork(page);
      const bands: string[] = [];
      for (const size of sizes) {
        const shown =
          page.screen().size.columns === size.columns ? page.screen() : yield* page.resize(size);
        bands.push(historyBand(shown));
      }
      // The map is the whole recorded order, read beside the prefix.
      expect(bands[0]).toMatch(/\b1 \S\s+2\s+3\s+4$/);
      return { location: yield* leaveWithLocation(page), path: saved.path, bands };
    });
    expect(hot.location).toBe(saved.location);
    const bytes = yield* readTextFile(hot.path);
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const work = yield* performedWork();
    const page = yield* useReplPage({ host, location: hot.location, size: WIDE });
    for (const label of ["Pause", "Resume", "settling"]) {
      expect(page.screen().shows(label)).toBe(false);
    }
    // The prefix gives an outcome only to the Round it holds.
    expect(railMark(page.screen(), 1)).toBeDefined();
    expect(railMark(page.screen(), 2)).toBeUndefined();
    yield* selectedWork(page);
    const cold: string[] = [];
    for (const size of sizes) {
      const shown =
        page.screen().size.columns === size.columns ? page.screen() : yield* page.resize(size);
      cold.push(historyBand(shown));
    }
    expect(cold).toEqual(hot.bands);
    expect(yield* leaveWithLocation(page)).toBe(hot.location);
    expect(work.compiles).toBe(0);
    expect(work.asked).toBe(0);
    expect(work.reads.filter((one) => one.endsWith(".md"))).toEqual([]);
    expect(yield* readTextFile(hot.path)).toBe(bytes);
  });

  it("EC1: the same History marks and the same selected entry, with no work and no append", function* () {
    const dataRoot = yield* useTemporary("xmd-cold-selection-");
    const hot = yield* scoped(function* () {
      const page = yield* referencePageFor(dataRoot);
      yield* runSource(page, FIRST_COLD);
      yield* entrySettles(page, 1, "ok");
      yield* runSource(page, SECOND_COLD);
      yield* entrySettles(page, 2, "ok");
      yield* chooseInlineRound(page, 2);
      return { location: yield* leaveWithLocation(page), path: yield* executionJournal(page) };
    });
    const bytes = yield* readTextFile(hot.path);
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const work = yield* performedWork();
    const page = yield* useReplPage({ host, location: hot.location });
    expect(railMark(page.screen(), 1)).toBe(RAIL.ok);
    expect(railMark(page.screen(), 2)).toBe(RAIL.ok);
    expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
    expect(page.screen().shows("Two: alpha-again")).toBe(true);
    expect(page.screen().shows("One: alpha")).toBe(false);
    expect(
      (yield* retainedModel(page)).entries[1]?.bindings.find((one) => one.name === "carried")
        ?.value,
    ).toBe("alpha-again");
    expect(yield* leaveWithLocation(page)).toBe(hot.location);
    expect(work.compiles).toBe(0);
    expect(work.reads.filter((one) => one.endsWith(".md"))).toEqual([]);
    expect(yield* readTextFile(hot.path)).toBe(bytes);
    released(page.repl.terminal);
  });

  it("EC2: an entry whose texts once shared one measured width reopens exact, with no work", function* () {
    // The two prose lines hashed alike in the published engine's measurement
    // cache, which gave the second one the first one's width (#1216).
    const short = "synthetic sample synthetic sample synthetic sample 022aa2";
    const long =
      "synthetic sample synthetic sample synthetic sample synthetic sample synthetic sample 01fda4";
    const colliding = `${short}\n\n${long}\n`;
    const dataRoot = yield* useTemporary("xmd-cold-collision-");
    const hot = yield* scoped(function* () {
      const page = yield* referencePageFor(dataRoot);
      yield* runSource(page, colliding);
      yield* entrySettles(page, 1, "ok");
      yield* runSource(page, FIRST_COLD);
      yield* entrySettles(page, 2, "ok");
      const newest = (yield* retainedModel(page)).checkpoints.at(-1)?.marker;
      if (newest === undefined) {
        throw new Error("the settled history retained no position");
      }
      yield* chooseInlineRound(page, 1);
      return {
        newest,
        location: yield* leaveWithLocation(page),
        path: yield* executionJournal(page),
      };
    });
    const bytes = yield* readTextFile(hot.path);
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const work = yield* performedWork();
    const exact = (one: ScreenReading): boolean =>
      one.shows("022aa2") && one.shows("01fda4") && /(?:Entry|Round) 1\b/.test(trail(one));
    yield* scoped(function* () {
      const head = yield* useReplPage({ host, location: hot.location, size: WIDE });
      // The head's state is its newest Round's own mark.
      expect(newestNumber(head.screen())).toBe(2);
      expect(railMark(head.screen(), 2)).toBe(RAIL.ok);
      expect(exact(head.screen())).toBe(true);
      expect(yield* leaveWithLocation(head)).toBe(hot.location);
    });
    // The newest retained position, from a saved location naming it.
    const page = yield* useReplPage({
      host,
      location: encodeLocation({ ...route(hot.location), at: hot.newest, inspect: true }),
      size: WIDE,
    });
    yield* page.until("the newest prefix", (one) => readsHistoryPosition(one));
    expect(newestNumber(page.screen())).toBeDefined();
    expect(exact(page.screen())).toBe(true);
    yield* pressLive(page);
    yield* page.until("the settled head", (one) => !readsHistoryPosition(one));
    yield* chooseInlineRound(page, 2);
    expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
    yield* chooseInlineRound(page, 1);
    for (const size of [NARROW, { columns: 120, rows: 30 }, WIDE]) {
      const shown = yield* page.resize(size);
      expect(shown.rows.filter((row) => row.length > size.columns)).toEqual([]);
      expect(exact(shown)).toBe(true);
    }
    expect((yield* retainedModel(page)).entries.map((one) => one.source)).toEqual([
      colliding,
      FIRST_COLD,
    ]);
    expect(yield* leaveWithLocation(page)).not.toBe("");
    expect(work.compiles).toBe(0);
    expect(work.asked).toBe(0);
    expect(work.reads.filter((one) => one.endsWith(".md"))).toEqual([]);
    expect(yield* readTextFile(hot.path)).toBe(bytes);
    released(page.repl.terminal);
  });

  it("EC3: a long cold history opens History at a tall window and reaches every Round", function* () {
    // Sixty settled entries at 316x120 once exhausted the engine's measured
    // words the moment History was opened, before it could be drawn (#1220).
    const tall = { columns: 316, rows: 120 };
    const dataRoot = yield* useTemporary("xmd-cold-long-history-");
    const hot = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], size: tall });
      for (let order = 1; order <= 60; order += 1) {
        yield* runSource(page, `Public history sample ${order}.\n`);
        yield* page.until(`entry ${order} settling`, (one) => one.readyFor(order + 1));
      }
      const model = yield* retainedModel(page);
      yield* draftText(page, "kept draft");
      return {
        sources: model.entries.map((one) => one.source),
        location: yield* leaveWithLocation(page),
        path: yield* executionJournal(page),
      };
    });
    expect(hot.sources).toHaveLength(60);
    const bytes = yield* readTextFile(hot.path);
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const work = yield* performedWork();
    const page = yield* useReplPage({ host, location: hot.location, size: tall });
    const kept = (one: ScreenReading): boolean => one.found("kept draft", DRAFT_VALUE) === 1;
    expect(kept(page.screen())).toBe(true);

    // A row this wide shows one page of numbers from the newest end.
    expect(newestNumber(page.screen())).toBe(60);
    yield* everyRound(page, 60);
    yield* pressLive(page);
    yield* page.until("the head", (one) => /(?:Entry|Round) 60\b/.test(trail(one)));
    // The newest number opens its Round; the draft waits beside it, unchanged.
    yield* intoDraft(page);
    expect(kept(page.screen())).toBe(true);

    for (const size of [NARROW, tall]) {
      const shown = yield* page.resize(size);
      expect(shown.rows.filter((row) => row.length > size.columns)).toEqual([]);
    }
    expect(kept(page.screen())).toBe(true);
    // Back at the newest Round, the row shows the newest page again.
    expect(numbersShown(page.screen()).at(-1)).toBe(60);

    expect((yield* retainedModel(page)).entries.map((one) => one.source)).toEqual(hot.sources);
    expect(route(yield* leaveWithLocation(page)).draft).toBe("kept draft");
    expect(work.compiles).toBe(0);
    expect(work.asked).toBe(0);
    expect(work.reads.filter((one) => one.endsWith(".md"))).toEqual([]);
    expect(yield* readTextFile(hot.path)).toBe(bytes);
    released(page.repl.terminal);
  });
});
function referencePageFor(dataRoot: string): Operation<ReplPage> {
  return useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], size: WIDE });
}

describe("REPL original visible guidance and controlled typing", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("UI1: the visible History controls remain navigable at both sizes", function* () {
    for (const size of [WIDE, NARROW]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size });
        expect(page.screen().readyFor(1)).toBe(true);
        // Before any Round the timeline is blank and takes no focus.
        expect(page.screen().rows.at(-1)?.trim()).toBe("");
        expect(page.screen().readyFor(1)).toBe(true);
        yield* runSource(page, FIRST_COLD);
        yield* entrySettles(page, 1, "ok");
        yield* page.until("the next Round ready", (one) => one.readyFor(2));
        expect(newestNumber(page.screen())).toBe(1);
        expect(page.screen().shows("Esc closes")).toBe(false);
        yield* focusRegion(page, "3");
        yield* page.until("the number focused", (one) => numberFocused(one, 1));
        yield* page.key("Tab");
        yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
        expect(page.screen().readyFor(2)).toBe(true);
        expect(directions(page.screen())).toBe("");
        yield* page.key("Backtab");
        yield* page.until("the number focused", (one) => numberFocused(one, 1));
        // Enter on the number of the Round being read asks for nothing.
        const read = page.screen().rows;
        yield* page.key("Enter");
        yield* sleep(100);
        expect(page.screen().rows).toEqual(read);
        expect(numberFocused(page.screen(), 1)).toBe(true);
      });
    }
  });

  it("UI9: typing at a focused control leaves the draft untouched", function* () {
    const page = yield* useReplPage();
    yield* intoDraft(page);
    yield* tab(page);
    yield* page.until("focus leaving the Draft", (one) => !one.focuses("New round draft"));
    yield* page.type("discarded typing");
    yield* page.key("Backtab");
    yield* page.until("Draft focused", (one) => one.focuses("New round draft"));
    yield* draftText(page, "kept typing");
    expect(page.screen().shows("discarded typing")).toBe(false);
    expect(yield* journalRecords(page)).toEqual([]);
    expect(route(yield* leaveWithLocation(page)).draft).toBe("kept typing");
  });

  it("J1: a long draft stays exact and usable at medium, and no row crosses its region", function* () {
    const size = { columns: 120, rows: 30 };
    const page = yield* useReplPage({ size });
    const source = yield* referenceSource();
    yield* pasteDraft(page, source);
    expect(
      page.screen().found(source.trimEnd().split(/\s+/).at(-1) ?? "", DRAFT_VALUE),
    ).toBeGreaterThan(0);
    expect(page.screen().rows.every((row) => row.length <= size.columns)).toBe(true);
    expect(route(yield* leaveWithLocation(page)).draft).toBe(source);
  });

  it("UI12: a lifecycle refusal keeps the draft and goes when the entry it named ends, untouched", function* () {
    const host = yield* useMountedHost();
    const release = withResolvers<void>();
    yield* ensure(() => release.resolve());
    yield* API.Fetch.around({
      *fetch() {
        yield* release.operation;
        return {
          status: 200,
          headers: new Headers(),
          *text() {
            return "done";
          },
        };
      },
    });
    const page = yield* useReplPage({ host });
    yield* runSource(page, '```js eval\nyield* fetch("https://held.invalid/finish");\n```');
    yield* page.until(
      "the running first entry",
      (one) => one.rows.at(-1)?.includes("1 ⠋") === true && !one.shows("New round draft"),
    );
    const text = "second entry, typed while the first is running";
    yield* runSource(page, text);
    const refused = yield* page.until("the temporary lifecycle refusal", (one) =>
      one.shows("has not finished"),
    );
    expect(roundStatusOf(refused)).toContain("Round 1");
    expect(refused.locate("has not finished").row).toBe(refused.locate("Pause").row - 1);
    expect(newestNumber(refused)).toBe(1);
    expect(refused.locate("Discard").row).toBe(refused.locate("Pause").row - 4);
    expect(page.screen().found(text, DRAFT_VALUE)).toBe(1);
    expect((yield* retainedModel(page)).entries).toHaveLength(1);
    const fed = page.repl.terminal.fed;
    release.resolve();
    yield* page.until("the refusal expiring with its entry", (one) => one.readyFor(2));
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.screen().shows("has not finished")).toBe(false);
    expect(route(yield* leaveWithLocation(page)).draft).toBe(text);
  });
});

describe("REPL original held reading and canonical startup", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: run, hold at a gate, read an earlier Round, return live, continue, answer, settle", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const gate = preparationGate();
    yield* gate.install();
    const page = yield* useReplPage({ host, size: WIDE });
    yield* runSource(page, "One.\n");
    yield* entrySettles(page, 1, "ok");
    const source = yield* referenceSource();
    yield* runSource(page, source);
    yield* gate.reached;
    yield* pausedAt(page, "preparing");
    yield* requestPause(page);
    gate.release();
    yield* pausedAt(page, "Paused");
    yield* page.until("the paused control keeps focus", (one) => one.focuses("Resume"));
    const records = yield* journalRecords(page);
    const reading = page.screen();
    yield* sleep(25);
    expect(yield* journalRecords(page)).toEqual(records);
    expect(page.screen().rows).toEqual(reading.rows);
    expect(page.screen().shows("Answer")).toBe(false);
    yield* chooseInlineRound(page, 1);
    yield* page.until("the earlier Round", (one) => /(?:Entry|Round) 1\b/.test(trail(one)));
    expect(newestNumber(page.screen())).toBeDefined();
    expect(page.screen().shows("Answer")).toBe(false);
    expect(yield* journalRecords(page)).toEqual(records);
    yield* pressLive(page);
    yield* page.until(
      "the held newest Round",
      (one) => /(?:Entry|Round) 2\b/.test(trail(one)) && one.shows("Resume"),
    );
    expect(yield* journalRecords(page)).toEqual(records);
    yield* page.press("Resume", ROUND_RUNNING);
    yield* page.until("the authored question", (one) => one.shows("Answer"));
    yield* page.press("Answer");
    yield* page.until("the entry form", (one) => formOpen(one));
    yield* chooseOption(page, "approve");
    yield* submitForm(page);
    yield* entrySettles(page, 2, "ok");
    yield* readTo(page, "Decision: approve");
    expect(page.screen().shows("Decision: approve")).toBe(true);
    const model = yield* retainedModel(page);
    const generated = model.transcript.find((row) => row.kind === "generated");
    expect(generated?.kind).toBe("generated");
    expect(model.entries[1]?.source).toBe(source);
    expect(model.entries[1]?.terminal?.status).toBe("ok");
    yield* leaveWithLocation(page);
    released(page.repl.terminal);
  });
  it("J1: an untouched fresh command returns its exact empty canonical location", function* () {
    for (const size of [WIDE, NARROW]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size, includes: [REFERENCE_DIRECTORY] });
        const execution = yield* mountedExecution(page.repl);
        expect(yield* journalRecords(page)).toEqual([]);
        expect(page.screen().shows("Rounds")).toBe(size.columns === 72);
        expect(page.screen().shows("xmd://")).toBe(false);
        const view = size.columns === 72 ? "?view=sidekick" : "";
        expect(yield* leaveWithLocation(page)).toBe(`xmd://repl/${execution}/entries${view}`);
        released(page.repl.terminal);
      });
    }
  });
});

describe("REPL original presentation acknowledgement", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: a frame is not acknowledged until it has been presented", function* () {
    const host = yield* useMountedHost({ includes: [REFERENCE_DIRECTORY] });
    const pending: Array<() => void> = [];
    let holding = false;
    let waits = 0;
    const release = () => {
      for (const resolve of pending.splice(0)) {
        resolve();
      }
    };
    yield* ensure(release);
    yield* ReplClock.around(
      {
        *now() {
          return 0;
        },
        *wait() {
          waits += 1;
          if (holding) {
            const ready = withResolvers<void>();
            pending.push(() => ready.resolve());
            yield* ready.operation;
          }
        },
      },
      { at: "min" },
    );
    const page = yield* useReplPage({ host, size: WIDE });
    holding = true;
    yield* sleep(5);
    while (pending.length > 0) {
      release();
      yield* sleep(5);
    }
    const before = waits;
    const reading = page.screen().index;
    page.repl.terminal.holdNextPresent();
    page.repl.terminal.resized({ columns: 150, rows: 34 });
    yield* awaited("the presentation held inside its real write", () => {
      release();
      return page.repl.terminal.holdPresent !== undefined;
    });
    release();
    yield* sleep(5);
    expect(waits).toBe(before);
    expect(page.screen().index).toBe(reading);
    page.repl.terminal.holdPresent?.release();
    yield* awaited("the stream's next tick after presentation", () => {
      release();
      return waits > before;
    });
    holding = false;
    release();
    yield* leaveWithLocation(page);
    released(page.repl.terminal);
  });
});

/** What Core records of the fields the reference entry asks with. */
const RETAINED_SCHEMA = {
  type: "object",
  properties: {
    decision: {
      type: "string",
      title: "Decision",
      oneOf: [
        { const: "approve", title: "approve" },
        { const: "decline", title: "decline" },
      ],
    },
  },
  required: ["decision"],
  additionalProperties: false,
};
const RETAINED_ANSWER = { decision: "approve" };
function* retainedAnswerLines(page: ReplPage): Operation<{ first: string[]; seen: string[] }> {
  yield* page.until(
    "the recorded reading owning its keys",
    (one) => one.shows("Recorded answer") && one.shows("Enter does nothing"),
  );
  // Reopening can restore a scrolled answer. Read from the schema heading.
  yield* page.key("Home");
  yield* page.until("the start of the recorded schema", (one) => one.shows("schema"));
  const first = drawerLines(page.screen());
  const compact = (rows: string[]) => rows.join(" ").replace(/\s+/g, " ");
  const seen = [compact(first)];
  const expected = [
    ...JSON.stringify(RETAINED_SCHEMA, undefined, 2).split("\n"),
    ...JSON.stringify(RETAINED_ANSWER, undefined, 2).split("\n"),
  ].map((line) => line.trim());
  for (
    let press = 0;
    press < 60 && !expected.every((line) => seen.some((row) => row.includes(line)));
    press += 1
  ) {
    const one = page.screen();
    yield* page.key("ArrowDown");
    yield* page.until("the recorded drawer's next rows", (next) => next.index > one.index);
    seen.push(compact(drawerLines(page.screen())));
  }
  for (const line of expected) {
    expect(seen.some((row) => row.includes(line))).toBe(true);
  }
  return { first, seen };
}

describe("REPL original retained schema and generated evidence", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("J1: a recorded question reopens its whole schema and answer without work", function* () {
    const dataRoot = yield* useTemporary("xmd-recorded-answer-cold-");
    const nested = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot, includes: [REFERENCE_DIRECTORY], size: WIDE });
      yield* referenceAsking(page);
      yield* answerReference(page);
      const model = yield* retainedModel(page);
      return nestedLocation(yield* leaveWithLocation(page), model, 1, "generated");
    });
    const terminal = yield* scoped(function* () {
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        size: WIDE,
        location: nested,
      });
      expect(trail(page.screen())).toContain("generated");
      const generated = (yield* retainedModel(page)).transcript.find(
        (one) => one.kind === "generated",
      );
      if (generated?.kind !== "generated" || generated.source === undefined) {
        throw new Error("the reference retained no generated source");
      }
      const opening = '<Json value={{"title":"Ship the';
      const closing = 'REPL","steps":2}} />';
      expect(`${opening} ${closing}`).toBe(generated.source);
      yield* page.resize(NARROW);
      for (
        let press = 0;
        press < 60 && !(page.screen().shows(opening) && page.screen().shows(closing));
        press += 1
      ) {
        const index = page.screen().index;
        const draft = page.screen().locate("+ New Round");
        yield* page.wheel("down", { column: draft.column + 4, row: draft.row - 2 });
        yield* page.until("the generated source entering the reading", (one) => one.index > index);
      }
      const begins = page.screen().locate(opening);
      const ends = page.screen().locate(closing);
      expect(ends.row).toBe(begins.row + 1);
      expect(page.screen().locate("<Evaluate").row).toBeLessThan(begins.row);
      if (page.screen().size.columns !== WIDE.columns) {
        yield* page.resize(WIDE);
      }
      const outcome = (yield* retainedModel(page)).checkpoints.at(-1);
      expect(outcome?.kind).toBe("terminal");
      const base = route(yield* leaveWithLocation(page));
      return {
        at: outcome?.marker,
        location: encodeLocation({
          ...base,
          scopes: ["entry-1"],
          at: outcome?.marker,
          inspect: true,
        }),
      };
    });
    // The recorded outcome's position, opened from the location that names it.
    const kept = yield* scoped(function* () {
      const page = yield* useReplPage({
        dataRoot,
        includes: [REFERENCE_DIRECTORY],
        size: WIDE,
        location: terminal.location,
      });
      yield* page.until("the recorded terminal prefix", (one) => readsHistoryPosition(one));
      expect(newestNumber(page.screen())).toBeDefined();
      yield* selectPane(page, "bindings");
      yield* page.press("answered ");
      yield* page.until(
        "the recorded answer drawer",
        (one) => one.shows("Recorded answer") && drawerOpen(one),
      );
      const read = yield* retainedAnswerLines(page);
      yield* page.key("Home");
      yield* page.until(
        "the recorded reading returning to its first page",
        (one) => drawerLines(one).join("\n") === read.first.join("\n"),
      );
      expect(read.first).toEqual(drawerLines(page.screen()));
      const path = yield* executionJournal(page);
      const location = yield* leaveWithLocation(page);
      const parsed = route(location);
      expect(parsed.scopes).toEqual(["entry-1"]);
      expect(parsed.at).toBe(terminal.at);
      expect(parsed.inspect).toBe(true);
      expect(parsed.drawers.map((one) => one.kind)).toEqual(["recorded-elicit"]);
      return { path, location };
    });
    const bytes = yield* readTextFile(kept.path);
    const host = yield* useMountedHost({ dataRoot, includes: [REFERENCE_DIRECTORY] });
    yield* noNewExecution();
    const work = yield* performedWork();
    const page = yield* useReplPage({ host, location: kept.location, size: WIDE });
    expect(page.screen().shows("Recorded answer")).toBe(true);
    yield* retainedAnswerLines(page);
    yield* closeDrawer(page);
    expect(trail(page.screen())).toMatch(/(?:Entry|Round) 1\b/);
    expect(newestNumber(page.screen())).toBeDefined();
    expect((yield* retainedModel(page)).entries[0]?.scope.scopes.map((one) => one.name)).toEqual(
      expect.arrayContaining(["Checklist", "generated"]),
    );
    yield* page.press("answered ");
    yield* page.until(
      "the retained question reachable again",
      (one) => one.shows("Recorded answer") && drawerOpen(one),
    );
    yield* retainedAnswerLines(page);
    yield* closeDrawer(page);
    yield* page.until(
      "the closed recorded reading restoring the entry control",
      (one) => !one.shows("Enter does nothing"),
    );
    const returned = route(yield* leaveWithLocation(page));
    const original = route(kept.location);
    expect([returned.execution, returned.scopes, returned.at, returned.inspect]).toEqual([
      original.execution,
      original.scopes,
      original.at,
      original.inspect,
    ]);
    expect(work.compiles).toBe(0);
    expect(work.asked).toBe(0);
    expect(work.reads).toEqual([]);
    expect(yield* readTextFile(kept.path)).toBe(bytes);
    released(page.repl.terminal);
  });
});

describe("REPL original question arrival on another reading", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("UI3: a question on Sessions moves nothing, and is reached by activating it", function* () {
    for (const size of [WIDE, NARROW]) {
      yield* scoped(function* () {
        const host = yield* useMountedHost();
        const entered = withResolvers<void>();
        const release = withResolvers<void>();
        yield* ensure(() => release.resolve());
        yield* Elicitation.around({
          *elicit([request], next) {
            entered.resolve();
            yield* release.operation;
            return yield* next(request);
          },
        });
        const page = yield* useReplPage({ host, size });
        yield* runSource(page, JOURNEY_ONE);
        yield* entered.operation;
        yield* sessions(page);
        yield* focusExit(page);
        expect(page.screen().focuses("XMD REPL")).toBe(true);
        release.resolve();
        yield* page.until("the newly arrived question", (one) => one.shows("Answer"));
        expect(page.screen().focuses("XMD REPL")).toBe(true);
        expect(drawerOpen(page.screen())).toBe(false);
        expect(page.screen().shows("○ go")).toBe(false);
        if (size.columns === 72) {
          expect(page.screen().shows("Sessions")).toBe(true);
          expect(page.screen().shows("New round draft")).toBe(false);
        }
        yield* page.press("Answer");
        yield* page.until("the question's own entry drawer", (one) => formOpen(one));
        yield* closeDrawer(page);
        expect(trail(page.screen())).toMatch(/(?:Entry|Round) 1\b/);
        expect(page.screen().shows("Answer")).toBe(true);
        yield* page.key("Enter");
        yield* page.until("the unanswered question reopening", (one) => formOpen(one));
        expect(
          (yield* journalRecords(page)).filter((line) => line.includes('"type":"elicit"')),
        ).toEqual([]);
        yield* leaveWithLocation(page);
      });
    }
  });
});

describe("REPL original surface and entry selection marks", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("UI1: the active surface and the selected entry are marked in the frame", function* () {
    for (const size of [WIDE, NARROW]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size });
        yield* runSource(page, FIRST_COLD);
        yield* entrySettles(page, 1, "ok");
        yield* runSource(
          page,
          "```js eval\nconst carried = `${token}-again`;\n```\n\nTwo: {carried}\n",
        );
        yield* entrySettles(page, 2, "ok");
        expect(trail(page.screen())).toMatch(/(?:Entry|Round) 2\b/);
        const before = page.screen().rows;
        if (size.columns === 72) {
          yield* page.press("Sessions");
          yield* page.until("the selected Sessions outlet", (one) => openTab(one.rows, "Sessions"));
        } else {
          yield* intoDraft(page);
          for (let press = 0; press < 4; press += 1) {
            yield* tab(page);
          }
          expect(page.screen().shows("Transcript")).toBe(true);
        }
        expect(page.screen().rows).not.toEqual(before);
        let first: readonly string[] = [];
        for (const order of [1, 2]) {
          yield* chooseInlineRound(page, order);
          // The selected Round is the one its trail names.
          expect(trail(page.screen())).toMatch(new RegExp(`Round ${order}\\b`));
          if (order === 1) {
            first = page.screen().rows;
          } else {
            expect(page.screen().rows).not.toEqual(first);
          }
        }
        yield* focusExit(page);
        yield* page.until("the way out keeping the entry selected", (one) =>
          one.focuses("XMD REPL"),
        );
        expect(trail(page.screen())).toMatch(/Round 2\b/);
        yield* sessions(page);
        expect(page.screen().shows("Sessions")).toBe(true);
      });
    }
  });
});

describe("Mounted repeated calls at a frozen position", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [NARROW, WIDE]) {
    for (const method of ["pointer", "keyboard"]) {
      it(`reopens each call from its saved location and returns to Live by ${method} at ${size.columns}`, function* () {
        const { events, model } = yield* frozenJournal();
        const at = model.entries[1].checkpoints.findLast(
          (point) => point.kind === "terminal",
        )?.marker;
        if (!at) {
          throw new Error("missing Round 2 outcome");
        }
        const host = yield* useMountedHost({ includes: [OWNER_DIRECTORY] });
        yield* ensureDir(host.root);
        const path = join(host.root, "calls.jsonl");
        const original = events.map((event) => serializeDurableEvent(event)).join("");
        yield* writeTextFile(path, original);
        const work = yield* performedWork();
        // The second wrapper has entered but its leaf has not.
        const between = model.entries[1].scope.scopes[1].marker;
        for (const [marker, occurrence, answer] of [
          [between, 0, "first"],
          [at, 0, "first"],
          [at, 1, "second"],
        ] as const) {
          const prefix = projectRepl(events, marker);
          if (!prefix.ok) {
            throw prefix.error;
          }
          const frozen = encodeLocation({
            ...route("xmd://repl/calls/entries/entry-2"),
            at: marker,
            inspect: true,
          });
          const saved = nestedLocation(frozen, prefix.value, 2, "OwnerLeaf", occurrence);
          yield* scoped(function* () {
            const page = yield* useReplPage({ host, size, location: saved });
            expect(readsHistoryPosition(page.screen())).toBe(true);
            expect(newestNumber(page.screen())).toBe(3);
            expect(trail(page.screen())).toContain("OwnerLeaf");
            expect(page.screen().rows.at(-2)).not.toContain("OwnerLeaf");
            // Only the newest number acts here, so the position stays as saved.
            const read = page.screen().rows;
            for (const order of [2, 1]) {
              yield* pressNumber(page, order);
              yield* sleep(100);
              expect(page.screen().rows).toEqual(read);
            }
            const selected = route(yield* leaveWithLocation(page));
            expect(selected).toMatchObject({
              at: marker,
              inspect: true,
              scopes: route(saved).scopes,
            });
            const reading = resolveLocation(prefix.value, selected);
            if (!reading.ok) {
              throw reading.error;
            }
            expect(reading.value.scope?.elicitations.map((one) => one.answer)).toEqual([
              { value: answer },
            ]);
          });
          const reopened = yield* scoped(function* () {
            const page = yield* useReplPage({ host, size, location: saved });
            if (method === "pointer") {
              yield* pressLive(page);
            } else {
              yield* focusRegion(page, "3");
              yield* page.until("the newest number focused", (one) => numberFocused(one, 3));
              yield* page.key("Enter");
            }
            yield* page.until(
              "Round 3 live",
              (one) => !readsHistoryPosition(one) && trail(one).includes("Round 3"),
            );
            yield* leaveWithLocation(page);
            return page;
          });
          expect(reopened.repl.fake.created).toEqual([]);
          expect(reopened.repl.fake.ensured).toEqual([]);
          expect(reopened.repl.fake.prompts).toEqual([]);
        }
        expect(work).toEqual({ reads: [], compiles: 0, asked: 0 });
        expect(yield* readTextFile(path)).toBe(original);
      });
    }
  }
});
