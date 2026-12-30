import { content, formDispatcher, parseJson } from "@executablemd/core";
import type { FunctionComponent, Json } from "@executablemd/core";
import type { IdentityClaimant, IdentityComponent } from "@executablemd/core/host";
import { createDurableOperation } from "@executablemd/durable-streams";
import type { Operation } from "effection";
import { DocumentPatchError, extractFencedDiff } from "./patch.ts";
import { Editor, EditorError } from "./service.ts";

const EDITOR_GENERATED = {
  "self-closing": {
    identity: "https://executable.md/components/repl/sidekick/editor/read",
    effect: "read",
  },
  paired: {
    identity: "https://executable.md/components/repl/sidekick/editor/patch",
    effect: "write",
  },
} as const;

export function editorDeclaration(): IdentityComponent {
  return {
    name: "Editor",
    origin: "@executablemd/cli:repl/editor",
    props: {
      type: "object",
      properties: { path: { type: "string", minLength: 1 } },
      required: ["path"],
      additionalProperties: false,
    },
    forms: ["self-closing", "paired"],
    generated: EDITOR_GENERATED,
    description:
      'Read the open document\'s live text, path and save state with `<Editor path="docs/release.md" />`. Apply one fenced unified diff in paired `<Editor path="docs/release.md">…</Editor>` (same format as `File.Patch`; insertion-only hunks in a non-empty document require surrounding context). Refuses if the named file is not open or the diff no longer matches.',
    context:
      "One fenced unified diff for the open document. Indent the fence by two spaces inside the tag; include surrounding context for insertions in a non-empty document.",
    factory: editorBody,
  };
}

function editorBody(claim: IdentityClaimant): FunctionComponent {
  return formDispatcher({
    forms: "both",
    "self-closing": function* (props, invocation): Operation<Json> {
      const path = props.path;
      if (typeof path !== "string") {
        throw new EditorError("Editor requires the path of the open document.");
      }
      const name = yield* claim(invocation);
      const stored = yield createDurableOperation<Json>(
        { type: "editor_read", name, path },
        function* () {
          const editor = yield* Editor.get();
          if (editor === undefined) {
            throw new EditorError("Editor requires an initialized live REPL session.");
          }
          return parseJson(yield* editor.read(path));
        },
      );
      return parseJson(stored);
    },
    paired: function* (props, invocation): Operation<Json> {
      const path = props.path;
      if (typeof path !== "string") {
        throw new EditorError("Editor requires the path of the open document.");
      }
      const name = yield* claim(invocation);
      let diff: string;
      try {
        diff = extractFencedDiff(yield* content());
      } catch (error) {
        if (error instanceof DocumentPatchError) {
          throw new EditorError(error.message, { cause: error });
        }
        throw error;
      }
      const stored = yield createDurableOperation<Json>(
        { type: "editor_patch", name, path, diff },
        function* () {
          const editor = yield* Editor.get();
          if (editor === undefined) {
            throw new EditorError("Editor requires an initialized live REPL session.");
          }
          return parseJson(yield* editor.patch(path, diff));
        },
      );
      return parseJson(stored);
    },
  });
}

export function editorOpenDeclaration(): IdentityComponent {
  return {
    name: "Editor.Open",
    origin: "@executablemd/cli:repl/editor",
    props: {
      type: "object",
      properties: { path: { type: "string", minLength: 1 } },
      required: ["path"],
      additionalProperties: false,
    },
    forms: ["self-closing"],
    generated: {
      "self-closing": {
        identity: "https://executable.md/components/repl/sidekick/editor/open",
        effect: "read",
      },
    },
    description:
      'Open one project text file for the person to edit in Rounds, beside this chat, with `<Editor.Open path="docs/release.md" />`. The path is relative to the project and follows the same rules as `<REPL.File.Read>`. It does not show you the text. If another file is open with unsaved edits, the person is asked first, and the result says what they chose. Open `sidekick:loop` for the loop you repeat, which is an XMD document of its own; read and patch it as `<Editor path="sidekick:loop">`. A change to it waits for the person to save it.',
    factory: openBody,
  };
}

function openBody(claim: IdentityClaimant): FunctionComponent {
  return formDispatcher({
    forms: "self-closing",
    *fn(props, invocation): Operation<Json> {
      const path = props.path;
      if (typeof path !== "string") {
        throw new EditorError("Editor.Open requires the path of the file to open.");
      }
      const name = yield* claim(invocation);
      const stored = yield createDurableOperation<Json>(
        { type: "editor_open", name, path },
        function* () {
          const editor = yield* Editor.get();
          if (editor === undefined) {
            throw new EditorError("Editor.Open requires an initialized live REPL session.");
          }
          return yield* editor.open(path);
        },
      );
      return parseJson(stored);
    },
    refuse: () => new EditorError("Write Editor.Open as a self-closing tag."),
  });
}
