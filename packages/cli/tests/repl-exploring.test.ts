import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  explorationOf,
  explores,
  type ReplReceiptText,
  type ReplResponseOperation,
} from "../src/repl/exploring.ts";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { inlineFailure, paneLines, sendMessage, sidekickIdle } from "./support/screen-journeys.ts";

function ran(
  component: string,
  given: unknown = {},
  status: ReplResponseOperation["status"] = "ok",
): ReplResponseOperation {
  return { component, arguments: given, status };
}

function said(
  operations: readonly ReplResponseOperation[],
  receipt: Partial<ReplReceiptText> = {},
): string | undefined {
  return explorationOf(operations, { packet: "", ...receipt })?.text;
}

describe("What an exploring row says", () => {
  it("fills fixed sentences from what each command recorded", function* () {
    const cases: readonly [ReplResponseOperation, string, string][] = [
      [
        ran("REPL.Search", { query: "Count zero", scope: "files" }),
        '<REPL.Search query="Count zero" scope="files" />',
        'Searched files for "Count zero"',
      ],
      [
        ran("REPL.Search", { query: "Count zero" }),
        '<REPL.Search query="Count zero" />',
        'Searched files and history for "Count zero"',
      ],
      [
        ran("REPL.Search", { query: "Count zero", scope: "chat" }),
        '<REPL.Search query="Count zero" scope="chat" />',
        'Searched earlier chats for "Count zero"',
      ],
      [
        ran("REPL.File.Read", { request: { path: "src/usage.ts" } }),
        '<REPL.File.Read request={{"path":"src/usage.ts"}} />',
        "Read src/usage.ts",
      ],
      [ran("REPL.InspectImage", { path: "a.png" }), "", "Looked at an image"],
      [
        ran("REPL.ImportAsset", { source: "/known/a.png", destination: "assets/a.png" }),
        '<REPL.ImportAsset source="/known/a.png" destination="assets/a.png" />',
        "Imported an image",
      ],
      [
        ran("REPL.ImportAsset", { source: "/known/a.html", destination: "assets/a.html" }),
        '<REPL.ImportAsset source="/known/a.html" destination="assets/a.html" />',
        "Imported a file",
      ],
      [
        ran("REPL.Entry.Output", { entry: 499 }),
        "<REPL.Entry.Output entry={499} />",
        "Read Round 499's output",
      ],
      [
        ran("REPL.Entry.Journal", { entry: 499 }),
        "<REPL.Entry.Journal entry={499} />",
        "Checked Round 499's history",
      ],
      [ran("REPL.Chat"), "<REPL.Chat />", "Looked through earlier chats"],
      [ran("REPL.Bindings"), "<REPL.Bindings />", "Ran REPL.Bindings"],
      [ran("Guide.Entries"), "<Guide.Entries />", "Ran Guide.Entries"],
    ];
    expect(cases.map(([operation, source]) => said([operation], { source }))).toEqual(
      cases.map(([, , sentence]) => sentence),
    );
  });

  it("leaves out a value the receipt does not show", function* () {
    const search = ran("REPL.Search", { query: "hunter2", scope: "files" });
    const read = ran("REPL.File.Read", { request: { path: "private/key.txt" } });
    const output = ran("REPL.Entry.Output", { entry: 7 });
    expect(said([search], { source: "<REPL.Search query={secret} scope={where} />" })).toBe(
      "Searched saved text",
    );
    expect(said([search])).toBe("Searched saved text");
    expect(said([read], { source: "<REPL.File.Read request={wanted} />" })).toBe("Read a file");
    expect(said([output], { source: "<REPL.Entry.Output entry={which} />" })).toBe(
      "Read a Round's output",
    );
    expect(said([output], { source: "<REPL.Entry.Output entry={77} />" })).toBe(
      "Read a Round's output",
    );
    // The packet is what the receipt's Output shows, so what it names is shown.
    expect(said([read], { packet: '{"source":{"path":"private/key.txt"}}' })).toBe(
      "Read private/key.txt",
    );
  });

  it("says that a command failed", function* () {
    const source = '<REPL.File.Read request={{"path":"usage.ts"}} /><REPL.Search query="lost" />';
    const read = ran("REPL.File.Read", { request: { path: "usage.ts" } }, "failed");
    expect(said([read], { source })).toBe("Couldn't read usage.ts");
    expect(said([ran("REPL.Search", { query: "lost" }, "failed")], { source })).toBe(
      'Couldn\'t search files and history for "lost"',
    );
    expect(said([ran("REPL.Bindings", {}, "failed")])).toBe("REPL.Bindings failed");
    const both = explorationOf([ran("REPL.Bindings"), read], {
      source,
      packet: "## REPL.File.Read\n\nREPL.File.Read failed: no such file",
    });
    expect(both).toEqual({
      text: "Ran REPL.Bindings; Couldn't read usage.ts",
      short: "Ran 2 commands, 1 failed",
    });
  });

  it("does not describe a response that did more than read", function* () {
    const read = ran("REPL.Bindings");
    for (const other of [
      ran("Sidekick.Todo"),
      ran("REPL.EntryInput", { source: "draft" }),
      ran("REPL.Submit"),
      ran("REPL.Test", { path: "components" }),
      ran("Elicit", { message: "Which?" }),
      ran("Parcel.Seal"),
      ran("REPL.Search", { query: "lost" }, "unfinished"),
    ]) {
      expect(explores([read, other])).toBe(false);
      expect(said([read, other])).toBe(undefined);
    }
    expect(said([])).toBe(undefined);
    // Submit was refused before it was recorded, so only the packet has it.
    expect(
      said([read], { packet: "## REPL.Submit\n\nREPL.Submit refused: a Round is running" }),
    ).toBe(undefined);
  });
});

describe("Automatic turns outside an exploring group", () => {
  it("keeps a change and an unfinished turn on their own rows and ends the group", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    page.repl.fake.script({ reply: "<REPL.Bindings />\n" });
    page.repl.fake.script({ reply: "<REPL.EntryInput>Later.</REPL.EntryInput>\n" });
    page.repl.fake.script({ reply: "<REPL.Bindings />\n" });
    page.repl.fake.script({ reply: "", failure: "The provider stopped." });
    yield* sendMessage(page, "look around");
    yield* inlineFailure(page);
    const settled = yield* page.until(
      "the failed automatic turn",
      (one) => sidekickIdle(one) && one.shows("↳ × Sidekick reply failed"),
    );
    const rows = paneLines(settled)
      .map((row) => row.trim())
      .filter((row) => /^\[S\]|↳/.test(row));
    expect(rows.slice(0, 4)).toEqual([
      "[S] Explored",
      "↳ Ran REPL.Bindings",
      "[S] Automatic feedback",
      "↳ [X] REPL.EntryInput result sent to Sidekick",
    ]);
    // A step of its own, with the whole reason under it.
    expect(rows.at(-1)).toBe("↳ × Sidekick reply failed");
    const lines = paneLines(settled).map((row) => row.trim());
    expect(lines[lines.indexOf("↳ × Sidekick reply failed") + 1]).toBe("The provider stopped.");
    expect(rows.filter((row) => row === "[S] Explored")).toHaveLength(1);
    expect(settled.shows("Exploring")).toBe(false);
  });
});

describe("Sidekick's steps under a Round", () => {
  /** The foreground of the cell where this text starts in the Sidekick pane. */
  function* inkOf(page: ReplPage, said: string): Operation<number | undefined> {
    const at = page.screen().locate(said);
    return page.repl.terminal.screen?.styleAt(at.column, at.row).foreground;
  }

  it("lists a failed start after a reply without an Automatic feedback heading", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    page.repl.fake.script({ reply: "<Output>Checking.</Output>\n<REPL.Bindings />\n" });
    page.repl.fake.script({ reply: "<REPL.Submit />\n" });
    page.repl.fake.script({ reply: "<Output>Done.</Output>\n" });
    yield* sendMessage(page, "look around");
    const settled = yield* page.until(
      "the reply after the refused Submit",
      (one) => sidekickIdle(one) && one.shows("Done."),
    );
    const rows = paneLines(settled)
      .map((row) => row.trim())
      .filter((row) => /^\[S\]|↳/.test(row));
    expect(rows).toEqual([
      "[S] Checking.",
      "[S] Explored",
      "↳ Ran REPL.Bindings",
      "↳ × Couldn’t start the next Round",
      "[S] Done.",
    ]);
  });

  it("brightens an open receipt's row and returns focus to it on Escape", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    page.repl.fake.script({ reply: "<Output>Checking.</Output>\n<REPL.Bindings />\n" });
    page.repl.fake.script({ reply: "<Output>Done.</Output>\n" });
    yield* sendMessage(page, "look around");
    yield* page.until("the reply", (one) => sidekickIdle(one) && one.shows("Done."));
    expect(yield* inkOf(page, "↳ Ran REPL.Bindings")).toBe(REPL_PALETTE.feedbackReceipt);
    yield* page.press("↳ Ran REPL.Bindings");
    yield* page.until("the receipt", (one) => one.shows("Receipt · turn"));
    expect(yield* inkOf(page, "↳ Ran REPL.Bindings")).toBe(REPL_PALETTE.heading);
    yield* page.key("Escape");
    const back = yield* page.until(
      "the chat row that opened it",
      (one) => !one.shows("Receipt · turn") && one.focuses("↳ Ran REPL.Bindings"),
    );
    expect(back.shows("Done.")).toBe(true);
    expect(yield* inkOf(page, "↳ Ran REPL.Bindings")).not.toBe(REPL_PALETTE.feedbackReceipt);
  });

  it("keeps Exploring cyan where a narrow row says the shorter sentence", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    page.repl.fake.script({
      reply: "<REPL.EntryInput>Count.</REPL.EntryInput>\n<REPL.Submit />\n",
    });
    page.repl.fake.script({
      reply:
        "<REPL.Entry.Output entry={1} />\n<REPL.Entry.Journal entry={1} />\n<REPL.Bindings />\n",
    });
    // The read above is listed once the next turn has received it.
    page.repl.fake.script({ reply: "<REPL.Bindings />\n" });
    page.repl.fake.script({ held: true, reply: "<Output>Done.</Output>\n" });
    yield* sendMessage(page, "count");
    yield* page.repl.fake.holdingTurns(1);
    yield* page.resize({ columns: 72, rows: 20 });
    yield* page.until("the shorter exploring row", (one) =>
      one.shows("↳ Exploring · Ran 3 commands"),
    );
    const at = page.screen().locate("Exploring · Ran 3 commands");
    expect(page.repl.terminal.screen?.styleAt(at.column, at.row).foreground).toBe(
      REPL_PALETTE.lifecycleActive,
    );
    page.repl.fake.releaseTurn();
    yield* page.until("the reply", (one) => sidekickIdle(one) && one.shows("Done."));
  });
});
