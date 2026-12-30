import { join, posix } from "node:path";
import { stat } from "@effectionx/fs";
import {
  createContext,
  createSignal,
  ensure,
  Err,
  Ok,
  race,
  resource,
  scoped,
  sleep,
  spawn,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result, Stream, Subscription, Task } from "effection";
import { Agent } from "@executablemd/agent/api";
import type { AgentPromptEvent } from "@executablemd/agent/api";
import { createSecretScanner, Elicitation, secretPolicy } from "@executablemd/core";
import type { SecretScanner } from "@executablemd/core";
import { retainsOptionalText } from "@executablemd/core/host";
import { API, parseFilesFailure, parseFileWriteFailure, useHostFiles } from "@executablemd/runtime";
import type { FilesReason } from "@executablemd/runtime";
import { caretFor, eraseAt, insertAt, reindentedCaret, selectionRange } from "../caret.ts";
import type { ReplCaret } from "../caret.ts";
import { ReplDocument, ReplProjectAccess } from "../document-mount.ts";
import { ReplClock } from "../frame.ts";
import type {
  ReplDocumentControl,
  ReplDocumentEdit,
  ReplDocumentMount,
  ReplDocumentNotice,
  ReplDocumentOpenOutcome,
  ReplDocumentPassage,
  ReplDocumentReading,
} from "../document-mount.ts";
import { SidekickLoop, unwritten } from "../sidekick/loop-file.ts";
import type { SidekickLoopFile } from "../sidekick/loop-file.ts";
import { LOOP_DOCUMENT } from "../sidekick/loop-record.ts";
import { loopProblemText } from "../sidekick/loop.ts";
import { formatDocument } from "./format.ts";
import { applyEdit, applyPatchEdit, NO_HISTORY, redo, undo } from "./history.ts";
import type { EditHistory, SpanChange } from "./history.ts";
import { passageRangeOf, shiftPassageAnchor } from "./passage.ts";
import { sidekickChanged } from "./sidekick-change.ts";
import type { SidekickChange } from "./sidekick-change.ts";
import type {
  createPassageQuestion,
  PassageAnchor,
  PassageProgram,
  PassageResult,
  PassageRun,
  PassageStatus,
} from "./passage.ts";
import {
  applyDocumentPatch,
  DocumentPatchError,
  formatChangedLines,
  mapCaretThroughSpans,
} from "./patch.ts";
import type { AppliedDocumentPatch, PatchSpan } from "./patch.ts";
import { EditorRecoveryRead, removeRecovery, sha256Text, writeRecovery } from "./recovery.ts";
import type { EditorRecoverySnapshot } from "./recovery.ts";

/** What the person is choosing between, in place of the editor's ordinary controls. */
type Asking = "close" | "changed" | "deleted" | "switch" | "path" | "replace";

/** A document that has no file yet, being given one. */
interface SavingAs {
  readonly caret: ReplCaret;
  /** What the person chose Save on the way to. */
  readonly then?: "close" | PendingSwitch;
  readonly notice?: ReplDocumentNotice;
}

interface PendingSwitch {
  readonly path: string;
  readonly line?: number;
}

type PassageState =
  | {
      readonly kind: "drafting";
      readonly anchor: PassageAnchor;
      readonly caret: ReplCaret;
      readonly question?: true;
      readonly notice?: string;
    }
  | {
      readonly kind: "starting";
      readonly id: number;
      readonly opening: number;
      readonly loaded: number;
      readonly path: string;
      readonly anchor: PassageAnchor;
      readonly caret: ReplCaret;
      readonly instruction: string;
      readonly question?: true;
    }
  | {
      readonly kind: "running";
      readonly id: number;
      readonly opening: number;
      readonly loaded: number;
      readonly path: string;
      readonly anchor: PassageAnchor;
      readonly instruction: string;
      readonly run: PassageRun;
      readonly status: Exclude<PassageStatus, { readonly state: "completed" }>;
      /** When Sidekick started on it, by the host clock in seconds. */
      readonly started?: number;
    }
  | {
      readonly kind: "conflict";
      readonly anchor: PassageAnchor;
      readonly replacement: string;
    };

interface OpenDocument {
  readonly path: string;
  /** The file's text when it was last read or written here, or undefined if disk changed before reopen. */
  readonly saved: string | undefined;
  /** SHA-256 hex digest of the exact on-disk saved base bytes. */
  readonly baseSha256: string;
  /** Whether every line of the file ends in CRLF, which the text here leaves out. */
  readonly crlf: boolean;
  readonly loaded: number;
  readonly opening: number;
  readonly caret: ReplCaret;
  /** Exact one-based source line of `caret.offset` in `caret.value`. */
  readonly line: number;
  readonly history: EditHistory;
  readonly passage?: PassageState;
  readonly asking?: Asking;
  readonly pendingSwitch?: PendingSwitch;
  readonly savingAs?: SavingAs;
  readonly notice?: ReplDocumentNotice;
  readonly sidekick?: SidekickChange;
}

export interface EditorReadResult {
  readonly path: string;
  readonly text: string;
  readonly saved: boolean;
}

export interface EditorPatchResult {
  readonly path: string;
  readonly saved: boolean;
  readonly lines?: string;
  readonly notice?: string;
}

interface EditorService extends ReplDocumentMount {
  /** Open one project file, and say what became of it. */
  open(path: string): Operation<string>;
  /** Read the open document's live text, path and save state. */
  read(path: string): Operation<EditorReadResult>;
  /** Apply one unified diff to the open document as a single edit. */
  patch(path: string, diff: string): Operation<EditorPatchResult>;
  /** Tell each Sidekick turn which document is open and whether it is saved. */
  installPrompt(): Operation<void>;
}

export class EditorError extends Error {
  override name = "EditorError";
}

export const Editor = createContext<EditorService | undefined>(
  "executablemd.cli.repl.editor",
  undefined,
);

const REFUSED: ReadonlyMap<FilesReason, string> = new Map<FilesReason, string>([
  ["missing", "does not exist"],
  ["directory", "is a directory"],
  ["special-file", "is not a regular file"],
  ["absolute-path", "is absolute, and the path must be relative to the project"],
  ["lexical-escape", "is outside the project"],
  ["resolved-escape", "is outside the project"],
  ["permission-denied", "is not a file Sidekick may read"],
]);

const CHANGED_ON_DISK = "Changed on disk";
const DELETED_ON_DISK = "Deleted on disk";
const NOT_NOW = "Not now";
const DISCARD = "Discard";
const SAVE_AND_OPEN = "Save and open";
const LOOP_TITLE = "Sidekick loop";
const PATH_KEYS: ReadonlyMap<string, string> = new Map([
  ["ask-cancel", "keep"],
  ["ask-send", "save-as"],
]);
const LOOP_SAVE_PATH = "sidekick-loop.md";
const DOCUMENT_SETTLE_MS = 150;
const DOCUMENT_POLL_MS = 200;
const DOCUMENT_RECONCILE_POLLS = 5;
const CHECKPOINT_DEBOUNCE_MS = 250;
const CHECKPOINT_MAX_WAIT_MS = 800;

function* fileStamp(path: string): Operation<string | undefined> {
  try {
    const info = yield* stat(path);
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  } catch {
    return undefined;
  }
}

function isEdited({ caret, saved }: OpenDocument): boolean {
  return saved === undefined || caret.value !== saved;
}

function desiredRecovery(document: OpenDocument | undefined): EditorRecoverySnapshot | undefined {
  if (document === undefined || !isEdited(document)) {
    return undefined;
  }
  const { path, caret, crlf, baseSha256 } = document;
  return {
    version: 1,
    path,
    text: caret.value,
    crlf,
    baseSha256,
    caret: {
      offset: caret.offset,
      ...(caret.anchor === undefined ? {} : { anchor: caret.anchor }),
      ...(caret.backward ? { backward: true } : {}),
    },
  };
}

function recoveryRelevantChanged(
  previous: OpenDocument | undefined,
  next: OpenDocument | undefined,
): boolean {
  const wasEdited = previous !== undefined && isEdited(previous);
  const nowEdited = next !== undefined && isEdited(next);
  if (!wasEdited && !nowEdited) {
    return false;
  }
  if (wasEdited !== nowEdited || previous === undefined || next === undefined) {
    return true;
  }
  return (
    previous.path !== next.path ||
    previous.loaded !== next.loaded ||
    previous.saved !== next.saved ||
    previous.baseSha256 !== next.baseSha256 ||
    previous.crlf !== next.crlf ||
    previous.caret.value !== next.caret.value ||
    previous.caret.offset !== next.caret.offset ||
    previous.caret.anchor !== next.caret.anchor ||
    previous.caret.backward !== next.caret.backward
  );
}

/** What the file holds when it holds this text. */
function onDisk(text: string, { crlf }: Pick<OpenDocument, "crlf">): string {
  return crlf ? text.replaceAll("\n", "\r\n") : text;
}

function refused(text: string): ReplDocumentNotice {
  return { text, about: "refusal" };
}

function button(
  id: string,
  label: string,
  role: ReplDocumentControl["role"] = "button",
  available = true,
): ReplDocumentControl {
  return { id, label, role, available };
}

function countNewlinesInRange(text: string, from: number, to: number): number {
  const start = Math.max(0, Math.min(from, text.length));
  const end = Math.max(start, Math.min(to, text.length));
  let total = 0;
  for (let at = start; at < end; at += 1) {
    if (text.charCodeAt(at) === 0x0a) {
      total += 1;
    }
  }
  return total;
}

function sourceLineAt(text: string, offset: number): number {
  return 1 + countNewlinesInRange(text, 0, offset);
}

function moveSourceLine(
  text: string,
  fromOffset: number,
  fromLine: number,
  toOffset: number,
): number {
  const target = Math.max(0, Math.min(toOffset, text.length));
  if (target === fromOffset) {
    return fromLine;
  }
  const distance = Math.abs(target - fromOffset);
  if (target < distance) {
    return 1 + countNewlinesInRange(text, 0, target);
  }
  return target > fromOffset
    ? fromLine + countNewlinesInRange(text, fromOffset, target)
    : fromLine - countNewlinesInRange(text, target, fromOffset);
}

function sourceLineAfterSpans(
  beforeOffset: number,
  beforeLine: number,
  spans: readonly SpanChange[],
  afterText: string,
  afterOffset: number,
): number {
  let offsetDelta = 0;
  let lineDelta = 0;
  let anchorAfter: number | undefined;
  let anchorLine: number | undefined;
  for (const span of spans) {
    const spanEnd = span.at + span.removed.length;
    if (spanEnd <= beforeOffset) {
      lineDelta +=
        countNewlinesInRange(span.inserted, 0, span.inserted.length) -
        countNewlinesInRange(span.removed, 0, span.removed.length);
      offsetDelta += span.inserted.length - span.removed.length;
      continue;
    }
    if (span.at < beforeOffset) {
      anchorAfter = span.at + offsetDelta;
      anchorLine =
        beforeLine + lineDelta - countNewlinesInRange(span.removed, 0, beforeOffset - span.at);
    }
    break;
  }
  return moveSourceLine(
    afterText,
    anchorAfter ?? beforeOffset + offsetDelta,
    anchorLine ?? beforeLine + lineDelta,
    afterOffset,
  );
}

function countSourceLines(text: string): number {
  return 1 + countNewlinesInRange(text, 0, text.length);
}

function offsetOfSourceLine(text: string, line: number): number | undefined {
  if (!Number.isSafeInteger(line) || line < 1) {
    return undefined;
  }
  if (line === 1) {
    return 0;
  }
  let current = 1;
  for (let at = 0; at < text.length; at += 1) {
    if (text.charCodeAt(at) === 0x0a) {
      current += 1;
      if (current === line) {
        return at + 1;
      }
    }
  }
  return undefined;
}

function unavailableLineNotice(path: string, line: number, text: string): ReplDocumentNotice {
  const total = countSourceLines(text);
  return refused(
    `Line ${line} is unavailable (${path} has ${total} ${total === 1 ? "line" : "lines"})`,
  );
}

function normalizedSamePath(authored: string): string | undefined {
  if (
    authored.length === 0 ||
    authored.includes("\0") ||
    authored.includes("\\") ||
    authored.startsWith("/")
  ) {
    return undefined;
  }
  if (authored.split("/").some((part) => part === "..")) {
    return undefined;
  }
  const normalized = posix.normalize(authored);
  return normalized === "." || normalized === ".." || normalized.startsWith("../")
    ? undefined
    : normalized;
}

function titleOf(path: string): string {
  return path === LOOP_DOCUMENT ? LOOP_TITLE : path;
}

/** What a request calls the document, where that is not its path. */
function titled(path: string): { readonly title?: string } {
  return path === LOOP_DOCUMENT ? { title: LOOP_TITLE } : {};
}

/** What the loop's file or the running loop says about the text that was last saved. */
function loopNotice(loop: SidekickLoopFile, saved: string): ReplDocumentNotice | undefined {
  const { problem, inUse, latest } = loop;
  if (problem !== undefined) {
    const said = loopProblemText(problem);
    const text =
      problem.from === "save"
        ? `Saved, but not used. ${said}`
        : problem.from === "outside"
          ? `Changed on disk, but not used. ${said}`
          : `${said} The loop in use stays.`;
    return {
      text,
      about: "loop-refused",
      ...(problem.line === undefined ? {} : { line: problem.line }),
    };
  }
  if (inUse.stopped !== undefined && inUse.source === saved) {
    const { stopped } = inUse;
    return {
      text: `Loop stopped. ${loopProblemText(stopped)}`,
      about: "loop-refused",
      ...(stopped.line === undefined ? {} : { line: stopped.line }),
    };
  }
  return latest === inUse.source
    ? undefined
    : {
        text: "Saved. Starts after this message.",
        short: "Starts after this message",
        about: "loop-waiting",
      };
}

function controlsOf(
  document: OpenDocument,
  loop: SidekickLoopFile | undefined,
): readonly ReplDocumentControl[] {
  switch (document.asking) {
    case "path":
      return [
        button("keep", "Cancel"),
        button(
          "save-as",
          "Save",
          "commit",
          (document.savingAs?.caret.value.trim().length ?? 0) > 0,
        ),
      ];
    case "replace":
      return [button("keep", "Cancel"), button("save-replace", "Replace", "discard")];
    case "close":
      return [
        button("keep", "Cancel"),
        button("save-close", "Save", "commit"),
        button("drop", "Discard", "discard"),
      ];
    case "switch":
      return isEdited(document)
        ? [
            button("keep", "Cancel"),
            button("save-open", "Save", "commit"),
            button("drop-open", "Discard", "discard"),
          ]
        : [button("keep", "Cancel"), button("drop-open", "Open anyway", "discard")];
    case "changed":
      return [
        button("keep", "Cancel"),
        button("reload", "Reload", "discard"),
        button("overwrite", "Overwrite", "discard"),
      ];
    case "deleted":
      return [button("keep", "Cancel"), button("overwrite", "Save", "commit")];
    case undefined: {
      const { past, future } = document.history;
      return [
        ...(loop === undefined || document.saved === loop.packaged
          ? []
          : [
              button(
                "restore-default",
                "Restore default",
                "button",
                document.caret.value !== loop.packaged,
              ),
            ]),
        button("undo", "Undo", "button", past.length > 0),
        button("redo", "Redo", "button", future.length > 0),
        button("format", "Format", "button", document.caret.value.length > 0),
        button("save", "Save", "commit", isEdited(document)),
        button("close", "Close"),
      ];
    }
  }
}

function noticeOf(
  document: OpenDocument,
  loop: SidekickLoopFile | undefined,
): ReplDocumentNotice | undefined {
  const { asking, notice, savingAs } = document;
  switch (asking) {
    case "changed":
      return refused(CHANGED_ON_DISK);
    case "deleted":
      return refused(DELETED_ON_DISK);
    case "path":
      return savingAs?.notice;
    default:
      return notice !== undefined ||
        loop === undefined ||
        document.saved === undefined ||
        isEdited(document)
        ? notice
        : loopNotice(loop, onDisk(document.saved, document));
  }
}

/** What a request says of itself, and what can be done about it. */
function runningWords({
  status,
  started,
  anchor,
}: Extract<PassageState, { readonly kind: "running" }>) {
  switch (status.state) {
    case "queued": {
      const ahead = status.ahead ?? 0;
      return {
        state: status.state,
        status:
          ahead === 0 ? "Waiting" : `Waiting · ${ahead} message${ahead === 1 ? "" : "s"} ahead`,
        short: ahead === 0 ? "Waiting" : `Waiting · ${ahead} ahead`,
        controls: [button("ask-cancel", "Cancel")],
      };
    }
    case "held": {
      const why = status.reason ?? "the queue is paused";
      const words = why.startsWith("Held") ? why : `Held · ${why}`;
      return {
        state: status.state,
        status: words,
        short: words,
        controls: [button("ask-cancel", "Cancel")],
      };
    }
    case "working":
      return {
        state: status.state,
        status: "Changing",
        short: "Changing",
        ...(started === undefined ? {} : { started }),
        controls: [button("ask-stop", "Stop", "discard")],
      };
    case "cancelled":
    case "failed": {
      const words =
        status.state === "cancelled"
          ? "Stopped. Your text is unchanged."
          : "Sidekick couldn't reply. Your text is unchanged.";
      return {
        state: status.state,
        status: words,
        short: words,
        ...(status.state === "failed" ? { reason: status.reason } : {}),
        controls: [
          // Once the passage is gone, there is no text to change.
          button("ask-again", "Try again", "button", anchor.to > anchor.from),
          button("ask-dismiss", "Dismiss"),
        ],
      };
    }
  }
}

function passageReadingOf(
  document: OpenDocument,
  hasProgram: boolean,
  hasQuestion: boolean,
): ReplDocumentPassage | undefined {
  if (document.asking !== undefined) {
    return undefined;
  }
  const { passage, caret } = document;
  if (passage === undefined) {
    if (!hasProgram) {
      return undefined;
    }
    const selected = selectionRange(caret);
    if (selected === undefined) {
      return undefined;
    }
    return Object.freeze({
      kind: "ready" as const,
      range: selected,
      controls: [
        button("ask-start", "Change", "commit"),
        ...(hasQuestion ? [button("question-start", "Ask")] : []),
      ],
    });
  }
  const range = Object.freeze({ from: passage.anchor.from, to: passage.anchor.to });
  const covered = passageRangeOf(caret.value, range);
  const span = Object.freeze({ from: covered.startLine, to: covered.endLine });
  switch (passage.kind) {
    case "drafting":
      return Object.freeze({
        kind: "drafting" as const,
        range,
        caret: passage.caret,
        ...(passage.question === true ? { question: true as const } : {}),
        ...(passage.notice === undefined ? {} : { notice: passage.notice }),
        controls: [
          button("ask-cancel", "Cancel"),
          button(
            "ask-send",
            passage.question === true ? "Ask" : "Change",
            "commit",
            passage.caret.value.trim().length > 0,
          ),
        ],
      });
    case "starting":
      return Object.freeze({
        kind: "drafting" as const,
        range,
        caret: passage.caret,
        ...(passage.question === true ? { question: true as const } : {}),
        controls: [
          button("ask-cancel", "Cancel"),
          button("ask-send", passage.question === true ? "Ask" : "Change", "commit", false),
        ],
      });
    case "running":
      return Object.freeze({
        kind: "running" as const,
        range,
        span,
        ...runningWords(passage),
      });
    case "conflict":
      return Object.freeze({
        kind: "conflict" as const,
        range,
        span,
        replacement: passage.replacement,
        controls: [
          button("ask-keep", "Keep mine"),
          button("ask-apply", "Use Sidekick's", "commit"),
        ],
      });
  }
}

function questionOf(document: OpenDocument): string | undefined {
  if (document.asking === "close" || (document.asking === "switch" && isEdited(document))) {
    return "Save changes?";
  }
  if (document.asking === "switch" && document.pendingSwitch !== undefined) {
    return `Open ${titleOf(document.pendingSwitch.path)} instead? ${titleOf(document.path)} has a queued change, and opening drops it.`;
  }
  if (document.asking === "path") {
    return "Save the loop as";
  }
  if (document.asking === "replace") {
    return `Replace ${document.savingAs?.caret.value.trim()}?`;
  }
  return undefined;
}

function readingOf(
  document: OpenDocument,
  hasProgram: boolean,
  hasQuestion: boolean,
  loop: SidekickLoopFile | undefined,
): ReplDocumentReading {
  const { path, loaded, opening, caret, line, asking, sidekick } = document;
  const notice = noticeOf(document, loop);
  const question = questionOf(document);
  const passage = passageReadingOf(document, hasProgram, hasQuestion);
  return Object.freeze({
    path,
    loaded,
    opening,
    caret,
    line,
    edited: isEdited(document),
    controls: controlsOf(document, loop),
    ...titled(path),
    ...(loop === undefined
      ? {}
      : {
          loop:
            loop.inUse.source === loop.packaged ? ("default" as const) : ("customized" as const),
        }),
    ...(asking === "path" && document.savingAs !== undefined
      ? { savingTo: document.savingAs.caret }
      : {}),
    ...(asking === undefined ? {} : { prompting: true }),
    ...(passage === undefined ? {} : { passage }),
    ...(notice === undefined ? {} : { notice }),
    ...(sidekick === undefined
      ? {}
      : { changed: { marks: sidekick.marks, summary: sidekick.summary } }),
    ...(question === undefined ? {} : { question }),
  });
}

/** One edit of the one-line text the editor asks for, or none where it is for older text. */
function askedCaret(caret: ReplCaret, edit: ReplDocumentEdit): ReplCaret | undefined {
  switch (edit.kind) {
    case "move-caret":
      return edit.caret.value === caret.value ? caretFor(caret.value, edit.caret) : undefined;
    case "type":
      return insertAt(caret, edit.text.replaceAll("\r\n", " ").replaceAll("\n", " "));
    case "erase":
      return eraseAt(caret);
  }
}

function shiftDocumentPassage(
  passage: PassageState | undefined,
  applied: readonly SpanChange[],
  afterText: string,
): PassageState | undefined {
  if (passage === undefined || applied.length === 0) {
    return passage;
  }
  return {
    ...passage,
    anchor: shiftPassageAnchor(passage.anchor, applied, afterText),
  };
}

/** Establish the session's one open document, and offer it to the Round pane. */
export function* useEditor(workspace?: string): Operation<EditorService> {
  const scope = yield* useScope();
  const access = yield* ReplProjectAccess.get();
  const sidekickLoop = yield* SidekickLoop.get();
  const changes = createSignal<void, never>();
  let passageProgram: PassageProgram | undefined;
  let passageQuestion: ReturnType<typeof createPassageQuestion> | undefined;
  let fallbackScanner: SecretScanner | undefined;
  let passageSequence = 0;
  let passageObserver: Task<void> | undefined;
  let held: OpenDocument | undefined;
  let current: ReplDocumentReading | undefined;
  let count = 0;
  let textVersion = 0;
  let watchSession = 0;
  let reconcileDisk = false;
  let saving = false;
  const saveQueue: Array<{ owning: boolean; ready: ReturnType<typeof withResolvers<void>> }> = [];
  let targetChanged = withResolvers<void>();
  let recoveryRevision = 0;
  let persistedRevision = 0;
  let recoveryPendingSince: number | undefined;
  let recoveryWoke = withResolvers<void>();
  let mayHaveRecoveryFile = false;
  let recovering = false;
  const recoveryQueue: Array<{ owning: boolean; ready: ReturnType<typeof withResolvers<void>> }> =
    [];

  /** Sidekick's loop, while that is the open document. */
  function loopOf(document: OpenDocument | undefined): SidekickLoopFile | undefined {
    return document?.path === LOOP_DOCUMENT ? sidekickLoop : undefined;
  }

  /** Whether Save has to ask where to, because this document has no file yet. */
  function needsPath(document: OpenDocument): boolean {
    const loop = loopOf(document);
    return loop !== undefined && loop.path === undefined;
  }

  function askPath(document: OpenDocument, then?: SavingAs["then"]): void {
    hold({
      ...settled(document),
      asking: "path",
      savingAs: {
        caret: caretFor(LOOP_SAVE_PATH, { value: LOOP_SAVE_PATH, offset: LOOP_SAVE_PATH.length }),
        ...(then === undefined ? {} : { then }),
      },
    });
  }

  function notifyRecovery(): void {
    const waiting = recoveryWoke;
    recoveryWoke = withResolvers<void>();
    waiting.resolve();
  }

  function orderedSave<T>(work: () => Operation<T>): Operation<T> {
    return scoped(function* () {
      const turn = { owning: false, ready: withResolvers<void>() };
      yield* ensure(() => {
        if (turn.owning) {
          const next = saveQueue.shift();
          if (next === undefined) {
            saving = false;
          } else {
            next.owning = true;
            next.ready.resolve();
          }
        } else {
          const at = saveQueue.indexOf(turn);
          if (at >= 0) {
            saveQueue.splice(at, 1);
          }
        }
      });
      if (saving) {
        saveQueue.push(turn);
        yield* turn.ready.operation;
      }
      saving = true;
      turn.owning = true;
      return yield* work();
    });
  }

  function orderedRecovery<T>(work: () => Operation<T>): Operation<T> {
    return scoped(function* () {
      const turn = { owning: false, ready: withResolvers<void>() };
      yield* ensure(() => {
        if (turn.owning) {
          const next = recoveryQueue.shift();
          if (next === undefined) {
            recovering = false;
          } else {
            next.owning = true;
            next.ready.resolve();
          }
        } else {
          const at = recoveryQueue.indexOf(turn);
          if (at >= 0) {
            recoveryQueue.splice(at, 1);
          }
        }
      });
      if (recovering) {
        recoveryQueue.push(turn);
        yield* turn.ready.operation;
      }
      recovering = true;
      turn.owning = true;
      return yield* scoped(work);
    });
  }

  function syncRecovery(force = false): Operation<boolean> {
    if (workspace === undefined) {
      return (function* () {
        return true;
      })();
    }
    return orderedRecovery(function* () {
      if (!force && recoveryRevision <= persistedRevision) {
        return true;
      }
      const targetRevision = recoveryRevision;
      const desired = desiredRecovery(held);
      const capturedLoaded = held?.loaded;
      const capturedBaseSha256 = held?.baseSha256;
      recoveryPendingSince = undefined;
      if (desired === undefined) {
        if (mayHaveRecoveryFile) {
          yield* removeRecovery(workspace);
          if (recoveryRevision === targetRevision && desiredRecovery(held) === undefined) {
            mayHaveRecoveryFile = false;
          }
        }
        persistedRevision = Math.max(persistedRevision, targetRevision);
        return true;
      }
      mayHaveRecoveryFile = true;
      const outcome = yield* writeRecovery(
        workspace,
        desired,
        () =>
          held !== undefined &&
          isEdited(held) &&
          held.loaded === capturedLoaded &&
          held.baseSha256 === capturedBaseSha256,
      );
      if (outcome === "written" || outcome === "unavailable") {
        persistedRevision = Math.max(persistedRevision, targetRevision);
        return true;
      }
      return false;
    });
  }

  function* flushRecovery(): Operation<void> {
    if (workspace === undefined) {
      return;
    }
    const target = recoveryRevision;
    while (
      persistedRevision < target ||
      (mayHaveRecoveryFile && desiredRecovery(held) === undefined)
    ) {
      yield* syncRecovery(true);
    }
  }

  function put(next: OpenDocument | undefined, trackRecovery = true): void {
    const previous = held;
    held = next;
    current =
      next === undefined
        ? undefined
        : readingOf(
            next,
            passageProgram !== undefined,
            passageQuestion !== undefined,
            loopOf(next),
          );
    if (trackRecovery && workspace !== undefined && recoveryRelevantChanged(previous, next)) {
      recoveryRevision += 1;
      if (next !== undefined && isEdited(next)) {
        mayHaveRecoveryFile = true;
        if (recoveryPendingSince === undefined) {
          recoveryPendingSince = performance.now();
        }
      } else {
        recoveryPendingSince = undefined;
      }
      notifyRecovery();
    }
  }

  function hold(next: OpenDocument | undefined): void {
    const moved = held?.path !== next?.path;
    if (
      moved ||
      held?.loaded !== next?.loaded ||
      held?.saved !== next?.saved ||
      held?.caret.value !== next?.caret.value
    ) {
      textVersion += 1;
    }
    put(next);
    if (moved) {
      reconcileDisk = false;
      watchSession += 1;
      targetChanged.resolve();
    }
    changes.send();
  }

  /** The document with its own controls back, whatever it was asking or saying. */
  function settled(document: OpenDocument): OpenDocument {
    return {
      ...document,
      asking: undefined,
      pendingSwitch: undefined,
      savingAs: undefined,
      notice: undefined,
    };
  }

  /** The document as the person's own edit finds it: what Sidekick changed is no longer new. */
  function byPerson(document: OpenDocument): OpenDocument {
    return { ...settled(document), sidekick: undefined };
  }

  function applyLinePosition(
    document: OpenDocument,
    line: number | undefined,
    preserveNotice: boolean,
  ): { readonly document: OpenDocument; readonly line: number | undefined } {
    if (line === undefined) {
      return {
        document: preserveNotice ? document : { ...document, notice: undefined },
        line: undefined,
      };
    }
    const offset = offsetOfSourceLine(document.caret.value, line);
    if (offset === undefined) {
      return {
        document: {
          ...document,
          notice: unavailableLineNotice(document.path, line, document.caret.value),
        },
        line: undefined,
      };
    }
    const nextCaret = caretFor(document.caret.value, { value: document.caret.value, offset });
    const nextLine = moveSourceLine(document.caret.value, offset, line, nextCaret.offset);
    return {
      document: {
        ...document,
        caret: nextCaret,
        line: nextLine,
        ...(preserveNotice ? {} : { notice: undefined }),
      },
      line: nextLine,
    };
  }

  function* completeSwitch(target: PendingSwitch): Operation<void> {
    if (held === undefined) {
      return;
    }
    const prior = held;
    let text: string;
    try {
      text = yield* readFor(target.path);
    } catch (error) {
      if (held?.loaded === prior.loaded && held.opening === prior.opening) {
        const message =
          error instanceof Error
            ? error.message
            : `${target.path} could not be read, so it was not opened.`;
        hold({ ...settled(held), notice: refused(message) });
      }
      return;
    }
    if (held === undefined || held.loaded !== prior.loaded || held.opening !== prior.opening) {
      return;
    }
    yield* cancelActivePassage(held);
    if (held === undefined || held.loaded !== prior.loaded || held.opening !== prior.opening) {
      return;
    }
    const fresh = load(target.path, text);
    const positioned = applyLinePosition(fresh, target.line, false);
    count += 1;
    hold({ ...positioned.document, opening: count });
    yield* flushRecovery();
  }

  /** Run file work under the access a Sidekick reply reads the project with. */
  function* within<T>(work: (cwd: string) => Operation<Result<T>>): Operation<Result<T>> {
    if (access === undefined) {
      throw new EditorError("Project files are unavailable, so no document can be opened.");
    }
    return yield* scoped(function* () {
      yield* useHostFiles({ access, excludeGitMetadata: true });
      return yield* work(access.project);
    });
  }

  function readText(path: string): Operation<Result<string>> {
    if (path === LOOP_DOCUMENT) {
      return sidekickLoop?.read() ?? noLoop();
    }
    return within((cwd) => API.Files.operations.readTextFile({ cwd, path }));
  }

  function* noLoop(): Operation<Result<never>> {
    return Err(new EditorError("Sidekick's loop is unavailable in this session."));
  }

  /** Write one document's file, when it still holds `expectedContent` where that is given. */
  function writeText(
    path: string,
    content: string,
    expectedContent: string | undefined,
  ): Operation<Result<unknown>> {
    if (path === LOOP_DOCUMENT) {
      return sidekickLoop?.save(content, expectedContent) ?? noLoop();
    }
    return within((cwd) =>
      API.Files.operations.writeTextFile({
        cwd,
        path,
        content,
        ...(expectedContent === undefined ? {} : { expectedContent }),
      }),
    );
  }

  function* allowsDocumentText(text: string): Operation<boolean> {
    let hasExecutionPolicy = false;
    try {
      yield* secretPolicy();
      hasExecutionPolicy = true;
    } catch (error) {
      if (error instanceof Error && error.name !== "SecretPolicyUnavailableError") {
        return false;
      }
      hasExecutionPolicy = false;
    }
    if (hasExecutionPolicy) {
      return yield* retainsOptionalText(text);
    }
    try {
      fallbackScanner ??= createSecretScanner("/editor-document.txt");
      return (yield* fallbackScanner.scan(text)).length === 0;
    } catch {
      return false;
    }
  }

  /** The text a reply may open, or a refusal the reply can act on. */
  function* readFor(path: string): Operation<string> {
    const read = yield* readText(path);
    if (!read.ok) {
      const reason = parseFilesFailure(read.error)?.reason;
      const why = (reason && REFUSED.get(reason)) ?? "could not be read";
      throw new EditorError(`${path} ${why}, so it was not opened.`);
    }
    // Saving text that lost bytes when it was decoded would lose them on disk.
    if (/[\0\uFFFD]/.test(read.value)) {
      throw new EditorError(`${path} is not a UTF-8 text file, so it was not opened.`);
    }
    if (!(yield* allowsDocumentText(read.value))) {
      throw new EditorError(`${path} holds text that looks like a secret, so it was not opened.`);
    }
    return read.value;
  }

  function load(path: string, content: string, caret?: ReplCaret): OpenDocument {
    const crlf = content.includes("\r\n") && !/(?:^|[^\r])\n/.test(content);
    const text = crlf ? content.replaceAll("\r\n", "\n") : content;
    const nextCaret = caretFor(text, { value: text, offset: caret?.offset ?? 0 });
    count += 1;
    return {
      path,
      saved: text,
      baseSha256: sha256Text(content),
      crlf,
      loaded: count,
      opening: held?.opening ?? count,
      caret: nextCaret,
      line: nextCaret.offset === 0 ? 1 : sourceLineAt(text, nextCaret.offset),
      history: NO_HISTORY,
    };
  }

  function writeFailure(
    failure: ReturnType<typeof parseFileWriteFailure>,
    auto: boolean,
  ): {
    readonly failed: { readonly asking?: Asking; readonly notice?: ReplDocumentNotice };
    readonly why: string;
  } {
    const reason = failure?.reason;
    if (reason === "changed-content") {
      return {
        failed: auto
          ? {
              notice: {
                text: "Not saved: the file changed on disk",
                short: "Not saved: file changed on disk",
                about: "unsaved",
              },
            }
          : { asking: "changed" },
        why: "it changed on disk",
      };
    }
    if (reason === "missing") {
      return {
        failed: auto
          ? {
              notice: {
                text: "Not saved: the file was deleted",
                about: "unsaved",
              },
            }
          : { asking: "deleted" },
        why: "it was deleted on disk",
      };
    }
    if (reason === "permission-denied" || reason === "read-only") {
      return {
        failed: { notice: refused("Not saved: this file cannot be written") },
        why: "this file cannot be written",
      };
    }
    if (reason === "no-space" || reason === "quota-exhausted") {
      return {
        failed: { notice: refused("Not saved: the disk is full") },
        why: "the disk is full",
      };
    }
    return {
      failed: { notice: refused("Not saved: the file could not be written") },
      why: "it could not be saved",
    };
  }

  /** Write the live text, answering with why it was not saved. */
  function save(overwrite = false): Operation<string | undefined> {
    return orderedSave(function* () {
      if (held === undefined) {
        return undefined;
      }
      const { path, loaded, caret, baseSha256 } = held;
      const content = onDisk(caret.value, held);
      let expectedContent: string | undefined;
      let failed: { readonly asking?: Asking; readonly notice?: ReplDocumentNotice } | undefined;
      let why = "it could not be saved";
      if (!overwrite) {
        if (held.saved !== undefined) {
          expectedContent = onDisk(held.saved, held);
        } else {
          const disk = yield* readText(path);
          if (!disk.ok) {
            const reason = parseFilesFailure(disk.error)?.reason;
            if (reason === "missing") {
              failed = { asking: "deleted" };
              why = "it was deleted on disk";
            } else if (reason === "permission-denied") {
              failed = { notice: refused("Not saved: this file cannot be written") };
              why = "this file cannot be written";
            } else {
              failed = { notice: refused("Not saved: the file could not be written") };
              why = "it could not be saved";
            }
          } else if (sha256Text(disk.value) !== baseSha256) {
            failed = { asking: "changed" };
            why = "it changed on disk";
          } else {
            expectedContent = disk.value;
          }
        }
      }
      if (failed === undefined) {
        const written = yield* writeText(path, content, expectedContent);
        if (!written.ok) {
          const failure = parseFileWriteFailure(written.error);
          const disk = yield* readText(path);
          if (disk.ok && disk.value === content) {
            // An earlier write of this same text finished without saying so.
            failed = undefined;
          } else {
            ({ failed, why } = writeFailure(failure, false));
          }
        }
      }
      if (failed === undefined) {
        reconcileDisk = false;
      }
      // Typing continues while a reply's save runs, and what it added is unsaved.
      if (held?.loaded === loaded) {
        hold({
          ...settled(held),
          history: { ...held.history, open: false },
          ...(failed ?? { saved: caret.value, baseSha256: sha256Text(content) }),
        });
      }
      if (failed === undefined) {
        yield* flushRecovery();
      }
      return failed === undefined ? undefined : why;
    });
  }

  /** Give the document its first file, then go on with what the person chose Save for. */
  function* saveAs(replace: boolean): Operation<void> {
    const asked = held;
    const loop = loopOf(asked);
    if (asked?.savingAs === undefined || loop === undefined) {
      return;
    }
    const { caret, savingAs, loaded, opening } = asked;
    const content = onDisk(caret.value, asked);
    const same = () => held?.loaded === loaded && held.opening === opening;
    const written = yield* orderedSave(() =>
      loop.saveAs(savingAs.caret.value.trim(), content, replace),
    );
    if (held === undefined || !same()) {
      return;
    }
    if (!written.ok) {
      const notice = refused(`Not saved: ${unwritten(written.error)}`);
      hold({ ...settled(held), asking: "path", savingAs: { ...savingAs, notice } });
      return;
    }
    if (written.value === "exists") {
      hold({ ...settled(held), asking: "replace", savingAs });
      return;
    }
    hold({
      ...settled(held),
      history: { ...held.history, open: false },
      saved: caret.value,
      baseSha256: sha256Text(content),
    });
    yield* flushRecovery();
    if (savingAs.then === undefined || !same() || isEdited(held)) {
      return;
    }
    if (savingAs.then === "close") {
      yield* cancelActivePassage(held);
      hold(undefined);
      yield* flushRecovery();
    } else {
      yield* completeSwitch(savingAs.then);
    }
  }

  /** Save one clean-buffer patch against the editor's saved base without replacing editor controls. */
  function autoSave(
    loaded: number,
    targetText: string,
    expectedSaved: string,
  ): Operation<string | undefined> {
    return orderedSave(function* () {
      if (held === undefined || held.loaded !== loaded) {
        return "the document was closed or reloaded";
      }
      const { path, crlf } = held;
      const content = onDisk(targetText, { crlf });
      const written = yield* within((cwd) =>
        API.Files.operations.writeTextFile({
          cwd,
          path,
          content,
          expectedContent: onDisk(expectedSaved, { crlf }),
        }),
      );
      let failed: { readonly asking?: Asking; readonly notice?: ReplDocumentNotice } | undefined;
      let why = "it could not be saved";
      if (!written.ok) {
        const failure = parseFileWriteFailure(written.error);
        const disk = yield* readText(path);
        if (disk.ok && disk.value === content) {
          failed = undefined;
        } else {
          if (failure?.reason === "changed-content") {
            reconcileDisk = true;
          }
          ({ failed, why } = writeFailure(failure, true));
        }
      }
      if (failed === undefined) {
        reconcileDisk = false;
      }
      // Typing or Undo may have run while the auto-save was in flight.
      if (held?.loaded === loaded) {
        if (failed === undefined) {
          hold({
            ...settled(held),
            history: { ...held.history, open: false },
            saved: targetText,
            baseSha256: sha256Text(content),
          });
        } else if (isEdited(held)) {
          hold({
            ...settled(held),
            history: { ...held.history, open: false },
            ...failed,
          });
        }
      }
      yield* flushRecovery();
      return failed === undefined ? undefined : why;
    });
  }

  function* haltPassageObserver(): Operation<void> {
    if (passageObserver !== undefined) {
      const running = passageObserver;
      passageObserver = undefined;
      yield* running.halt();
    }
  }

  function* cancelActivePassage(document: OpenDocument | undefined): Operation<void> {
    yield* haltPassageObserver();
    if (
      document?.passage?.kind === "running" &&
      (document.passage.status.state === "queued" ||
        document.passage.status.state === "held" ||
        document.passage.status.state === "working")
    ) {
      yield* document.passage.run.cancel();
    }
  }

  function applyPassageCompletion(
    runId: number,
    opening: number,
    loaded: number,
    path: string,
    result: PassageResult,
  ): void {
    if (
      held === undefined ||
      held.opening !== opening ||
      held.loaded !== loaded ||
      held.path !== path ||
      held.passage?.kind !== "running" ||
      held.passage.id !== runId
    ) {
      return;
    }
    const { anchor } = held.passage;
    const unchanged =
      !anchor.overlapped && held.caret.value.slice(anchor.from, anchor.to) === anchor.originalText;
    if (!unchanged) {
      hold({
        ...held,
        passage: {
          kind: "conflict",
          anchor,
          replacement: result.replacement,
        },
      });
      return;
    }
    const span: PatchSpan = {
      from: anchor.from,
      to: anchor.to,
      removed: anchor.originalText,
      inserted: result.replacement,
    };
    const nextText =
      held.caret.value.slice(0, anchor.from) +
      result.replacement +
      held.caret.value.slice(anchor.to);
    const currentSelection = selectionRange(held.caret);
    const nextCaret =
      currentSelection !== undefined &&
      currentSelection.from === anchor.from &&
      currentSelection.to === anchor.to
        ? caretFor(nextText, { value: nextText, offset: anchor.from + result.replacement.length })
        : mapCaretThroughSpans(held.caret, nextText, [span]);
    const edited = applyPatchEdit(held.caret, held.history, nextCaret, [span]);
    hold({
      ...settled(held),
      caret: edited.caret,
      line: sourceLineAfterSpans(
        held.caret.offset,
        held.line,
        edited.applied,
        edited.caret.value,
        edited.caret.offset,
      ),
      history: edited.history,
      passage: undefined,
      sidekick: sidekickChanged(held.sidekick, edited.applied, edited.caret.value),
    });
  }

  function applyPassageStatus(
    runId: number,
    opening: number,
    loaded: number,
    path: string,
    status: PassageStatus,
    at?: number,
  ): void {
    if (status.state === "completed") {
      applyPassageCompletion(runId, opening, loaded, path, status.result);
      return;
    }
    if (
      held === undefined ||
      held.opening !== opening ||
      held.loaded !== loaded ||
      held.path !== path ||
      held.passage?.kind !== "running" ||
      held.passage.id !== runId
    ) {
      return;
    }
    hold({
      ...held,
      passage: {
        ...held.passage,
        status,
        ...(status.state === "working" && held.passage.started === undefined && at !== undefined
          ? { started: at }
          : {}),
      },
    });
  }

  function* reload(): Operation<void> {
    if (held === undefined) {
      return;
    }
    yield* cancelActivePassage(held);
    if (held === undefined) {
      return;
    }
    const { path, loaded } = held;
    const disk = yield* readText(path);
    if (held?.loaded === loaded) {
      if (disk.ok) {
        reconcileDisk = false;
      }
      hold(
        disk.ok
          ? load(path, disk.value, held.caret)
          : { ...settled(held), notice: refused("Not reloaded: the file could not be read") },
      );
      if (disk.ok) {
        yield* flushRecovery();
      }
    }
  }

  /** Show what the loop's own watch says, and take newer text where nothing would be lost. */
  function* followLoop(loop: SidekickLoopFile, session: number): Operation<void> {
    const moves = yield* loop.changes;
    while (session === watchSession && held?.path === LOOP_DOCUMENT) {
      if (!isEdited(held)) {
        const before = held;
        const disk = yield* loop.read();
        if (session !== watchSession || held?.path !== LOOP_DOCUMENT) {
          return;
        }
        if (
          held.loaded === before.loaded &&
          held.saved !== undefined &&
          !isEdited(held) &&
          held.saved === before.saved &&
          disk.ok &&
          disk.value !== onDisk(held.saved, held)
        ) {
          hold(load(LOOP_DOCUMENT, disk.value, held.caret));
        }
      }
      put(held, false);
      changes.send();
      yield* moves.next();
    }
  }

  /** Take a newer file while nothing here would be lost by it. */
  function* follow(path: string, session: number): Operation<void> {
    if (path === LOOP_DOCUMENT) {
      if (sidekickLoop !== undefined) {
        yield* followLoop(sidekickLoop, session);
      }
      return;
    }
    if (access === undefined) {
      return;
    }
    const file = join(access.project, path);
    try {
      // Polls async metadata on a short tick and reconciles file text on a
      // bounded cadence so unchanged or unavailable metadata cannot leave a
      // clean document stale, without registering native directory watches.
      let stamp = yield* fileStamp(file);
      let checkNow = true;
      let pollsUntilReconcile = DOCUMENT_RECONCILE_POLLS;
      while (session === watchSession && held?.path === path) {
        if (reconcileDisk && !isEdited(held)) {
          checkNow = true;
          reconcileDisk = false;
        }
        if (checkNow && !isEdited(held)) {
          yield* sleep(DOCUMENT_SETTLE_MS);
          if (session !== watchSession || held?.path !== path) {
            return;
          }
          if (!isEdited(held)) {
            const before = held;
            const beforeVersion = textVersion;
            // Refresh metadata before reading so a write arriving during the
            // read produces a newer stamp on the next poll.
            stamp = yield* fileStamp(file);
            if (session !== watchSession || held?.path !== path) {
              return;
            }
            if (
              !isEdited(held) &&
              held.loaded === before.loaded &&
              held.saved === before.saved &&
              textVersion === beforeVersion
            ) {
              const disk = yield* readText(path);
              if (session !== watchSession || held?.path !== path) {
                return;
              }
              const sameCleanGeneration =
                held !== undefined &&
                held.path === path &&
                held.saved !== undefined &&
                !isEdited(held) &&
                held.loaded === before.loaded &&
                held.saved === before.saved &&
                textVersion === beforeVersion;
              if (sameCleanGeneration && held !== undefined && held.saved !== undefined) {
                // Clear immediate retry on acceptance or failed read; a failed
                // read retries on the bounded reconcile cadence (or sooner on
                // metadata change) rather than reading every 200 ms tick.
                checkNow = false;
                pollsUntilReconcile = DOCUMENT_RECONCILE_POLLS;
                if (disk.ok && disk.value !== onDisk(held.saved, held)) {
                  hold(load(path, disk.value, held.caret));
                }
              }
            }
          }
        }
        yield* sleep(DOCUMENT_POLL_MS);
        if (session !== watchSession || held?.path !== path) {
          return;
        }
        if (isEdited(held)) {
          continue;
        }
        if (reconcileDisk) {
          checkNow = true;
          reconcileDisk = false;
          continue;
        }
        const next = yield* fileStamp(file);
        if (next !== stamp) {
          stamp = next;
          checkNow = true;
        } else if (!checkNow) {
          pollsUntilReconcile -= 1;
          if (pollsUntilReconcile <= 0) {
            checkNow = true;
          }
        }
      }
    } catch {
      // Without a watch the text stays as it was opened, and Save still
      // refuses to replace a newer file.
    }
  }

  const service: EditorService = {
    get current() {
      return current;
    },
    changes,
    connectPassage(program, question) {
      passageProgram = program;
      passageQuestion = question;
      if (held !== undefined) {
        put(held, false);
        changes.send();
      }
    },
    edit(edit) {
      if (
        held === undefined ||
        held.asking === "close" ||
        held.asking === "switch" ||
        held.asking === "path" ||
        held.asking === "replace"
      ) {
        return;
      }
      if (edit.kind !== "move-caret") {
        textVersion += 1;
        const edited = applyEdit(held.caret, held.history, edit);
        put({
          ...byPerson(held),
          caret: edited.caret,
          line: sourceLineAfterSpans(
            held.caret.offset,
            held.line,
            edited.applied,
            edited.caret.value,
            edited.caret.offset,
          ),
          history: edited.history,
          passage: shiftDocumentPassage(held.passage, edited.applied, edited.caret.value),
        });
      } else if (edit.caret.value === held.caret.value) {
        const nextCaret = caretFor(held.caret.value, edit.caret);
        put({
          ...held,
          caret: nextCaret,
          line: moveSourceLine(held.caret.value, held.caret.offset, held.line, nextCaret.offset),
          history: { ...held.history, open: false },
        });
      }
    },
    editAsk(edit) {
      if (held?.asking === "path" && held.savingAs !== undefined) {
        const { savingAs } = held;
        const caret = askedCaret(savingAs.caret, edit);
        if (caret !== undefined) {
          put({ ...held, savingAs: { ...savingAs, caret, notice: undefined } }, false);
        }
        return;
      }
      if (held === undefined || held.passage?.kind !== "drafting") {
        return;
      }
      const { passage } = held;
      const caret = askedCaret(passage.caret, edit);
      if (caret === undefined) {
        return;
      }
      put(
        {
          ...held,
          passage: {
            ...passage,
            caret,
            ...(edit.kind === "move-caret" ? {} : { notice: undefined }),
          },
        },
        false,
      );
    },
    *use(chosen) {
      if (held === undefined) {
        return;
      }
      // The field takes Enter and Escape for whichever text it is asking for.
      const id = held.asking === "path" ? (PATH_KEYS.get(chosen) ?? chosen) : chosen;
      const availableControls = [
        ...controlsOf(held, loopOf(held)),
        ...(passageReadingOf(held, passageProgram !== undefined, passageQuestion !== undefined)
          ?.controls ?? []),
      ];
      if (!availableControls.some((control) => control.id === id && control.available)) {
        return;
      }
      switch (id) {
        case "question-start":
        case "ask-start": {
          if (held.passage !== undefined || passageProgram === undefined) {
            return;
          }
          const selected = selectionRange(held.caret);
          if (selected === undefined) {
            return;
          }
          const originalText = held.caret.value.slice(selected.from, selected.to);
          hold({
            ...held,
            passage: {
              kind: "drafting",
              anchor: Object.freeze({
                from: selected.from,
                to: selected.to,
                originalText,
                overlapped: false,
              }),
              caret: { value: "", offset: 0 },
              ...(id === "question-start" ? { question: true } : {}),
            },
          });
          return;
        }
        case "ask-cancel": {
          if (held.passage?.kind === "drafting" || held.passage?.kind === "starting") {
            hold({ ...held, passage: undefined });
            return;
          }
          if (held.passage?.kind === "running") {
            const { id: runId, run } = held.passage;
            yield* haltPassageObserver();
            yield* run.cancel();
            if (held?.passage?.kind === "running" && held.passage.id === runId) {
              hold({ ...held, passage: undefined });
            }
          }
          return;
        }
        case "ask-stop": {
          if (held.passage?.kind === "running") {
            const { id: runId, opening, loaded, path, run } = held.passage;
            yield* run.cancel("human");
            applyPassageStatus(runId, opening, loaded, path, run.status);
          }
          return;
        }
        case "ask-again": {
          yield* haltPassageObserver();
          if (held?.passage?.kind !== "running") {
            return;
          }
          const { anchor, instruction } = held.passage;
          // The text it is about now, which the person may have edited since.
          hold({
            ...held,
            passage: {
              kind: "drafting",
              anchor: {
                from: anchor.from,
                to: anchor.to,
                originalText: held.caret.value.slice(anchor.from, anchor.to),
                overlapped: false,
              },
              caret: caretFor(instruction, { value: instruction, offset: instruction.length }),
            },
          });
          return;
        }
        case "ask-dismiss": {
          if (held.passage?.kind === "running") {
            yield* haltPassageObserver();
            hold({ ...held, passage: undefined });
          }
          return;
        }
        case "ask-keep": {
          if (held.passage?.kind === "conflict") {
            hold({ ...held, passage: undefined });
          }
          return;
        }
        case "ask-apply": {
          if (held.passage?.kind !== "conflict") {
            return;
          }
          const { anchor, replacement } = held.passage;
          const from = Math.max(0, Math.min(anchor.from, held.caret.value.length));
          const to = Math.max(from, Math.min(anchor.to, held.caret.value.length));
          const removed = held.caret.value.slice(from, to);
          const span: PatchSpan = { from, to, removed, inserted: replacement };
          const nextText =
            held.caret.value.slice(0, from) + replacement + held.caret.value.slice(to);
          const currentSelection = selectionRange(held.caret);
          const nextCaret =
            currentSelection !== undefined &&
            currentSelection.from === from &&
            currentSelection.to === to
              ? caretFor(nextText, { value: nextText, offset: from + replacement.length })
              : mapCaretThroughSpans(held.caret, nextText, [span]);
          const edited = applyPatchEdit(held.caret, held.history, nextCaret, [span]);
          hold({
            ...settled(held),
            caret: edited.caret,
            line: sourceLineAfterSpans(
              held.caret.offset,
              held.line,
              edited.applied,
              edited.caret.value,
              edited.caret.offset,
            ),
            history: edited.history,
            passage: undefined,
            sidekick: sidekickChanged(held.sidekick, edited.applied, edited.caret.value),
          });
          return;
        }
        case "ask-send": {
          if (held.passage?.kind !== "drafting") {
            return;
          }
          const program = passageProgram;
          if (program === undefined) {
            hold({
              ...held,
              passage: { ...held.passage, notice: "Sidekick is unavailable." },
            });
            return;
          }
          const { opening, loaded, path } = held;
          const { anchor, caret: askCaret, question } = held.passage;
          const from = Math.max(0, Math.min(anchor.from, held.caret.value.length));
          const to = Math.max(from, Math.min(anchor.to, held.caret.value.length));
          const currentText = held.caret.value.slice(from, to);
          const range = passageRangeOf(held.caret.value, { from, to });
          const instruction = askCaret.value;
          const runId = ++passageSequence;
          // Pin the request-specific anchor before suspension so intervening edits
          // transform offsets and mark overlaps accurately while program.start runs.
          const sendAnchor: PassageAnchor = Object.freeze({
            from,
            to,
            originalText: currentText,
            overlapped: false,
          });
          hold({
            ...held,
            passage: {
              kind: "starting",
              id: runId,
              opening,
              loaded,
              path,
              anchor: sendAnchor,
              caret: askCaret,
              instruction,
              ...(question === true ? { question } : {}),
            },
          });
          if (question === true && passageQuestion !== undefined) {
            const current = () => {
              const document = held;
              return document?.opening === opening &&
                document.loaded === loaded &&
                document.passage?.kind === "starting" &&
                document.passage.id === runId
                ? document
                : undefined;
            };
            const sent = yield* passageQuestion(
              { path, ...titled(path), range, text: currentText, instruction },
              () => current() !== undefined,
            );
            const document = current();
            if (document?.passage?.kind !== "starting") {
              return;
            }
            if (!sent.ok) {
              hold({
                ...document,
                passage: {
                  kind: "drafting",
                  question,
                  anchor: document.passage.anchor,
                  caret: document.passage.caret,
                  notice: sent.error.message,
                },
              });
              return;
            }
            hold({ ...document, passage: undefined });
            return "question-sent";
          }
          const started = yield* program.start({
            path,
            ...titled(path),
            range,
            text: currentText,
            instruction,
          });
          // Re-read the mutable closure slot after suspension so TypeScript does
          // not keep the pre-suspension "drafting" narrowing across yield*.
          const afterStart = (): OpenDocument | undefined => held;
          const startedAt = yield* ReplClock.operations.now();
          const live = afterStart();
          if (!started.ok) {
            if (
              live !== undefined &&
              live.opening === opening &&
              live.loaded === loaded &&
              live.path === path &&
              live.passage?.kind === "starting" &&
              live.passage.id === runId
            ) {
              hold({
                ...live,
                passage: {
                  kind: "drafting",
                  anchor: live.passage.anchor,
                  caret: live.passage.caret,
                  notice: started.error.message,
                },
              });
            }
            return;
          }
          const run = started.value;
          if (
            live === undefined ||
            live.opening !== opening ||
            live.loaded !== loaded ||
            live.path !== path ||
            live.passage?.kind !== "starting" ||
            live.passage.id !== runId
          ) {
            yield* run.cancel();
            return;
          }
          const trackedAnchor = live.passage.anchor;
          yield* haltPassageObserver();
          const initial = run.status;
          if (initial.state === "completed") {
            hold({
              ...live,
              passage: {
                kind: "running",
                id: runId,
                opening,
                loaded,
                path,
                anchor: trackedAnchor,
                instruction,
                run,
                status: { state: "working" },
              },
            });
            applyPassageCompletion(runId, opening, loaded, path, initial.result);
            return;
          }
          hold({
            ...live,
            passage: {
              kind: "running",
              id: runId,
              opening,
              loaded,
              path,
              anchor: trackedAnchor,
              instruction,
              run,
              status: initial,
              ...(initial.state === "working" ? { started: startedAt } : {}),
            },
          });
          if (initial.state === "cancelled" || initial.state === "failed") {
            return;
          }
          passageObserver = scope.run(function* (): Operation<void> {
            const { status: currentStatus, changes: statusChanges } = yield* run.observe();
            applyPassageStatus(
              runId,
              opening,
              loaded,
              path,
              currentStatus,
              yield* ReplClock.operations.now(),
            );
            if (
              currentStatus.state === "completed" ||
              currentStatus.state === "cancelled" ||
              currentStatus.state === "failed"
            ) {
              return;
            }
            while (true) {
              const next = yield* statusChanges.next();
              if (next.done) {
                break;
              }
              applyPassageStatus(
                runId,
                opening,
                loaded,
                path,
                next.value,
                yield* ReplClock.operations.now(),
              );
              if (
                next.value.state === "completed" ||
                next.value.state === "cancelled" ||
                next.value.state === "failed"
              ) {
                break;
              }
            }
          });
          return;
        }
        case "undo": {
          const edited = undo(held.caret, held.history);
          hold({
            ...byPerson(held),
            caret: edited.caret,
            line: sourceLineAfterSpans(
              held.caret.offset,
              held.line,
              edited.applied,
              edited.caret.value,
              edited.caret.offset,
            ),
            history: edited.history,
            passage: shiftDocumentPassage(held.passage, edited.applied, edited.caret.value),
          });
          if (held !== undefined && !isEdited(held)) {
            yield* flushRecovery();
          }
          return;
        }
        case "redo": {
          const edited = redo(held.caret, held.history);
          hold({
            ...byPerson(held),
            caret: edited.caret,
            line: sourceLineAfterSpans(
              held.caret.offset,
              held.line,
              edited.applied,
              edited.caret.value,
              edited.caret.offset,
            ),
            history: edited.history,
            passage: shiftDocumentPassage(held.passage, edited.applied, edited.caret.value),
          });
          if (held !== undefined && !isEdited(held)) {
            yield* flushRecovery();
          }
          return;
        }
        case "restore-default": {
          const packaged = loopOf(held)?.packaged;
          if (packaged === undefined) {
            return;
          }
          const span: PatchSpan = {
            from: 0,
            to: held.caret.value.length,
            removed: held.caret.value,
            inserted: packaged,
          };
          const edited = applyPatchEdit(
            held.caret,
            held.history,
            caretFor(packaged, { value: packaged, offset: 0 }),
            [span],
          );
          hold({
            ...byPerson(held),
            caret: edited.caret,
            line: 1,
            history: edited.history,
            passage: shiftDocumentPassage(held.passage, edited.applied, edited.caret.value),
          });
          if (!isEdited(held)) {
            yield* flushRecovery();
          }
          return;
        }
        case "format": {
          const formatted = formatDocument(held.caret.value);
          if (!formatted.ok) {
            hold({
              ...held,
              notice: { text: `Format: ${formatted.error.message}`, about: "format" },
            });
            return;
          }
          const { text, spans } = formatted.value;
          if (spans.length === 0) {
            return;
          }
          const edited = applyPatchEdit(
            held.caret,
            held.history,
            reindentedCaret(held.caret, text),
            spans,
          );
          hold({
            ...byPerson(held),
            caret: edited.caret,
            history: edited.history,
            passage: shiftDocumentPassage(held.passage, edited.applied, edited.caret.value),
          });
          if (!isEdited(held)) {
            yield* flushRecovery();
          }
          return;
        }
        case "keep":
          return hold(settled(held));
        case "close":
          if (isEdited(held)) {
            hold({ ...held, asking: "close" });
          } else {
            yield* cancelActivePassage(held);
            hold(undefined);
            yield* flushRecovery();
          }
          return;
        case "drop":
          yield* cancelActivePassage(held);
          hold(undefined);
          yield* flushRecovery();
          return;
        case "reload":
          return yield* reload();
        case "save-as":
          return yield* saveAs(false);
        case "save-replace":
          return yield* saveAs(true);
        case "save":
        case "overwrite":
          if (needsPath(held)) {
            return askPath({ ...held, sidekick: undefined });
          }
          hold({ ...held, sidekick: undefined });
          yield* save(id === "overwrite");
          return;
        case "save-close": {
          if (needsPath(held)) {
            return askPath(held, "close");
          }
          const { loaded, opening } = held;
          if (
            (yield* save()) === undefined &&
            held !== undefined &&
            held.loaded === loaded &&
            held.opening === opening &&
            !isEdited(held)
          ) {
            yield* cancelActivePassage(held);
            hold(undefined);
            yield* flushRecovery();
          }
          return;
        }
        case "save-open": {
          if (held.asking !== "switch" || held.pendingSwitch === undefined) {
            return;
          }
          const target = held.pendingSwitch;
          if (needsPath(held)) {
            return askPath(held, target);
          }
          const { loaded, opening } = held;
          if (
            (yield* save()) === undefined &&
            held !== undefined &&
            held.loaded === loaded &&
            held.opening === opening &&
            !isEdited(held)
          ) {
            yield* completeSwitch(target);
          }
          return;
        }
        case "drop-open": {
          if (held.asking !== "switch" || held.pendingSwitch === undefined) {
            return;
          }
          yield* completeSwitch(held.pendingSwitch);
          return;
        }
      }
    },
    *openLocation(authored, line): Operation<Result<ReplDocumentOpenOutcome>> {
      const candidateSame = normalizedSamePath(authored);
      if (held !== undefined && candidateSame !== undefined && held.path === candidateSame) {
        const positioned = applyLinePosition(
          { ...held, asking: undefined, pendingSwitch: undefined },
          line,
          true,
        );
        count += 1;
        hold({ ...positioned.document, opening: count });
        return Ok({
          path: held.path,
          status: "revealed",
          ...(positioned.line === undefined ? {} : { line: positioned.line }),
        });
      }
      const targetPath = candidateSame ?? authored;
      let text: string;
      try {
        text = yield* readFor(targetPath);
      } catch (error) {
        const failure =
          error instanceof EditorError
            ? error
            : new EditorError(error instanceof Error ? error.message : String(error));
        if (held !== undefined) {
          hold({ ...held, notice: refused(failure.message) });
        }
        return Err(failure);
      }
      const normalized = candidateSame ?? posix.normalize(targetPath);
      const kept = held;
      if (kept !== undefined && kept.path === normalized) {
        const positioned = applyLinePosition(
          { ...kept, asking: undefined, pendingSwitch: undefined },
          line,
          true,
        );
        count += 1;
        hold({ ...positioned.document, opening: count });
        return Ok({
          path: kept.path,
          status: "revealed",
          ...(positioned.line === undefined ? {} : { line: positioned.line }),
        });
      }
      const queuedPassage =
        kept?.passage?.kind === "running" &&
        (kept.passage.status.state === "queued" || kept.passage.status.state === "held")
          ? kept.passage
          : undefined;
      if (kept !== undefined && (isEdited(kept) || queuedPassage !== undefined)) {
        count += 1;
        hold({
          ...kept,
          opening: count,
          asking: "switch",
          pendingSwitch: { path: normalized, ...(line === undefined ? {} : { line }) },
          notice: undefined,
        });
        return Ok({ path: normalized, status: "prompted" });
      }
      if (kept !== undefined) {
        yield* cancelActivePassage(kept);
      }
      const fresh = load(normalized, text);
      const positioned = applyLinePosition(fresh, line, false);
      count += 1;
      hold({ ...positioned.document, opening: count });
      return Ok({
        path: normalized,
        status: "opened",
        ...(positioned.line === undefined ? {} : { line: positioned.line }),
      });
    },
    *flush() {
      yield* flushRecovery();
    },
    *open(authored) {
      const path = posix.normalize(authored);
      let discarded: number | undefined;
      while (true) {
        if (held?.path === path && isEdited(held)) {
          count += 1;
          hold({ ...held, opening: count });
          return `${path} is open in Rounds, with unsaved edits.`;
        }
        const before = held?.saved;
        const text = yield* readFor(path);
        if (held?.path === path && held.saved !== before) {
          continue;
        }
        // Looked at after the read, because typing continues while it runs.
        const kept = held;
        const queuedPassage =
          kept?.passage?.kind === "running" &&
          (kept.passage.status.state === "queued" || kept.passage.status.state === "held")
            ? kept.passage
            : undefined;
        if (
          kept === undefined ||
          kept.loaded === discarded ||
          (!isEdited(kept) && queuedPassage === undefined)
        ) {
          const same = kept?.path === path;
          let droppedNotice = "";
          if (!same && kept !== undefined) {
            if (queuedPassage !== undefined) {
              droppedNotice = ` Dropped queued change (not sent): ${JSON.stringify(queuedPassage.instruction)}.`;
            }
            yield* cancelActivePassage(kept);
          }
          const next =
            same && kept.saved !== undefined && onDisk(kept.saved, kept) === text
              ? kept
              : load(path, text, same ? kept.caret : undefined);
          count += 1;
          hold({ ...next, opening: count });
          if (kept !== undefined && isEdited(kept)) {
            yield* flushRecovery();
          }
          return `Opened ${path} in Rounds.${droppedNotice}`;
        }
        if (kept.path === path) {
          continue;
        }
        const editedKept = isEdited(kept);
        const promptMessage =
          editedKept && queuedPassage !== undefined
            ? `Open ${path} instead? ${kept.path} has unsaved edits and a queued change, and opening drops it.`
            : queuedPassage !== undefined
              ? `Open ${path} instead? ${kept.path} has a queued change, and opening drops it.`
              : `Open ${path} instead? ${kept.path} has unsaved edits.`;
        // A document with no file yet is saved in the editor, which asks for its path.
        const choices =
          editedKept && !needsPath(kept) ? [NOT_NOW, DISCARD, SAVE_AND_OPEN] : [NOT_NOW, DISCARD];
        const answer = yield* Elicitation.operations.elicit({
          message: promptMessage,
          schema: {
            type: "object",
            properties: {
              answer: {
                type: "string",
                title: "Your choice",
                enum: choices,
              },
            },
            required: ["answer"],
            additionalProperties: false,
          },
        });
        const chosen =
          typeof answer === "object" && answer !== null && "answer" in answer
            ? answer.answer
            : NOT_NOW;
        if (chosen === DISCARD) {
          discarded = kept.loaded;
        } else if (chosen === SAVE_AND_OPEN) {
          const why =
            held?.loaded === kept.loaded && held.opening === kept.opening
              ? yield* save()
              : undefined;
          if (why !== undefined) {
            return `${path} was not opened: the person chose to save ${kept.path} first, but ${why}. ${kept.path} is still open with its unsaved edits.`;
          }
          if (
            held !== undefined &&
            held.loaded === kept.loaded &&
            held.opening === kept.opening &&
            isEdited(held)
          ) {
            return `${path} was not opened: ${kept.path} received more unsaved edits while saving. ${kept.path} is still open with its unsaved edits.`;
          }
          if (queuedPassage !== undefined) {
            discarded = kept.loaded;
          }
        } else {
          return queuedPassage !== undefined
            ? `${path} was not opened: the person chose to keep ${kept.path} and its queued change.`
            : `${path} was not opened: the person chose to keep editing ${kept.path}.`;
        }
      }
    },
    *read(authored) {
      if (access === undefined) {
        throw new EditorError("Project files are unavailable, so no document can be read.");
      }
      const path = posix.normalize(authored);
      if (held === undefined) {
        throw new EditorError(`${path} is not open in the editor.`);
      }
      if (held.path !== path) {
        throw new EditorError(`${path} is not open in the editor (${held.path} is open).`);
      }
      const snapshot: EditorReadResult = {
        path: held.path,
        text: held.caret.value,
        saved: !isEdited(held),
      };
      if (/[\0\uFFFD]/.test(snapshot.text)) {
        throw new EditorError(
          `${snapshot.path} is not a UTF-8 text file, so it could not be read.`,
        );
      }
      if (!(yield* retainsOptionalText(snapshot.text))) {
        throw new EditorError(
          `${snapshot.path} holds text that looks like a secret, so it could not be read.`,
        );
      }
      return snapshot;
    },
    *patch(authored, diff) {
      if (access === undefined) {
        throw new EditorError("Project files are unavailable, so no document can be edited.");
      }
      const path = posix.normalize(authored);
      if (held === undefined) {
        throw new EditorError(`${path} is not open in the editor.`);
      }
      if (held.path !== path) {
        throw new EditorError(`${path} is not open in the editor (${held.path} is open).`);
      }
      const before = held;
      const wasClean = !isEdited(before);
      let applied: AppliedDocumentPatch;
      try {
        applied = applyDocumentPatch(before.caret.value, diff, before.path);
      } catch (error) {
        if (error instanceof DocumentPatchError) {
          throw new EditorError(error.message, { cause: error });
        }
        throw error;
      }
      const lines = formatChangedLines(applied.ranges);
      if (applied.text === before.caret.value) {
        return {
          path: before.path,
          saved: wasClean,
          ...(wasClean ? {} : { notice: "In the editor, not saved." }),
        };
      }
      const nextCaret = mapCaretThroughSpans(before.caret, applied.text, applied.spans);
      const edited = applyPatchEdit(before.caret, before.history, nextCaret, applied.spans);
      hold({
        ...settled(before),
        caret: edited.caret,
        line: sourceLineAfterSpans(
          before.caret.offset,
          before.line,
          edited.applied,
          edited.caret.value,
          edited.caret.offset,
        ),
        history: edited.history,
        passage: shiftDocumentPassage(before.passage, edited.applied, edited.caret.value),
        sidekick: sidekickChanged(before.sidekick, edited.applied, edited.caret.value),
      });
      // Sidekick proposes a change to its own loop, and only a person puts one into use.
      const own = before.path === LOOP_DOCUMENT;
      if (!wasClean || before.saved === undefined || own) {
        yield* flushRecovery();
        return {
          path: before.path,
          saved: false,
          ...(lines === undefined ? {} : { lines }),
          notice: own
            ? "In the editor, not saved. Only the person can save Sidekick's loop."
            : "In the editor, not saved.",
        };
      }
      const why = yield* autoSave(before.loaded, applied.text, before.saved);
      if (why === undefined) {
        return {
          path: before.path,
          saved: true,
          ...(lines === undefined ? {} : { lines }),
        };
      }
      return {
        path: before.path,
        saved: false,
        ...(lines === undefined ? {} : { lines }),
        notice: `In the editor, not saved because ${why}.`,
      };
    },
    *installPrompt() {
      yield* Agent.around({
        // deno-lint-ignore require-yield
        *prompt([text, options], next): Operation<Stream<AgentPromptEvent, string>> {
          return resource<Subscription<AgentPromptEvent, string>>(function* (provide) {
            const context =
              held === undefined
                ? ""
                : isEdited(held)
                  ? `Open document in Rounds: ${held.path} (unsaved edits). Read its live text with <Editor path=${JSON.stringify(held.path)} />; ordinary file reads and search see disk.`
                  : `Open document in Rounds: ${held.path} (saved). Read its live text with <Editor path=${JSON.stringify(held.path)} />.`;
            const stream = yield* next(context === "" ? text : text + "\n\n" + context, options);
            const subscription = yield* stream;
            yield* provide({
              *next() {
                return yield* subscription.next();
              },
            });
          });
        },
      });
    },
  };

  if (workspace !== undefined) {
    const recovered = yield* EditorRecoveryRead.operations.read(workspace);
    if (recovered !== undefined) {
      mayHaveRecoveryFile = true;
      if (access !== undefined || recovered.path === LOOP_DOCUMENT) {
        const disk = yield* readText(recovered.path);
        const restoredCaret = caretFor(recovered.text, {
          value: recovered.text,
          offset: recovered.caret.offset,
          ...(recovered.caret.anchor === undefined ? {} : { anchor: recovered.caret.anchor }),
          ...(recovered.caret.backward ? { backward: true } : {}),
        });
        const restoredLine = sourceLineAt(recovered.text, restoredCaret.offset);
        if (disk.ok && sha256Text(disk.value) === recovered.baseSha256) {
          const savedText = recovered.crlf ? disk.value.replaceAll("\r\n", "\n") : disk.value;
          if (recovered.text === savedText) {
            yield* removeRecovery(workspace);
            mayHaveRecoveryFile = false;
          } else {
            count += 1;
            put(
              {
                path: recovered.path,
                saved: savedText,
                baseSha256: recovered.baseSha256,
                crlf: recovered.crlf,
                loaded: count,
                opening: count,
                caret: restoredCaret,
                line: restoredLine,
                history: NO_HISTORY,
              },
              false,
            );
            watchSession += 1;
          }
        } else {
          const missing = !disk.ok && parseFilesFailure(disk.error)?.reason === "missing";
          count += 1;
          put(
            {
              path: recovered.path,
              saved: undefined,
              baseSha256: recovered.baseSha256,
              crlf: recovered.crlf,
              loaded: count,
              opening: count,
              caret: restoredCaret,
              line: restoredLine,
              history: NO_HISTORY,
              notice: refused(missing ? DELETED_ON_DISK : CHANGED_ON_DISK),
            },
            false,
          );
          watchSession += 1;
        }
      }
    }
  }

  yield* spawn(function* () {
    let following: Task<void> | undefined;
    let activeSession = 0;
    while (true) {
      if (watchSession === activeSession) {
        yield* targetChanged.operation;
        targetChanged = withResolvers<void>();
        continue;
      }
      if (following !== undefined) {
        yield* following.halt();
        following = undefined;
      }
      const nextSession = watchSession;
      const nextPath = held?.path;
      activeSession = nextSession;
      if (nextPath !== undefined) {
        following = yield* spawn(() => follow(nextPath, nextSession));
      }
    }
  });

  if (workspace !== undefined) {
    yield* spawn(function* () {
      while (true) {
        if (
          recoveryRevision <= persistedRevision &&
          !(mayHaveRecoveryFile && desiredRecovery(held) === undefined)
        ) {
          yield* recoveryWoke.operation;
          continue;
        }
        const desired = desiredRecovery(held);
        if (desired !== undefined) {
          const now = performance.now();
          const firstAt = recoveryPendingSince ?? now;
          recoveryPendingSince = firstAt;
          const remainingMax = CHECKPOINT_MAX_WAIT_MS - (now - firstAt);
          if (remainingMax > 0) {
            const seen = recoveryRevision;
            const waitMs = Math.min(CHECKPOINT_DEBOUNCE_MS, remainingMax);
            const woke = recoveryWoke.operation;
            yield* race([sleep(waitMs), woke]);
            if (recoveryRevision !== seen) {
              continue;
            }
          }
        }
        try {
          yield* syncRecovery(desired === undefined && mayHaveRecoveryFile);
        } catch {
          if (recoveryRevision > persistedRevision && recoveryPendingSince === undefined) {
            recoveryPendingSince = performance.now();
          }
          yield* sleep(CHECKPOINT_MAX_WAIT_MS);
        }
      }
    });
  }

  yield* Editor.set(service);
  yield* ReplDocument.set(service);
  return service;
}
