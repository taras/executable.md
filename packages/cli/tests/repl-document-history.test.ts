import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { selectedText } from "../src/repl/caret.ts";
import type { ReplCaret } from "../src/repl/caret.ts";
import type { ReplDocumentEdit } from "../src/repl/document-mount.ts";
import { applyEdit, applyPatchEdit, NO_HISTORY, redo, undo } from "../src/repl/editor/history.ts";
import type { EditHistory } from "../src/repl/editor/history.ts";
import {
  applyDocumentPatch,
  DocumentPatchError,
  extractFencedDiff,
  formatChangedLines,
  mapCaretThroughSpans,
} from "../src/repl/editor/patch.ts";

type Edit = Exclude<ReplDocumentEdit, { readonly kind: "move-caret" }>;

function type(text: string): Edit {
  return { kind: "type", text };
}

interface Edited {
  readonly caret: ReplCaret;
  readonly history: EditHistory;
}

function after(caret: ReplCaret, edits: readonly Edit[]): Edited {
  let held: Edited = { caret, history: NO_HISTORY };
  for (const edit of edits) {
    held = applyEdit(held.caret, held.history, edit);
  }
  return held;
}

/** Every text on the way back to the first, oldest last. */
function undone(held: Edited): string[] {
  const texts = [held.caret.value];
  while (held.history.past.length > 0) {
    held = undo(held.caret, held.history);
    texts.push(held.caret.value);
  }
  return texts;
}

describe("Document history", () => {
  // deno-lint-ignore require-yield
  it("undoes a word, a line break and an erased run at a time", function* () {
    const start = { value: "end", offset: 0 };
    const typing = after(start, [..."an old\nx"].map(type));
    expect(undone(typing)).toEqual(["an old\nxend", "an old\nend", "an oldend", "an end", "end"]);
    const erased = after({ value: "one two", offset: 7 }, [
      { kind: "erase" },
      { kind: "erase" },
      type("o"),
    ]);
    expect(undone(erased)).toEqual(["one to", "one t", "one two"]);
  });

  // deno-lint-ignore require-yield
  it("puts back a replaced selection with the selection, and drops redo after a new edit", function* () {
    const selected = { value: "keep this text", offset: 9, anchor: 5 };
    const replaced = after(selected, [type("that")]);
    const back = undo(replaced.caret, replaced.history);
    expect(back.caret).toEqual(selected);
    const again = redo(back.caret, back.history);
    expect(again.caret).toEqual({ value: "keep that text", offset: 9 });
    const edited = applyEdit(back.caret, back.history, { kind: "erase" });
    expect(edited.caret.value).toBe("keep  text");
    expect(edited.history.future).toEqual([]);
  });

  // deno-lint-ignore require-yield
  it("records nothing for an edit that changes nothing", function* () {
    const start = { value: "text", offset: 0 };
    expect(after(start, [{ kind: "erase" }, type("")]).history.past).toEqual([]);
  });

  // deno-lint-ignore require-yield
  it("records a multi-hunk patch as one non-coalescing undo step and restores caret on undo and redo", function* () {
    const start: ReplCaret = { value: "one\ntwo\nthree\nfour\n", offset: 8 };
    const typed = applyEdit(start, NO_HISTORY, type("!"));
    const diff = [
      "@@ -1,4 +1,4 @@",
      "-one",
      "+ONE",
      " two",
      " !three",
      "-four",
      "+FOUR",
      "",
    ].join("\n");
    const applied = applyDocumentPatch(typed.caret.value, diff, "docs/note.md");
    const nextCaret = mapCaretThroughSpans(typed.caret, applied.text, applied.spans);
    const patched = applyPatchEdit(typed.caret, typed.history, nextCaret, applied.spans);
    expect(patched.caret.value).toBe("ONE\ntwo\n!three\nFOUR\n");
    expect(patched.caret.offset).toBe(typed.caret.offset);
    expect(patched.history.open).toBe(false);

    const typedAfter = applyEdit(patched.caret, patched.history, type("?"));
    expect(typedAfter.caret.value).toBe("ONE\ntwo\n!?three\nFOUR\n");

    const undoTypingAfter = undo(typedAfter.caret, typedAfter.history);
    expect(undoTypingAfter.caret).toEqual(patched.caret);

    const undoPatch = undo(undoTypingAfter.caret, undoTypingAfter.history);
    expect(undoPatch.caret).toEqual(typed.caret);

    const redoPatch = redo(undoPatch.caret, undoPatch.history);
    expect(redoPatch.caret).toEqual(patched.caret);

    const undoTypingBefore = undo(undoPatch.caret, undoPatch.history);
    expect(undoTypingBefore.caret).toEqual(start);
  });

  // deno-lint-ignore require-yield
  it("retains only changed spans for multi-hunk patches without copying unchanged interiors", function* () {
    const middleLines = Array.from(
      { length: 1000 },
      (_, i) => `unchanged middle line ${String(i).padStart(4, "0")} padding text`,
    );
    const source = ["top line", ...middleLines, "bottom line", ""].join("\n");
    expect(source.length).toBeGreaterThan(35_000);

    const marker = "unchanged middle line 0500";
    const selStart = source.indexOf(marker);
    const selEnd = selStart + marker.length;
    const beforeCaret: ReplCaret = {
      value: source,
      anchor: selEnd,
      offset: selStart,
      backward: true,
    };

    const diff = [
      "@@ -1,2 +1,2 @@",
      "-top line",
      "+TOP LINE REPLACED",
      " unchanged middle line 0000 padding text",
      "@@ -1001,2 +1001,2 @@",
      " unchanged middle line 0999 padding text",
      "-bottom line",
      "+BOTTOM",
      "",
    ].join("\n");
    const applied = applyDocumentPatch(source, diff, "docs/large.md");
    const nextCaret = mapCaretThroughSpans(beforeCaret, applied.text, applied.spans);
    const patched = applyPatchEdit(beforeCaret, NO_HISTORY, nextCaret, applied.spans);

    // Retained undo entry stores only the two changed blocks, not the ~45 KB interior.
    expect(patched.history.past).toHaveLength(1);
    expect(patched.history.past[0].spans).toHaveLength(2);
    expect(JSON.stringify(patched.history.past).length).toBeLessThan(512);
    expect(selectedText(patched.caret)).toBe(marker);
    expect(patched.caret.backward).toBe(true);

    // Atomic Undo restores the entire document and backward selection; Redo reapplies both hunks.
    const undoneOnce = undo(patched.caret, patched.history);
    expect(undoneOnce.caret).toEqual(beforeCaret);
    const redoneOnce = redo(undoneOnce.caret, undoneOnce.history);
    expect(redoneOnce.caret).toEqual(patched.caret);
  });

  // deno-lint-ignore require-yield
  it("preserves surrogate pairs in patch undo and ignores no-op patches", function* () {
    const before: ReplCaret = { value: "😀a\n", offset: 0 };
    const applied = applyDocumentPatch(before.value, "@@ -1 +1 @@\n-😀a\n+😁a\n", "docs/emoji.md");
    const afterCaret = mapCaretThroughSpans(before, applied.text, applied.spans);
    const patched = applyPatchEdit(before, NO_HISTORY, afterCaret, applied.spans);
    expect(undo(patched.caret, patched.history).caret).toEqual(before);
    expect(redo(before, { past: [], future: patched.history.past, open: false }).caret).toEqual(
      afterCaret,
    );
    expect(applyPatchEdit(before, NO_HISTORY, before, []).history.past).toEqual([]);
  });
});

describe("Document patch helpers", () => {
  // deno-lint-ignore require-yield
  it("extracts one fenced unified diff including inner fences and refuses malformed wrappers", function* () {
    expect(
      extractFencedDiff("\n```diff\n@@ -1 +1 @@\n-old\n+new\n```\n"),
    ).toBe("@@ -1 +1 @@\n-old\n+new\n");

    const nested = [
      "````diff",
      "@@ -1,3 +1,3 @@",
      " ```sh",
      "-echo old",
      "+echo new",
      " ```",
      "````",
    ].join("\n");
    expect(extractFencedDiff(nested)).toBe(
      "@@ -1,3 +1,3 @@\n ```sh\n-echo old\n+echo new\n ```\n",
    );

    expect(extractFencedDiff("~~~patch\n@@ -1 +1 @@\n-a\n+b\n~~~")).toBe(
      "@@ -1 +1 @@\n-a\n+b\n",
    );

    for (const bad of [
      "",
      "@@ -1 +1 @@\n-a\n+b\n",
      "```ts\n@@ -1 +1 @@\n-a\n+b\n```",
      "```diff\n@@ -1 +1 @@\n-a\n+b",
      "```diff\n@@ -1 +1 @@\n-a\n+b\n```\nextra",
      "```diff\n@@ -1 +1 @@\n-a\n+b\n```\n```diff\n@@ -1 +1 @@\n-a\n+b\n```",
    ]) {
      expect(() => extractFencedDiff(bad)).toThrow(DocumentPatchError);
    }
  });

  // deno-lint-ignore require-yield
  it("requires surrounding context for insertion-only hunks in non-empty documents but allows empty documents", function* () {
    const source = "alpha\nbeta\ngamma\n";
    for (const pureInsert of [
      "@@ -0,0 +1,1 @@\n+first\n",
      "@@ -1,0 +2,1 @@\n+middle\n",
      "@@ -3,0 +4,1 @@\n+last\n",
    ]) {
      expect(() => applyDocumentPatch(source, pureInsert, "docs/note.md")).toThrow(
        "insertion-only hunks require surrounding context",
      );
    }

    const atStart = applyDocumentPatch(source, "@@ -1,1 +1,2 @@\n+first\n alpha\n", "docs/note.md");
    expect(atStart.text).toBe("first\nalpha\nbeta\ngamma\n");
    expect(formatChangedLines(atStart.ranges)).toBe("1");

    const atEnd = applyDocumentPatch(source, "@@ -3,1 +3,2 @@\n gamma\n+last\n", "docs/note.md");
    expect(atEnd.text).toBe("alpha\nbeta\ngamma\nlast\n");
    expect(formatChangedLines(atEnd.ranges)).toBe("4");

    const intoEmpty = applyDocumentPatch("", "@@ -0,0 +1,2 @@\n+one\n+two\n", "docs/empty.md");
    expect(intoEmpty.text).toBe("one\ntwo\n");
    expect(formatChangedLines(intoEmpty.ranges)).toBe("1-2");
  });

  // deno-lint-ignore require-yield
  it("keeps caret and forward or backward selection anchored across edits above, below and adjacent", function* () {
    const source = "line 1\nline 2\nkeep me\nline 4\nline 5\n";
    const diff = [
      "@@ -1,2 +1,3 @@",
      "-line 1",
      "+line one longer",
      "+added",
      " line 2",
      "@@ -4,2 +5,2 @@",
      " line 4",
      "-line 5",
      "+line five",
      "",
    ].join("\n");
    const applied = applyDocumentPatch(source, diff, "docs/note.md");
    expect(formatChangedLines(applied.ranges)).toBe("1-2, 6");

    const keepStart = source.indexOf("keep me");
    const keepEnd = keepStart + "keep me".length;

    // Caret in untouched middle line shifts by upper hunk delta only.
    const movedCaret = mapCaretThroughSpans(
      { value: source, offset: keepStart + 2 },
      applied.text,
      applied.spans,
    );
    expect(applied.text.slice(movedCaret.offset, movedCaret.offset + 5)).toBe("ep me");

    // Forward selection stays on the exact selected text.
    const forward = mapCaretThroughSpans(
      { value: source, anchor: keepStart, offset: keepEnd },
      applied.text,
      applied.spans,
    );
    expect(selectedText(forward)).toBe("keep me");
    expect(forward.anchor).toBeLessThan(forward.offset);

    // Backward selection keeps both text and direction.
    const backward = mapCaretThroughSpans(
      { value: source, anchor: keepEnd, offset: keepStart, backward: true },
      applied.text,
      applied.spans,
    );
    expect(selectedText(backward)).toBe("keep me");
    expect(backward.anchor).toBeGreaterThan(backward.offset);
    expect(backward.backward).toBe(true);

    // A pure insertion right after a selection does not extend the selection.
    const adjacent = applyDocumentPatch(
      "keep\nnext\n",
      "@@ -1,2 +1,3 @@\n keep\n+inserted\n next\n",
      "docs/note.md",
    );
    const keepSelection = mapCaretThroughSpans(
      { value: "keep\nnext\n", anchor: 0, offset: 5 },
      adjacent.text,
      adjacent.spans,
    );
    expect(selectedText(keepSelection)).toBe("keep\n");
  });
});
