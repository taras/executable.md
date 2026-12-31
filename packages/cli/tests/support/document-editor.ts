/** Shared steps for a mounted document editor, driven as a person drives it. */

import { join, dirname } from "node:path";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { editorPlugin } from "../../src/repl/editor/plugin.ts";
import { useTemporary } from "../fixtures/repl/issue-883/sidekick-harness.ts";
import { useReplPage } from "./repl-page.ts";
import type { ReplPage, ScreenReading } from "./repl-page.ts";
import { intoComposer, typed } from "./screen-journeys.ts";

/** The dimensions the document editor's layouts are specified at. */
export const EDITOR_SIZES = [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
] as const;

export const DOCUMENT_PATH = "docs/release.md";

export interface MountedDocument {
  readonly page: ReplPage;
  /** The project file behind the document. */
  readonly file: string;
}

/** Focus the Sidekick message box at any size. */
export function* intoSidekick(page: ReplPage): Operation<void> {
  if (page.screen().size.columns >= 120) {
    return yield* intoComposer(page);
  }
  yield* page.press("Sidekick", { onRow: "Sessions" });
  const shown = yield* page.until("the Sidekick view", (one) => one.shows("scribe   ∞"));
  const agent = shown.locate("scribe   ∞");
  yield* page.click({ row: agent.row + 2, column: agent.column + 2 });
  yield* page.after(shown.index);
}

/** Send one Sidekick message whose replies are scripted, and wait for its answer. */
export function* tellSidekick(
  page: ReplPage,
  message: string,
  replies: readonly string[],
  answer: string,
): Operation<void> {
  for (const reply of [...replies, `<Output>${answer}</Output>`]) {
    page.repl.fake.script({ reply });
  }
  yield* intoSidekick(page);
  yield* typed(page, message);
  yield* page.press("Send");
  yield* page.until(answer, (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
  if (page.screen().size.columns < 120) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
}

/** Mount the REPL over a project holding one document, and open it. */
export function* openDocument(
  size: { readonly columns: number; readonly rows: number },
  source: string,
): Operation<MountedDocument> {
  const project = yield* useTemporary("xmd-document-editor-");
  const file = join(project, DOCUMENT_PATH);
  yield* ensureDir(dirname(file));
  yield* writeTextFile(file, source);
  const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
  yield* tellSidekick(
    page,
    "Open the document",
    [`<Editor.Open path=${JSON.stringify(DOCUMENT_PATH)} />`],
    "Ready.",
  );
  yield* page.until("the document's buttons", (one) => one.shows(" Undo "));
  return { page, file };
}

/** The blank rows above a document's text, and below it. */
export function documentSpacing(shown: ScreenReading): number {
  return shown.size.columns >= 120 ? 1 : 0;
}

/** The first and last screen rows of the document's text. */
export function documentRows(shown: ScreenReading): { readonly from: number; readonly to: number } {
  const pane = documentPane(shown);
  const from = shown.locate(DOCUMENT_PATH, { within: pane }).row + 2 + documentSpacing(shown);
  const actions = shown.rows.findIndex((row, at) => at > from && /Copy link| Undo /.test(row));
  return { from, to: actions - 1 - documentSpacing(shown) };
}

/** The columns the document's pane is drawn in. */
export function documentPane(shown: ScreenReading) {
  const row = shown.rows.findIndex((one) => / Undo /.test(one));
  const text = shown.rows[row] ?? "";
  const at = text.indexOf(" Undo ");
  const left = text.lastIndexOf("│", at) + 1;
  const right = text.indexOf("│", at);
  return {
    top: 0,
    bottom: shown.rows.length,
    left,
    right: right < 0 ? shown.size.columns : right,
  };
}

/** What the line-number gutter shows on every row of the text, top to bottom. */
export function gutter(shown: ScreenReading): readonly string[] {
  const { from, to } = documentRows(shown);
  const { left } = documentPane(shown);
  return shown.rows.slice(from, to + 1).map((row) => row.slice(left, left + 5));
}
