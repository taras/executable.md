import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { readTextFile } from "@effectionx/fs";
import { chmod, realpath } from "node:fs/promises";
import { join } from "node:path";
import { scoped, sleep, spawn, until } from "effection";
import type { Operation } from "effection";
import { requestAttachment } from "../src/sidekick-acp/client.ts";
import { usePosixSidekickTransport } from "../src/sidekick-acp/posix.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { PageKey, ReplPage, ScreenCell } from "./support/repl-page.ts";
import {
  applyConfigure,
  footerHeading,
  intoDraft,
  openConfigure,
  openEntryCatalog,
  replaceAgent,
  sendMessage,
  SIDEKICK_PANE,
  sidekickIdle,
  sidekickStopShown,
} from "./support/screen-journeys.ts";
import {
  awaited,
  awaitedFact,
  OTHER_MOUNTED_AGENT,
  useMountedHost,
} from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { REFERENCE_DIRECTORY } from "./fixtures/repl/reference.ts";

const OWNER = "packages/cli/tests/repl-wheel-migration.test.ts";

function* key(page: ReplPage, name: PageKey): Operation<void> {
  const before = page.screen().index;
  yield* page.key(name);
  yield* page.until(`write after ${name}`, (one) => one.index > before);
  yield* sleep(30);
}

/** The choice this permission's options draw at one order. */
function choiceLabel(order: number): string {
  return `Choice ${String(order).padStart(2, "0")}`;
}

/** Only the released frame can acknowledge the exact focus move. */
function* heldStepTo(page: ReplPage, name: PageKey, order: number): Operation<void> {
  page.repl.terminal.holdNextPresent();
  yield* page.key(name);
  yield* awaitedFact(`the frame carrying ${name} held`, function* () {
    return page.repl.terminal.holdPresent !== undefined;
  });
  expect(page.screen().shows(`>${choiceLabel(order)}`)).toBe(false);
  page.repl.terminal.holdPresent?.release();
  yield* page.until(`focus on ${choiceLabel(order)} after the released ${name}`, (one) =>
    one.shows(`>${choiceLabel(order)}`),
  );
}
function* wheel(page: ReplPage, direction: "up" | "down", at: ScreenCell): Operation<void> {
  const before = page.screen().index;
  yield* page.wheel(direction, at);
  yield* page.until(`write after ${direction}`, (one) => one.index > before);
  yield* sleep(30);
}
function* ticks(
  page: ReplPage,
  direction: "up" | "down",
  at: ScreenCell,
  count: number,
): Operation<void> {
  for (let tick = 0; tick < count; tick += 1) {
    yield* wheel(page, direction, at);
  }
}
function catalogRow(page: ReplPage, order: number): string {
  const match = page.screen().rows.find((row) => new RegExp(`(?:^|\\s)${order}\\. \\[`).test(row));
  if (match === undefined) {
    throw new Error(page.describe());
  }
  return match;
}
function hasCatalogRow(page: ReplPage, order: number): boolean {
  return page.screen().rows.some((row) => new RegExp(`(?:^|\\s)${order}\\. \\[`).test(row));
}
function absentButtons(page: ReplPage): void {
  for (const label of ["[↑ earlier]", "[↓ later]", "[Scroll up]", "[Scroll down]"]) {
    expect(page.screen().shows(label)).toBe(false);
  }
}

describe("wheel remaining migration journeys", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps permission focus through scrolling and acknowledges a held presentation", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const explanation = Array.from(
      { length: 45 },
      (_, at) => `Permission prose ${String(at).padStart(2, "0")}`,
    ).join("\n");
    page.repl.fake.script({
      requestsTool: { title: explanation, command: "git status --short" },
      manual: true,
      permissionChoices: Array.from({ length: 40 }, (_, at) => ({
        optionId: `allow-${at}`,
        name: `Choice ${String(at).padStart(2, "0")}`,
        kind: "allow_once",
      })),
    });
    yield* intoDraft(page);
    yield* page.type('<Session name="permission"><Prompt text="many choices" /></Session>');
    yield* page.until("source", (one) => one.shows("</Session>"));
    yield* page.press("Submit", { onRow: "Discard" });
    // The request opens itself with focus beside its choices, deciding nothing;
    // the person moves to the first choice.
    yield* page.until("permission pending", (one) => one.shows("Choice 00"));
    expect(page.screen().shows(">Choice")).toBe(false);
    yield* page.key("ArrowDown");
    yield* page.until("first option", (one) => one.shows(">Choice 00"));
    yield* heldStepTo(page, "ArrowDown", 1);
    expect(page.repl.fake.decisions).toHaveLength(0);
  });

  it("narrow catalog reveals nested scopes and its final entry without selecting on wheel", function* () {
    const page = yield* useReplPage({
      size: { columns: 72, rows: 20 },
      includes: [REFERENCE_DIRECTORY],
    });
    for (let at = 1; at <= 8; at += 1) {
      yield* intoDraft(page);
      const title =
        at === 1
          ? Array.from(
              { length: 70 },
              (_, row) => `Nested work ${String(row).padStart(2, "0")}`,
            ).join("\n")
          : `Catalog work ${at}`;
      yield* page.type(
        `<Checklist title={${JSON.stringify(title)}} steps={${at}} />` +
          Array.from(
            { length: 4 },
            (_, child) => `<Checklist title="Other scope ${at}-${child}" steps={${at}} />`,
          ).join(""),
      );
      yield* page.until("source ready", (one) => one.shows(`steps={${at}}`));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("settled entry", (one) => one.shows(`Ready for Round ${at + 1}`));
    }
    yield* intoDraft(page);
    yield* page.type("draft-held");
    yield* page.until("draft", (one) => one.shows("draft-held"));
    yield* page.key("Ctrl+G");
    yield* page.type("3");
    yield* page.until("selected work", (one) => !one.shows("New round draft"));
    yield* openEntryCatalog(page);
    yield* page.until("catalog", (one) => one.shows("[close]"));
    yield* key(page, "Tab");
    const cell = page.screen().locate("1. [", { onRow: catalogRow(page, 1) });
    yield* wheel(page, "down", cell);
    expect(hasCatalogRow(page, 1)).toBe(false);
    yield* wheel(page, "up", cell);
    expect(hasCatalogRow(page, 1)).toBe(true);
    for (const size of [
      { columns: 160, rows: 36 },
      { columns: 120, rows: 30 },
      { columns: 72, rows: 20 },
    ]) {
      yield* page.resize(size);
      const body = page.screen().locate("1. [", { onRow: catalogRow(page, 1) });
      yield* wheel(page, "down", body);
      expect(hasCatalogRow(page, 1)).toBe(false);
      yield* wheel(page, "up", body);
      expect(hasCatalogRow(page, 1)).toBe(true);
    }
    const catalog: string[] = [];
    for (let tick = 0; tick < 16; tick += 1) {
      yield* wheel(page, "down", cell);
      catalog.push(...page.screen().rows);
    }
    expect(catalog.join("\n")).toContain("8. [");
    const catalogEnd = [...page.screen().rows];
    yield* wheel(page, "down", cell);
    expect(page.screen().rows).toEqual(catalogEnd);
    yield* ticks(page, "up", cell, 16);
    yield* key(page, "Backtab");
    for (let at = 0; at < 7; at += 1) {
      yield* key(page, "ArrowDown");
    }
    expect(page.screen().shows("8. [")).toBe(true);
    yield* key(page, "Enter");
    yield* page.until("selected", (one) => !one.shows("[close]"));
    yield* openEntryCatalog(page);
    yield* page.until("reopened", (one) => one.shows("[close]"));
    yield* key(page, "ArrowRight");
    expect(page.screen().shows("component Checklist")).toBe(true);
    yield* key(page, "Enter");
    yield* page.until("nested selection", (one) => !one.shows("[close]") && one.shows("Checklist"));
    yield* page.until("nested output", (one) => one.shows("Nested work 00"));
    const nested = page.screen().locate("Nested work 00");
    yield* wheel(page, "down", nested);
    expect(page.screen().shows("Nested work 00")).toBe(false);
    yield* wheel(page, "up", nested);
    expect(page.screen().shows("Nested work 00")).toBe(true);
    const seen: string[] = [];
    for (let tick = 0; tick < 90; tick += 1) {
      yield* wheel(page, "down", nested);
      seen.push(...page.screen().rows);
    }
    expect(seen.join("\n")).toContain("Nested work 35");
    expect(seen.join("\n")).toContain("Nested work 69");
    expect(seen.join("\n")).toContain("steps={1}");
    const edge = [...page.screen().rows];
    yield* wheel(page, "down", nested);
    expect(page.screen().rows).toEqual(edge);
    yield* ticks(page, "up", nested, 90);
    expect(page.screen().shows("Nested work 00")).toBe(true);
    absentButtons(page);
    yield* intoDraft(page);
    yield* page.until("draft returns", (one) => one.shows("draft-held"));
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("recorded schema and answer remain complete inert readings", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const schema = {
      type: "object",
      properties: {
        value: {
          type: "string",
          description: Array.from({ length: 80 }, (_, at) => `Schema witness ${at}`).join("\n"),
        },
      },
      required: ["value"],
      additionalProperties: false,
    };
    yield* intoDraft(page);
    yield* page.type(
      `<Elicit as="response" schema={${JSON.stringify(schema)}}>Recorded question</Elicit>`,
    );
    yield* page.until("source", (one) => one.shows("</Elicit>"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("answer available", (one) => one.shows("[answer]"));
    yield* page.press("[answer]");
    yield* page.until("form", (one) => one.shows("[submit]"));
    yield* page.type(Array.from({ length: 80 }, (_, at) => `Answer witness ${at}`).join(" "));
    yield* page.until("value", (one) => one.shows("Answer witness 79"));
    yield* page.press("[submit]");
    yield* page.until("settled", (one) => one.shows("Ready for Round 2"));
    yield* openEntryCatalog(page);
    yield* page.until("catalog", (one) => one.shows("[close]"));
    yield* page.press("1. [");
    yield* page.until("catalog closed", (one) => !one.shows("[close]"));
    yield* page.press("BINDINGS");
    yield* page.until("recorded opener", (one) => one.shows("answered "));
    yield* page.press("answered ");
    yield* page.until(
      "recorded answer",
      (one) =>
        one.shows("Recorded answer") && one.shows("[close]") && one.shows("Enter does nothing"),
    );
    yield* key(page, "Home");
    // The footer control a drawer reparents into its own branch; History offers
    // no launcher while a modal is open.
    for (const label of ["Recorded answer", "[close]", "[exit]"]) {
      yield* wheel(page, "down", page.screen().locate(label));
      expect(page.screen().found('"type": "object"', { after: "Recorded answer" })).toBe(1);
    }
    const cell = page.screen().locate('"type": "object"', { after: "Recorded answer" });
    yield* wheel(page, "down", cell);
    expect(page.screen().shows('"type": "object"')).toBe(false);
    yield* wheel(page, "up", cell);
    expect(page.screen().shows('"type": "object"')).toBe(true);
    const seen: string[] = [];
    for (let tick = 0; tick < 30; tick += 1) {
      yield* wheel(page, "down", cell);
      seen.push(...page.screen().rows);
    }
    expect(seen.join("\n")).toContain("Schema witness 79");
    expect(seen.join("\n")).toContain("Answer witness 79");
    yield* ticks(page, "up", cell, 30);
    yield* key(page, "End");
    expect(page.screen().shows("Answer witness 79")).toBe(true);
    expect(page.screen().shows("[submit]")).toBe(false);
    yield* key(page, "Home");
    expect(page.screen().shows('"type": "object"')).toBe(true);
    absentButtons(page);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });
  it("resize refusal and a terminal burst preserve the independent reading and Draft", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* intoDraft(page);
    yield* page.type(
      Array.from({ length: 90 }, (_, at) =>
        at === 3 ? "" : `Resize work ${String(at).padStart(2, "0")}`,
      ).join("\n"),
    );
    yield* page.until("source", (one) => one.shows("Resize work 89"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("settled", (one) => one.shows("Ready for Round 2"));
    yield* intoDraft(page);
    yield* page.type("draft-retained");
    yield* page.until("Draft", (one) => one.shows("draft-retained"));
    yield* page.type("\x073");
    yield* page.until("selected work", (one) => one.shows("Resize work 00"));
    const cell = page.screen().locate("Resize work 00");
    const blankAbove = page.screen().locate("Resize work 02");
    const blank = { column: blankAbove.column, row: blankAbove.row + 1 };
    yield* wheel(page, "down", blank);
    expect(page.screen().shows("Resize work 00")).toBe(false);
    yield* wheel(page, "up", blank);
    expect(page.screen().shows("Resize work 00")).toBe(true);
    const empty = page.screen().locate("No messages yet.");
    for (const direction of ["up", "down"] satisfies readonly ("up" | "down")[]) {
      yield* wheel(page, direction, { column: empty.column, row: empty.row + 1 });
      expect(page.screen().shows("Resize work 00")).toBe(true);
    }
    // The heading reads the submitted Round, which the Round pane names too, so
    // it is found on the footer row.
    const heading = footerHeading(page.screen()) ?? "History";
    for (const target of [
      page.screen().locate("+ New Round"),
      page.screen().locate(heading, { onRow: "[exit]" }),
      page.screen().locate("BINDINGS"),
    ]) {
      yield* wheel(page, "down", target);
      expect(page.screen().shows("Resize work 00")).toBe(true);
    }
    const before = page.screen().index;
    page.repl.terminal.feed(`\x1b[<65;${cell.column + 1};${cell.row + 1}M`.repeat(3));
    yield* page.until(
      "burst moved nine rows",
      (one) => one.index > before && one.shows("Resize work 09") && !one.shows("Resize work 08"),
    );
    for (const size of [
      { columns: 120, rows: 30 },
      { columns: 72, rows: 20 },
      { columns: 50, rows: 10 },
      { columns: 72, rows: 20 },
      { columns: 160, rows: 36 },
    ]) {
      yield* page.resize(size);
      if (size.columns === 50) {
        expect(page.screen().shows("needs at least")).toBe(true);
      } else {
        yield* intoDraft(page);
        expect(page.screen().shows("draft-retained")).toBe(true);
        yield* page.type("\x073");
        yield* page.until("selected work", (one) => !one.shows("New round draft"));
      }
    }
    expect(page.screen().shows("Resize work 09")).toBe(true);
    yield* intoDraft(page);
    yield* page.type("!");
    yield* page.until("focus survived", (one) => one.shows("draft-retained!"));
    yield* page.type("\x073");
    yield* page.until("selected work", (one) => !one.shows("New round draft"));
    yield* openEntryCatalog(page);
    yield* page.until("catalog remount", (one) => one.shows("[close]"));
    yield* wheel(page, "down", cell);
    yield* page.key("Escape");
    yield* page.until("work returns", (one) => !one.shows("[close]"));
    expect(page.screen().shows("Resize work 09")).toBe(true);
    yield* intoDraft(page);
    expect(page.screen().shows("draft-retained!")).toBe(true);
    absentButtons(page);
  });
  it("previous chat and explicit turn reveal stay independent of current streaming", function* () {
    const dataRoot = yield* useTemporary("xmd-wheel-prev-chat-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host, size: { columns: 160, rows: 36 } });
      page.repl.fake.script({
        reply: `<Output>${Array.from({ length: 65 }, (_, at) => `Old row ${String(at).padStart(2, "0")}`).join("\n")}</Output>`,
      });
      yield* sendMessage(page, "old-first");
      yield* page.until("old tail", (one) => one.shows("Old row 64") && !sidekickStopShown(one));
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved conversation id");
      }
      yield* openConfigure(page);
      yield* replaceAgent(page, OTHER_MOUNTED_AGENT);
      yield* applyConfigure(page);
      yield* page.until("new chat", (one) => one.shows("No messages yet."));
      yield* page.press("[exit]");
      yield* awaited("first command closed", () => page.repl.outcome() !== undefined);
      return { execution: read.execution, older: id };
    });

    yield* usePosixSidekickTransport(process.platform);
    const acpHome = yield* until(realpath(yield* useTemporary("xmd-wheel-prev-acp-")));
    yield* until(chmod(acpHome, 0o700));
    const acpPath = join(acpHome, "attachment.json");
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      sidekickAcp: acpPath,
      size: { columns: 160, rows: 36 },
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until(
      "previous chat read-only",
      (one) => one.shows("[Back to current chat]") && one.found("Old row 64", SIDEKICK_PANE) > 0,
    );
    const tailCell = page.screen().locate("Old row 64", SIDEKICK_PANE);
    yield* ticks(page, "up", tailCell, 30);
    expect(page.screen().found("Old row 00", SIDEKICK_PANE)).toBeGreaterThan(0);
    const oldCell = page.screen().locate("Old row 00", SIDEKICK_PANE);
    yield* wheel(page, "down", oldCell);
    expect(page.screen().found("Old row 00", SIDEKICK_PANE)).toBe(0);
    yield* wheel(page, "up", oldCell);
    expect(page.screen().shows("Old row 00")).toBe(true);
    const inspected = page
      .screen()
      .rows.filter((row) => row.includes("Old row"))
      .map((row) => row.slice(row.lastIndexOf("Old row")));
    // Current chat streams in the background while the older chat stays pinned.
    host.fake.script({
      deltas: [
        `<Output>${Array.from({ length: 60 }, (_, at) => `New row ${String(at).padStart(2, "0")}`).join("\n")}`,
        "\nNew live tail</Output>",
      ],
      holdsEachPiece: true,
    });
    const descriptor = JSON.parse(yield* readTextFile(acpPath)) as { readonly cwd: string };
    const attached = (yield* requestAttachment(acpPath, {
      method: "attach",
      cwd: descriptor.cwd,
    })) as { readonly attachment: string };
    const streaming = yield* spawn(() =>
      requestAttachment(acpPath, {
        method: "prompt",
        attachment: attached.attachment,
        text: "new-current",
      }),
    );
    yield* host.fake.streamingTurns(1);
    host.fake.releaseDeltas();
    yield* streaming;
    expect(
      page
        .screen()
        .rows.filter((row) => row.includes("Old row"))
        .map((row) => row.slice(row.lastIndexOf("Old row"))),
    ).toEqual(inspected);
    expect(page.screen().shows("New row 59")).toBe(false);
    expect(page.screen().shows("New live tail")).toBe(false);
    expect(page.screen().shows("[Back to current chat]")).toBe(true);
    yield* ticks(page, "down", oldCell, 30);
    expect(page.screen().shows("Old row 64")).toBe(true);
    yield* page.press("[Back to current chat]");
    yield* page.until(
      "current restored",
      (one) => !one.shows("[Back to current chat]") && one.shows("New live tail"),
    );
    expect(host.fake.prompts).toHaveLength(1);
    absentButtons(page);
  });
});
