import { createContext } from "effection";
import type { Operation, Result, Stream } from "effection";
import type { HostFilesAccess } from "@executablemd/runtime";
import type { ReplCaret, ReplCaretRange } from "./caret.ts";
import type { createPassageQuestion, PassageProgram } from "./editor/passage.ts";

/** The mounted field the document is edited in, which is never the draft's. */
export const DOCUMENT_INPUT = "document:input";

/** The mounted inline instruction field for changing a selected passage. */
export const DOCUMENT_ASK_INPUT = "document:ask:input";

/** The mounted button that starts a change to the selected passage. */
export const DOCUMENT_PASSAGE_TRIGGER = "document:passage:control:ask-start";

/** The mounted button that starts a question about the selected passage. */
export const DOCUMENT_QUESTION_TRIGGER = "document:passage:control:question-start";

/** The tray button that opens Sidekick's loop. */
export const LOOP_BUTTON = "loop";

/** One of the editor's own controls, as the pane draws and offers it. */
export interface ReplDocumentControl {
  readonly id: string;
  readonly label: string;
  readonly role: "button" | "commit" | "discard";
  readonly available: boolean;
}

/** The passage change state drawn at or below the document text when active or selectable. */
export type ReplDocumentPassage =
  | {
      readonly kind: "ready";
      readonly range: ReplCaretRange;
      readonly controls: readonly ReplDocumentControl[];
    }
  | {
      readonly kind: "drafting";
      readonly range: ReplCaretRange;
      readonly caret: ReplCaret;
      readonly question?: true;
      readonly notice?: string;
      readonly controls: readonly ReplDocumentControl[];
    }
  | {
      readonly kind: "running";
      readonly range: ReplCaretRange;
      /** The source lines the passage covers, one-based with both ends included. */
      readonly span: { readonly from: number; readonly to: number };
      readonly state: "queued" | "held" | "working" | "cancelled" | "failed";
      readonly status: string;
      /** The same in fewer words, for a status that stays on one row beside its buttons. */
      readonly short: string;
      /** When Sidekick started on it, by the host clock in seconds. */
      readonly started?: number;
      /** Why it failed. */
      readonly reason?: string;
      readonly controls: readonly ReplDocumentControl[];
    }
  | {
      readonly kind: "conflict";
      readonly range: ReplCaretRange;
      readonly span: { readonly from: number; readonly to: number };
      readonly replacement: string;
      readonly controls: readonly ReplDocumentControl[];
    };

/** Source lines the gutter marks, or the edge of one where lines beside it were deleted. */
export interface ReplDocumentMark {
  /** One-based, both ends included. */
  readonly from: number;
  readonly to: number;
  readonly kind: "changed" | "deleted-above" | "deleted-below";
}

/** Why the document's last action did not do what it says. */
export interface ReplDocumentNotice {
  readonly text: string;
  /** The same in fewer words, for the smallest layout. */
  readonly short?: string;
  /** What it is about: something refused, text that cannot be formatted, or an unsaved change. */
  readonly about: "refusal" | "format" | "unsaved" | "loop-waiting" | "loop-refused";
  /** The one-based source line it is about, where it names one. */
  readonly line?: number;
}

/** The open document as its owner last left it. */
export interface ReplDocumentReading {
  readonly path: string;
  /** What stands in its heading in place of the path. */
  readonly title?: string;
  /** Which loop is in use, when the document is Sidekick's loop. */
  readonly loop?: "default" | "customized";
  /** Where the document is about to be saved, while the person writes that. */
  readonly savingTo?: ReplCaret;
  readonly edited: boolean;
  /** The live text, and where its caret and selection are. */
  readonly caret: ReplCaret;
  /** Current one-based source line of the caret, independent of soft wrap. */
  readonly line: number;
  /** Which text was loaded, so an edit meant for one reaches no later one. */
  readonly loaded: number;
  /** Which opening this is, so a view left behind is told from one asked for again. */
  readonly opening: number;
  readonly controls: readonly ReplDocumentControl[];
  /** True when the controls represent a prompt or conflict instead of ordinary editor actions. */
  readonly prompting?: boolean;
  /** Change trigger, inline instruction, status or conflict below the passage. */
  readonly passage?: ReplDocumentPassage;
  readonly notice?: ReplDocumentNotice;
  /** What Sidekick changed since the person last edited or saved. */
  readonly changed?: { readonly marks: readonly ReplDocumentMark[]; readonly summary: string };
  /** A question standing in place of the text until one of the controls answers it. */
  readonly question?: string;
}

/** Result of opening or revealing a project document by deep-link route. */
export interface ReplDocumentOpenOutcome {
  readonly path: string;
  readonly status: "opened" | "revealed" | "prompted";
  /** One-based source line navigated to, when requested and available in the document. */
  readonly line?: number;
}

/** One edit made in the document's field. */
export type ReplDocumentEdit =
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "erase" }
  | { readonly kind: "move-caret"; readonly caret: ReplCaret };

/**
 * What the Round pane and the bundled document editor share.
 *
 * The editor owns the text, its caret, what an edit does to them, and saving. The
 * pane owns whether the document is the view on screen and where focus is, so the
 * editor is told nothing about the pane and offers no way to move it.
 */
export interface ReplDocumentMount {
  readonly current: ReplDocumentReading | undefined;
  /** What changed without a key pressed in the pane announcing it. */
  readonly changes: Stream<void, never>;
  edit(edit: ReplDocumentEdit): void;
  /** Edit the text the editor is asking for: a passage's instruction, or a path to save to. */
  editAsk?(edit: ReplDocumentEdit): void;
  /** Connect the live passage program once Sidekick dispatch is initialized. */
  connectPassage?(
    program: PassageProgram,
    question?: ReturnType<typeof createPassageQuestion>,
  ): void;
  /** Use one of the reading's controls. */
  use(control: string): Operation<void | "question-sent">;
  /** Open or reveal a project document from a deep-link route, preserving unsaved edits. */
  openLocation?(path: string, line?: number): Operation<Result<ReplDocumentOpenOutcome>>;
  /** Flush pending unsaved-document recovery work before leaving the session. */
  flush?(): Operation<void>;
}

export const ReplDocument = createContext<ReplDocumentMount | undefined>(
  "executablemd.cli.repl.document",
  undefined,
);

/** The project files a Sidekick reply may read, or none where it may read none. */
export const ReplProjectAccess = createContext<HostFilesAccess | undefined>(
  "executablemd.cli.repl.project-access",
  undefined,
);
