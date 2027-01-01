import { fitNotices, formNotices, NOTICE_INDENT, requiredNow } from "./question-form.ts";
import type { ReplFormMessage, ReplPreparedNotices } from "./question-form.ts";
import { roundSources } from "./round-document.ts";
import {
  SIDEKICK_TAB_WINDOW,
  openReplTab,
  tabHeader,
  tabRevealKey,
  type OpenReplTab,
  type TabTransition,
} from "./tabs.ts";
import { createTabListFit, tabText, type FittedTabList, type TabEditorFit } from "./tab-fitting.ts";
import type { ReplFocusHint } from "./focus-hints.ts";
import { ReplHost } from "./host.ts";
import type { EntryRestoreObserver, EntryRestoreProgress } from "./paged-history.ts";
import { turnUsage, usageDetails, usageSummary } from "./usage.ts";
import { Repl } from "../repl-api.ts";
import { join } from "node:path";
import { validateProjectPlacement, canonicalProject } from "./startup.ts";
import { useReplElicitation } from "./elicitation.ts";
import { Elicitation } from "@executablemd/core";
import { replRoot } from "./storage.ts";
import type { ReplChatPreparationStore } from "./application.ts";
import { recoveryReference } from "./sidekick/recovery-record.ts";
import { SidekickIdleSend, SidekickRecoveryCurrent } from "./sidekick/dispatch.ts";
import { useSidekickAttachment } from "../sidekick-acp/server.ts";
import { SidekickTransport } from "../sidekick-acp/protocol.ts";
import { testForSidekick } from "./sidekick/admission.ts";
/**
 * The command, as one scope.
 *
 * The root owns the repository, session, keyed tree and transitions. A connected
 * screen owns its terminal and frame demand; losing that connection leaves a
 * headless root alive. This module arranges those owners, decides when a frame
 * is owed, and performs the effects a component asks for.
 *
 * ## Live frames follow demand
 *
 * During cold startup the elapsed time also wakes its own painter. Once live,
 * a frame is owed when something that a frame shows has changed: the session
 * reprojected, the document printed, a question arrived, expansion moved, the
 * terminal resized, or a normalized event
 * produced an action. Each of those wakes the loop; nothing polls, and when
 * nothing has changed no subscription is held and no timer exists. The
 * subscription is taken for the frame it is about to draw and released after it,
 * so demand and drawing are the same fact.
 *
 * ## Acknowledged after present, never before
 *
 * The order is snapshot, commit, lay out, render, present, retain the frame map,
 * then acknowledge. Acknowledging earlier would tell the stream a timestamp had
 * been applied while the bytes for it were still being written, which is the
 * drift the acknowledgement exists to prevent. Anything that fails before the
 * present releases demand without applying the frame — and raises, because the
 * scope that owns the terminal is the only thing that puts its modes back, and
 * a screen that cannot be redrawn must not be left in raw mode showing a
 * picture that will never change again.
 */

import {
  createQueue,
  ensure,
  Err,
  type Operation,
  Ok,
  type Result,
  scoped,
  race,
  spawn,
  type Subscription,
  type Stream,
  type Task,
  suspend,
  useScope,
  withResolvers,
} from "effection";
import type { ReplExecutionProfile, ReplProfileAssembly } from "../repl-profile.ts";

import {
  admissionFor,
  SIDEKICK_TAB_PROBE,
  SIDEKICK_TAB_TEXT,
  tabControlProbe,
  sidekickTabsEligible,
  sidekickTabPresented,
  admitsSubmission,
  admitted,
  nextActivitySecond,
  answered,
  answerRefused,
  applied,
  askingFor,
  askingRefused,
  askingShown,
  askingWidth,
  chatAsking,
  elicitWithdrawn,
  ENTRIES_WINDOW,
  entriesRowCount,
  filled,
  failureSettled,
  focusSettled,
  initialRoute,
  initialState,
  instructed,
  acceptedInstruction,
  permissionSettled,
  offering,
  permissionWithdrawn,
  delegationOrigin,
  permissionPresentable,
  permissionBesidePane,
  sessionsFolded,
  presentationFor,
  presentedDrawer,
  previewedMessage,
  prepareInlineRecovery,
  retainedDetailsOf,
  MESSAGE_VALUE_ROWS,
  drawerGuidance,
  guidanceSentence,
  readinessOf,
  readingColumns,
  selectedWorkLines,
  SIDEBAR_BODY,
  SIDEKICK_BODY,
  NO_SESSION_ROWS,
  SESSIONS_WINDOW,
  READING_WINDOW,
  ROUND_BAR,
  ROUND_STACK,
  SIDEKICK_WINDOW,
  DOCUMENT_BODY,
  documentFaultLine,
  documentPassageBars,
  savePathRows,
  documentTitle,
  LOOP_BUTTON_WORD,
  documentPassageControlRowCount,
  documentPassageRowCount,
  passageControlCells,
  documentAsked,
  DOCUMENT_QUESTION_INSET,
  documentVisible,
  documentLabelRoom,
  documentState,
  DOCUMENT_WINDOW,
  documentControlled,
  DRAFT_WINDOW,
  DRAWER_WINDOW,
  wheelDestination,
  createChatPreparationStore,
  ROUND_EDITOR_BODY,
  CONFIGURE_LABEL_WIDTH,
  configureLabelOf,
  drawerNoticesOf,
  configurePanelHeight,
  roundEditorVisible,
  showingRound,
  choosingRoundPane,
  roundPaneChoice,
  travelAvailable,
  traveled,
  queueTextWidth,
  QUEUE_TEXT,
  queueLinesOf,
  queueStatusLinesOf,
  stagedWorkspace,
  timelineOf,
  workspaceHeaderLines,
  DETAILS_BUTTON,
  inputHeld,
  modalOpen,
  inlineInspectionOpen,
  returnToConversation,
  readsGeometry,
  reduceRepl,
  refusedView,
  unreadableAt,
  replacedAgent,
  restoreTop,
  RESTORE_WIDTH,
  ERROR_DETAILS_INDENT,
  errorDetailsPage,
  errorDetailsParagraphs,
  errorKind,
  stateFor,
  SOURCE_BODY,
  keepingFocus,
  sidesShown,
  sideView,
  TRANSCRIPT_BODY,
  unavailable,
  viewFor,
  withView,
  withWorkspace,
  workspaceOf,
  LABEL_ROOM,
  selectorName,
  selectorRoomOf,
  trayDivider,
  withoutAbsentEntry,
  withoutLiveDrawers,
} from "./application.ts";
import {
  arrivedAt,
  destinationOf,
  recorded,
  samePlace,
  stepTo,
  waitingFor,
} from "./back-forward.ts";
import type { Json } from "@executablemd/core";
import type { AgentOptions, SessionConfiguration } from "@executablemd/agent/api";
import { previewGeneratedXmdRoot } from "@executablemd/core/host";
import { parseDelegationReply } from "./sidekick/permission-delegation.ts";
import type { ReplFormOutcome, ReplQuestion, ReplQuestionForm } from "./elicitation.ts";
import type {
  ReplAction,
  ReplIntent,
  ReplLive,
  ReplMeasuredWidths,
  ReplPreparing,
  ReplPresentation,
  ReplPresentationContext,
  ReplPresented,
  ReplRestorePhase,
  ReplSidekickChatRow,
  ReplSidekickQuestion,
  ReplSidekickAnswer,
  ReplSidekickReading,
  ReplSidekickSetup,
  ReplSidekickTurnRow,
  ReplErrorDetails,
  ReplErrorDetailsRow,
  ReplSessionError,
  ReplState,
  ReplView,
  ReplWorkspace,
} from "./application.ts";
import {
  decodeLocation,
  documentLocation,
  encodeLocation,
  NO_LIVE,
  resolveLocation,
} from "./route.ts";
import type { ReplSidekickAvailability } from "./route.ts";
import { entryKey } from "./entries.ts";
// The one gate, shared with the reduction. A pure decision module: the root
// adds the slot it owns and nothing else crosses it.
import {
  admitting as newAdmitting,
  blocking,
  coldReservations,
  coldWorkspaceEntry,
  retainResolution,
  submitForSidekick,
  take,
} from "./sidekick/admission.ts";
import type { Admitting, ColdReservation } from "./sidekick/admission.ts";
import { edited, fillable, stillAdmissible } from "./sidekick/gate.ts";
import type { DraftFacts, Instruction, Reservation } from "./sidekick/gate.ts";
import { rootReads } from "./sidekick/requests.ts";
import type { RootReading } from "./sidekick/requests.ts";
import type { SubmitReceipt } from "./sidekick/controls.ts";
import { pairedReplRepository, type SavedSidekickQueue } from "./sidekick/repository.ts";
import { pairedLocation, bindRetainedPrefix } from "./sidekick/history.ts";
import type { RetainedPrefix } from "./sidekick/history.ts";
import { cwd, captureHostFilesAccess } from "@executablemd/runtime";
import type {
  PairedChatStorage,
  PairedReplExecution,
  PairedReplRepository,
} from "./sidekick/repository.ts";
import { loopProblemText } from "./sidekick/loop.ts";
import { SidekickLoop, useSidekickLoopFile } from "./sidekick/loop-file.ts";
import type { SidekickLoopFile } from "./sidekick/loop-file.ts";
import { LOOP_DOCUMENT } from "./sidekick/loop-record.ts";
import {
  SidekickContinuationUnavailable,
  SidekickLoopFailed,
  SidekickLoopStopped,
  SidekickOwnerError,
  SidekickStopped,
  useSidekickOwner,
} from "./sidekick/owner.ts";
import { createSidekickAdmission, useSidekickDispatch } from "./sidekick/dispatch.ts";
import type {
  SidekickDispatch,
  SidekickExchange,
  SidekickSendOptions,
} from "./sidekick/dispatch.ts";
import type { SidekickLiveTurn, SidekickOwner, SidekickPreview } from "./sidekick/owner.ts";
import {
  projectSidekick,
  REPLY_WITHHELD,
  retryable,
  SAVED_WITHOUT_REPLY,
} from "./sidekick/model.ts";
import type { SidekickOperation, SidekickReading, SidekickSavedTurn } from "./sidekick/model.ts";
import type { ReplExecution } from "./journal.ts";
import { lifecycleRefusal, openReplSession } from "./session.ts";
import type { ReplReading, ReplSession, ReplSubmission } from "./session.ts";
import { fitPassageWords } from "./passage-words.ts";
import type { ReplPassageWords } from "./passage-words.ts";
import { ReplClock, useReplFrames } from "./frame.ts";
import type { ReplFrames } from "./frame.ts";
import {
  BODY_GUTTER,
  committedOps,
  flatten,
  INSTRUCTION_BOX_CELLS,
  INSTRUCTION_BOX_ROWS,
  profileFor,
  roundActivityRows,
  questionRoomBeside,
  roundFooterWidth,
  routeDrawerRect,
  skeletonOps,
  workspaceMessageRows,
} from "./layout.ts";
import { focusHintOps, focusRouteHint, followTooltipOps } from "./focus-hints.ts";
import {
  createFitStore,
  createPlainFitStore,
  fitCells,
  fitCellsTogether,
  fitPlain,
  measureCellWidths,
  fitEditor,
  fitField,
  prepareReading,
} from "./fitting.ts";
import type { ReplEditor, ReplFittedLabel, ReplFitStore, ReplPlainFitStore } from "./fitting.ts";
import { prepareRail } from "./history-rail.ts";
import { sourceDocumentRuns, sourceRuns } from "./presentation-text.ts";
import type { ReplBounds, ReplBox, ReplLayoutManifest, ReplRegion } from "./layout.ts";
import { capacityOf, NOTHING_ADMITTED } from "./layout-admission.ts";
import type { ReplAdmission } from "./layout-admission.ts";
import { resolveWheel, resolvePointer, useReplRenderer } from "./renderer.ts";
import type { ReplDrawnBox, ReplMeasured, ReplRendered, ReplRenderer } from "./renderer.ts";
import { useReplScreen } from "./screen.ts";
import type { ReplScreen, ReplScreenEvent } from "./screen.ts";
import { fields, readDescription } from "./description.ts";
import {
  DRAFT_REGION,
  FOCUS_SHORTCUTS,
  MESSAGE_REGION,
  ROUND_ACTIONS_REGION,
  SELECTED_REGION,
  SIDEKICK_TAB_REGION,
  TABS_REGION,
  shortcutRegion,
  shortcutRoute,
} from "./screen-regions.ts";
import type { ReplDescribedView, ReplDescription, ReplInputEvent } from "./description.ts";
import { FIELD } from "./components/rows.ts";
import { COPY_RECEIPT_SECONDS, copyReceiptLabel, ReplClipboard } from "./clipboard.ts";
import type { ReplPointerAt } from "./input.ts";
import {
  clampReadablePoint,
  copyReceiptOps,
  editorCellAt,
  extractSelectedText,
  hitEditor,
  hitReadablePane,
  sideAt,
  containsPoint,
  readableHighlights,
  type ReplCommittedFrame,
  type ReplEditorHit,
  type ReplReadableHit,
  type ReplSelectionPoint,
} from "./selection.ts";
import { caretFor, caretRow, moveCaret, moveCaretFromRows, selectedText } from "./caret.ts";
import type { ReplCaret } from "./caret.ts";
import { createDocumentLayout, createProposalLayout } from "./document-layout.ts";
import type { ReplDocumentWindow, ReplFittedProposal } from "./document-layout.ts";
import {
  DOCUMENT_ASK_INPUT,
  DOCUMENT_INPUT,
  ReplDocument,
  ReplProjectAccess,
} from "./document-mount.ts";
import type { ReplDocumentMount, ReplDocumentReading } from "./document-mount.ts";
import { createBuiltinPassageProgram, createPassageQuestion } from "./editor/passage.ts";
import {
  EditorRecoveryError,
  EditorRecoveryRead,
  type EditorRecoverySnapshot,
} from "./editor/recovery.ts";
import { useReplTree } from "./reconcile.ts";
import type { ReplTree } from "./reconcile.ts";
import { projectRepl } from "./model.ts";
import { useReplRoot } from "./storage.ts";
import { ReplTerminal } from "./terminal.ts";
import type { ReplTerminalSize } from "./terminal.ts";
import type { ReplLiveScreen } from "./live-screen.ts";

function skipCompletionNotice(error: Error): boolean {
  return (
    error instanceof SidekickStopped ||
    // The chat shows why, with what can be done about it.
    error instanceof SidekickLoopStopped ||
    error instanceof SidekickLoopFailed ||
    (error instanceof SidekickOwnerError && error.failedTurn?.turn != null)
  );
}

export interface ChildReferenceChange {
  readonly decision: string;
  readonly previous: string;
  readonly next: string;
}
export interface ChildReference {
  readonly sessionId: string;
}
export interface ReplInputPass {
  readonly phase: "start" | "complete" | "ended";
  readonly execution: string;
  readonly view: ReplLiveScreen;
  readonly pass: number;
  readonly generation: number;
  readonly events: readonly { readonly event: ReplScreenEvent; readonly accepted: boolean }[];
}
export interface DirectRepl {
  submit(
    source: Stream<string, void>,
    onAdmitted?: (submission: ReplSubmission) => void,
  ): Operation<Result<ReplSubmission>>;
}

export interface HeadlessReplRoot {
  readonly observeInputPass?: (reading: ReplInputPass) => void;
  handoffReference?(
    change: ChildReferenceChange,
    acknowledgeAndActivate: (reference: ChildReference) => Operation<Result<void>>,
  ): Operation<Result<ChildReference>>;
  readonly view: ReplLiveScreen;
  ready(root: {
    readonly session: ReplSession;
    readonly direct: DirectRepl;
    readonly owner: SidekickOwner;
    readonly dispatch: SidekickDispatch;
    readonly reads: RootReading;
    readonly execution: string;
    readonly workspace: string;
    readonly cwd: string;
  }): Operation<void>;
}

/**
 * What one `xmd repl` invocation was asked to do.
 *
 * Two invocation facts and one profile. What a REPL execution may resolve, the
 * ceiling a generated fragment runs under and how a permission request is
 * answered are decided by the command before this runs, and are read here rather
 * than assembled again: one profile means the second entry of a session cannot
 * run under different rules from the first.
 */
export interface ReplProgramOptions {
  readonly startup?: Result<ReplStartup>;
  readonly coldTerminal?: ColdReplTerminal;
  readonly pagedHistory?: boolean;
  readonly headless?: HeadlessReplRoot;
  readonly sidekickAcp?: string;
  /** The location to reopen, or none to start a fresh execution. */
  readonly location?: string;
  /** The file that runs Sidekick's conversation, in place of the packaged loop. */
  readonly loop?: string;
  /** The repository root. Defaults to this host's per-user data directory. */
  readonly root?: string;
  /** Everything this command settled before it opened a terminal. */
  readonly profile: ReplExecutionProfile | ReplProfileAssembly;
}

/** What the command reports when it ends. */
export interface ReplOutcome {
  /** The canonical location the screen was showing when it ended. */
  readonly location: string;
  /** Why it ended without a session, when that is what happened. */
  readonly refusal: string | undefined;
  /** The project-relative path of an open document kept with unsaved edits, when leaving with one. */
  readonly unsavedDocument?: string;
  /** The absolute path of the selected loop file, or none for the packaged loop. */
  readonly loopPath?: string;
}

export interface ReplStartup {
  readonly root: string;
  readonly execution: PairedReplExecution;
  readonly state: ReplState;
  readonly projectCwd: string;
  readonly retained: { readonly entries: RetainedPrefix; readonly chat?: RetainedPrefix };
  readonly resumedProjectEntry?: string;
}

interface ScreenPresentation {
  readonly screen: ReplScreen;
  readonly renderer: ReplRenderer;
  readonly frames: ReplFrames;
}

interface ColdReplTerminal extends ScreenPresentation {
  takeOver(): Operation<void>;
  close(): Operation<void>;
}

interface RestoreStartup {
  readonly entries: EntryRestoreObserver;
  store(): Operation<void>;
  sidekick(): Operation<void>;
  placement(checking: boolean): void;
  offer(original: string, launch: string, execution: string): Operation<boolean>;
}

interface RestoreReading {
  readonly started: number;
  readonly phases: readonly ReplRestorePhase[];
  readonly entries?: EntryRestoreProgress;
  readonly failure?: {
    readonly diagnostic: string;
    readonly kind: string | undefined;
    readonly at: number;
  };
}

const RESTORE_INTERRUPTED = "Session restoration was interrupted.";

/** One outstanding Sidekick decision and the task asking for it. */
interface Delegation {
  readonly attempt: number;
  readonly task: Task<void>;
}

/**
 * Cancel one invalidated Sidekick decision and join it, off the frame loop.
 *
 * Spawned into the caller's scope, which owns and joins it at teardown. A
 * provider that is slow to acknowledge cancellation holds only this task, and a
 * cancellation that fails is contained here rather than ending the REPL.
 */
function* retireDelegation(held: Delegation): Operation<void> {
  yield* spawn(function* (): Operation<void> {
    try {
      yield* held.task.halt();
    } catch {
      // The attempt was already invalidated and its request answers nothing
      // from it; a failed cancellation leaves nothing further to settle.
    }
  });
}

function* delegatePermission(
  intent: Extract<ReplIntent, { kind: "delegate-permission" }>,
  session: ReplSession,
  owner: SidekickOwner,
  delegations: Map<string, Delegation>,
  wakes: Wakes,
): Operation<Performed> {
  // One attempt, begun synchronously so a second activation finds it held.
  const attempt = session.permissions.delegate(intent.request);
  if (attempt === undefined) {
    return { refusal: "Sidekick is already deciding this request." };
  }
  const key = intent.request;
  const task = yield* spawn(function* (): Operation<void> {
    let reply: Result<string>;
    try {
      reply = yield* owner.consult(intent.entry, intent.prompt);
    } catch (error) {
      // A consultation that throws fails this attempt and nothing else.
      reply = Err(error instanceof Error ? error : new Error(String(error)));
    }
    // Read again after the reply: the request may have been answered,
    // withdrawn or expired while Sidekick was deciding.
    const pending = session.agent.requests.find((request) => request.key === key);
    if (pending === undefined) {
      return;
    }
    const chosen = reply.ok ? parseDelegationReply(reply.value, pending) : reply;
    if (!chosen.ok) {
      session.permissions.undelegate(key, attempt, delegationFailure(chosen.error));
    } else if (!session.permissions.choose(key, chosen.value, { kind: "sidekick", attempt })) {
      session.permissions.undelegate(key, attempt, "Sidekick's choice no longer applied.");
    }
    wakes.send({ kind: "session" });
  });
  delegations.set(key, { attempt, task });
  wakes.send({ kind: "session" });
  return {};
}

/** Whether an action asked for another control of an open question. */
function movesWithinQuestion(before: ReplState, state: ReplState): boolean {
  return (
    state.restore !== before.restore &&
    state.restore?.kind === "reveal" &&
    (state.route.drawers.at(-1)?.kind === "live-elicit" || state.restore.key.startsWith("asking:"))
  );
}

/** Why a Sidekick decision attempt ended without a choice, as one line. */
function delegationFailure(error: Error): string {
  const line = error.message.split("\n")[0] ?? "";
  return `Sidekick could not decide: ${line.length > 160 ? `${line.slice(0, 159)}…` : line}`;
}

export function* withColdReplStartup(
  location: string,
  proceed: (startup: ReplStartup, terminal: ColdReplTerminal) => Operation<void>,
): Operation<Result<void>> {
  const decoded = stateFor(location);
  if (!decoded.ok) {
    return decoded;
  }
  const state = decoded.value;
  return yield* scoped(function* () {
    const presentation = withResolvers<ScreenPresentation>();
    const owner = yield* spawn(function* () {
      const screen = yield* useReplScreen();
      const renderer = yield* useReplRenderer(yield* screen.size(), screen.lightBackground);
      const frames = yield* useReplFrames();
      presentation.resolve({ screen, renderer, frames });
      yield* suspend();
    });
    const display = yield* presentation.operation;
    const startupScope = yield* useScope();
    let view: RestoreReading;
    let wake: (() => void) | undefined;
    let watching: Task<void> | undefined;
    let requestHandoff: (() => void) | undefined;
    function update(next: RestoreReading): void {
      view = next;
      wake?.();
    }
    function* startPhase(phase: ReplRestorePhase["phase"]): Operation<void> {
      const at = yield* ReplClock.operations.now();
      const phases = [...view.phases];
      const previous = phases.pop();
      if (previous !== undefined) {
        phases.push({ ...previous, finished: at });
      }
      phases.push({ phase, started: at });
      update({ ...view, phases });
    }
    function* takeOver(): Operation<void> {
      const task = watching;
      watching = undefined;
      if (task !== undefined) {
        requestHandoff?.();
        requestHandoff = undefined;
        yield* task;
      }
    }
    const terminal: ColdReplTerminal = {
      ...display,
      takeOver,
      *close() {
        yield* takeOver();
        yield* owner.halt();
      },
    };

    while (true) {
      const choice = withResolvers<"retry" | "leave">();
      function* watch(): Operation<void> {
        const handoff = withResolvers<void>();
        requestHandoff = handoff.resolve;
        watching = yield* startupScope.spawn(function* () {
          const action = yield* restoreScreen(
            state,
            display,
            () => view,
            (notify) => {
              wake = notify;
            },
            handoff.operation,
          );
          if (action !== "handoff") {
            choice.resolve(action);
          }
        });
      }
      const started = yield* ReplClock.operations.now();
      view = { started, phases: [{ phase: "resolve", started }] };
      yield* watch();
      let placement = false;
      let declined = false;
      const restored = yield* race([
        prepareReplStartup(location, undefined, true, true, {
          *store() {
            yield* startPhase("store");
          },
          *entries(entries) {
            if (entries.stage === "counting") {
              yield* startPhase("rounds");
            }
            update({ ...view, entries });
            if (entries.stage === "rounds") {
              yield* ReplClock.operations.wait(0);
            }
          },
          *sidekick() {
            yield* startPhase("sidekick");
            yield* ReplClock.operations.wait(0);
          },
          placement(checking) {
            placement = checking;
          },
          *offer(original, launch, execution) {
            yield* takeOver();
            const accepted = yield* offerProject(original, launch, execution, display);
            declined = !accepted;
            if (accepted) {
              yield* watch();
            }
            return accepted;
          },
        }),
        choice.operation,
      ]);

      if (typeof restored === "string") {
        return Err(new Error(RESTORE_INTERRUPTED));
      }
      if (!restored.ok) {
        if (declined) {
          return restored;
        }
        if (placement) {
          yield* takeOver();
          const chosen = yield* refuse(state, openingFailure(restored.error), display);
          if (chosen.ok) {
            continue;
          }
          return restored;
        }
        const at = yield* ReplClock.operations.now();
        update({
          ...view,
          failure: { diagnostic: restored.error.message, kind: errorKind(restored.error), at },
        });
        const action = yield* choice.operation;
        yield* takeOver();
        if (action === "leave") {
          return restored;
        }
        continue;
      }

      yield* startPhase("repl");
      return yield* race([
        (function* (): Operation<Result<void>> {
          yield* proceed(restored.value, terminal);
          return Ok(undefined);
        })(),
        (function* (): Operation<Result<void>> {
          yield* choice.operation;
          return Err(new Error(RESTORE_INTERRUPTED));
        })(),
      ]);
    }
  });
}

function* restoreScreen(
  state: ReplState,
  { screen, renderer, frames }: ScreenPresentation,
  reading: () => RestoreReading,
  listen: (notify: (() => void) | undefined) => void,
  handoff: Operation<void>,
): Operation<"retry" | "leave" | "handoff"> {
  const changes = createQueue<ReplScreenEvent | "draw" | "handoff", never>();
  const events = yield* screen.events();

  // A terminal exit must still settle while the painter waits on a write or
  // has a handoff queued. Both branches join before another owner can present.
  function* read(): Operation<"leave"> {
    while (true) {
      const event = yield* events.next();
      if (
        event.done ||
        event.value.kind === "eof" ||
        (event.value.kind === "input" &&
          event.value.event?.kind === "key" &&
          event.value.event.key === "Interrupt")
      ) {
        return "leave";
      }
      changes.add(event.value);
    }
  }

  function* present(): Operation<"retry" | "leave" | "handoff"> {
    const tree = yield* useReplTree<ReplAction>();
    let queued = false;
    function draw(): void {
      if (!queued) {
        queued = true;
        changes.add("draw");
      }
    }
    yield* ensure(() => listen(undefined));
    listen(draw);
    draw();
    yield* spawn(function* () {
      while (reading().failure === undefined) {
        yield* ReplClock.operations.wait(0.1);
        if (reading().failure === undefined) {
          draw();
        }
      }
    });
    yield* spawn(function* () {
      yield* handoff;
      changes.add("handoff");
    });

    let shown: ReplPainted | undefined;
    let details: ReplErrorDetails | undefined;
    const selection = startupSelection();
    const fits = createPlainFitStore();
    const location = encodeLocation(state.route);
    const command = (yield* ReplHost.operations.command(location)) ?? location;
    const compose: ReplCompose = function* (size) {
      const view = reading();
      const stopped = view.failure !== undefined;
      const at = view.failure?.at ?? (yield* ReplClock.operations.now());
      let lines: readonly string[] = [];
      if (view.failure !== undefined && details === undefined && profileFor(size) !== "too-small") {
        const diagnostic = yield* fitPlain(
          renderer,
          size,
          view.failure.diagnostic.split("\n").map((text, index) => ({ key: String(index), text })),
          RESTORE_WIDTH - 3,
          fits,
        );
        if (!diagnostic.ok) {
          throw diagnostic.error;
        }
        const visible = size.rows - restoreTop(size) - 12;
        lines = diagnostic.value
          .slice(0, visible)
          .map((row, index) =>
            index === visible - 1 && diagnostic.value.length > visible ? row.text + "…" : row.text,
          );
      }
      return withView(refusedView(state, "", size, keyOfFocus(tree)), {
        restore: {
          started: view.started,
          at,
          phases: view.phases,
          entries: view.entries,
          diagnostic: lines,
          stopped,
        },
        ...(details === undefined ? {} : { errorDetails: details }),
      });
    };

    while (true) {
      const taken = yield* selection.within(changes.next());
      if (taken === undefined) {
        draw();
        continue;
      }
      const change = taken.value;
      if (change === "handoff") {
        return change;
      }
      if (change === "draw" || change.kind === "resize") {
        if (change === "draw") {
          queued = false;
        } else {
          selection.clear();
          renderer.invalidate();
        }
        const focused = keyOfFocus(tree);
        shown = yield* paintOver(frames, tree, renderer, screen, compose, selection.overlay());
        if (focused !== keyOfFocus(tree)) {
          draw();
        }
        continue;
      }
      let input: ReplInputEvent | undefined;
      if (change.kind === "input") {
        input = change.event;
      } else if (change.kind === "pointer" && shown !== undefined) {
        input = yield* selection.press(shown, renderer, change.at);
        draw();
      } else if (change.kind === "pointer-move") {
        if (selection.move(change.at)) {
          draw();
        }
      } else if (change.kind === "pointer-up") {
        input = yield* selection.release(change.at);
        draw();
      } else if (change.kind === "wheel" && details !== undefined && shown !== undefined) {
        details = detailsScrolled(details, change.direction === "up" ? "Up3" : "Down3", shown);
        draw();
      }
      if (input === undefined) {
        continue;
      }
      if (input.kind === "key" && input.key === "Escape") {
        if (details === undefined || profileFor(yield* screen.size()) === "too-small") {
          return "leave";
        }
        details = undefined;
        selection.clear();
        draw();
        continue;
      }
      const failure = shown?.view.restore?.stopped === true ? reading().failure : undefined;
      if (failure === undefined || shown === undefined) {
        continue;
      }
      const focused = keyOfFocus(tree);
      const dispatched = yield* tree.dispatch(input);
      if (dispatched.ok && dispatched.value.outcome === "action") {
        const action = dispatched.value.action;
        switch (action.kind) {
          case "retry-restore":
            return "retry";
          case "exit":
            return "leave";
          case "show-restore-error":
            details = {
              kind: failure.kind,
              message: failure.diagnostic,
              session: state.route.execution,
              command,
              offset: 0,
            };
            draw();
            break;
          case "close-error-details":
            details = undefined;
            selection.clear();
            draw();
            break;
          case "reading-key":
            if (details !== undefined) {
              details = detailsScrolled(details, action.key, shown);
              draw();
            }
            break;
        }
      }
      if (focused !== keyOfFocus(tree)) {
        draw();
      }
    }
  }

  return yield* race([read(), present()]);
}

export function* prepareReplStartup(
  location: string,
  root?: string,
  offer = true,
  pagedHistory = false,
  restore?: RestoreStartup,
): Operation<Result<ReplStartup>> {
  try {
    const decoded = decodeLocation(location);
    if (!decoded.ok) {
      return decoded;
    }
    const state = yield* stateOf(location);
    if (restore !== undefined) {
      yield* restore.store();
    }
    const directory = root ?? (yield* replRoot());
    const execution = yield* pairedReplRepository(directory, pagedHistory, restore?.entries).open(
      decoded.value.execution,
    );
    const retained = {
      entries:
        execution.stream.history?.fingerprint ?? (yield* bindRetainedPrefix(execution.stream.path)),
      ...(execution.chat.form === "paired"
        ? { chat: yield* bindRetainedPrefix(execution.chat.location.sidekick) }
        : {}),
    };
    const reachable = yield* resolvable(execution, state, restore?.sidekick);
    if (!reachable.ok) {
      return reachable;
    }
    const projected =
      execution.stream.history?.head() ?? projectRepl(yield* execution.stream.readAll());
    if (!projected.ok) {
      return projected;
    }
    const entries = projected.value.entries;
    let workspaceEntry: string | undefined;
    if (execution.chat.form === "paired") {
      const cold = yield* coldReservations(
        execution.chat.records,
        entries,
        execution.chat.location.entries,
      );
      if (!cold.ok) {
        return cold;
      }
      const workspace = yield* coldWorkspaceEntry(
        execution.chat.records,
        entries,
        execution.chat.location.entries,
      );
      if (!workspace.ok) {
        return workspace;
      }
      workspaceEntry = workspace.value;
    }
    const launch = yield* cwd();
    const final = entries.at(-1);
    if (final === undefined || final.settled || workspaceEntry === final.key) {
      return Ok({ root: directory, execution, state, retained, projectCwd: launch });
    }
    restore?.placement(true);
    const placement = final.placement;
    if (placement === undefined) {
      return Err(
        new Error(
          "This unfinished entry has no recorded project placement. Its history remains available, but it cannot safely continue in another directory.",
        ),
      );
    }
    yield* validateProjectPlacement(placement);
    if ((yield* canonicalProject(launch)) !== placement.canonicalProjectRoot) {
      if (!offer || !(yield* ReplTerminal.operations.interactive())) {
        return Err(
          new Error(
            `This unfinished entry requires the recorded project ${placement.projectDirectory}. Reopen there with an interactive terminal.`,
          ),
        );
      }
      if (
        !(yield* (restore?.offer ?? offerProject)(placement.projectDirectory, launch, execution.id))
      ) {
        return Err(new Error("The entry was left unfinished. No session was started."));
      }
      yield* validateProjectPlacement(placement);
    }
    const sidekick =
      execution.chat.form === "paired" ? projectSidekick(execution.chat.records) : undefined;
    const restricted =
      sidekick?.ok &&
      sidekick.value.submits.some(
        (intent) => intent.entry === final.key && intent.placement !== undefined,
      );
    restore?.placement(false);
    yield* unchangedStartup(execution, retained);
    return Ok({
      root: directory,
      execution,
      state,
      retained,
      projectCwd: placement.projectDirectory,
      ...(restricted ? { resumedProjectEntry: final.key } : {}),
    });
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

function* unchangedStartup(
  execution: PairedReplExecution,
  retained: ReplStartup["retained"],
): Operation<void> {
  const entries = yield* bindRetainedPrefix(execution.stream.path);
  const chat =
    execution.chat.form === "paired"
      ? yield* bindRetainedPrefix(execution.chat.location.sidekick)
      : undefined;
  if (execution.stream.history !== undefined) {
    yield* execution.stream.history.confirmVersion();
  }
  if (
    entries.records !== retained.entries.records ||
    entries.bytes !== retained.entries.bytes ||
    entries.sha256 !== retained.entries.sha256 ||
    chat?.records !== retained.chat?.records ||
    chat?.bytes !== retained.chat?.bytes ||
    chat?.sha256 !== retained.chat?.sha256
  ) {
    throw new Error(
      "This execution's retained history changed during startup. Reopen its location to inspect the current history.",
    );
  }
}

function offerProject(
  original: string,
  launch: string,
  execution: string,
  display?: ScreenPresentation,
): Operation<boolean> {
  return scoped(function* () {
    const questions = yield* useReplElicitation();
    const changes = yield* questions.changes;
    const accepted = `Return to ${original}`;
    const asking = yield* spawn(() =>
      Elicitation.operations.elicit({
        message: `This unfinished entry started in ${original}. Return this session to ${original} to continue it?\nYou launched from ${launch}.`,
        schema: {
          type: "object",
          properties: { choice: { type: "string", enum: [accepted, "Leave unfinished"] } },
          required: ["choice"],
          additionalProperties: false,
        },
      }),
    );
    yield* changes.next();
    const question = questions.pending;
    if (question === undefined) {
      return false;
    }
    const screen = display?.screen ?? (yield* useReplScreen());
    const events = yield* screen.events();
    const tree = yield* useReplTree<ReplAction>();
    const frames = display?.frames ?? (yield* useReplFrames());
    const renderer =
      display?.renderer ?? (yield* useReplRenderer(yield* screen.size(), screen.lightBackground));
    let state: ReplState = {
      ...initialState(execution),
      route: { ...initialState(execution).route, drawers: [{ kind: "live-elicit" }] },
    };
    const compose: ReplCompose = function* (at) {
      const base = refusedView(state, "", at, keyOfFocus(tree));
      return {
        ...base,
        refusal: undefined,
        selection: { ...base.selection, drawers: [{ kind: "live-elicit" }] },
        live: { ...base.live, question },
      };
    };
    while (true) {
      const shown = yield* paint(frames, tree, renderer, screen, compose);
      const next = yield* events.next();
      if (next.done || next.value.kind === "eof") {
        return false;
      }
      if (next.value.kind === "resize") {
        renderer.invalidate();
        continue;
      }
      const input =
        next.value.kind === "pointer"
          ? resolvePointer(shown.rendered, next.value.at)
          : next.value.kind === "input"
            ? next.value.event
            : undefined;
      if (input === undefined) {
        continue;
      }
      if (input.kind === "key" && (input.key === "Escape" || input.key === "Interrupt")) {
        return false;
      }
      const dispatched = yield* tree.dispatch(input);
      if (!dispatched.ok || dispatched.value.outcome !== "action") {
        continue;
      }
      const transition = reduceRepl(
        state,
        dispatched.value.action,
        shown.view.model,
        shown.view.live,
        shown.admission,
        { kind: "entry-question", question },
      );
      state = transition.state;
      if (transition.intent.kind === "exit" || transition.state.route.drawers.length === 0) {
        return false;
      }
      if (transition.intent.kind === "answer") {
        const answer = question.submit(transition.intent.values);
        if (answer.kind === "answered") {
          yield* asking;
          return transition.intent.values.choice === accepted;
        }
      }
    }
  });
}

/**
 * Run one REPL.
 *
 * Refusals come back as `Err` rather than as a thrown error, because a person
 * naming an unreadable location has not caused a failure — they have asked for
 * something this command cannot show, and the difference decides whether a
 * terminal was ever opened.
 */
export function runReplProgram(options: ReplProgramOptions): Operation<Result<ReplOutcome>> {
  return scoped(function* () {
    if (options.profile.children !== undefined) {
      yield* ensure(options.profile.children.close);
    }
    return yield* openReplProgram(options);
  });
}

function* openReplProgram(options: ReplProgramOptions): Operation<Result<ReplOutcome>> {
  if (options.location !== undefined) {
    const decoded = decodeLocation(options.location);
    if (!decoded.ok) {
      return decoded;
    }
  }
  let state =
    options.location === undefined ? initialState("pending") : yield* stateOf(options.location);
  if (options.headless === undefined && !(yield* ReplTerminal.operations.interactive())) {
    return Err(
      new ReplRefusedError(
        "the REPL runs where a terminal is: it is not available over a pipe.",
        encodeLocation(state.route),
      ),
    );
  }
  const location = options.location;
  let prepared =
    options.startup ??
    (location === undefined
      ? undefined
      : yield* prepareReplStartup(location, options.root, false, options.pagedHistory));
  while (prepared !== undefined && !prepared.ok) {
    if (options.headless !== undefined) {
      return prepared;
    }
    const chosen = yield* refuse(
      state,
      openingFailure(prepared.error, prepared.error.message, location !== undefined),
    );
    if (!chosen.ok || location === undefined) {
      return chosen.ok ? prepared : chosen;
    }
    prepared = yield* prepareReplStartup(location, options.root, false, options.pagedHistory);
  }
  const refuseOpen = function* (failure: ReplOpeningFailure): Operation<Result<"retry">> {
    if (options.coldTerminal !== undefined) {
      yield* options.coldTerminal.takeOver();
    }
    return yield* refuse(state, failure, options.coldTerminal);
  };
  // Every read this wraps is answered again by Retry, and each one is only a
  // read: nothing startup did before it is done a second time.
  const opening = function* <T>(
    read: () => Operation<Result<T>>,
    reason: (error: Error) => string = (error) => error.message,
  ): Operation<Result<T>> {
    while (true) {
      const attempt = yield* read();
      if (attempt.ok || options.headless !== undefined) {
        return attempt;
      }
      const chosen = yield* refuseOpen(openingFailure(attempt.error, reason(attempt.error)));
      if (!chosen.ok) {
        return chosen;
      }
    }
  };
  const startup = prepared?.value;
  if (startup !== undefined) {
    state = startup.state;
  }
  const root = startup?.root ?? options.root ?? (yield* useReplRoot());
  const repository = pairedReplRepository(root, options.pagedHistory);
  // Named before it is created, so a loop that cannot run is refused while there
  // is still no session to leave behind.
  const id = startup?.execution.id ?? (yield* ReplHost.operations.identify());
  const workspace = pairedLocation(root, id).directory;
  const profile =
    "finalize" in options.profile
      ? yield* options.profile.finalize(workspace, root)
      : options.profile;
  const projectCwd = profile.projectCwd ?? (yield* cwd());
  const loop = yield* useSidekickLoopFile({
    environment: { ...profile, projectCwd },
    directory: projectCwd,
    ...(options.loop === undefined ? {} : { path: options.loop }),
  });
  if (!loop.ok) {
    return Err(
      new ReplRefusedError(
        `cannot use --sidekick-loop ${options.loop}. ${loop.error.message}`,
        encodeLocation(state.route),
      ),
    );
  }
  yield* SidekickLoop.set(loop.value);
  const execution = startup?.execution ?? (yield* repository.create(id));
  if (startup === undefined) {
    state = initialState(execution.id);
  }
  if (
    startup !== undefined &&
    (yield* canonicalProject(projectCwd)) !== (yield* canonicalProject(startup.projectCwd))
  ) {
    return Err(
      new ReplRefusedError(
        "This profile was finalized for a different project. Reopen through the command line to select the recorded project before assembly.",
        encodeLocation(state.route),
      ),
    );
  }
  if (startup !== undefined && profile.access !== undefined) {
    const expected = yield* captureHostFilesAccess({
      project: startup.projectCwd,
      private: root,
      assets: join(workspace, "assets"),
      components: join(workspace, "components"),
    });
    if (
      profile.access.project !== expected.project ||
      profile.access.private !== expected.private ||
      profile.access.assets !== expected.assets ||
      profile.access.components !== expected.components
    ) {
      return Err(
        new ReplRefusedError(
          "This finalized profile has different file roots from the selected project and session.",
          encodeLocation(state.route),
        ),
      );
    }
  }
  let unresolved: readonly ColdReservation[] = [];
  let resumedWorkspaceEntry: string | undefined;
  if (execution.chat.form === "paired") {
    const chat = execution.chat;
    // The projection's own reason is said as it is; the two readings of the
    // chat say what they block.
    let blocks = false;
    const read = yield* opening(
      function* () {
        blocks = false;
        const projected =
          execution.stream.history?.head() ?? projectRepl(yield* execution.stream.readAll());
        if (!projected.ok) {
          return projected;
        }
        blocks = true;
        const cold = yield* coldReservations(
          chat.records,
          projected.value.entries,
          chat.location.entries,
        );
        if (!cold.ok) {
          return cold;
        }
        const placement = yield* coldWorkspaceEntry(
          chat.records,
          projected.value.entries,
          chat.location.entries,
        );
        return placement.ok ? Ok({ cold: cold.value, placement: placement.value }) : placement;
      },
      (error) => (blocks ? blocking(error) : error.message),
    );
    if (!read.ok) {
      return read;
    }
    unresolved = read.value.cold;
    resumedWorkspaceEntry = read.value.placement;
  }

  if (startup !== undefined) {
    try {
      yield* unchangedStartup(execution, startup.retained);
    } catch (error) {
      return Err(error instanceof Error ? error : new Error(String(error)));
    }
  }
  const tabs: OpenReplTab[] = [];
  for (const extension of profile.repl ?? []) {
    const initialize = extension.initialize;
    if (initialize !== undefined || (extension.tabs?.length ?? 0) > 0) {
      yield* Repl.around({
        *initialize([session], next) {
          if (initialize !== undefined) {
            yield* initialize(session);
          }
          for (const tab of extension.tabs ?? []) {
            tabs.push(yield* openReplTab(tab, session));
          }
          yield* next(session);
        },
      });
    }
  }
  yield* ReplProjectAccess.set(profile.access);
  let declined: Result<never> | undefined;
  if (options.headless === undefined) {
    // Only the recovery read is asked again: the editor and the extensions
    // around it stay as initialization has already set them up.
    yield* EditorRecoveryRead.around({
      *read([at], next): Operation<EditorRecoverySnapshot | undefined> {
        const read = yield* opening(function* (): Operation<
          Result<EditorRecoverySnapshot | undefined>
        > {
          try {
            return Ok(yield* next(at));
          } catch (error) {
            if (error instanceof EditorRecoveryError) {
              return Err(error);
            }
            throw error;
          }
        });
        if (!read.ok) {
          declined = read;
          throw read.error;
        }
        return read.value;
      },
    });
  }
  try {
    yield* Repl.operations.initialize({ workspace });
  } catch (error) {
    if (declined !== undefined) {
      return declined;
    }
    if (error instanceof EditorRecoveryError) {
      return Err(new Error(error.message));
    }
    throw error;
  }
  const documents = yield* ReplDocument.get();

  if (startup !== undefined) {
    try {
      yield* unchangedStartup(execution, startup.retained);
    } catch (error) {
      return Err(error instanceof Error ? error : new Error(String(error)));
    }
  }
  if (startup !== undefined) {
    const readDraft = function* (): Operation<Result<string>> {
      try {
        return Ok(yield* repository.readMessageDraft(execution));
      } catch (error) {
        return Err(
          error instanceof Error ? error : new Error("The saved Sidekick draft could not be read."),
        );
      }
    };
    const draft = options.headless === undefined ? yield* opening(readDraft) : yield* readDraft();
    if (!draft.ok) {
      return options.headless === undefined ? draft : Err(new Error(draft.error.message));
    }
    state = { ...state, message: draft.value };
  }
  const openSession = () =>
    openReplSession(
      {
        execution,
        projectCwd,
        access: profile.access,
        placement: profile.placement,
        workspace,
        ...(resumedWorkspaceEntry === undefined ? {} : { resumedWorkspaceEntry }),
        ...(startup?.resumedProjectEntry === undefined
          ? {}
          : { resumedProjectEntry: startup.resumedProjectEntry }),
        includes: profile.includes,
        mounts: profile.mounts,
        installations: profile.installations,
        generated: profile.generated,
        permissionMode: profile.permissionMode,
        ...(profile.entryInstallation === undefined
          ? {}
          : { entryInstallation: profile.entryInstallation }),
        ...(state.route.at === undefined ? {} : { selection: state.route.at }),
      },
      options.headless === undefined ? "manual" : "immediate",
    );
  // A history that cannot be projected mounts the refusal and nothing else:
  // no provider, no observer, no execution task, and no append.
  const opened =
    options.headless === undefined ? yield* opening(openSession) : yield* openSession();
  if (!opened.ok) {
    return opened;
  }

  // The repository goes with it. Establishing a pair for an execution still
  // held in the older single file replaces the execution this command owns, so
  // the thing that can do it is the thing that owns it — and it is passed
  // privately rather than reached from anywhere a view or a reply could.
  return yield* drive(
    opened.value,
    state,
    execution,
    { ...options, profile: { ...profile, projectCwd } },
    repository,
    unresolved,
    workspace,
    tabs,
    documents,
    loop.value,
  );
}

/**
 * Whether the retained history can answer everything this route names.
 *
 * Projected from the file as it stands rather than from a session, because a
 * session is the thing this is deciding whether to open. The prefix a route
 * selects, the scopes it walks and the drawers it opens are all answers the
 * retained records already hold.
 */
function* resolvable(
  execution: PairedReplExecution,
  state: ReplState,
  projectChat?: () => Operation<void>,
): Operation<Result<void>> {
  const history = execution.stream.history;
  const projected =
    history === undefined
      ? projectRepl(yield* execution.stream.readAll(), state.route.at)
      : yield* history.attend(state.route.at, state.route.scopes[0]);
  if (!projected.ok) {
    return projected;
  }
  // The chat records this execution was *opened* with, which is the whole of
  // what its Sidekick history holds before anything explicit happens. No
  // conversation is opened to obtain them and no provider is created: a
  // selector naming a chat nobody ever held has to be answered here, where the
  // only cost of the wrong URL is being told so, rather than after resumption
  // has appended to somebody's history.
  if (
    execution.chat.form === "paired" &&
    execution.chat.records.length > 0 &&
    projectChat !== undefined
  ) {
    yield* projectChat();
  }
  const chat = coldSidekick(execution);
  const resolved = resolveLocation(projected.value, state.route, {
    ...NO_LIVE,
    ...(chat === undefined ? {} : { sidekick: chat }),
  });
  return resolved.ok ? Ok(undefined) : Err(resolved.error);
}

/**
 * What this execution's saved Sidekick history says, read cold.
 *
 * None for an execution still held in the older single file: it has no chat
 * history at all, so there is no saved chat to select and reading one does not
 * upgrade it — a location naming one refuses. A pair this version cannot read
 * keeps its own refusal, which is the established storage answer rather than a
 * manufactured empty reading.
 *
 * Nothing live is here, and that is deliberate: a cold open holds no owner, so
 * an exclusively ephemeral provider key the files never recorded is a key this
 * execution cannot establish.
 */
function coldSidekick(execution: PairedReplExecution): ReplSidekickAvailability | undefined {
  if (execution.chat.form !== "paired") {
    return undefined;
  }
  const read = projectSidekick(execution.chat.records);
  return read.ok
    ? sidekickAvailability(read.value)
    : Object.freeze({
        chats: Object.freeze([]),
        sessions: Object.freeze([]),
        refusal: read.error.message,
      });
}

/** The execution segment of a location that has already been decoded once. */
function requireExecution(location: string): string {
  const decoded = decodeLocation(location);
  if (!decoded.ok) {
    throw decoded.error;
  }
  return decoded.value.execution;
}

function* stateOf(location: string): Operation<ReplState> {
  const read = stateFor(location);
  if (!read.ok) {
    throw read.error;
  }
  return read.value;
}

/** Why the workspace could not open, as the session error page says it. */
interface ReplOpeningFailure {
  readonly reason: string;
  readonly kind: string | undefined;
  /** Whether reading again repeats nothing startup has already done. */
  readonly retry: boolean;
}

function openingFailure(error: Error, reason = error.message, retry = true): ReplOpeningFailure {
  return { reason, kind: errorKind(error), retry };
}

/**
 * Show the session error page before the workspace opens, until the person
 * leaves or asks to read again.
 *
 * A screen, because a refusal a caller cannot see is a command that exited
 * silently; and only a screen, because there is nothing behind it to act on.
 * Leaving it in any way is still a refusal: the same error reaches stderr.
 */
function* refuse(
  state: ReplState,
  failure: ReplOpeningFailure,
  display?: ScreenPresentation,
): Operation<Result<"retry">> {
  const chosen = yield* scoped(function* (): Operation<"retry" | "leave"> {
    const screen = display?.screen ?? (yield* useReplScreen());
    const events: Subscription<ReplScreenEvent, void> = yield* screen.events();
    const tree = yield* useReplTree<ReplAction>();
    const frames = display?.frames ?? (yield* useReplFrames());
    const renderer =
      display?.renderer ?? (yield* useReplRenderer(yield* screen.size(), screen.lightBackground));
    const location = encodeLocation(state.route);
    const command = (yield* ReplHost.operations.command(location)) ?? location;
    const page: ReplSessionError = { opening: true, retry: failure.retry, unsent: false };
    const selection = startupSelection();
    let details: ReplErrorDetails | undefined;

    // Drawn, then drawn again with where focus actually settled: the marker comes
    // from the tree's own answer, and the tree answers only after a commit.
    let focused: string | undefined;
    // Composed per frame rather than built once, so a terminal that moves while
    // this screen is being drawn is redrawn at the size it moved to.
    const compose: ReplCompose = function* (at) {
      const view = refusedView(state, failure.reason, at, focused, page);
      return details === undefined ? view : withView(view, { errorDetails: details });
    };
    const draw = () => paintOver(frames, tree, renderer, screen, compose, selection.overlay());
    let shown = yield* draw();
    const settle = function* (): Operation<void> {
      const now = keyOfFocus(tree);
      if (now !== focused) {
        focused = now;
        shown = yield* draw();
      }
    };
    yield* settle();
    const answer = function* (event: ReplInputEvent): Operation<"retry" | "leave" | undefined> {
      const dispatched = yield* tree.dispatch(event);
      const action =
        dispatched.ok && dispatched.value.outcome === "action"
          ? dispatched.value.action
          : undefined;
      switch (action?.kind) {
        case "exit":
          return "leave";
        case "retry-restore":
          return failure.retry ? "retry" : undefined;
        case "show-restore-error":
          details = {
            kind: failure.kind,
            message: failure.reason,
            session: state.route.execution,
            command,
            offset: 0,
          };
          break;
        case "close-error-details":
          details = undefined;
          selection.clear();
          break;
        case "reading-key":
          details = details === undefined ? undefined : detailsScrolled(details, action.key, shown);
          break;
      }
      return undefined;
    };

    while (true) {
      const next = yield* selection.within(events.next());
      if (next === undefined) {
        shown = yield* draw();
        continue;
      }
      if (next.done === true || next.value.kind === "eof") {
        return "leave";
      }
      const event = next.value;
      let decided: "retry" | "leave" | undefined;
      if (event.kind === "resize") {
        // A refusal recovers on resize like any other screen: the terminal
        // growing is the remedy for the one refusal that has no other. The
        // frame reads the size itself, so there is nothing to hand it here.
        selection.clear();
        renderer.invalidate();
      } else if (event.kind === "pointer") {
        // Resolved against the frame that produced these coordinates, like every
        // other pointer: this screen has controls on it, and a control a pointer
        // cannot reach is one half of a control.
        const aimed = yield* selection.press(shown, renderer, event.at);
        decided = aimed === undefined ? undefined : yield* answer(aimed);
      } else if (event.kind === "pointer-move") {
        if (!selection.move(event.at)) {
          continue;
        }
      } else if (event.kind === "pointer-up") {
        const aimed = yield* selection.release(event.at);
        decided = aimed === undefined ? undefined : yield* answer(aimed);
      } else if (event.kind === "wheel") {
        if (details === undefined) {
          continue;
        }
        details = detailsScrolled(details, event.direction === "up" ? "Up3" : "Down3", shown);
      } else if (event.kind === "input") {
        const key = event.event.kind === "key" ? event.event.key : undefined;
        // Control-C leaves from here for the same reason it leaves anywhere:
        // this is still a running command, and the key is answered by whoever
        // owns the ending. Escape leaves too, unless it is putting the details
        // away — and below the minimum, where they cannot be seen, it leaves.
        if (key === "Interrupt") {
          return "leave";
        }
        if (key === "Escape") {
          if (details === undefined || profileFor(yield* screen.size()) === "too-small") {
            return "leave";
          }
          details = undefined;
          selection.clear();
        } else {
          decided = yield* answer(event.event);
        }
      } else {
        continue;
      }
      if (decided !== undefined) {
        return decided;
      }
      // Drawn again, because Tab moved focus and a marker nobody redrew is a
      // control a person cannot see themselves reaching.
      shown = yield* draw();
      yield* settle();
    }
  });
  return chosen === "retry"
    ? Ok("retry")
    : Err(new ReplRefusedError(failure.reason, encodeLocation(state.route)));
}

/** The details moved by a reading key, or three rows by the wheel, within the rows last fitted. */
function detailsScrolled(
  details: ReplErrorDetails,
  key: string,
  painted: Pick<ReplPainted, "view" | "context">,
): ReplErrorDetails {
  const page = errorDetailsPage(painted.view.size);
  const maximum = Math.max(0, (painted.context.errorDetails?.length ?? 0) - page);
  const moved =
    {
      ArrowUp: -1,
      ArrowDown: 1,
      Up3: -3,
      Down3: 3,
      PageUp: -page,
      PageDown: page,
      Home: -details.offset,
      End: maximum,
    }[key] ?? 0;
  return { ...details, offset: Math.max(0, Math.min(maximum, details.offset + moved)) };
}

/**
 * Text dragged across the Error details on a screen shown before the
 * workspace, and the copy it makes.
 *
 * The same selection the workspace's readable panes make, over the frame on
 * screen. A press that starts no selection is answered as a press, and so is
 * a release that never moved.
 */
function startupSelection() {
  let drag:
    | {
        readonly hit: ReplReadableHit;
        readonly anchorAt: ReplPointerAt;
        readonly pending: ReplInputEvent | undefined;
        current: ReplSelectionPoint;
        moved: boolean;
      }
    | undefined;
  let receipt: { readonly label: string; readonly expiresAt: number } | undefined;
  return {
    /**
     * The next of these, or nothing once a copy receipt has been shown for as
     * long as the workspace shows one, which then goes.
     */
    *within<T>(next: Operation<T>): Operation<T | undefined> {
      const due = receipt?.expiresAt;
      if (due === undefined) {
        return yield* next;
      }
      const now = yield* ReplClock.operations.now();
      const taken = yield* race([
        next,
        (function* (): Operation<undefined> {
          yield* ReplClock.operations.wait(Math.max(0, due - now));
          receipt = undefined;
          return undefined;
        })(),
      ]);
      return taken;
    },
    overlay(): ReplFrameOverlay | undefined {
      const highlights = drag?.moved
        ? readableHighlights(drag.hit.rows, drag.hit.anchor, drag.current)
        : undefined;
      return highlights === undefined && receipt === undefined
        ? undefined
        : {
            ...(highlights === undefined ? {} : { highlights }),
            ...(receipt === undefined ? {} : { copyReceipt: receipt.label }),
          };
    },
    clear(): void {
      drag = undefined;
      receipt = undefined;
    },
    *press(
      painted: ReplPainted,
      renderer: ReplRenderer,
      at: ReplPointerAt,
    ): Operation<ReplInputEvent | undefined> {
      receipt = undefined;
      drag = undefined;
      const pending = resolvePointer(painted.rendered, at);
      if (painted.view.errorDetails === undefined) {
        return pending;
      }
      const hit = yield* hitReadablePane(renderer, painted, at);
      if (!hit.ok || hit.value === undefined) {
        return pending;
      }
      drag = { hit: hit.value, anchorAt: at, pending, current: hit.value.anchor, moved: false };
      return undefined;
    },
    move(at: ReplPointerAt): boolean {
      if (drag === undefined) {
        return false;
      }
      drag.moved ||= at.column !== drag.anchorAt.column || at.row !== drag.anchorAt.row;
      if (drag.moved) {
        drag.current = clampReadablePoint(drag.hit.rows, at);
      }
      return drag.moved;
    },
    *release(at: ReplPointerAt): Operation<ReplInputEvent | undefined> {
      const held = drag;
      drag = undefined;
      if (held === undefined) {
        return undefined;
      }
      if (!held.moved && at.column === held.anchorAt.column && at.row === held.anchorAt.row) {
        return held.pending;
      }
      const text = extractSelectedText(
        held.hit.rows,
        held.hit.anchor,
        clampReadablePoint(held.hit.rows, at),
      );
      if (text.length > 0) {
        const outcome = yield* ReplClipboard.operations.write(text);
        if (outcome.ok && outcome.value.kind === "confirmed") {
          receipt = {
            label: copyReceiptLabel(text),
            expiresAt: (yield* ReplClock.operations.now()) + COPY_RECEIPT_SECONDS,
          };
        }
      }
      return undefined;
    },
  };
}

/** One frame drawn with an overlay, by a screen that measures nothing else of its own. */
function paintOver(
  frames: ReplFrames,
  tree: ReplTree<ReplAction>,
  renderer: ReplRenderer,
  screen: ReplScreen,
  compose: ReplCompose,
  overlay: ReplFrameOverlay | undefined,
): Operation<ReplPainted> {
  return paint(
    frames,
    tree,
    renderer,
    screen,
    compose,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    overlay,
  );
}

/** A location this command cannot show. */
export class ReplRefusedError extends Error {
  readonly location: string;
  constructor(message: string, location: string) {
    super(message);
    this.name = "ReplRefusedError";
    this.location = location;
  }
}

/**
 * Everything that has changed since the last frame.
 *
 * A queue rather than a stream subscription, because what the loop needs is not
 * the next event but *every* event that has arrived: one burst of input is one
 * frame, and a subscription hands them over one at a time with no way to ask
 * whether more are already waiting.
 */
interface Wakes {
  send(wake: Wake): void;
  close(): void;
  /** Everything waiting, or nothing at all when the sources have ended. */
  take(): Operation<readonly Wake[]>;
}

function queued(): Wakes {
  const waiting: Wake[] = [];
  let ended = false;
  let ready = withResolvers<void>();
  return {
    send(wake: Wake): void {
      waiting.push(wake);
      ready.resolve();
    },
    close(): void {
      ended = true;
      ready.resolve();
    },
    *take(): Operation<readonly Wake[]> {
      while (waiting.length === 0) {
        if (ended) {
          return [];
        }
        yield* ready.operation;
        ready = withResolvers<void>();
      }
      return waiting.splice(0, waiting.length);
    },
  };
}

/** What woke the loop. */
type Wake =
  | { readonly kind: "screen"; readonly event: ReplScreenEvent }
  | { readonly kind: "session"; readonly arrivals?: readonly string[] };

/**
 * What a reopened history still owes, and what the screen is true of now.
 *
 * Three things the submit path needs and cannot read for itself: whether a
 * disagreement between the two files forbids admitting anything, the write that
 * answers a reservation a dead process left, and a fresh reading of the draft
 * for the recheck at the entry's actual start.
 */
interface Reopening {
  /** Why nothing may be admitted, when that is the case. */
  readonly blocked: string | undefined;
  /** Retain any unanswered reservation. Acts on nothing it finds. */
  settle(): Operation<void>;
  /** The draft facts as they stand, read when they are asked for. */
  facts(): DraftFacts;
}

/**
 * The root's own end of what a reply asks for.
 *
 * {@link RootReading} is what a reply's requests see; the drain below is what
 * the loop does about the one of them that writes. They are one object because
 * they are one owner: the thing that answers a reply about the draft is the
 * thing that holds it.
 *
 * The conversation half — which response asked, and the reservation its Submit
 * binds — is not here. A submission is written into the chat history that asked
 * for it, so it belongs to the owner of that conversation rather than to the
 * loop, and the loop's part in it is the slot it already keeps.
 */
interface SidekickRoot extends RootReading {
  /**
   * Apply every fill a reply has asked for, and answer each of them.
   *
   * Drained by the loop rather than applied from inside the response, for the
   * reason every other report is: the draft is the loop's, and one writer is
   * the whole point of having a loop. A reply's request waits here, so a fill
   * that has returned is a fill the draft actually holds — which is what makes
   * the submission after it reserve the text the reply just wrote rather than
   * whatever was there before.
   */
  applyFills(): void;
}

function hasRegion(
  descriptions: readonly ReplDescription<ReplAction>[],
  region: string,
  anchor?: string,
): boolean {
  return descriptions.some((description) => {
    const read = readDescription(description);
    return (
      (read.navigation?.region.key === region && (anchor === undefined || read.key === anchor)) ||
      hasRegion(read.children, region, anchor)
    );
  });
}

/** Run the screen for one opened session. */
function* drive(
  session: ReplSession,
  start: ReplState,
  // The paired shape, because reopening has to ask the chat history whether a
  // previous process left a reservation unanswered. A legacy execution has no
  // chat history to have left one in.
  opened: PairedReplExecution,
  options: ReplProgramOptions & { readonly profile: ReplExecutionProfile },
  /** Where this execution lives, for the one write that replaces it. */
  repository: PairedReplRepository,
  cold: readonly ColdReservation[],
  workspace: string,
  tabs: readonly OpenReplTab[],
  documents: ReplDocumentMount | undefined,
  loop: SidekickLoopFile,
): Operation<Result<ReplOutcome>> {
  let state = start;
  let savedMessage = start.message;
  let departingQueue: SavedSidekickQueue | undefined;
  /**
   * The execution as it stands, which an upgrade replaces.
   *
   * Reassigned exactly once, by the handoff an explicit message asks for: a
   * legacy execution becomes a paired one, keeping its id, its route, its entry
   * task and the same movable writer. Everything that reads storage reads this
   * rather than the object this function was handed, because the original is
   * the superseded one from that moment on.
   */
  let execution: PairedReplExecution = opened;
  // One session for the whole command: it owns the file, the observer and each
  // entry task in turn, so submitting an entry does not replace it.
  const current: ReplSession = session;
  // One prepared reading, never a model beside a navigation that arrived
  // separately. Everything below assigns both halves together or neither.
  let reading: ReplReading = { model: session.model, navigation: session.navigation };
  while (session.attend !== undefined) {
    const loaded = yield* session.attend(state.route.at, state.route.scopes[0]);
    if (loaded.ok) {
      reading = loaded.value;
      break;
    }
    if (options.headless !== undefined) {
      return loaded;
    }
    if (options.coldTerminal !== undefined) {
      yield* options.coldTerminal.takeOver();
    }
    // Before the workspace opens, so Retry reads this position again and nothing else.
    const chosen = yield* refuse(state, openingFailure(loaded.error), options.coldTerminal);
    if (!chosen.ok) {
      return chosen;
    }
  }
  let rendered: ReplRendered | undefined;
  /**
   * The editable drawer and question owner presented by the frame on screen.
   *
   * Kept beside the frame it was read from, because that is the frame a person
   * is acting against: which input a key reaches depends on what was drawn when
   * it was pressed, and the state alone cannot say — a form held open is not a
   * form on screen.
   */
  let presenting: ReplPresented | undefined;
  // The reading geometry this command has already measured. Owned here, so it
  // lives exactly as long as the command does and no frame outside it can
  // reach one process's cuts.
  const fits = createFitStore();
  const chatFits = createChatPreparationStore(createPlainFitStore());
  // And the composer's own, for the same reason again: its lines are not the
  // chat's, and settling them into the chat's store would evict the chat on
  // every keystroke.
  const messageFits = createPlainFitStore();
  const queueFits = createPlainFitStore();
  // And the directions', which change when focus or readiness does.
  const guidanceFits = createPlainFitStore();
  // And the staged Draft's, for the third time: a key typed into the Draft is
  // not a key typed into the composer, and one store for both would evict the
  // other's lines on every keystroke.
  const draftFits = createPlainFitStore();
  const draftWindow: ReplDraftWindow = {};
  // The document keeps its window while another view is shown, so it comes back where it was.
  const documentWindow: ReplDocumentWindow = { first: { line: 0, row: 0 } };
  const documentProposal: NonNullable<NonNullable<ReplView["documentFit"]>["proposal"]> = {
    layout: createProposalLayout(),
    window: { first: { line: 0, row: 0 } },
    key: undefined,
    pageRows: 1,
  };
  const documentFit: NonNullable<ReplView["documentFit"]> = {
    layout: createDocumentLayout(),
    window: documentWindow,
    proposal: documentProposal,
  };
  const documentTarget =
    state.route.document === undefined
      ? undefined
      : { path: state.route.document, line: state.route.documentLine };
  if (documentTarget !== undefined) {
    const { document: _doc, documentLine: _line, ...baseRoute } = state.route;
    const revealedRoute = Object.freeze({
      ...baseRoute,
      surface: "entries" as const,
      view: undefined,
      drawers: Object.freeze([]),
    });
    if (documents?.openLocation === undefined) {
      state = Object.freeze({
        ...state,
        route: revealedRoute,
        refusal: "The project document editor is unavailable in this session.",
        refusalOwner: "round",
      });
    } else {
      const openedDocument = yield* documents.openLocation(
        documentTarget.path,
        documentTarget.line,
      );
      if (!openedDocument.ok) {
        if (documents.current === undefined) {
          state = Object.freeze({
            ...state,
            route: revealedRoute,
            draftOpen: false,
            refusal: openedDocument.error.message,
            refusalOwner: "round",
          });
        } else {
          state = Object.freeze({
            ...state,
            route: revealedRoute,
            draftOpen: false,
            documentLeft: undefined,
            restore: Object.freeze({ kind: "reveal" as const, key: DOCUMENT_INPUT }),
          });
        }
      } else {
        if (openedDocument.value.line !== undefined) {
          documentWindow.first = {
            line: Math.max(0, openedDocument.value.line - 1),
            row: 0,
          };
          documentWindow.manual = false;
        }
        state = Object.freeze({
          ...state,
          route: revealedRoute,
          draftOpen: false,
          documentLeft: undefined,
          restore: Object.freeze({
            kind: "reveal" as const,
            key:
              openedDocument.value.status === "prompted" ? "document:control:keep" : DOCUMENT_INPUT,
          }),
        });
      }
    }
  }
  const tabFits = new Map(
    tabs.map((tab) => [
      tab.id,
      {
        fit: createTabListFit(),
        editors: new Map<string, TabEditorFit>(),
      },
    ]),
  );
  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));

  function withTabs(view: ReplView, prepare: boolean): ReplView {
    if (tabs.length === 0 || !sidekickTabsEligible(view)) {
      return view;
    }
    const selected = view.state.sidekickTab;
    const tab =
      prepare &&
      options.headless?.view.connected !== false &&
      selected !== undefined &&
      sidekickTabPresented(view)
        ? tabsById.get(selected)
        : undefined;
    return withView(view, {
      sidekickTabs: tabs.map((one) => ({ id: one.id, label: tabText(one.label()) })),
      ...(tab === undefined ? {} : projectedTab(tab)),
    });
  }

  function projectedTab(tab: OpenReplTab) {
    const body = tab.body();
    const fit = tabFits.get(tab.id);
    return {
      tabBody: body,
      fitTabList: fit?.fit,
      tabEditors: fit?.editors,
      adoptTabBody() {
        tab.adopt(body.revision);
      },
    };
  }

  function* discardSavedMessage(): Operation<void> {
    if (savedMessage !== "") {
      yield* repository.saveMessageDraft(execution, "");
      savedMessage = "";
    }
  }

  const outcome = yield* scoped(function* (): Operation<Result<ReplOutcome>> {
    const liveScreen = options.headless?.view;
    const sources = roundSources();
    const coldTerminal = options.coldTerminal;
    if (coldTerminal !== undefined) {
      yield* coldTerminal.takeOver();
    }
    const screen = liveScreen?.screen ?? coldTerminal?.screen ?? (yield* useReplScreen());
    const events: Subscription<ReplScreenEvent, void> = yield* screen.events();
    const tree = yield* useReplTree<ReplAction>();
    const frames = coldTerminal?.frames ?? (yield* useReplFrames());
    const renderingOwner = yield* useScope();
    let renderer =
      coldTerminal?.renderer ??
      (liveScreen === undefined
        ? yield* useReplRenderer(yield* screen.size(), screen.lightBackground)
        : undefined);
    let renderingTask: Task<void> | undefined;
    let generation = liveScreen?.generation;
    function* rendering(): Operation<ReplRenderer> {
      if (renderer === undefined) {
        const ready = withResolvers<ReplRenderer>();
        // A frame runs in the connection's draw task; the generation outlives that task.
        renderingTask = yield* renderingOwner.spawn(function* () {
          ready.resolve(yield* useReplRenderer(yield* screen.size(), screen.lightBackground));
          yield* suspend();
        });
        renderer = yield* ready.operation;
      }
      return renderer;
    }
    function* releaseRenderer(): Operation<void> {
      renderer = undefined;
      const task = renderingTask;
      renderingTask = undefined;
      if (task !== undefined) {
        yield* task.halt();
      }
    }

    // One queue, so the loop has exactly one place it waits — and so a burst is
    // one frame. A paste arrives as hundreds of text events in a few chunks; a
    // loop that drew after each of them would draw hundreds of frames nobody
    // sees, and the person would watch their document appear a character at a
    // time.
    const wakes = queued();
    const shutdown = withResolvers<void>();
    const firstLiveInterrupt = coldTerminal === undefined ? undefined : withResolvers<void>();
    let ending = false;
    // Until a screen's first frame is presented, Control-C has no focused message
    // box to clear and leaves. After that the loop decides, through the tree. A
    // standalone terminal is generation 0; an attached UI starts a generation of
    // its own each time it connects.
    let presentedAt: number | undefined;
    const showing = (): number => liveScreen?.generation ?? 0;
    // The exact Control-C events read before their screen was presented, so the
    // loop leaves on them even if keys queued ahead of them focused the message
    // box once the frame arrived.
    const unpresented = new WeakSet<ReplScreenEvent>();

    yield* spawn(function* reading(): Operation<void> {
      while (true) {
        const next = yield* events.next();
        if (next.done === true) {
          ending = true;
          shutdown.resolve();
          wakes.close();
          return;
        }
        const early =
          next.value.kind === "input" &&
          next.value.event?.kind === "key" &&
          next.value.event.key === "Interrupt" &&
          presentedAt !== showing();
        if (early) {
          unpresented.add(next.value);
          firstLiveInterrupt?.resolve();
        }
        if (next.value.kind === "eof" || early) {
          if (liveScreen === undefined) {
            ending = true;
            shutdown.resolve();
          }
        }
        wakes.send({ kind: "screen", event: next.value });
      }
    });

    let visibleWindows: ReplAdmission["windows"] | undefined;
    yield* watch(
      current,
      wakes,
      () => visibleWindows?.has(SIDEKICK_WINDOW) === true,
      () =>
        visibleWindows?.has(READING_WINDOW) === true &&
        state.route.at === undefined &&
        state.pinnedDocument === undefined,
    );

    /**
     * Whether the refusal now standing is one the readiness gave.
     *
     * Loop-local, because it is bookkeeping about what is being presented rather
     * than a fact about the execution: it belongs to neither the model, the
     * route, nor the state the reducer answers with, and nothing durable or
     * canonical carries it.
     */
    let refusedByReadiness = false;

    /**
     * The next entry slot, and the submission preparing to take it.
     *
     * Loop-local for the same reason the readiness bookkeeping above is: it is
     * about what this screen has in flight, and nothing durable or canonical
     * carries it. One slot, so the person and a reply contend for it rather
     * than each believing they hold the draft.
     */
    const admitting: Admitting = newAdmitting();

    /**
     * The fills a reply has asked for and the loop has not applied yet.
     *
     * A queue with an answer attached, rather than a flag: the request suspends
     * until its fill has actually landed, so two fills in one response land in
     * the order the response wrote them and a submission after one reserves the
     * text it put there.
     */
    const fills: { readonly source: string; settle(outcome: Result<void>): void }[] = [];

    /**
     * What a reply reads, and what the root does about the draft it writes.
     *
     * Assembled here because this is where the state is. The reads answer from
     * the acknowledged head rather than from `reading` — the prefix a person
     * has navigated to — because where somebody is looking is not a fact about
     * the history, and a reply handed the selected prefix would write an entry
     * against bindings that were replaced several entries ago.
     */
    const sidekickRoot: SidekickRoot = {
      // The reads, from the module a reply's requests are built over, rather
      // than a second implementation of them here. What a reply is told has to
      // be the same whether it is asked through the loop or through a proof.
      ...rootReads(current, options.profile),
      *fill(source: string): Operation<Result<void>> {
        const answer = withResolvers<Result<void>>();
        fills.push({ source, settle: answer.resolve });
        wakes.send({ kind: "session" });
        return yield* answer.operation;
      },
      applyFills(): void {
        for (const held of fills.splice(0)) {
          // Decided at the moment it is applied rather than when it was asked
          // for: a person can take the draft over while a response is still
          // being evaluated, and the answer a reply is owed is about the draft
          // it is actually replacing.
          const allowed = fillable(state);
          if (!allowed.ok) {
            held.settle(allowed);
            continue;
          }
          state = filled(state, held.source, documents?.current);
          held.settle(Ok(undefined));
        }
      },
    };

    /**
     * A reservation a previous process left unanswered, and what became of it.
     *
     * Read once, from records that were already on disk, before this screen
     * admits anything. A reply's Submit is written down before the slot it took
     * is acted on, so a process that stopped in between left a question the
     * entry history can answer — and it has to be answered before anything else
     * takes that slot, or the answer stops being findable.
     *
     * Held rather than resolved here, because resolving it is a write and
     * reopening a history writes nothing. It is retained at the first explicit
     * mutating action, which is where a person has asked for something.
     */
    let unresolved = cold;

    /**
     * Write down any unanswered reservation, before this action takes effect.
     *
     * Called by every path that admits, because every one of them is an
     * explicit mutating action and the finding has to be on disk before the
     * slot it is about is reused. It acts on nothing it finds: an entry that was
     * never admitted is not submitted now, and one that was is not re-run.
     */
    function* settleReservation(): Operation<void> {
      const held = unresolved;
      if (held.length === 0 || execution.chat.form !== "paired") {
        return;
      }
      // Cleared first, so a failed append is not retried by the next keystroke
      // ahead of the action that asked for it. The finding is still in the file
      // it came from, so the next process asks the same question again.
      unresolved = [];
      yield* execution.stream.settled();
      const entries = session.reading(undefined);
      if (!entries.ok) {
        throw entries.error;
      }
      const current = yield* coldReservations(
        yield* execution.chat.writer.readAll(),
        entries.value.model.entries,
        execution.chat.location.entries,
      );
      if (!current.ok) {
        throw current.error;
      }
      for (const finding of current.value) {
        yield* retainResolution(execution.chat.writer, finding);
      }
    }

    /**
     * The draft facts as they stand, for a question asked now or asked later.
     *
     * A function rather than a value because the two callers want different
     * moments of it: the reduction reserves against the text the person
     * submitted, and the recheck at the entry's actual start wants whatever is
     * true by then. A copy taken at the keystroke and reused for both would
     * make the second one answer the first one's question.
     */
    function draftFacts(): DraftFacts {
      return {
        live: state.route.at === undefined,
        revisions: state.revisions,
        takenOver: state.takenOver,
        draft: state.draft,
      };
    }

    /**
     * Why nothing may be admitted while a storage handoff is in progress.
     *
     * An upgrade publishes a pair for an execution still held in the older
     * single file and moves the entry writer to it. An entry admitted in that
     * window would be admitted against a file that is about to be superseded,
     * so the root holds new admissions rather than racing them — the entry
     * already running keeps going through the same movable writer, which is
     * what the handoff exists to preserve.
     */
    let upgrading: string | undefined;

    /** What reopening still requires, and what the screen is now true of. */
    const reopening: Reopening = {
      get blocked(): string | undefined {
        return upgrading;
      },
      settle: settleReservation,
      facts: draftFacts,
    };

    const admissions = createSidekickAdmission();

    /**
     * Let go of the configuration job this screen admitted, truthfully.
     *
     * Established before the loop returns and before anything is cancelled,
     * because this scope is what owns the writer and the provider: once it
     * unwinds they are gone. A save whose record the host has begun to write is
     * *joined* by the writer as the job is halted, so the file and the writer's
     * memory of it agree. One the host has not begun has written nothing, so it
     * is cancelled and publishes nothing.
     */
    function* releasing(): Operation<void> {
      const held = admissions.configuration;
      if (held === undefined) {
        return;
      }
      admissions.releaseConfiguration(held);
      const task = held.task;
      if (task === undefined) {
        return;
      }
      yield* task.halt();
    }

    /**
     * What the Sidekick's own work has for the loop, in the order it arrived.
     *
     * The same discipline as the submission reports and the fills: the state is
     * the loop's, so work that happened elsewhere asks here and waits. An
     * acknowledgement in particular has to be applied before the fills queued
     * behind it, because a reply that filled the draft did so after the message
     * that produced it was saved.
     */
    let referenceWait: { readonly id: string; settle(result: Result<void>): void } | undefined;
    let recoveryInspection: string | undefined;
    const recoveryReports: {
      conversation: string;
      reference?: string;
      refusal?: string;
      canStartNewChat?: boolean;
      restoreMessage?: { readonly text: string; readonly held: Instruction };
    }[] = [];
    const sidekickReports: (
      | {
          readonly kind: "acknowledged";
          readonly held: Instruction;
          readonly recovery: boolean;
          settle(): void;
        }
      | { readonly kind: "refused"; readonly refusal: string; readonly owner?: "round" }
      | {
          readonly kind: "inspected";
          readonly conversation: string | undefined;
          /** The model its effort levels were read for, as the read asked. */
          readonly model: string | undefined;
          readonly read: Result<AgentOptions>;
        }
      | {
          readonly kind: "unavailable";
          readonly conversation: string | undefined;
          readonly reason: string;
        }
      | {
          /**
           * A preference save answered.
           *
           * Its own member rather than one answer shape for everything Apply
           * does: a replacement asks for no model and no effort, so one shape
           * for both would make its success indistinguishable from a save that
           * asked for nothing.
           */
          readonly kind: "saved";
          /** The conversation and the selection that asked, so a late one is ignored. */
          readonly conversation: string | undefined;
          readonly revision: number;
          readonly answer: Result<void>;
        }
      | {
          /** A replacement answered, by the selection that asked for it. */
          readonly kind: "replaced";
          readonly conversation: string | undefined;
          readonly revision: number;
          readonly answer: Result<void>;
        }
    )[] = [];

    function* applySidekickReports(): Operation<void> {
      for (const report of recoveryReports.splice(0)) {
        if (sidekick.reading.ok && sidekick.reading.value.active === report.conversation) {
          const restore = report.restoreMessage;
          const { restoreMessage: _restore, ...recovery } = report;
          state = { ...state, recovering: recovery };
          if (
            restore !== undefined &&
            state.message === "" &&
            state.revisions.message === restore.held.message + 1
          ) {
            state = {
              ...state,
              message: restore.text,
              messageCaret: undefined,
              revisions: edited(state.revisions, "message"),
            };
          }
        }
      }
      for (const report of sidekickReports.splice(0)) {
        if (report.kind === "acknowledged") {
          if (report.held.from === "composer") {
            yield* discardSavedMessage();
          }
          state = instructed(
            report.recovery ? acceptedInstruction(state, report.held) : state,
            report.held,
          );
          report.settle();
          continue;
        }
        if (report.kind === "inspected") {
          state = offering(state, report.conversation, report.model, report.read, sidekick.agent);
          continue;
        }
        if (report.kind === "unavailable") {
          state = unavailable(state, report.conversation, report.reason);
          continue;
        }
        if (report.kind === "saved") {
          state = applied(state, report.conversation, report.revision, report.answer);
          continue;
        }
        if (report.kind === "replaced") {
          // The same drawer transition, plus the one thing a replacement
          // changes that a preference does not: which conversation is current.
          // A reader who was explicitly in the chat that was replaced is put in
          // the new one; a failure leaves them exactly where they were.
          state = replacedAgent(state, report.conversation, report.revision, report.answer);
          continue;
        }
        state = Object.freeze({
          ...state,
          refusal: report.refusal,
          refusalOwner: report.owner ?? "sidekick",
        });
        refusedByReadiness = false;
      }
    }

    /**
     * This execution's own Sidekick, acquired once.
     *
     * Here, in the screen's own scope, after the slot, the fills and the
     * reopening callbacks exist and before the first frame is composed. It
     * belongs to the execution rather than to an entry, a tab, a History
     * position or a turn — so changing any of those reaches this same
     * conversation, and nothing creates a second one.
     *
     * Acquiring it projects the acknowledged chat and does nothing else: no
     * provider, no options inspection, no prompt, no control and no upgrade. A
     * chat history this version cannot read stays an explicit refusal.
     */
    /** Each request's outstanding Sidekick decision, owned by this loop's scope. */
    const delegations = new Map<string, Delegation>();
    const sidekick: SidekickOwner = yield* useSidekickOwner({
      loop: { file: loop, environment: options.profile },
      assembly: options.profile.sidekickAssembly,
      projectCwd: options.profile.projectCwd,
      workspace,
      chat: execution.chat,
      *establish(): Operation<Result<PairedChatStorage>> {
        const held = execution.chat;
        if (held.form === "paired") {
          return Ok(held);
        }
        // Held from here, so nothing is admitted against the file that is about
        // to be superseded. An entry already running is untouched: it writes
        // through the movable writer, which the handoff moves.
        upgrading = "this execution's chat history is being published; the next entry waits for it";
        try {
          execution = yield* repository.upgrade(execution);
        } catch (error) {
          return Err(error instanceof Error ? error : new Error(String(error)));
        } finally {
          upgrading = undefined;
          // The screen says something different now: there is a chat history
          // where there was none.
          wakes.send({ kind: "session" });
        }
        const established = execution.chat;
        if (established.form !== "paired") {
          return Err(
            new Error(
              "this execution's chat history was not published, so there is nothing for the " +
                "Sidekick to write to",
            ),
          );
        }
        return Ok(established);
      },
      root: sidekickRoot,
      test: (path) =>
        testForSidekick(path, {
          held: admitting,
          session: current,
          testing: options.profile.testing,
          ...(reopening.blocked === undefined ? {} : { blocked: reopening.blocked }),
        }),
      submit(at, journal, observed): Operation<Result<SubmitReceipt>> {
        return submitForSidekick(at, {
          placement: options.profile.placement,
          observed,
          session: {
            // The whole acknowledged history, read at the moment the
            // reservation asks for it. `current.model` is the projection of
            // the location this session was *opened* at, which is right for
            // what a frozen screen shows and wrong for what the next entry is
            // called: opening at an earlier position would otherwise reserve a
            // slot two entries ago and name an entry that already exists.
            entries() {
              const read = current.reading(undefined);
              if (!read.ok) {
                return read;
              }
              return Ok(
                read.value.model.entries.map((entry) => ({
                  key: entry.key,
                  source: entry.source,
                  placement: entry.placement,
                  ...(entry.terminal === undefined ? {} : { terminal: entry.terminal }),
                })),
              );
            },
            admits: () => current.admits(),
            // The start check travels through to the session, which is the only
            // thing that knows when this entry actually starts: it asks after
            // the preflight, and a reply's submission is held to the same terms
            // there as a person's Run.
            submit: (source, starting) => current.submit(source, undefined, starting, "project"),
          },
          // Asked rather than carried: a reply's submission is reserved against
          // the draft as it stands when it asks — the same moment a person's
          // Run is — and asked again, from the same place, when its entry
          // starts.
          facts: draftFacts,
          held: admitting,
          journal,
          // The writer as it stands, which an upgrade may have moved. The
          // original object would be a writer to a superseded path.
          writer: execution.stream,
          woke: () => {
            wakes.send({ kind: "session" });
          },
        });
      },
      revision: () =>
        (admissions.message?.instruction ?? admissions.configuration?.instruction)?.message ??
        state.revisions.message,
      draft: () => state.draft,
      *acknowledge(revision: number, recovery = false): Operation<void> {
        const held = admissions.message?.instruction ?? admissions.configuration?.instruction;
        if (held === undefined || held.message !== revision) {
          // Not a cycle this screen started, so there is nothing of this
          // screen's to clear. It answers rather than refusing: the message is
          // saved either way, and the owner is not waiting for permission.
          return;
        }
        const answer = withResolvers<void>();
        sidekickReports.push({ kind: "acknowledged", held, recovery, settle: answer.resolve });
        wakes.send({ kind: "session" });
        yield* answer.operation;
      },
    });

    function latestSidekickOutcome() {
      const read = sidekick.reading;
      if (!read.ok) {
        return undefined;
      }
      const latest = read.value.turns.at(-1);
      if (latest === undefined || latest.conversation !== read.value.active) {
        return undefined;
      }
      return {
        conversation: latest.conversation,
        turn: latest.turn,
        failed: latest.status === "failed" || latest.reply?.failure !== undefined,
      };
    }
    let lastSidekickOutcome = latestSidekickOutcome();

    for (const source of [...tabs, ...(documents === undefined ? [] : [documents])]) {
      const changes = yield* source.changes;
      yield* spawn(function* () {
        while (!(yield* changes.next()).done) {
          wakes.send({ kind: "session" });
        }
      });
    }
    function idleMessageEligible(): boolean {
      return (
        !ending &&
        state.route.at === undefined &&
        upgrading === undefined &&
        unresolved.length === 0 &&
        current.admits().ok &&
        admitting.held === undefined &&
        admitting.testing !== true &&
        admissions.message === undefined &&
        admissions.configuration === undefined &&
        current.elicitation.pending === undefined &&
        sidekick.questions.pending === undefined &&
        current.agent.requests.length === 0 &&
        sidekick.reading.ok
      );
    }
    /**
     * Settle the entry writer and retain every finding of the complete
     * unresolved Submit set, before a recovery decision is bound.
     */
    function* reconcileSubmits(): Operation<Result<readonly ColdReservation[]>> {
      if (execution.chat.form !== "paired") {
        throw new Error("Recovery requires its acknowledged paired history.");
      }
      yield* execution.stream.settled();
      const entries = session.reading(undefined);
      if (!entries.ok) {
        throw entries.error;
      }
      const findings = yield* coldReservations(
        yield* execution.chat.writer.readAll(),
        entries.value.model.entries,
        execution.chat.location.entries,
      );
      if (!findings.ok) {
        return findings;
      }
      for (const finding of findings.value) {
        yield* retainResolution(execution.chat.writer, finding);
      }
      unresolved = [];
      return findings;
    }

    const dispatch = yield* useSidekickDispatch({
      idleEligible: idleMessageEligible,
      owner: sidekick,
      admission: admissions,
      execution: execution.id,
      workspace,
      changed: () => wakes.send({ kind: "session" }),
      *reconcile() {
        return yield* reconcileSubmits();
      },
    });
    documents?.connectPassage?.(
      yield* createBuiltinPassageProgram(dispatch),
      createPassageQuestion(dispatch, reportCompletion),
    );
    function reportCompletion(exchange: SidekickExchange): void {
      renderingOwner.run(function* () {
        const result = yield* exchange.completion;
        if (!result.ok && !skipCompletionNotice(result.error)) {
          sidekickReports.push({ kind: "refused", refusal: result.error.message });
        }
        wakes.send({ kind: "session" });
      });
    }
    function* sendWhenIdle(text: string): Operation<void> {
      const sent = yield* dispatch.sendWhenIdle(text);
      if (sent.ok) {
        reportCompletion(sent.value);
      }
    }
    const direct: DirectRepl = {
      submit(source, onAdmitted) {
        return scoped(function* () {
          const input = yield* source;
          let text = "";
          let next = yield* input.next();
          while (!next.done) {
            text += next.value;
            next = yield* input.next();
          }
          let held: Reservation | undefined;
          let didReport = false;
          yield* ensure(() => {
            if (held !== undefined) {
              held.live = false;
              if (!didReport) {
                admitting.reported.push({
                  kind: "refused",
                  held,
                  refusal: "Direct submission withdrawn.",
                  byReadiness: false,
                });
                wakes.send({ kind: "session" });
              }
            }
          });
          if (ending || reopening.blocked !== undefined) {
            return Err(new Error(reopening.blocked ?? "This root is ending."));
          }
          const ready = current.admits();
          if (!ready.ok) {
            return ready;
          }
          const read = current.reading(undefined);
          if (!read.ok) {
            return read;
          }
          const ordinal = read.value.model.entries.length;
          const taken = take(
            "direct",
            { ...draftFacts(), draft: text },
            {
              entry: entryKey(ordinal + 1),
              ordinal,
            },
            admitting,
          );
          if (!taken.ok) {
            return taken;
          }
          held = taken.value;
          const reservation = held;
          yield* reopening.settle();
          const submitted = yield* current.submit(
            text,
            undefined,
            () => {
              if (
                ending ||
                reopening.blocked !== undefined ||
                admitting.held !== reservation ||
                admitting.testing
              ) {
                return Err(
                  new Error(reopening.blocked ?? "This direct request can no longer start."),
                );
              }
              return stillAdmissible(reservation, draftFacts());
            },
            undefined,
            onAdmitted,
          );
          admitting.reported.push(
            submitted.ok
              ? { kind: "admitted", held: reservation, submission: submitted.value }
              : {
                  kind: "refused",
                  held: reservation,
                  refusal: submitted.error.message,
                  byReadiness: false,
                },
          );
          didReport = true;
          wakes.send({ kind: "session" });
          return submitted;
        });
      },
    };
    if (options.headless !== undefined) {
      yield* options.headless.ready({
        direct,
        session: current,
        owner: sidekick,
        dispatch,
        reads: sidekickRoot,
        execution: execution.id,
        workspace,
        cwd: options.profile.projectCwd ?? workspace,
      });
    }
    let cancelWaitingOnExit: (() => Operation<void>) | undefined;
    if (options.sidekickAcp !== undefined) {
      try {
        if (ending) {
          return Ok({ location: exitLocation(state), refusal: undefined });
        }
        if (!(yield* SidekickTransport.expect()).supported()) {
          return Err(new Error("Sidekick ACP requires a same-user POSIX Unix socket."));
        }
        const read = sidekick.reading;
        if (!read.ok) {
          return read;
        }
        if (read.value.active === undefined) {
          const initial = yield* dispatch.send(
            "Initialize this Sidekick for an ACP attachment. Reply briefly in an Output region " +
              "that you are ready, without submitting an entry or changing the draft.",
          );
          if (!initial.ok) {
            return initial;
          }
          const completed = yield* race([
            initial.value.completion,
            (function* (): Operation<undefined> {
              yield* shutdown.operation;
              return undefined;
            })(),
          ]);
          if (completed === undefined) {
            return Ok({ location: exitLocation(state), refusal: undefined });
          }
          if (!completed.ok) {
            return completed;
          }
        }
        if (ending) {
          return Ok({ location: exitLocation(state), refusal: undefined });
        }
      } catch (error) {
        return Err(error instanceof Error ? error : new Error("Sidekick attachment refused."));
      }
    }
    if (options.headless === undefined && options.location !== undefined) {
      const saved = yield* repository.takeSidekickQueue(execution);
      if (saved !== undefined) {
        yield* dispatch.restoreQueue(saved);
      }
    }
    if (options.sidekickAcp !== undefined) {
      try {
        const attachment = yield* useSidekickAttachment(options.sidekickAcp, {
          owner: sidekick,
          dispatch,
          reads: sidekickRoot,
          execution: execution.id,
          cwd: options.profile.projectCwd ?? workspace,
        });
        cancelWaitingOnExit = attachment.cancelWaitingOnExit;
      } catch (error) {
        return Err(error instanceof Error ? error : new Error("Sidekick attachment refused."));
      }
    }

    /**
     * This process's own name for each Sidekick question it has seen.
     *
     * Keyed on the exact pending object, because that is what an answer has to
     * target: a reply may answer one question and ask another with the same
     * words and the same schema, and text, shape or a count would all name
     * whichever one happened to be pending when a keystroke arrived. Weak, so
     * a question that has ended is forgotten with it; counted, so two live
     * questions never share a name.
     */
    const questionNames = new WeakMap<ReplQuestion, string>();
    let questionsNamed = 0;

    /** What this screen calls the Sidekick's pending question, if it has one. */
    function askingNow(): ReplSidekickQuestion | undefined {
      const pending = sidekick.questions.pending;
      if (pending === undefined) {
        return undefined;
      }
      let key = questionNames.get(pending);
      if (key === undefined) {
        questionsNamed += 1;
        key = `sidekick-question:${questionsNamed}`;
        questionNames.set(pending, key);
      }
      return Object.freeze({ key, message: pending.message, form: pending.form });
    }

    const projectRows = createSidekickRowProjection();
    const projectWorkspace = createWorkspaceProjection();

    /**
     * What this execution's Sidekick says, for one state's own reading.
     *
     * The state rather than the loop's, because a navigation that has not been
     * adopted yet composes its candidate against its own selector: the reading
     * a route is being validated at has to be the reading that route names.
     */
    function sidekickReading(held: ReplState): ReplSidekickReading {
      const reading = sidekickReadingOf(sidekick, askingNow(), held.route.sidekick, projectRows);
      return admissions.occupied("inspect") === undefined
        ? reading
        : { ...reading, inspectionBlocked: true };
    }

    function* consultArrivals(keys: readonly string[]): Operation<void> {
      // A session opened at an earlier position keeps that prefix as its model.
      // Permission ownership belongs to the live Submit, wherever the reader is.
      const head = current.reading(undefined);
      if (!head.ok) {
        return;
      }
      const live = liveOf(
        current,
        preparingOf(admitting),
        sidekickReadingOf(sidekick, askingNow(), undefined, projectRows),
      );
      for (const key of keys) {
        const request = live.agent.requests.find((one) => one.key === key);
        if (request === undefined || request.delegation !== undefined) {
          continue;
        }
        const origin = delegationOrigin(head.value.model, live, request);
        if (origin !== undefined) {
          const { intent } = reduceRepl(
            state,
            { kind: "delegate-permission", request: key, ...origin },
            head.value.model,
            live,
          );
          if (intent.kind === "delegate-permission") {
            yield* delegatePermission(intent, current, sidekick, delegations, wakes);
          }
        }
      }
    }

    /**
     * The question this key names, and only while it is still the pending one.
     *
     * The check an answer turns on: a key for a question that has been answered,
     * withdrawn or replaced names nothing, so a keystroke that arrived late
     * submits nothing rather than answering whatever is open now.
     */
    function askedBy(key: string): ReplQuestion | undefined {
      const pending = sidekick.questions.pending;
      if (pending === undefined || questionNames.get(pending) !== key) {
        return undefined;
      }
      return pending;
    }

    // Its own questions, into the same queue. A reply asking one is published
    // by a provider in the owner's scope while the loop is waiting on a key
    // that is not coming: without this the question would sit unannounced until
    // somebody happened to press something. Subscribed before any message can
    // publish one, and released with this scope.
    yield* spawn(function* asking(): Operation<void> {
      const changes = yield* sidekick.questions.changes;
      while (true) {
        const next = yield* changes.next();
        if (next.done === true) {
          return;
        }
        wakes.send({ kind: "session" });
      }
    });

    // Its own changes, into the one queue the loop waits on. A reply arriving,
    // an automatic follow-up starting, a cycle failing and a joined Stop are
    // all things no keystroke announces — without this they would sit unseen
    // until the person happened to press a key. The notification carries
    // nothing and grants nothing: the loop reads the owner afresh.
    yield* spawn(function* chat(): Operation<void> {
      const changes = yield* sidekick.changes;
      while (true) {
        const next = yield* changes.next();
        if (next.done === true) {
          return;
        }
        wakes.send({ kind: "session" });
      }
    });

    /**
     * Apply whatever the submission work finished with.
     *
     * Drained by the loop rather than applied from inside that work, because
     * the draft and the reading are the loop's: one writer is the whole point
     * of having a loop. Called once per batch, after the wakes in it have been
     * taken, so a submission that finished while nobody was typing is applied
     * on the same pass as one that finished under a keystroke.
     *
     * It is the last word on the refusal showing, because it is the newest
     * fact: an action taken earlier in the batch did not know how this ended.
     */
    function applyReports(): void {
      for (const report of admitting.reported.splice(0)) {
        if (admitting.held === report.held) {
          admitting.held = undefined;
        }
        if (report.held.by === "direct") {
          continue;
        }
        if (report.kind === "admitted") {
          if (current.attend === undefined) {
            reading = { model: current.model, navigation: current.navigation };
          }
          // The entry exists now, so the draft that became it is finished — and
          // only the revision it was taken from. Somebody who typed while the
          // preflight was running keeps what they typed.
          const previous = state;
          state = admitted(state, report.held);
          if (report.held.by === "person") {
            state = {
              ...state,
              humanRound: report.submission.entry,
              confirmingDiscard: false,
              pinnedDocument: undefined,
              ...showingRound(documents?.current),
              ...(previous.revisions.draft === report.held.revision
                ? { draftCaret: undefined }
                : {}),
              route: {
                ...state.route,
                at: undefined,
                tab: undefined,
                step: undefined,
                scopes: [report.submission.entry],
              },
            };
          }
          continue;
        }
        // A refusal leaves the draft exactly as it was and the history as it
        // was: nothing was admitted, so there is nothing to undo.
        //
        // Two different refusals arrive here and only one of them goes stale.
        // The readiness refusing is true of a moment: the entry it named
        // finishes and it stops being true. A document that cannot be admitted
        // is true of the document, and readiness moving on does not make it
        // admissible — dropping that one would take away the only explanation
        // of why the draft is still sitting there.
        state = Object.freeze({ ...state, refusal: report.refusal, refusalOwner: "round" });
        refusedByReadiness = report.byReadiness;
      }
    }

    /** The Error details open in front of the session error page, or none. */
    let errorDetails: ReplErrorDetails | undefined;

    /**
     * The document as this frame offers it. A passage still being chosen shows its
     * highlight alone, so nothing is drawn over text the selection is moving through.
     */
    function loopInUse(): NonNullable<ReplWorkspace["loop"]> {
      return loop.inUse.source === loop.packaged ? "default" : "customized";
    }

    function documentShown(): ReplDocumentReading | undefined {
      const shown = documents?.current;
      const choosing =
        selectionSettlesAt !== undefined ||
        (activeDrag?.kind === "editor" && activeDrag.hit.purpose === "document");
      if (!choosing || shown?.passage?.kind !== "ready") {
        return shown;
      }
      const { passage: _offered, ...rest } = shown;
      return rest;
    }

    function build(
      candidate: ReplState,
      resolved: ReplReading,
      at: ReplTerminalSize,
      sidekick: ReplSidekickReading,
    ): ReplView {
      // A resize recomposes the resolved reading, not a new session snapshot.
      const view = viewFor(
        candidate,
        resolved.model,
        liveOf(current, preparingOf(admitting), sidekick, documentShown()),
        at,
        focused,
        resolved.navigation,
        sources,
      );
      return view.ok
        ? withWorkspace(
            withView(view.value, { documentFit }),
            projectWorkspace(resolved.model, sidekick, dispatch.queue, loopInUse()),
          )
        : errorPage(candidate, view.error, at);
    }

    /**
     * The session error page in place of a reading that cannot be shown.
     *
     * What it says is still safe comes from this process: the Round its session
     * is running and the message this state holds unsent.
     */
    function errorPage(candidate: ReplState, error: Error, at: ReplTerminalSize): ReplView {
      const printing = current.live ? current.printing : undefined;
      const round = printing === undefined ? undefined : /^entry-(\d+)$/u.exec(printing.entry)?.[1];
      const view = refusedView(candidate, error.message, at, focused, {
        opening: false,
        retry: true,
        ...(round === undefined
          ? {}
          : { running: { round: Number(round), started: current.entryStarted } }),
        // The Sidekick message this process holds unsent; a Round draft is not it.
        unsent: candidate.message.length > 0,
      });
      // Every frame of this page says what leaving does, including one drawn
      // ahead of an input, because an attached screen detaches rather than exits.
      return withView(view, {
        ...(liveScreen === undefined ? {} : { detachable: true }),
        ...(errorDetails === undefined
          ? {}
          : {
              errorDetails: { ...errorDetails, kind: errorKind(error), message: error.message },
            }),
      });
    }

    function* inputView(candidate: ReplState, at: ReplTerminalSize, prepareTabs = false) {
      const attended =
        current.attend === undefined
          ? undefined
          : yield* current.attend(candidate.route.at, candidate.route.scopes[0]);
      if (attended !== undefined && !attended.ok) {
        return errorPage(candidate, attended.error, at);
      }
      const view = build(candidate, attended?.value ?? reading, at, sidekickReading(candidate));
      // The footer this screen draws, so a geometry question is asked of the
      // frame that is actually painted.
      const showing = tabs.length === 0 ? view : withTabs(view, prepareTabs);
      return liveScreen === undefined ? showing : withView(showing, { detachable: true });
    }

    function prepareInput(view: ReplView, renderer: ReplRenderer, window = draftWindow) {
      return prepareFrame(
        renderer,
        view,
        fits,
        chatFits,
        messageFits,
        guidanceFits,
        draftFits,
        queueFits,
        window,
      );
    }

    /**
     * Mount the controls this screen now offers, without drawing a frame.
     *
     * The two steps a commit takes before it draws — measure, then apply the
     * admitted descriptions — and no others. Nothing is presented, no target
     * map is published and no frame is acknowledged: the batch still owns the
     * frame it paints at the end, and a pointer arriving later in this burst is
     * still resolved against the frame that produced its coordinates, so a
     * control mounted here cannot be activated by stale coordinates.
     *
     * It exists because a burst is one frame but not one tree. Run and the
     * Shift-Tab that reaches back for Pause arrive together, and the tree is
     * what answers the second of them.
     */
    function* remount(): Operation<ReplAdmission> {
      const view = yield* inputView(state, yield* screen.size(), true);
      const ready = yield* prepareInput(view, yield* rendering());
      if (!ready.ok) {
        throw ready.error;
      }
      // Only what was admitted, exactly as a commit mounts it: a control the
      // measured row cannot hold whole is not in the tree here either, so what
      // the next key can reach is what the next frame will draw.
      const applied = yield* tree.apply(ready.value.presentation.descriptions);
      if (!applied.ok) {
        throw applied.error;
      }
      view.adoptTabBody?.();
      return ready.value.admission;
    }

    function settleRoundFormOffset(admitted: ReplAdmission): void {
      const drawer = admitted.windows.get(DRAWER_WINDOW)?.from;
      if (drawer !== undefined && state.route.drawers.at(-1)?.kind === "live-elicit") {
        state = Object.freeze({
          ...state,
          form: Object.freeze({ ...state.form, offset: drawer }),
        });
      }
    }

    function* shortcutDestination(view: ReplView, region: string) {
      const from = view.state;
      const narrow = profileFor(view.size) === "narrow";
      const route =
        !narrow && region === SIDEKICK_TAB_REGION.key
          ? from.route
          : shortcutRoute(from.route, region, narrow);
      const selected = region === SELECTED_REGION.key;
      const revealWork =
        (selected || region === ROUND_ACTIONS_REGION.key) && inlineInspectionOpen(view);
      const revealReading = selected && from.draftOpen && view.focused?.startsWith("rail:round:");
      let sidekickTab = from.sidekickTab;
      let target = region;
      let restore: string | undefined;
      let hint: Extract<ReplFocusHint, object> | undefined;

      if (narrow && region === "transcript") {
        target = "surface";
        restore = "sessions:heading";
        hint = { label: "Sessions and Transcript", anchor: restore };
      } else if (region === ROUND_ACTIONS_REGION.key && !from.draftOpen) {
        if (narrow && (from.route.surface !== "entries" || from.route.view !== undefined)) {
          return undefined;
        }
        target = DRAFT_REGION.key;
        restore = "draft:new";
        hint = { label: "Round actions", anchor: restore };
      } else if (selected && from.draftOpen && !revealReading) {
        target = DRAFT_REGION.key;
        restore = "footer:input";
        hint = { label: "Round", anchor: restore };
      } else if (region === SIDEKICK_TAB_REGION.key) {
        const destination =
          route === from.route ? view : yield* inputView({ ...from, route }, view.size);
        if (destination.refusal !== undefined || inputHeld(destination)) {
          return undefined;
        }
        const tab = destination.sidekickTabs?.find((entry) => entry.id === from.sidekickTab);
        if (tab === undefined || from.route.right === "bindings") {
          target = TABS_REGION.key;
          restore = from.route.right === "bindings" && !narrow ? "tab:bindings" : "tab:sidekick";
          hint = { label: "Sidekick, Todo and Bindings", anchor: restore };
        } else {
          hint = { label: tab.label, anchor: tabHeader(tab.id) };
          restore = hint.anchor;
          sidekickTab = tab.id;
        }
      }

      return {
        region: target,
        changed:
          route !== from.route ||
          revealWork ||
          revealReading === true ||
          sidekickTab !== from.sidekickTab,
        candidate: {
          ...from,
          route,
          sidekickTab,
          inspection: revealWork ? undefined : from.inspection,
          draftOpen: from.draftOpen && !revealReading,
          restore: restore === undefined ? undefined : { kind: "reveal" as const, key: restore },
        },
        revealWork,
        hint,
      };
    }

    function* focusShortcut(digit: string, starting = false): Operation<boolean | undefined> {
      const region = shortcutRegion(digit);
      const at = yield* screen.size();
      const profile = profileFor(at);
      if (profile === "too-small" || broken !== undefined) {
        return undefined;
      }
      const showing = yield* inputView(state, at, false);
      if (inputHeld(showing)) {
        return undefined;
      }
      if (region === undefined) {
        return false;
      }
      const destination = yield* shortcutDestination(showing, region);
      if (destination === undefined) {
        return false;
      }
      const { candidate, changed, hint } = destination;
      if (
        starting ||
        changed ||
        hint !== undefined ||
        rendered?.size.columns !== at.columns ||
        rendered.size.rows !== at.rows
      ) {
        const view = yield* inputView(candidate, at, true);
        if (view.refusal !== undefined || inputHeld(view)) {
          return false;
        }
        const ready = yield* prepareInput(view, yield* rendering());
        if (!ready.ok) {
          throw ready.error;
        }
        const descriptions = ready.value.presentation.descriptions;
        const size = yield* screen.size();
        if (
          size.columns !== at.columns ||
          size.rows !== at.rows ||
          !hasRegion(descriptions, destination.region, hint?.anchor)
        ) {
          return false;
        }
        const applied = yield* tree.apply(descriptions);
        if (!applied.ok) {
          throw applied.error;
        }
        view.adoptTabBody?.();
        state = candidate;
        if (candidate.restore) {
          focused = keyOfFocus(tree);
          return focused === candidate.restore.key;
        }
      }
      const dispatched = yield* tree.dispatch({ kind: "key", key: `Focus${Number(digit)}` });
      if (!dispatched.ok || dispatched.value.outcome !== "focus") {
        return false;
      }
      state = { ...state, restore: undefined };
      focused = keyOfFocus(tree);
      return true;
    }

    function* offeredShortcuts(view: ReplView): Operation<ReadonlyMap<string, ReplFocusHint>> {
      const hints = new Map<string, ReplFocusHint>();
      const narrow = profileFor(view.size) === "narrow";
      const current = view.state.route;
      const routes = new Map<string, readonly ReplDescription<ReplAction>[]>();
      for (const [digit, region] of FOCUS_SHORTCUTS) {
        const destination = yield* shortcutDestination(view, region);
        if (destination === undefined) {
          continue;
        }
        const { candidate, changed, revealWork, hint } = destination;
        if (!changed && hint === undefined) {
          hints.set(digit, undefined);
          continue;
        }
        const route = candidate.route;
        const key = JSON.stringify([
          route.surface,
          route.view,
          route.right,
          candidate.sidekickTab,
          revealWork,
          candidate.draftOpen,
        ]);
        let descriptions = routes.get(key);
        if (descriptions === undefined) {
          const destinationView = yield* inputView(candidate, view.size);
          descriptions = [];
          if (destinationView.refusal === undefined && !inputHeld(destinationView)) {
            const frame = yield* prepareInput(
              withView(destinationView, {
                documentFit: {
                  layout: createDocumentLayout(),
                  window: { ...documentFit.window },
                  proposal: {
                    layout: createProposalLayout(),
                    window: { first: { ...documentProposal.window.first } },
                    key: documentProposal.key,
                    pageRows: documentProposal.pageRows,
                  },
                },
              }),
              yield* rendering(),
              // Asking what another view would offer leaves this one's window alone.
              { ...draftWindow },
            );
            if (!frame.ok) {
              throw frame.error;
            }
            descriptions = frame.value.presentation.descriptions;
          }
          routes.set(key, descriptions);
        }
        if (hasRegion(descriptions, destination.region, hint?.anchor)) {
          hints.set(
            digit,
            hint ??
              (revealWork
                ? "closes inspection"
                : route !== current
                  ? focusRouteHint(route, narrow)
                  : "switches to the Sidekick tab"),
          );
        }
      }
      return hints;
    }

    /**
     * Take one normalized event through the tree and apply whatever it asked for.
     *
     * One place, because a keystroke and a pointer landing on the same control
     * mean the same thing: two copies of this sequence is two places an outcome
     * can be forgotten in, and a pointer that quietly skipped one of them would be
     * a control that behaves differently depending on how it was reached.
     *
     * Answers with whether the person asked to leave. Ending the command is the
     * loop's to do — it owns the scope — so this reports it rather than performing
     * it.
     */
    let frameAt: number | undefined;
    // The geometry the next wheel tick would measure: what the last tick left
    // behind, or the frame that settled after it. Valid only while nothing else
    // has touched the state, the focus or the size: every other wake, every
    // other action and every draw drops it.
    let wheelGeometry:
      | {
          state: ReplState;
          size: ReplTerminalSize;
          focused: string | undefined;
          admission: ReplAdmission;
        }
      | undefined;

    /**
     * Answer what only the session error page offers.
     *
     * Retry asks for nothing more: returning starts the next pass, which reads
     * the history again at the route's own position.
     */
    function* answerErrorPage(action: ReplAction): Operation<boolean> {
      switch (action.kind) {
        case "retry-restore":
          return true;
        case "show-restore-error": {
          const location = exitLocation(state);
          errorDetails = {
            kind: undefined,
            message: "",
            session: state.route.execution,
            command: (yield* ReplHost.operations.command(location)) ?? location,
            offset: 0,
          };
          return true;
        }
        case "close-error-details":
          errorDetails = undefined;
          return true;
        case "reading-key":
          if (errorDetails !== undefined && committedFrame !== undefined) {
            errorDetails = detailsScrolled(errorDetails, action.key, committedFrame);
            return true;
          }
          return false;
        default:
          return false;
      }
    }

    /** The facts a reduction reads about this process, as they stand. */
    function liveNow(): ReplLive {
      return liveOf(current, preparingOf(admitting), sidekickReading(state), documents?.current);
    }

    /**
     * Show the step one move away, taking it only once it shows.
     *
     * A document the editor holds is revealed as it stands — text, caret,
     * selection and undo — without asking the editor to open it again. Any
     * other document is opened from disk at the step's line. A failed open
     * says why and leaves the screen and the history as they were. An open
     * the editor asks about first leaves the place where it is and draws only
     * the question; the step waits for its answer.
     */
    function* travel(direction: "back" | "forward"): Operation<void> {
      if (broken !== undefined) {
        return;
      }
      const showing = yield* inputView(state, yield* screen.size(), false);
      const step = stepTo(state.backForward, direction === "back" ? -1 : 1);
      if (step === undefined || !travelAvailable(showing, direction)) {
        return;
      }
      const target = step.destination.document;
      if (target !== undefined && documents?.current?.path !== target.path) {
        if (documents?.openLocation === undefined) {
          state = Object.freeze({
            ...state,
            refusal: "The project document editor is unavailable in this session.",
            refusalOwner: "round",
          });
          yield* remount();
          return;
        }
        const pane = roundPaneChoice(state, documents.current);
        const hidden = pane !== "document" || state.draftOpen === true;
        const opened = yield* documents.openLocation(target.path, target.line);
        if (!opened.ok) {
          // A document on screen says why itself; anywhere else the Round pane does.
          if (hidden) {
            state = Object.freeze({
              ...state,
              refusal: opened.error.message,
              refusalOwner: "round",
            });
          }
          yield* remount();
          return;
        }
        if (opened.value.status === "prompted") {
          const held = documents.current;
          if (state.backForward !== undefined) {
            state = Object.freeze({
              ...state,
              ...choosingRoundPane(held, "document"),
              refusal: undefined,
              backForward: waitingFor(state.backForward, {
                at: step.at,
                destination: step.destination,
                showing: destinationOf(state.route, "document", held),
                pane,
                draft: state.draftOpen === true,
              }),
              restore: Object.freeze({ kind: "reveal" as const, key: "document:control:keep" }),
            });
          }
          yield* remount();
          return;
        }
        if (opened.value.line !== undefined) {
          documentWindow.first = { line: Math.max(0, opened.value.line - 1), row: 0 };
          documentWindow.manual = false;
        }
      }
      state = traveled(state, reading.model, liveNow(), step.destination, step.at).state;
      yield* remount();
    }

    /**
     * End a step that was waiting on the editor's question, once its answer
     * or another choice has ended it.
     *
     * Taken when the document it names has opened. Ended without moving when
     * somewhere else was chosen in the meantime, or the Round editor opened,
     * which is then recorded as any choice is. Otherwise, once the question is
     * gone, the Round pane shows again what it showed before it — the Round
     * editor too, with the draft and caret it holds now — and the history
     * stays where it was.
     * Before the reading is projected, because taking the step may name
     * another history position.
     */
    function settleTravel(): void {
      const history = state.backForward;
      const pending = history?.pending;
      if (history === undefined || pending === undefined) {
        return;
      }
      const held = documents?.current;
      if (held?.prompting !== true && held?.path === pending.destination.document?.path) {
        const taken = traveled(
          { ...state, backForward: arrivedAt(history, history.at) },
          reading.model,
          liveNow(),
          pending.destination,
          pending.at,
        );
        state = taken.state;
        return;
      }
      // Opening the Round editor over the question leaves it, as choosing
      // another place does: the question stays the editor's.
      const showing = destinationOf(state.route, roundPaneChoice(state, held), held);
      if (!samePlace(showing, pending.showing) || state.draftOpen === true) {
        state = Object.freeze({ ...state, backForward: arrivedAt(history, history.at) });
        return;
      }
      if (held?.prompting === true) {
        return;
      }
      // Keep editing clears the editor's notice, so one standing now is why the
      // requested file did not open. A pane that hides the document says it.
      const failure =
        held?.notice !== undefined && (pending.pane !== "document" || pending.draft)
          ? { refusal: held.notice.text, refusalOwner: "round" as const }
          : {};
      state = Object.freeze({
        ...state,
        ...failure,
        ...choosingRoundPane(held, pending.pane),
        ...(pending.draft
          ? {
              draftOpen: true,
              restore: Object.freeze({ kind: "reveal" as const, key: "footer:input" }),
            }
          : {}),
        backForward: arrivedAt(history, history.at),
      });
    }

    /** Show Sidekick's loop in the Round pane, with the text ready to type in. */
    function* openLoop(): Operation<void> {
      const opened: Result<unknown> =
        documents?.openLocation === undefined
          ? Err(new Error("The document editor is unavailable in this session."))
          : yield* documents.openLocation(LOOP_DOCUMENT);
      if (!opened.ok && documents?.current === undefined) {
        state = Object.freeze({
          ...state,
          refusal: opened.error.message,
          refusalOwner: "sidekick",
        });
        yield* remount();
        return;
      }
      state = reduceRepl(state, { kind: "open-document" }, reading.model, liveNow()).state;
      if (documents?.current?.prompting === true) {
        state = Object.freeze({
          ...state,
          restore: Object.freeze({ kind: "reveal" as const, key: "document:control:keep" }),
        });
      }
      yield* remount();
    }

    /**
     * Record what the screen shows, where Back and Forward are drawn.
     *
     * A caret on another line of the same document updates the step it is on;
     * any other place is a new step. Nothing is recorded while a step waits.
     */
    function recordDestination(size: ReplTerminalSize): void {
      if (profileFor(size) === "too-small" || state.backForward?.pending !== undefined) {
        return;
      }
      const held = documents?.current;
      const history = recorded(
        state.backForward,
        destinationOf(state.route, roundPaneChoice(state, held), held),
      );
      if (history !== state.backForward) {
        state = Object.freeze({ ...state, backForward: history });
      }
    }

    function* act(event: ReplInputEvent): Operation<boolean> {
      // The session error page leaves on its own control or Control-C. Escape
      // puts its details away and otherwise does nothing, so a stray key cannot
      // stop a running Round.
      const errorShown = committedFrame?.view.sessionError !== undefined;
      if (errorShown && event.kind === "key" && event.key === "Escape") {
        errorDetails = undefined;
        return false;
      }
      // The button stays where it was while its details are open in front of it,
      // and pressing it again puts them away.
      if (
        event.kind === "pointer" &&
        state.details === true &&
        event.target === committedFrame?.nodeByKey.get(DETAILS_BUTTON)
      ) {
        state = { ...state, details: undefined };
        yield* remount();
        return false;
      }
      if (
        event.kind === "key" &&
        event.key === "Escape" &&
        state.details !== true &&
        state.inspection !== undefined &&
        state.conversationReturn === undefined &&
        focused?.startsWith("asking:") !== true &&
        inlineInspectionOpen(yield* inputView(state, yield* screen.size()))
      ) {
        state = { ...state, inspection: undefined };
        yield* remount();
        return false;
      }

      const dispatched = yield* tree.dispatch(event);
      const action =
        dispatched.ok && dispatched.value.outcome === "action"
          ? dispatched.value.action
          : undefined;
      if (errorShown && action !== undefined && (yield* answerErrorPage(action))) {
        return false;
      }
      if (action?.kind === "travel") {
        yield* travel(action.direction);
        return false;
      }
      if (action?.kind === "open-loop") {
        yield* openLoop();
        return false;
      }
      // Consecutive arrows share the painted rows, but each starts at the
      // caret left by the previous key.
      let moved: Extract<ReplAction, { readonly kind: "move-caret" }> | undefined;
      if (action?.kind === "move-caret" && action.purpose === "draft") {
        const editor = committedFrame?.context.editors?.get("footer:input");
        const caret = state.draftCaret;
        if (
          editor !== undefined &&
          caret !== undefined &&
          caret.value === state.draft &&
          editor.caret.value === state.draft &&
          caret.offset !== editor.caret.offset
        ) {
          let fitted;
          if (action.key === "ArrowLeft" || action.key === "ArrowRight") {
            const active = caretRow(editor.rows, caret.offset, caret.backward);
            const neighbors = editor.rows.slice(Math.max(0, active - 1), active + 2);
            fitted = moveCaretFromRows(caret, action.key, neighbors);
          }
          moved = { ...action, caret: fitted ?? moveCaret(caret, action.key, editor.rows) };
        }
      }
      if (
        documents !== undefined &&
        (action?.kind === "type" ||
          action?.kind === "erase" ||
          action?.kind === "move-caret" ||
          action?.kind === "copy-selection") &&
        action.purpose === "document"
      ) {
        if (action.field !== String(documents.current?.loaded)) {
          return false;
        }
        if (action.kind === "copy-selection") {
          const caret = documents.current?.caret;
          yield* requestClipboardCopy(caret === undefined ? "" : selectedText(caret));
        } else if (action.kind === "type") {
          const asked = documents.current?.prompting === true;
          documents.edit({ kind: "type", text: action.text });
          if (asked && documents.current?.prompting !== true) {
            // Typed from the answers to a disk conflict, the text takes the keys back.
            state = Object.freeze({
              ...state,
              restore: Object.freeze({ kind: "reveal" as const, key: DOCUMENT_INPUT }),
            });
            yield* remount();
          }
        } else if (action.kind === "erase") {
          documents.edit({ kind: "erase" });
        } else if (documents.current !== undefined) {
          const { caret } = documents.current;
          const to = yield* documentFit.layout.move(yield* rendering(), caret, action.key);
          if (!to.ok) {
            throw to.error;
          }
          if (action.extend === true) {
            const anchor = caret.anchor ?? caret.offset;
            documents.edit({ kind: "move-caret", caret: { ...to.value, anchor } });
            selectionSettlesAt = (yield* ReplClock.operations.now()) + SELECTION_SETTLE_SECONDS;
          } else {
            documents.edit({ kind: "move-caret", caret: to.value });
          }
        }
        return false;
      }
      if (
        documents !== undefined &&
        (action?.kind === "type" ||
          action?.kind === "erase" ||
          action?.kind === "move-caret" ||
          action?.kind === "copy-selection") &&
        action.purpose === "document-ask"
      ) {
        if (action.field !== String(documents.current?.loaded)) {
          return false;
        }
        const asked = askedText(documents.current);
        if (asked === undefined) {
          return false;
        }
        if (action.kind === "copy-selection") {
          yield* requestClipboardCopy(selectedText(asked));
        } else if (action.kind === "type") {
          documents.editAsk?.({ kind: "type", text: action.text });
        } else if (action.kind === "erase") {
          documents.editAsk?.({ kind: "erase" });
        } else if (action.caret !== undefined) {
          documents.editAsk?.({ kind: "move-caret", caret: action.caret });
        }
        return false;
      }
      if (documents !== undefined && action?.kind === "copy-document-location") {
        const active = documents.current;
        if (active !== undefined && action.loaded === active.loaded) {
          const address = documentLocation(
            state.route.execution,
            active.path,
            action.target === "line" ? active.line : undefined,
          );
          yield* requestClipboardCopy(address);
        }
        return false;
      }
      if (documents !== undefined && action?.kind === "document-control") {
        if (action.loaded === documents.current?.loaded) {
          const { control } = action;
          if (control === "ask-conflict-up" || control === "ask-conflict-down") {
            const passage = documents.current.passage;
            if (passage?.kind === "conflict") {
              const step = Math.max(1, documentProposal.pageRows - 1);
              const scrolled = yield* documentProposal.layout.scroll(
                yield* rendering(),
                passage.replacement,
                control === "ask-conflict-up" ? -step : step,
                documentProposal.window,
              );
              if (!scrolled.ok) {
                throw scrolled.error;
              }
              yield* remount();
            }
          } else {
            const before = documents.current.caret;
            const outcome = yield* documents.use(control);
            const after = documents.current?.caret;
            if (control === "format" && after !== undefined && after.value !== before.value) {
              // Its lines are the ones that were there, so the view keeps the first of them.
              documentWindow.caret = after;
              documentWindow.manual = true;
            }
            if (
              (control === "save-open" || control === "drop-open") &&
              documents.current !== undefined &&
              !documents.current.prompting
            ) {
              documentWindow.first = {
                line: Math.max(0, documents.current.line - 1),
                row: 0,
              };
              documentWindow.manual = false;
            }
            state = documentControlled(
              state,
              documents.current,
              control,
              outcome === "question-sent"
                ? { narrow: profileFor(yield* screen.size()) === "narrow" }
                : undefined,
            );
            yield* remount();
          }
        }
        return false;
      }
      if (action?.kind === "viewport-wheel" && action.window === DOCUMENT_WINDOW) {
        if (documents?.current !== undefined) {
          const scrolled = yield* documentFit.layout.scroll(
            yield* rendering(),
            documents.current.caret,
            action.direction === "up" ? -3 : 3,
            documentFit.window,
          );
          if (!scrolled.ok) {
            throw scrolled.error;
          }
        }
        return false;
      }
      if (action?.kind === "viewport-wheel" && action.window === DRAFT_WINDOW) {
        const held = draftWindow;
        const value = state.draft;
        const offset = state.draftCaret?.offset ?? state.draft.length;
        // Follow any edit earlier in this burst before holding the wheel
        // position. Otherwise the next paint follows the caret over it.
        if (held.draft !== value || held.caret !== offset) {
          const view = yield* inputView(state, yield* screen.size(), true);
          const ready = yield* prepareInput(view, yield* rendering());
          if (!ready.ok) {
            throw ready.error;
          }
        }
        if (held.count !== undefined && held.length !== undefined) {
          held.manual = true;
          held.from = Math.max(
            0,
            Math.min(
              (held.from ?? 0) + (action.direction === "up" ? -3 : 3),
              Math.max(0, held.length - held.count),
            ),
          );
        }
        return false;
      }
      const wheeled =
        action?.kind === "viewport-wheel" &&
        (action.window === SESSIONS_WINDOW ||
          action.window === SIDEKICK_WINDOW ||
          action.window === SIDEKICK_TAB_WINDOW)
          ? action
          : undefined;
      const carried = wheelGeometry;
      wheelGeometry = undefined;
      if (!dispatched.ok || dispatched.value.outcome !== "action") {
        // A traversal has already moved focus in the tree. Taking it now means
        // the frame below is composed with the focus that is actually held —
        // the alternative is a frame marking the control the reader has just
        // left, followed by a second whole frame correcting it.
        if (dispatched.ok && dispatched.value.outcome === "focus") {
          state = { ...state, restore: undefined };
          focused = keyOfFocus(tree);
        }
        // Escape that no focused control answered closes a receipt a chat row
        // opened, back to that row and the reading it replaced.
        if (
          event.kind === "key" &&
          event.key === "Escape" &&
          state.route.receipt !== undefined &&
          state.conversationOrigin !== undefined &&
          state.route.drawers.length === 0 &&
          state.inspection === undefined
        ) {
          state = returnToConversation(state);
          yield* remount();
          return false;
        }
        // Control-C that no focused control handled is leaving.
        return event.kind === "key" && event.key === "Interrupt";
      }
      if (action?.kind === "sidekick-tab-input") {
        const tab = state.sidekickTab === action.tab ? tabsById.get(action.tab) : undefined;
        const transition = tab?.update(action.input);
        if (tab !== undefined && transition !== undefined) {
          const id = tab.id;
          function* apply(update: TabTransition) {
            const refusalOwner = `tab:${id}` as const;
            if (
              update.refusal !== undefined ||
              (update.clearRefusal === true && state.refusalOwner === refusalOwner)
            ) {
              state = { ...state, refusal: update.refusal, refusalOwner };
              refusedByReadiness = false;
            }
            if (
              update.reveal !== undefined &&
              state.sidekickTab === id &&
              liveScreen?.connected !== false
            ) {
              const showing = yield* inputView(state, yield* screen.size(), false);
              if (sidekickTabPresented(showing)) {
                state = {
                  ...state,
                  restore: { kind: "reveal", key: tabRevealKey(id, update.reveal) },
                };
              }
            }
          }
          yield* apply(transition);
          if (transition.perform !== undefined) {
            yield* apply(yield* SidekickIdleSend.with(sendWhenIdle, transition.perform));
          }
          if (liveScreen?.connected !== false) {
            yield* remount();
            focused = keyOfFocus(tree);
          }
        }
        return false;
      }
      if (action?.kind === "select-sidekick-tab") {
        const showing = yield* inputView(state, yield* screen.size(), false);
        if (!sidekickTabsEligible(showing) || !tabsById.has(action.tab) || inputHeld(showing)) {
          return false;
        }
      }
      // Measured for the size and the reading this action is being answered at,
      // before the action runs. A scroll moves from the clamp the screen is
      // showing, so the capacity it moves within has to be this frame's and not
      // the one a resize or a filter left behind. This preparation subscribes to
      // no frame and acknowledges nothing — it is a question about geometry.
      //
      // Only the actions that ask the question pay for the answer. Typing into
      // the draft moves no window, and measuring the reading beside it was the
      // single most expensive thing a keystroke did.
      let geometry = NOTHING_ADMITTED;
      const needsGeometry = readsGeometry(dispatched.value.action);
      const size = wheeled !== undefined || needsGeometry ? yield* screen.size() : undefined;
      if (
        wheeled !== undefined &&
        size !== undefined &&
        carried !== undefined &&
        carried.state === state &&
        carried.focused === focused &&
        carried.size.columns === size.columns &&
        carried.size.rows === size.rows
      ) {
        // This exact state was measured at this size: by the previous tick of
        // this batch, which moved only its own window, or by the frame that
        // settled before it.
        geometry = carried.admission;
      } else if (needsGeometry && size !== undefined) {
        const ready = yield* prepareFrame(
          yield* rendering(),
          withView(yield* inputView(state, size, true), { frameAt }),
          fits,
          chatFits,
          messageFits,
          guidanceFits,
          draftFits,
          queueFits,
          draftWindow,
        );
        if (!ready.ok) {
          throw ready.error;
        }
        geometry = ready.value.admission;
      }
      const before = state;
      const transition = reduceRepl(
        state,
        moved ?? dispatched.value.action,
        reading.model,
        liveOf(current, preparingOf(admitting), sidekickReading(state), documents?.current),
        geometry,
        presenting,
      );
      if (
        action?.kind === "interrupt-message" &&
        before.message !== "" &&
        transition.state.message === ""
      ) {
        yield* discardSavedMessage();
      }
      state = transition.state;
      // Switching outlets can uncover a refusal that arrived behind the current view.
      if (
        before.refusal !== undefined &&
        state.refusal === undefined &&
        (action?.kind === "select-surface" ||
          action?.kind === "select-pane" ||
          action?.kind === "select-sidekick-tab")
      ) {
        state = { ...state, refusal: before.refusal };
      }
      if (action?.kind === "format-draft" || action?.kind === "undo-format") {
        state = reindentedWindow(before, state, draftWindow);
      }
      if (
        action?.kind === "select-permission" &&
        focused?.startsWith("asking:") === true &&
        state.route !== before.route &&
        state.permissionReturn === undefined
      ) {
        // The Sidekick's form is not modal, and somebody in it is brought back
        // to it as they are to one.
        state = Object.freeze({
          ...state,
          permissionReturn: Object.freeze({ route: before.route }),
        });
      }
      if (before.permissionReturn === undefined && state.permissionReturn !== undefined) {
        // The interrupted modal's own control, so returning puts focus back
        // where the person was typing or choosing.
        state = Object.freeze({
          ...state,
          permissionReturn: Object.freeze({
            ...state.permissionReturn,
            ...(focused === undefined ? {} : { focus: focused }),
          }),
        });
      }
      const performed = yield* perform(
        transition.intent,
        current,
        execution,
        options,
        wakes,
        // The facts the reduction just decided on, not a fresh read: the slot
        // is reserved against the text the person actually submitted.
        draftFacts(),
        admitting,
        reopening,
        {
          owner: sidekick,
          delegations,
          reference(accept, reference): void {
            const pending = referenceWait;
            if (
              pending === undefined ||
              pending.id !== reference ||
              state.recovering?.reference !== reference
            ) {
              return;
            }
            pending.settle(
              accept ? Ok(undefined) : Err(new Error("The conversation switch was cancelled.")),
            );
          },
          startNewChat(conversation): void {
            if (
              !sidekick.reading.ok ||
              sidekick.reading.value.active !== conversation ||
              !sidekick.recoveryPending ||
              state.recovering?.conversation !== conversation ||
              state.recovering.canStartNewChat !== true ||
              referenceWait !== undefined
            ) {
              return;
            }
            const attached = options.headless?.handoffReference !== undefined;
            const text = state.message;
            if (attached && text.trim().length === 0) {
              sidekickReports.push({
                kind: "refused",
                refusal: "Enter a new instruction in Message to switch chats.",
              });
              return;
            }
            if (attached && new TextEncoder().encode(text).length > 65536) {
              sidekickReports.push({
                kind: "refused",
                refusal: "A Sidekick message may contain at most 65536 UTF-8 bytes.",
              });
              return;
            }
            const instruction: Instruction | undefined = attached
              ? { from: "composer", message: state.revisions.message, draft: state.revisions.draft }
              : undefined;
            const taken = admissions.configure("recover", conversation, instruction);
            if (!taken.ok) {
              sidekickReports.push({ kind: "refused", refusal: taken.error.message });
              return;
            }
            dispatch.hold();
            const exchange = dispatch.current;
            const job = taken.value;
            const reportRecovery = (refusal?: string): void => {
              recoveryReports.push({ conversation, refusal, canStartNewChat: true });
            };
            const current = () =>
              admissions.configuration === job &&
              (state.route.sidekick === undefined || state.route.sidekick === conversation) &&
              (instruction === undefined || state.revisions.message === instruction.message);
            job.task = renderingOwner.run(function* () {
              let switched = false;
              yield* ensure(function* () {
                admissions.releaseConfiguration(job);
                if (switched && dispatch.queue.pending.length === 0) {
                  yield* dispatch.start();
                }
                referenceWait = undefined;
                wakes.send({ kind: "session" });
              });
              if (exchange !== undefined) {
                yield* exchange.cancel();
              }
              if (
                !current() ||
                !sidekick.reading.ok ||
                sidekick.reading.value.active !== conversation
              ) {
                return;
              }
              if (!attached) {
                const eligible = yield* sidekick.prepareLocalReplacement(conversation, current);
                if (!eligible.ok) {
                  recoveryReports.push({
                    conversation,
                    refusal: eligible.error.message,
                    canStartNewChat: eligible.error instanceof SidekickContinuationUnavailable,
                  });
                  return;
                }
                const findings = yield* reconcileSubmits();
                if (!findings.ok) {
                  reportRecovery(findings.error.message);
                  return;
                }
                const ready = yield* sidekick.prepareLocalReplacement(conversation, current);
                if (!ready.ok) {
                  recoveryReports.push({
                    conversation,
                    refusal: ready.error.message,
                    canStartNewChat: ready.error instanceof SidekickContinuationUnavailable,
                  });
                  return;
                }
                const selected = yield* sidekick.select(sidekick.agent, current);
                if (!selected.ok) {
                  reportRecovery(selected.error.message);
                } else {
                  switched = true;
                  if (state.route.sidekick === conversation) {
                    state = { ...state, route: { ...state.route, sidekick: undefined } };
                  }
                }
                return;
              }
              const initial = yield* sidekick.reviewRecovery();
              if (!initial.ok) {
                reportRecovery(initial.error.message);
                return;
              }
              const review = initial.value;
              const findings = yield* reconcileSubmits();
              if (!findings.ok) {
                reportRecovery(findings.error.message);
                return;
              }
              const reconciled = yield* sidekick.reviewRecovery();
              if (!reconciled.ok) {
                reportRecovery(reconciled.error.message);
                return;
              }
              const resolvedControls = new Set(
                findings.value.map((one) => `${one.intent.response}\0${one.intent.order}`),
              );
              const expectedControls = review.controls.filter(
                (one) => !resolvedControls.has(`${one.response}\0${one.order}`),
              );
              if (
                reconciled.value.conversation !== review.conversation ||
                JSON.stringify(reconciled.value.requests) !== JSON.stringify(review.requests) ||
                JSON.stringify(reconciled.value.controls) !== JSON.stringify(expectedControls)
              ) {
                reportRecovery(
                  "The recovery target changed during Submit reconciliation. Review it again.",
                );
                return;
              }
              const result = yield* sidekick.recover(reconciled.value, text, true, {
                current,
                acknowledge: true,
                ...(options.headless?.handoffReference === undefined
                  ? {}
                  : {
                      *handoff(decision, activate) {
                        const handoff = options.headless?.handoffReference;
                        if (handoff === undefined || execution.chat.form !== "paired") {
                          return Err(new Error("The child reference owner is unavailable."));
                        }
                        const answer = yield* handoff(
                          {
                            decision: decision.id,
                            previous: decision.conversation,
                            next: decision.target,
                          },
                          function* (reference) {
                            if (execution.chat.form !== "paired") {
                              return Err(new Error("The recovery history is unavailable."));
                            }
                            if (!current()) {
                              return Err(
                                new Error(
                                  "The reviewed target changed before reference publication was recorded.",
                                ),
                              );
                            }
                            const offered = {
                              kind: "recovery-reference",
                              conversation: decision.conversation,
                              decision: decision.id,
                              previous: decision.conversation,
                              next: decision.target,
                              sessionId: reference.sessionId,
                              phase: "offered",
                            };
                            const parsed = recoveryReference.parse(offered);
                            yield* execution.chat.writer.append(parsed);
                            const wait = withResolvers<Result<void>>();
                            referenceWait = { id: reference.sessionId, settle: wait.resolve };
                            recoveryReports.push({
                              conversation,
                              reference: reference.sessionId,
                            });
                            wakes.send({ kind: "session" });
                            const acknowledged = yield* wait.operation;
                            if (!acknowledged.ok) {
                              return acknowledged;
                            }
                            if (!current()) {
                              return Err(
                                new Error(
                                  "The displayed reference no longer belongs to the reviewed instruction.",
                                ),
                              );
                            }
                            yield* execution.chat.writer.append({
                              ...parsed,
                              phase: "acknowledged",
                            });
                            return yield* activate();
                          },
                        );
                        return answer.ok ? Ok(undefined) : answer;
                      },
                    }),
              });
              const selected = sidekick.reading;
              switched = selected.ok && selected.value.active !== conversation;
              if (switched && state.route.sidekick === conversation) {
                state = { ...state, route: { ...state.route, sidekick: undefined } };
              }
              reportRecovery(result.ok ? undefined : result.error.message);
              wakes.send({ kind: "session" });
            });
          },
          sendRecovery(text, held): void {
            const reading = sidekick.reading;
            if (!reading.ok || reading.value.active === undefined) {
              sidekickReports.push({
                kind: "refused",
                refusal: reading.ok
                  ? "There is no current recovery target."
                  : reading.error.message,
              });
              return;
            }
            const conversation = reading.value.active;
            renderingOwner.run(function* () {
              yield* SidekickRecoveryCurrent.set(
                () =>
                  state.revisions.message === held.message &&
                  (state.route.sidekick === undefined || state.route.sidekick === conversation),
              );
              const sent = yield* dispatch.send(text, held);
              if (!sent.ok) {
                if (!skipCompletionNotice(sent.error)) {
                  sidekickReports.push({ kind: "refused", refusal: sent.error.message });
                }
                if (sidekick.recoveryPending) {
                  const safe = yield* sidekick.inspectContinuation();
                  if (!safe.ok && referenceWait === undefined) {
                    recoveryReports.push({
                      conversation,
                      refusal: safe.error.message,
                      canStartNewChat: safe.error instanceof SidekickContinuationUnavailable,
                    });
                  }
                }
                wakes.send({ kind: "session" });
                return;
              }
              // It waits its turn, so Message is free for the next instruction.
              if (sent.value.snapshot.state === "queued") {
                state = acceptedInstruction(state, held);
                wakes.send({ kind: "session" });
              }
              const completed = yield* sent.value.completion;
              if (!completed.ok) {
                if (
                  completed.error instanceof SidekickContinuationUnavailable &&
                  referenceWait === undefined
                ) {
                  recoveryReports.push({
                    conversation,
                    refusal: completed.error.message,
                    canStartNewChat: true,
                    restoreMessage: { text, held },
                  });
                } else if (!skipCompletionNotice(completed.error)) {
                  sidekickReports.push({ kind: "refused", refusal: completed.error.message });
                }
                wakes.send({ kind: "session" });
              }
            });
          },
          retryLoop: sidekick.retryLoop,
          dispatch,
          refuse(refusal: string): void {
            sidekickReports.push({ kind: "refused", refusal });
          },
          asked: askedBy,
          accepted(held): void {
            state = acceptedInstruction(state, held);
          },
          *admit(kind, conversation, work): Operation<string | undefined> {
            const busy = admissions.occupied(kind);
            if (busy !== undefined) {
              return busy;
            }
            // The conversation it names has to be the one this owner is
            // continuing, checked before the job starts rather than stored and
            // trusted: a drawer opened for one conversation cannot be applied
            // to another, and a reply that finished and opened a new one while
            // somebody was reaching for Apply would otherwise be configured by
            // it.
            if (conversation !== undefined) {
              const known = sidekick.reading;
              if (!known.ok || known.value.active !== conversation) {
                return "the Sidekick is no longer on that conversation.";
              }
            }
            // Reserved before the spawn, so nothing between the check above and
            // the task below can take the job.
            const reserved = admissions.configure(kind, conversation);
            if (!reserved.ok) {
              return reserved.error.message;
            }
            const job = reserved.value;
            job.task = yield* spawn(function* (): Operation<void> {
              try {
                yield* work();
              } finally {
                admissions.releaseConfiguration(job);
                wakes.send({ kind: "session" });
              }
            });
            return undefined;
          },
          inspected(conversation, model, read): void {
            sidekickReports.push({ kind: "inspected", conversation, model, read });
          },
          unavailable(conversation, reason): void {
            sidekickReports.push({ kind: "unavailable", conversation, reason });
          },
          saved(conversation, revision, answer): void {
            sidekickReports.push({ kind: "saved", conversation, revision, answer });
          },
          replaced(conversation, revision, answer): void {
            sidekickReports.push({ kind: "replaced", conversation, revision, answer });
          },
          retrying(
            conversation,
            message,
          ): Result<{ text: string; held: Instruction; options?: SidekickSendOptions }> {
            const known = sidekick.reading;
            if (!known.ok) {
              return known;
            }
            const saved = retryable(known.value, conversation, message);
            if (!saved.ok) {
              return saved;
            }
            // The same one cycle a Send takes, at the draft revision this
            // instruction was given at: a retry is an explicit instruction, so
            // it acknowledges before a reply's fill under the existing rule.
            const held: Instruction = {
              message: state.revisions.message,
              draft: state.revisions.draft,
              // Out of the history, not out of the box: this acknowledgement
              // clears no message text, because it never carried any.
              from: "saved",
              conversation,
            };
            const question = known.value.requests.find(
              (request) => request.conversation === conversation && request.message === message,
            )?.question;
            return Ok({
              text: saved.value,
              held,
              ...(question === undefined
                ? {}
                : { options: { display: question.display, answerOnly: true } }),
            });
          },
        },
        (refusal: string): void => {
          sidekickReports.push({ kind: "refused", refusal, owner: "round" });
        },
        requestClipboardCopy,
      );
      if (performed.answered !== undefined) {
        // The question took it, so the drawer that was asking is over. The model
        // here is the history without this answer in it yet, which is what makes
        // the record it adds recognisable.
        state = answered(state, reading.model, performed.answered);
      }
      if (performed.settled !== undefined) {
        // The authority answered it, so the request is gone and the drawer over it
        // goes too.
        state = permissionSettled(state, performed.settled);
      }
      if (performed.messages !== undefined) {
        // Still the same question, and every value stays where it was typed.
        state = answerRefused(state, current.overlay.question?.form, performed.messages);
      }
      if (performed.askingAnswered === true) {
        // The question took it, so the form is over and its drawer with it.
        // Focus goes back to the box: the answer control has gone, and the
        // Sidekick's own composer is where somebody is next.
        state = Object.freeze({
          ...state,
          asking: undefined,
          restore: Object.freeze({ kind: "message" }),
          refusal: undefined,
        });
      }
      if (performed.askingMessages !== undefined) {
        // Still the same question, and every value stays where it was typed.
        state = askingRefused(
          state,
          { sidekick: sidekickReading(state) },
          performed.askingMessages,
        );
      }
      if (performed.refusal !== undefined) {
        const kind = transition.intent.kind;
        const sidekick =
          kind === "send-message" ||
          kind === "retry-message" ||
          kind === "retry-loop" ||
          kind === "delegate-permission";
        state = Object.freeze({
          ...state,
          refusal: performed.refusal,
          refusalOwner: sidekick ? "sidekick" : "round",
        });
        refusedByReadiness = performed.refusedByReadiness === true;
      } else if (state.refusal === undefined) {
        // The action was taken, or refused for its own reasons and then cleared.
        // Either way whatever the readiness last refused is not what is showing.
        refusedByReadiness = false;
      }
      if (claimsFocus(before, state)) {
        claimed = true;
      }
      if (
        performed.remounted === true ||
        (tabs.length > 0 &&
          (state.sidekickTab !== before.sidekickTab || action?.kind === "select-sidekick-tab")) ||
        (state.draftOpen === true) !== (before.draftOpen === true) ||
        (state.draftOpen === true && (state.draft.length === 0) !== (before.draft.length === 0)) ||
        state.documentLeft !== before.documentLeft ||
        (movesWithinQuestion(before, state) && event.kind !== "pointer")
      ) {
        // Before this call returns, so the next event of the burst is dispatched
        // against the controls that are now offered rather than the ones that
        // were. Waiting for the end-of-batch paint is too late: the key that
        // reaches for the new control has already been taken out of the queue.
        // Opening or closing the Round editor changes the offer in the
        // reduction alone, with nothing performed to report it. Enter in a
        // question's form moves focus the same way, and a password typed right
        // behind it must not land in the field it left.
        const admitted = yield* remount();
        if (movesWithinQuestion(before, state)) {
          settleRoundFormOffset(admitted);
        }
        claimed = false;
        if (tabs.length > 0 || movesWithinQuestion(before, state) || claimsFocus(before, state)) {
          focused = keyOfFocus(tree);
        }
      } else if (wheeled !== undefined && size !== undefined && geometry !== NOTHING_ADMITTED) {
        // Read after `perform`, so anything it changed is a miss.
        const window = geometry.windows.get(wheeled.window);
        if (state === before) {
          wheelGeometry = { state, size, focused, admission: geometry };
        } else if (
          state === transition.state &&
          window !== undefined &&
          movedOnlyAWindow(before, state)
        ) {
          const from =
            wheeled.window === SIDEKICK_TAB_WINDOW && state.sidekickTab !== undefined
              ? (state.tabOffsets?.get(state.sidekickTab) ?? window.from)
              : wheelDestination(window, wheeled.direction, wheeled.window);
          const count = Math.min(window.capacity, Math.max(0, window.total - from));
          const windows = new Map(geometry.windows);
          windows.set(
            wheeled.window,
            Object.freeze({
              ...window,
              from,
              count,
              less: from > 0,
              more: from + count < window.total,
            }),
          );
          wheelGeometry = {
            state,
            size,
            focused,
            admission: Object.freeze({ ...geometry, windows }),
          };
        }
      }
      return performed.exited === true;
    }

    /**
     * Keep a committed frame's geometry for the first wheel tick after it.
     *
     * That frame was composed from the state, reading, focus and size the next
     * tick would measure, so its admission is the one that measurement would
     * produce — while nothing has changed since. Only a frame that settled is
     * kept: one whose focus moved under it, one carrying focus hints the input
     * view does not have, and a broken reading's refusal all differ from what
     * the tick would measure.
     */
    function keepCommitted(committed: ReplPainted): void {
      const view = committed.view;
      frameAt = view.frameAt;
      wheelGeometry =
        broken === undefined &&
        view.focusHints === undefined &&
        view.state === state &&
        view.focused === focused &&
        focused === keyOfFocus(tree)
          ? { state, size: view.size, focused, admission: committed.admission }
          : undefined;
    }

    let focused: string | undefined;
    /**
     * A reduction asked for focus that no mount has granted yet. Keys and text
     * go to the focused control, so that focus is mounted as the next of them
     * is delivered; a press is resolved against the frame that was drawn, so
     * it leaves that frame standing.
     */
    let claimed = false;
    let committedFrame: ReplCommittedFrame | undefined;
    type ActiveDrag =
      | {
          readonly kind: "readable";
          readonly hit: ReplReadableHit;
          readonly anchorAt: ReplPointerAt;
          current: ReplSelectionPoint;
          moved: boolean;
          readonly pendingTarget: ReplInputEvent | undefined;
        }
      | {
          readonly kind: "editor";
          readonly hit: ReplEditorHit;
          readonly anchorAt: ReplPointerAt;
          moved: boolean;
        };
    let activeDrag: ActiveDrag | undefined;
    /**
     * The control whose press just put a question in place, and until when a
     * second press on it is the rest of the same double-click rather than an
     * answer drawn where it was.
     */
    let askedAt: { readonly bounds: ReplBounds; readonly until: number } | undefined;
    /**
     * The questions standing now, each editor's apart: the draft's stays while
     * its editor is hidden, so a document can ask beside it.
     */
    const askedQuestions = () => {
      const document = documents?.current;
      return {
        draft: state.confirmingDiscard === true,
        document:
          document?.prompting === true
            ? `${document.loaded}:${document.controls.map(({ id }) => id).join(",")}`
            : undefined,
      };
    };
    /**
     * Act on a press, and hold off a second press on the same control if it
     * put a new question in place — one asked over another included. One
     * question answered while another stands puts nothing new in place.
     */
    function* actPressed(event: ReplInputEvent, at: ReplPointerAt): Operation<boolean> {
      const before = askedQuestions();
      const bounds = event.kind === "pointer" ? rendered?.map.regionOf(event.target) : undefined;
      const departs = yield* act(event);
      const after = askedQuestions();
      if (
        (after.draft && !before.draft) ||
        (after.document !== undefined && after.document !== before.document)
      ) {
        askedAt = {
          bounds: bounds ?? { x: at.column, y: at.row, width: 1, height: 1 },
          until: (yield* ReplClock.operations.now()) + DOUBLE_CLICK_SECONDS,
        };
      }
      return departs;
    }
    /**
     * What a press on the text does while its question stands: it answers Cancel,
     * with the caret where the press landed. Mounted at once, because keys sent
     * before the next frame are delivered to what is mounted.
     */
    function* cancelAsked(hit: ReplEditorHit): Operation<void> {
      if (hit.purpose === "draft" && state.confirmingDiscard === true) {
        state = Object.freeze({
          ...state,
          confirmingDiscard: false,
          draftCaret: caretFor(state.draft, {
            value: state.draft,
            offset: hit.cell.start,
            ...(hit.cell.backward ? { backward: true } : {}),
          }),
          restore: Object.freeze({ kind: "reveal" as const, key: "footer:input" }),
        });
      } else if (hit.purpose === "document" && documents?.current?.prompting === true) {
        yield* keepDocumentText();
        documents.edit({
          kind: "move-caret",
          caret: {
            value: hit.editor.caret.value,
            offset: hit.cell.start,
            ...(hit.cell.backward ? { backward: true } : {}),
          },
        });
      } else {
        return;
      }
      yield* remount();
    }
    /**
     * The document's question answered Cancel by going back to its text. A
     * step that waited on the question ends here, as choosing anywhere else
     * ends it: the text was chosen over the Round editor it would reopen.
     */
    function* keepDocumentText(): Operation<void> {
      if (documents === undefined) {
        return;
      }
      yield* documents.use("keep");
      state = documentControlled(state, documents.current, "keep");
      const history = state.backForward;
      if (history?.pending !== undefined) {
        state = Object.freeze({ ...state, backForward: arrivedAt(history, history.at) });
      }
    }
    /**
     * Focus that moves into an editor's text while its question stands, by Tab
     * or a shortcut, answers Cancel: the person is editing again, and the next
     * key reaches the text rather than a question left behind it. Focus already
     * there when the question was asked by a press is not an arrival.
     */
    let focusSeen: string | undefined;
    function* answerByFocus(): Operation<boolean> {
      const here = keyOfFocus(tree);
      const arrived = here !== focusSeen;
      focusSeen = here;
      if (!arrived) {
        return false;
      }
      if (here === "footer:input" && state.confirmingDiscard === true) {
        state = Object.freeze({ ...state, confirmingDiscard: false });
      } else if (here === DOCUMENT_INPUT && documents?.current?.prompting === true) {
        yield* keepDocumentText();
      } else {
        return false;
      }
      yield* remount();
      return true;
    }
    /** When a selection being made with the keyboard counts as chosen. */
    let selectionSettlesAt: number | undefined;
    let followHover: ReplPointerAt | undefined;
    let copyReceipt: { readonly label: string; readonly expiresAt: number } | undefined;
    let copyGeneration = 0;
    let copyTask: Task<void> | undefined;
    function* cancelClipboardCopy(): Operation<void> {
      copyGeneration += 1;
      copyReceipt = undefined;
      const running = copyTask;
      copyTask = undefined;
      if (running !== undefined) {
        yield* running.halt();
      }
    }
    function* requestClipboardCopy(text: string): Operation<void> {
      if (text.length === 0) {
        return;
      }
      yield* cancelClipboardCopy();
      const token = copyGeneration;
      copyTask = yield* renderingOwner.spawn(function* () {
        try {
          const outcome = yield* ReplClipboard.operations.write(text);
          if (token !== copyGeneration) {
            return;
          }
          if (outcome.ok && outcome.value.kind === "confirmed") {
            const now = yield* ReplClock.operations.now();
            if (token !== copyGeneration) {
              return;
            }
            copyReceipt = {
              label: copyReceiptLabel(text),
              expiresAt: now + COPY_RECEIPT_SECONDS,
            };
            wakes.send({ kind: "session" });
          }
        } finally {
          if (token === copyGeneration) {
            copyTask = undefined;
          }
        }
      });
    }
    function updateEditorSelection(hit: ReplEditorHit, at: ReplPointerAt): void {
      const currentCell = editorCellAt(hit.editor, hit.firstRow, hit.left, hit.bounds, at);
      const forward = currentCell.start >= hit.cell.start;
      const anchor = forward ? hit.cell.start : hit.cell.end;
      const offset = forward ? currentCell.end : currentCell.start;
      if (hit.purpose === "draft") {
        state = Object.freeze({
          ...state,
          draftCaret: caretFor(state.draft, { value: state.draft, offset, anchor }),
        });
      } else if (hit.purpose === "document") {
        const { value } = hit.editor.caret;
        documents?.edit({ kind: "move-caret", caret: { value, offset, anchor } });
      } else {
        state = Object.freeze({
          ...state,
          messageCaret: caretFor(state.message, { value: state.message, offset, anchor }),
        });
      }
    }
    function currentOverlay(): ReplFrameOverlay | undefined {
      const highlights =
        activeDrag?.kind === "readable" && activeDrag.moved
          ? readableHighlights(activeDrag.hit.rows, activeDrag.hit.anchor, activeDrag.current)
          : undefined;
      const receipt = copyReceipt?.label;
      if (highlights === undefined && receipt === undefined && followHover === undefined) {
        return undefined;
      }
      return {
        ...(followHover && { followHover }),
        ...(highlights === undefined ? {} : { highlights }),
        ...(receipt === undefined ? {} : { copyReceipt: receipt }),
      };
    }
    function rememberCommitted(painted: ReplPainted | undefined): void {
      committedFrame =
        painted === undefined
          ? undefined
          : {
              view: painted.view,
              context: painted.context,
              manifest: painted.manifest,
              rendered: painted.rendered,
              nodeByKey: painted.nodeByKey,
            };
    }
    // Composed per frame: every branch below leaves `state` and `reading` such
    // that this reproduces the view it resolved, at whatever size the terminal
    // turns out to be when the frame is drawn. It recomposes from the reading
    // that was resolved, never from the session again: a resize between
    // resolution and commit would otherwise pair this content with navigation
    // taken from a later snapshot.
    let broken: Error | undefined;
    let focusPrefix = false;
    const compose: ReplCompose = function* (at): Operation<ReplView> {
      // Route the first narrow frame before reconciliation can remove Message.
      const previous = rendered === undefined ? undefined : profileFor(rendered.size);
      const route =
        (previous === "wide" || previous === "medium") &&
        profileFor(at) === "narrow" &&
        (keyOfFocus(tree) === "sidekick:message" ||
          keyOfFocus(tree) === "sidekick:configure" ||
          presenting?.kind === "configure")
          ? shortcutRoute(state.route, MESSAGE_REGION.key, true)
          : state.route;
      // Another drawer size can place the same option on a different row. Read
      // from the frame on screen, because the terminal may change size before
      // its resize event is taken and a frame drawn between the two must not
      // drop the option holding focus.
      const holding = keyOfFocus(tree);
      const restore =
        state.restore === undefined &&
        rendered !== undefined &&
        (rendered.size.columns !== at.columns || rendered.size.rows !== at.rows) &&
        holding?.startsWith("drawer:permission:") === true
          ? Object.freeze({ kind: "reveal" as const, key: holding })
          : state.restore;
      const candidate =
        route === state.route && restore === state.restore ? state : { ...state, route, restore };
      const built =
        broken === undefined
          ? build(candidate, reading, at, sidekickReading(state))
          : errorPage(state, broken, at);
      // A new size can turn Source and Output from tabs into two sides or back.
      // The one that was being read keeps focus.
      const side =
        candidate.restore === undefined && committedFrame !== undefined
          ? keepingFocus(committedFrame.view, built, holding)
          : undefined;
      const rawView =
        side === undefined
          ? built
          : withView(built, { state: { ...candidate, restore: { kind: "reveal", key: side } } });
      const view = tabs.length === 0 ? rawView : withTabs(rawView, true);
      const canShowHints =
        view.refusal === undefined && profileFor(at) !== "too-small" && !inputHeld(view);
      const focusHints = focusPrefix && canShowHints ? yield* offeredShortcuts(view) : undefined;
      return withView(view, {
        // The inherited renderer has already drawn startup. The live tree still
        // owns an initial focus claim until its first presentation succeeds.
        ...(coldTerminal === undefined ? {} : { initialPresentation: presentedAt === undefined }),
        ...(liveScreen === undefined ? {} : { detachable: true }),
        ...(focusHints === undefined ? {} : { focusHints }),
      });
    };
    const interrupted = new Error(RESTORE_INTERRUPTED);
    const presentationScreen: ReplScreen =
      firstLiveInterrupt === undefined
        ? screen
        : {
            ...screen,
            *present(bytes, size) {
              if (presentedAt !== undefined) {
                return yield* screen.present(bytes, size);
              }
              if (ending) {
                throw interrupted;
              }
              // EOF during the write still allows an ordinary exit. Only an
              // early Control-C cancels this presentation.
              yield* race([
                (function* () {
                  yield* firstLiveInterrupt.operation;
                  throw interrupted;
                })(),
                (function* () {
                  yield* screen.present(bytes, size);
                  presentedAt = showing();
                })(),
              ]);
            },
          };
    function* paintCurrent() {
      return yield* paint(
        frames,
        tree,
        yield* rendering(),
        presentationScreen,
        compose,
        fits,
        chatFits,
        messageFits,
        guidanceFits,
        draftFits,
        queueFits,
        draftWindow,
        currentOverlay(),
      );
    }
    // The unfinished final entry continues once the head is presented: on the
    // first frame of an ordinary open, and only after a return to the head from
    // a frozen position, which starts nothing itself.
    let headPresented = false;
    function* draw(): Operation<ReplPainted | undefined> {
      wheelGeometry = undefined;
      const painted = yield* liveScreen === undefined
        ? paintCurrent()
        : liveScreen.draw(paintCurrent);
      if (painted !== undefined && !headPresented && state.route.at === undefined) {
        headPresented = true;
        yield* session.resumeUnfinished();
      }
      return painted;
    }
    let observedPass = 0;
    let observedEvents: { event: ReplScreenEvent; accepted: boolean }[] = [];
    const observer = options.headless?.observeInputPass;
    const observePass = (phase: ReplInputPass["phase"]): void => {
      if (liveScreen !== undefined) {
        observer?.({
          phase,
          execution: execution.id,
          view: liveScreen,
          pass: observedPass,
          generation: liveScreen.generation,
          events: [...observedEvents],
        });
      }
    };
    if (observer !== undefined) {
      yield* ensure(() => observePass("ended"));
    }
    if (observer !== undefined) {
      observedPass++;
      observePass("start");
    }
    if (liveScreen === undefined && documentTarget === undefined) {
      let focusMessage = options.location === undefined;
      if (
        !focusMessage &&
        state.message === "" &&
        // An explicit Sidekick reading has the same composer on either landing.
        encodeLocation({ ...state.route, view: undefined }) ===
          encodeLocation({
            ...initialRoute(execution.id),
            surface:
              state.route.surface === "sessions" && state.route.view === "sidekick"
                ? "sessions"
                : "entries",
          }) &&
        reading.model.entries.at(-1)?.settled !== false &&
        unresolved.length === 0 &&
        !sidekick.recoveryPending
      ) {
        const saved = sidekick.reading;
        if (saved.ok) {
          const { active, requests, turns } = saved.value;
          const request = requests.findLast((one) => one.conversation === active);
          const turn =
            request?.turn === undefined
              ? undefined
              : turns.findLast((one) => one.conversation === active && one.turn === request.turn);
          focusMessage =
            turn?.status === "completed" &&
            turn.reply !== undefined &&
            turn.reply.failure === undefined;
        }
      }
      const opening = state.route.tab;
      if (
        opening !== undefined &&
        state.route.drawers.length === 0 &&
        sidesShown(yield* inputView(state, yield* screen.size()))
      ) {
        state = { ...state, restore: { kind: "reveal", key: `round-tab:${opening}` } };
      } else if (focusMessage) {
        yield* focusShortcut("1", true);
      }
    }
    let first: ReplPainted | undefined;
    try {
      first = yield* draw();
    } catch (error) {
      if (error === interrupted) {
        return Err(interrupted);
      }
      throw error;
    }
    // Only a frame that finished presenting can have put a message box in front
    // of anybody; keys that arrived while it was being drawn still end here.
    if (first !== undefined) {
      presentedAt = showing();
    }
    rendered = first?.rendered;
    rememberCommitted(first);
    presenting = first === undefined ? undefined : presentedDrawer(first.view);
    // The first frame has the same obligation as every other one: draw again
    // only if the tree settled focus somewhere the frame did not mark.
    const settled = keyOfFocus(tree);
    if (first !== undefined && settled !== focused) {
      focused = settled;
      const marked = yield* draw();
      if (marked === undefined) {
        focused = keyOfFocus(tree);
      }
      rendered = marked?.rendered;
      rememberCommitted(marked);
      presenting = marked === undefined ? undefined : presentedDrawer(marked.view);
    }
    if (observer !== undefined && rendered !== undefined && liveScreen?.connected) {
      observePass("complete");
    }

    let formQuestion = current.overlay.question;
    /** The pending permission requests already presented, or offered while occupied. */
    const presentedRequests = new Set<string>();
    visibleWindows = first?.admission.windows;
    let activitySecond =
      first === undefined ? undefined : nextActivitySecond(first.view, first.admission);
    while (true) {
      const receiptExpiry = copyReceipt?.expiresAt;
      const due = [activitySecond, receiptExpiry, selectionSettlesAt].filter(
        (one) => one !== undefined,
      );
      const second = due.length === 0 ? undefined : Math.min(...due);
      const taken = yield* second === undefined
        ? wakes.take()
        : race([
            wakes.take(),
            (function* () {
              const now = yield* ReplClock.operations.now();
              yield* ReplClock.operations.wait(Math.max(0, second - now));
              return undefined;
            })(),
          ]);
      if (taken?.length === 0) {
        return Ok({ location: exitLocation(state), refusal: undefined });
      }
      let expiredReceipt = false;
      if (
        copyReceipt !== undefined &&
        (yield* ReplClock.operations.now()) >= copyReceipt.expiresAt
      ) {
        copyReceipt = undefined;
        expiredReceipt = true;
      }
      let selectionSettled = false;
      if (
        selectionSettlesAt !== undefined &&
        (yield* ReplClock.operations.now()) >= selectionSettlesAt
      ) {
        selectionSettlesAt = undefined;
        selectionSettled = true;
      }
      if (observer !== undefined) {
        observedPass++;
        observedEvents = [];
        observePass("start");
      }

      if (liveScreen !== undefined && generation !== liveScreen.generation) {
        yield* cancelClipboardCopy();
        yield* releaseRenderer();
        generation = liveScreen.generation;
        focusPrefix = false;
        rendered = undefined;
        committedFrame = undefined;
        activeDrag = undefined;
        presenting = undefined;
        wheelGeometry = undefined;
      }
      if (taken?.some((wake) => wake.kind !== "screen" || wake.event.kind !== "wheel")) {
        // Whatever woke beside the wheel has already changed what a tick would
        // measure, even when its wake is queued after the tick.
        wheelGeometry = undefined;
      }

      // What stands now, to return to if what is attempted does not resolve.
      const standing = state;
      let ended = false;
      /** Whether the person asked to leave, as opposed to input having ended. */
      let departing = false;
      let skipFrame = taken !== undefined && !expiredReceipt && !selectionSettled;
      for (const wake of taken ?? []) {
        // Leaving was decided earlier in this batch, and everything after it is
        // input that arrived before the decision. A wake reader hands over
        // everything the terminal had, so a submission typed ahead of the
        // interrupt is in the same batch as it — and acting on one would start an
        // entry, answer a question or settle a permission on behalf of somebody
        // who has already asked to stop. The decision is enforced here because
        // this is the only place that sees the rest of the batch.
        if (departing) {
          break;
        }
        if (yield* answerByFocus()) {
          skipFrame = false;
        }
        if (wake.kind !== "screen" || wake.event.kind !== "wheel") {
          // Anything else may move what the next measurement reads.
          wheelGeometry = undefined;
        }
        if (wake.kind === "screen") {
          const accepted = liveScreen === undefined || liveScreen.accepts(wake.event);
          if (observer !== undefined) {
            observedEvents.push({ event: wake.event, accepted });
          }
          if (!accepted) {
            if (wake.event.kind === "pointer-up") {
              // A stale release cancels an active drag without acting on unapplied coordinates.
              if (activeDrag !== undefined) {
                activeDrag = undefined;
                skipFrame = false;
              }
              continue;
            }
            // An unsourced disconnect resize must still reach liveScreen cleanup.
            skipFrame = false;
            continue;
          }
        }
        const hadFollowHover = followHover !== undefined;
        if (wake.kind === "screen" && wake.event.kind !== "pointer-move") {
          followHover = undefined;
        }
        if (wake.kind === "session") {
          skipFrame = false;
          if (wake.arrivals !== undefined && wake.arrivals.length > 0) {
            yield* consultArrivals(wake.arrivals);
          }
          // At the route's own position: a session opened at an earlier
          // position publishes that prefix, and the route may have returned
          // to the head since.
          const refreshed = yield* reproject(state, reading, current);
          if (refreshed.broken === undefined) {
            reading = refreshed.reading;
          }
        } else if (wake.event.kind === "eof") {
          skipFrame = false;
          activeDrag = undefined;
          ended = true;
        } else if (wake.event.kind === "resize") {
          skipFrame = false;
          activeDrag = undefined;
          renderer?.resize(wake.event.size);
          renderer?.invalidate();
        } else if (wake.event.kind === "wheel") {
          skipFrame = false;
          activeDrag = undefined;
          focusPrefix = false;
          const size = yield* screen.size();
          const valid =
            rendered !== undefined &&
            size.columns === rendered.size.columns &&
            size.rows === rendered.size.rows;
          if (errorDetails !== undefined && committedFrame !== undefined) {
            errorDetails = detailsScrolled(
              errorDetails,
              wake.event.direction === "up" ? "Up3" : "Down3",
              committedFrame,
            );
            continue;
          }
          const aimed =
            !valid || rendered === undefined
              ? undefined
              : resolveWheel(rendered, wake.event.at, wake.event.direction);
          if (aimed !== undefined) {
            if (yield* act(aimed)) {
              departing = true;
            }
          }
        } else if (wake.event.kind === "pointer") {
          const repeated =
            askedAt !== undefined &&
            (yield* ReplClock.operations.now()) < askedAt.until &&
            containsPoint(askedAt.bounds, wake.event.at);
          askedAt = undefined;
          if (repeated) {
            continue;
          }
          const hadFocusPrefix = focusPrefix;
          const hadHighlight = activeDrag?.kind === "readable" && activeDrag.moved;
          focusPrefix = false;
          // Resolved only against the frame that produced these coordinates. A
          // stale frame, a node the tree has removed and a target behind a drawer
          // all reach nothing, and the drop happens without an action.
          const size = yield* screen.size();
          const valid =
            rendered !== undefined &&
            committedFrame !== undefined &&
            size.columns === rendered.size.columns &&
            size.rows === rendered.size.rows;
          // Neither side holds a control of its own, so a press on one chooses it.
          const side =
            !valid || committedFrame === undefined
              ? undefined
              : sideAt(committedFrame, wake.event.at);
          const aimed =
            !valid || rendered === undefined
              ? undefined
              : side === undefined
                ? resolvePointer(rendered, wake.event.at)
                : { kind: "pointer" as const, target: side, frame: rendered.tree };
          const editorHit =
            !valid || committedFrame === undefined
              ? undefined
              : hitEditor(committedFrame, wake.event.at);
          if (editorHit !== undefined) {
            skipFrame = false;
            yield* cancelAsked(editorHit);
            activeDrag = {
              kind: "editor",
              hit: editorHit,
              anchorAt: wake.event.at,
              moved: false,
            };
            if (aimed !== undefined && focused !== editorHit.key) {
              if (yield* act(aimed)) {
                departing = true;
              }
            }
            continue;
          }
          const readableHit =
            !valid || committedFrame === undefined
              ? Ok(undefined)
              : yield* hitReadablePane(yield* rendering(), committedFrame, wake.event.at);
          if (readableHit.ok && readableHit.value !== undefined) {
            // Avoid a redundant frame before pointer-up when nothing visual changed.
            if (hadFollowHover || hadFocusPrefix || hadHighlight) {
              skipFrame = false;
            }
            activeDrag = {
              kind: "readable",
              hit: readableHit.value,
              anchorAt: wake.event.at,
              current: readableHit.value.anchor,
              moved: false,
              pendingTarget: aimed,
            };
            continue;
          }
          skipFrame = false;
          activeDrag = undefined;
          if (aimed !== undefined) {
            if (yield* actPressed(aimed, wake.event.at)) {
              departing = true;
            }
          }
        } else if (wake.event.kind === "pointer-move") {
          const size = yield* screen.size();
          if (
            rendered === undefined ||
            committedFrame === undefined ||
            size.columns !== rendered.size.columns ||
            size.rows !== rendered.size.rows
          ) {
            if (activeDrag !== undefined || followHover !== undefined) {
              skipFrame = false;
            }
            activeDrag = undefined;
            followHover = undefined;
            continue;
          }
          if (activeDrag === undefined) {
            const at = wake.event.at;
            const follow = committedFrame.nodeByKey.get("work:follow");
            const over = follow !== undefined && rendered.map.at(at.column, at.row) === follow;
            if (over !== (followHover !== undefined)) {
              skipFrame = false;
            }
            followHover = over ? at : undefined;
            continue;
          }
          skipFrame = false;
          focusPrefix = false;
          if (
            wake.event.at.column !== activeDrag.anchorAt.column ||
            wake.event.at.row !== activeDrag.anchorAt.row
          ) {
            activeDrag.moved = true;
          }
          if (!activeDrag.moved) {
            continue;
          }
          if (activeDrag.kind === "readable") {
            activeDrag.current = clampReadablePoint(activeDrag.hit.rows, wake.event.at);
          } else {
            updateEditorSelection(activeDrag.hit, wake.event.at);
          }
        } else if (wake.event.kind === "pointer-up") {
          if (activeDrag === undefined) {
            continue;
          }
          skipFrame = false;
          const drag = activeDrag;
          activeDrag = undefined;
          const size = yield* screen.size();
          const valid =
            rendered !== undefined &&
            committedFrame !== undefined &&
            size.columns === rendered.size.columns &&
            size.rows === rendered.size.rows;
          if (!valid) {
            continue;
          }
          if (
            !drag.moved &&
            (wake.event.at.column !== drag.anchorAt.column ||
              wake.event.at.row !== drag.anchorAt.row)
          ) {
            drag.moved = true;
          }
          if (drag.kind === "readable") {
            if (!drag.moved) {
              if (
                drag.pendingTarget !== undefined &&
                (yield* actPressed(drag.pendingTarget, drag.anchorAt))
              ) {
                departing = true;
              }
            } else {
              const finalPoint = clampReadablePoint(drag.hit.rows, wake.event.at);
              const copied = extractSelectedText(drag.hit.rows, drag.hit.anchor, finalPoint);
              if (copied.length > 0) {
                yield* requestClipboardCopy(copied);
              }
            }
          } else if (!drag.moved) {
            if (drag.hit.purpose === "draft" && state.draftCaret?.anchor !== undefined) {
              state = Object.freeze({
                ...state,
                draftCaret: caretFor(state.draft, {
                  value: state.draft,
                  offset: state.draftCaret.offset,
                }),
              });
            } else if (drag.hit.purpose === "document") {
              const { editor, cell } = drag.hit;
              documents?.edit({
                kind: "move-caret",
                caret: {
                  value: editor.caret.value,
                  offset: cell.start,
                  ...(cell.backward ? { backward: true } : {}),
                },
              });
            } else if (drag.hit.purpose === "message" && state.messageCaret?.anchor !== undefined) {
              state = Object.freeze({
                ...state,
                messageCaret: caretFor(state.message, {
                  value: state.message,
                  offset: state.messageCaret.offset,
                }),
              });
            }
          } else {
            updateEditorSelection(drag.hit, wake.event.at);
          }
        } else if (wake.event.kind === "input") {
          skipFrame = false;
          activeDrag = undefined;
          // A key between two presses makes them two clicks.
          askedAt = undefined;
          const delivered = wake.event.event;
          if (delivered === undefined) {
            continue;
          }
          if (claimed) {
            // A click asked for focus that no mount has granted yet. Text and
            // keys behind it in the same burst, and every check below of what
            // holds focus, are the control the click entered.
            claimed = false;
            settleRoundFormOffset(yield* remount());
            focused = keyOfFocus(tree);
          }
          if (
            selectionSettlesAt !== undefined &&
            !(delivered.kind === "key" && delivered.extend === true)
          ) {
            // The selection is finished as soon as another key is pressed, and that
            // key may be the one reaching for the button it offers.
            selectionSettlesAt = undefined;
            yield* remount();
          }
          const prefixed: boolean = focusPrefix;
          focusPrefix = false;
          if (delivered.kind === "key" && delivered.key === "Ctrl+G") {
            focusPrefix = !prefixed;
            continue;
          }
          // From anywhere, a field included, and never into the tree: where
          // Back and Forward cannot act the chord is dropped, as it always was.
          if (
            delivered.kind === "key" &&
            (delivered.key === "Alt+ArrowLeft" || delivered.key === "Alt+ArrowRight")
          ) {
            yield* travel(delivered.key === "Alt+ArrowLeft" ? "back" : "forward");
            continue;
          }
          if (
            prefixed &&
            delivered.kind === "text" &&
            !delivered.pasted &&
            /^[0-9]$/.test(delivered.text)
          ) {
            focusPrefix = (yield* focusShortcut(delivered.text)) === false;
            continue;
          }
          if (prefixed && delivered.kind === "key" && delivered.key === "Escape") {
            const size = yield* screen.size();
            if (profileFor(size) !== "too-small" && !inputHeld(yield* inputView(state, size))) {
              continue;
            }
          }
          if (
            delivered.kind === "key" &&
            delivered.key === "ArrowDown" &&
            (focused === "tab:sidekick" || focused === "tab:bindings")
          ) {
            const key = focused === "tab:sidekick" ? "sidekick:anchor" : "binding:anchor";
            state = { ...state, restore: { kind: "reveal", key } };
            yield* remount();
            focused = keyOfFocus(tree);
            continue;
          }
          // Control-C through the tree, where only the focused message box
          // handles it. Anything else leaves, and so does a screen too small to
          // draw that box or a Control-C read before its screen was presented.
          if (delivered.kind === "key" && delivered.key === "Interrupt") {
            if (
              ending ||
              unpresented.has(wake.event) ||
              profileFor(yield* screen.size()) === "too-small" ||
              (yield* act(delivered))
            ) {
              if (liveScreen === undefined) {
                ending = true;
                shutdown.resolve();
              }
              departing = true;
            }
            continue;
          }
          // A window too small to draw in shows a refusal and places no cell, so
          // the `[exit]` control a person would reach for is deliberately not in
          // the frame. Escape is the way out it offers instead, and it is taken
          // here rather than through the tree, which is still holding a screen
          // nothing can show — and would answer Escape by closing a drawer the
          // person cannot see.
          if (
            profileFor(yield* screen.size()) === "too-small" &&
            delivered.kind === "key" &&
            delivered.key === "Escape"
          ) {
            departing = true;
            continue;
          }
          if (yield* act(delivered)) {
            departing = true;
          }
        }
      }

      if (yield* answerByFocus()) {
        skipFrame = false;
      }
      if (skipFrame && !ended && !departing) {
        if (observer !== undefined && rendered !== undefined && liveScreen?.connected) {
          observePass("complete");
        }
        continue;
      }

      if (departing && liveScreen === undefined) {
        if (cancelWaitingOnExit !== undefined) {
          yield* cancelWaitingOnExit();
        }
        yield* dispatch.keepUnsent();
        departingQueue = dispatch.closeQueue();
      }

      // Before the reports, because a fill raises the draft revision and an
      // admission clears only the revision it admitted: applied in this order, a
      // reply that filled the draft while its own submission was being prepared
      // keeps what it wrote, exactly as a person typing in that window does.
      // The acknowledgement first: a reply that filled the draft did so after
      // the message that produced it was saved, so the instruction that message
      // settles is applied before the fill queued behind it. Then the fills,
      // then the admissions — a fill raises the draft revision and an admission
      // clears only the revision it admitted, so in this order a reply that
      // filled while its own submission was being prepared keeps what it wrote.
      const selected = sidekick.reading;
      const incident = selected.ok && sidekick.recoveryPending ? selected.value.active : undefined;
      if (
        incident !== recoveryInspection &&
        (incident === undefined || (dispatch.current === undefined && !sidekick.busy))
      ) {
        recoveryInspection = incident;
        if (incident !== undefined && dispatch.current === undefined && !sidekick.busy) {
          renderingOwner.run(function* () {
            const safe = yield* sidekick.inspectContinuation();
            if (
              recoveryInspection === incident &&
              referenceWait === undefined &&
              admissions.configuration === undefined &&
              (!safe.ok || options.headless?.handoffReference !== undefined)
            ) {
              recoveryReports.push({
                conversation: incident,
                refusal: safe.ok ? undefined : safe.error.message,
                canStartNewChat: safe.ok || safe.error instanceof SidekickContinuationUnavailable,
              });
              wakes.send({ kind: "session" });
            }
          });
        } else if (referenceWait === undefined) {
          state = { ...state, recovering: undefined };
        }
      }
      yield* applySidekickReports();
      const sidekickOutcome = latestSidekickOutcome();
      if (
        sidekickOutcome?.conversation !== lastSidekickOutcome?.conversation ||
        sidekickOutcome?.turn !== lastSidekickOutcome?.turn ||
        sidekickOutcome?.failed !== lastSidekickOutcome?.failed
      ) {
        lastSidekickOutcome = sidekickOutcome;
        state = {
          ...state,
          sidekickNotice: sidekickOutcome?.failed
            ? { conversation: sidekickOutcome.conversation, turn: sidekickOutcome.turn }
            : undefined,
        };
      }
      sidekickRoot.applyFills();
      applyReports();
      // And the question, once this batch has been applied: a question that
      // ended takes its form and its presentation with it, a different one
      // starts empty, and the same one keeps both — through close, tab changes,
      // History selection and resizing alike. Here rather than in a reduction
      // because publication is the owner's, not a keystroke's.
      state = askingFor(state, askingNow(), focused);
      settleTravel();

      if (liveScreen !== undefined && generation !== liveScreen.generation) {
        yield* cancelClipboardCopy();
        yield* releaseRenderer();
        generation = liveScreen.generation;
        focusPrefix = false;
        rendered = undefined;
        committedFrame = undefined;
        activeDrag = undefined;
        presenting = undefined;
      }

      if (departing && liveScreen !== undefined) {
        yield* cancelClipboardCopy();
        liveScreen.detach();
        visibleWindows = undefined;
        activitySecond = undefined;
        yield* releaseRenderer();
        rendered = undefined;
        committedFrame = undefined;
        activeDrag = undefined;
        presenting = undefined;
        continue;
      }

      if (departing) {
        yield* cancelClipboardCopy();
        // The configuration job first, before the return below unwinds the scope
        // that owns the writer and the provider. A save already reaching the
        // file is seen through to its record and this writer's memory of it; one
        // still waiting its turn is cancelled and publishes nothing.
        yield* releasing();
        // Asked for, so there is nothing more to show: the next thing this person
        // sees is their shell. Returning here unwinds the scope that owns the
        // session, the observer, every entry task, the reader and the frame
        // subscription, and joins all of them before the outcome is handed back.
        //
        // Before the frame rather than after it, because a frame is drawn on an
        // acknowledged tick and a settled screen schedules no timer — so a last
        // frame nobody will look at can wait for a tick that never comes, and a
        // person who asked to leave would still be here.
        return Ok({ location: exitLocation(state), refusal: undefined });
      }

      // A request nobody answered can still stop existing: the turn that was
      // waiting was torn down, or it published. The drawer over it can then
      // resolve to nothing, so it is withdrawn here rather than left to fail
      // resolution — and nothing claims a choice or a denial, because none was
      // made.
      if (
        state.permission !== undefined &&
        !current.agent.requests.some((request) => request.key === state.permission)
      ) {
        state = permissionWithdrawn(state);
      }

      // An outstanding Sidekick decision ends with its request: answered,
      // withdrawn or expired, the attempt is retired and its cancellation joined
      // by a task this loop owns.
      for (const [key, held] of [...delegations]) {
        const pending = current.agent.requests.find((request) => request.key === key);
        if (pending?.delegation?.state !== "asking") {
          delegations.delete(key);
          // The request's removal already invalidated the attempt; its
          // provider cancellation is joined off the frame loop.
          yield* retireDelegation(held);
        }
      }

      // A live request that needs a person opens its drawer on a free screen.
      // Presenting it answers nothing. Under another modal, or over unfinished
      // text, the request is offered instead, and it opens here once the screen
      // is free again. Each request opens itself once, so one somebody closed
      // stays closed until they ask for it.
      for (const key of [...presentedRequests]) {
        if (!current.agent.requests.some((request) => request.key === key)) {
          presentedRequests.delete(key);
        }
      }
      const arriving = current.agent.requests.find(
        (request) => !presentedRequests.has(request.key),
      );
      if (arriving !== undefined && permissionPresentable(state, focused)) {
        presentedRequests.add(arriving.key);
        const presented = reduceRepl(
          state,
          { kind: "select-permission", request: arriving.key },
          reading.model,
          liveOf(current, preparingOf(admitting), sidekickReading(state), documents?.current),
        );
        if (presented.state.refusal === undefined) {
          state = presented.state;
        }
      } else if (
        arriving !== undefined &&
        permissionPresentable(state) &&
        delegationOrigin(
          reading.model,
          liveOf(current, preparingOf(admitting), sidekickReading(state), documents?.current),
          arriving,
        ) !== undefined
      ) {
        // Moving from the editor to an offered chat button must leave it reachable.
        presentedRequests.add(arriving.key);
      } else if (state.permission !== undefined) {
        presentedRequests.add(state.permission);
      }

      // A question that has gone while its drawer was up. Teardown and a
      // settlement elsewhere can both end one, and the drawer over it then
      // resolves to nothing — so it is withdrawn here rather than left to fail
      // resolution, and nothing becomes an answer, because none was given.
      if (current.overlay.question !== formQuestion) {
        if (formQuestion !== undefined) {
          state = elicitWithdrawn(state);
        }
        formQuestion = current.overlay.question;
      }

      if (liveScreen !== undefined && !liveScreen.connected) {
        yield* cancelClipboardCopy();
        yield* releaseRenderer();
        rendered = undefined;
        committedFrame = undefined;
        activeDrag = undefined;
        presenting = undefined;
        visibleWindows = undefined;
        activitySecond = undefined;
        continue;
      }

      // A route that names a history position needs the model projected *at* that
      // position: a prefix is a different reading of the same file rather than a
      // filter over the head. Reprojected, then verified — and a route that does
      // not resolve there leaves the standing one exactly as it was.
      //
      // One reading answers both halves, taken before the size read below it.
      // The size read suspends, and a record can arrive while it does: content
      // taken before it and navigation taken after it would describe two
      // different files on one screen.
      const attempted = yield* reproject(state, reading, current);
      const drawnAt = yield* screen.size();
      // The whole file, including the part before the position asked for, is
      // unreadable. There is no prefix for a notice to stand beside, so what
      // this draws is the refused view itself — the same screen a cold open
      // of the same file shows — and the standing reading is not adopted.
      const wasBroken = broken;
      broken = attempted.broken;
      let adopting = attempted.state;
      let candidate = attempted.reading;
      let built =
        broken !== undefined
          ? undefined
          : viewFor(
              adopting,
              candidate.model,
              liveOf(
                current,
                preparingOf(admitting),
                sidekickReading(adopting),
                documents?.current,
              ),
              drawnAt,
              focused,
              candidate.navigation,
              sources,
            );
      if (built !== undefined && !built.ok) {
        // A position earlier than the selected entry's admission has no such
        // entry in it. The position is what was asked for, so the invalid entry
        // and scope suffix goes and nothing guesses a replacement — the draft,
        // the surface, the conversation filter and the marker all stand.
        const cleared = withoutAbsentEntry(adopting, candidate.model);
        if (cleared !== undefined) {
          const without = viewFor(
            cleared,
            candidate.model,
            liveOf(current, preparingOf(admitting), sidekickReading(cleared), documents?.current),
            drawnAt,
            focused,
            candidate.navigation,
            sources,
          );
          if (without.ok) {
            adopting = cleared;
            built = without;
          }
        }
      }
      if (broken !== undefined) {
        state = unreadableAt(adopting, broken);
      } else if (built !== undefined && built.ok) {
        // Readable again: the workspace comes back as it was left, without the
        // reason the error page gave.
        state =
          wasBroken !== undefined && adopting.refusal === wasBroken.message
            ? Object.freeze({ ...adopting, refusal: undefined })
            : adopting;
        reading = candidate;
        recordDestination(drawnAt);
        // The readiness may have moved while that refusal was on the screen: the
        // entry it named has finished, or the teardown it named has completed.
        // A refusal that is no longer true is worse than no refusal, because it
        // contradicts the sentence above it — and a person reading both has to
        // guess which half of their screen is current.
        if (
          refusedByReadiness &&
          state.refusal !== undefined &&
          admitsSubmission(readinessOf(built.value))
        ) {
          state = Object.freeze({ ...state, refusal: undefined });
          refusedByReadiness = false;
        }
      } else if (built !== undefined) {
        // The route did not resolve at that position. The standing reading is
        // kept and the reason is said beside it: unlike the refusal above,
        // there *is* a reading to stand beside.
        state = Object.freeze({ ...standing, refusalOwner: "round", refusal: built.error.message });
        const back = yield* reproject(state, reading, current);
        if (back.broken === undefined) {
          reading = back.reading;
        }
      }
      const painted = yield* draw();
      if (painted === undefined) {
        continue;
      }
      presentedAt = showing();
      rendered = painted.rendered;
      // The commit mounted whatever focus was asked for.
      claimed = false;
      if (painted.view.sessionError === undefined) {
        errorDetails = undefined;
      }
      const previousFocus = committedFrame?.view.focused;
      rememberCommitted(painted);
      presenting = presentedDrawer(painted.view);
      let committed = painted;
      // Focus is read against the view that was committed, which a resize may
      // have rebuilt from the one resolved above.
      const view = painted.view;
      // Focus is the tree's answer, and the tree only answers after the commit —
      // so a frame built before it can be marking the wrong control. When it has
      // moved, draw once more with where it actually is. Otherwise the marker is
      // always one keystroke behind, and a person reaching for a control would be
      // acting on the one after it.
      let settledFocus = keyOfFocus(tree);
      // A focus claim this commit satisfied is spent here, at the commit that
      // satisfied it: what the tree answers is the only thing that says whether
      // the control a claim named actually took it.
      state = failureSettled(
        focusSettled(view, settledFocus, painted.admission, previousFocus),
        view,
        painted.context,
      );
      if (settledFocus !== focused) {
        focused = settledFocus;
        const again = yield* draw();
        if (again === undefined) {
          continue;
        }
        rendered = again.rendered;
        rememberCommitted(again);
        presenting = presentedDrawer(again.view);
        settledFocus = keyOfFocus(tree);
        state = failureSettled(
          focusSettled(again.view, settledFocus, again.admission),
          again.view,
          again.context,
        );
        focused = settledFocus;
        committed = again;
      }
      keepCommitted(committed);
      visibleWindows = committed.admission.windows;
      activitySecond = nextActivitySecond(committed.view, committed.admission);
      if (observer !== undefined && rendered !== undefined && liveScreen?.connected) {
        observePass("complete");
      }
      if (ended) {
        // Ending is a lifecycle outcome, whether end of input or `[exit]` brought
        // it about: the last frame is drawn, and then the command is over. Nothing
        // is appended for it, and returning here unwinds the scope that owns the
        // session, the observer, every entry task and the terminal.
        return Ok({ location: exitLocation(state), refusal: undefined });
      }
    }
  });

  if (outcome.ok && state.message !== savedMessage) {
    yield* repository.saveMessageDraft(execution, state.message);
  }
  if (outcome.ok && departingQueue !== undefined) {
    yield* repository.saveSidekickQueue(execution, departingQueue);
  }
  if (outcome.ok && documents?.flush !== undefined) {
    yield* documents.flush();
  }
  if (!outcome.ok) {
    return outcome;
  }
  const unsavedDocument = documents?.current?.edited === true ? documents.current.path : undefined;
  const loopPath = loop.absolutePath;
  return Ok({
    ...outcome.value,
    ...(unsavedDocument === undefined ? {} : { unsavedDocument }),
    ...(loopPath === undefined ? {} : { loopPath }),
  });
}

/**
 * The location to print on the way out.
 *
 * The route a person left, minus the drawers only this process could have
 * mounted. A waiting question and a pending request are in no history, so a
 * location naming one reopens into a refusal — which makes the one thing this
 * command prints the one thing it cannot be handed back. Everything a second
 * process can reconstruct stays: the position, the surface, the selected entry,
 * the conversation filter and the draft.
 */
function exitLocation(state: ReplState): string {
  const { route } = withoutLiveDrawers(state);
  return encodeLocation(
    state.draftOpen && state.draft.length > 0
      ? { ...route, tab: undefined, step: undefined }
      : route,
  );
}

/**
 * The model the route asks for, projected at the position it names.
 *
 * Returns the state unchanged when the file cannot be read at that position, with
 * the reason, so a caller can decide between adopting and restoring rather than
 * being handed a half-applied navigation.
 */
function* reproject(
  state: ReplState,
  reading: ReplReading,
  session: ReplSession,
): Operation<{
  readonly state: ReplState;
  readonly reading: ReplReading;
  readonly broken: Error | undefined;
}> {
  const read =
    session.attend === undefined
      ? session.reading(state.route.at)
      : yield* session.attend(state.route.at, state.route.scopes[0]);
  // A file this process can no longer read is not a position to carry on at.
  // It is returned rather than folded into a route notice, because the two
  // are different screens: a notice stands beside a reading, and this has
  // none to stand beside.
  return read.ok
    ? { state, reading: read.value, broken: undefined }
    : { state, reading, broken: read.error };
}

/** The key of whatever holds focus now, or none. */
function keyOfFocus(tree: ReplTree<ReplAction>): string | undefined {
  const node = tree.focused();
  return node === undefined ? undefined : tree.keyOf(node);
}

/**
 * Whether a reduction newly asks for focus to move to a named control, which the
 * tree only grants when it is next given the descriptions.
 */
function claimsFocus(before: ReplState, after: ReplState): boolean {
  return (
    after.restore !== before.restore &&
    (after.restore?.kind === "reveal" || after.restore?.kind === "focus")
  );
}

/**
 * Whether a wheel reduction moved a window and changed nothing else a frame
 * measures.
 *
 * The next tick reuses this tick's geometry only then. A scroll also clears the
 * refusal showing, and a refusal staged in the footer takes rows from the
 * reading bodies, so a tick that cleared one changed the capacity the next
 * tick moves within. A pending reveal places its window wherever the revealed
 * row is, rather than where the reduction put it.
 */
function movedOnlyAWindow(before: ReplState, after: ReplState): boolean {
  if (after.restore?.kind === "reveal") {
    return false;
  }
  const earlier = new Map(Object.entries(before));
  const later = new Map(Object.entries(after));
  return [...earlier.keys(), ...later.keys()].every(
    (key) =>
      key === "viewports" ||
      key === "tabOffsets" ||
      key === "revealing" ||
      earlier.get(key) === later.get(key),
  );
}

/**
 * This process's overlay, as the application reads it.
 *
 * Everything this process knows and no record holds. What a reading frozen at
 * a recorded position leaves out of it is stated once, in `viewFor`, rather
 * than decided again here.
 */
function liveOf(
  session: ReplSession,
  preparing?: ReplPreparing,
  /** What this execution's Sidekick says, where the screen has one. */
  sidekick?: ReplSidekickReading,
  document?: ReplDocumentReading,
): ReplLive {
  return {
    output: session.overlay.output,
    passages: session.overlay.passages,
    commandOutput: session.commandOutput,
    question: session.overlay.question,
    expansion: session.expansion.state,
    expansionStarted: session.expansionStarted,
    pausable: session.controller !== undefined,
    running: session.live,
    roundStarted: session.entryStarted,
    roundSeconds: session.entrySeconds,
    agent: session.agent,
    lifecycle: session.lifecycle,
    componentActivity: session.activity?.activity(),
    // Only where a submission is actually in flight, because the facts and the
    // capability come from different owners: the session answers for the entry
    // it is running, and this screen answers for the submission it has not got
    // an answer about yet.
    ...(preparing === undefined ? {} : { preparing }),
    ...(sidekick === undefined ? {} : { sidekick }),
    ...(document === undefined ? {} : { document }),
  };
}

/** How far one chat's setup got, as its own conversation record says. */
function setupOf(
  known: SidekickReading,
  reading: string | undefined,
): ReplSidekickSetup | undefined {
  const found = known.conversations.find((one) => one.id === reading);
  if (found === undefined) {
    return undefined;
  }
  return Object.freeze({ phase: found.phase, failure: found.failure });
}

/**
 * What the Sidekick says, as detached rows the screen can draw.
 *
 * Ask the owner on each frame, because a snapshot carried beside the loop
 * could be a frame behind the chat it draws. Reuse saved rows only for the
 * identical reading, and compose the rows of a preview or a live turn afresh.
 * Saved rows cover every conversation so a route can select an earlier chat.
 *
 * Nothing here is a capability. No handle, no response, no operation and no
 * writer: a row carries what it says and the root is the only thing that can
 * act on it.
 */
function sidekickReadingOf(
  owner: SidekickOwner,
  /** The question this conversation is waiting on, as the screen names it. */
  question: ReplSidekickQuestion | undefined,
  /**
   * The saved chat this location selected, or none to follow the current one.
   *
   * The route's, because which chat is read is a route decision and this is
   * where the two readings are composed. It is validated before a session is
   * opened and again by every navigation, so a selector that reaches here
   * names a chat this history actually holds.
   */
  selected: string | undefined,
  projectRows: ReturnType<typeof createSidekickRowProjection>,
): ReplSidekickReading {
  const read = owner.reading;
  if (!read.ok) {
    return Object.freeze({
      chat: Object.freeze([]),
      turns: Object.freeze([]),
      busy: owner.busy,
      agent: owner.agent,
      refusal: read.error.message,
      question,
      // An unreadable history says nothing about what was asked for or applied.
      // Reporting a remembered preference beside a refusal would be reporting
      // it out of a history this process can no longer read.
      requested: undefined,
      verified: undefined,
      conversation: undefined,
      reading: undefined,
      // An unreadable history establishes no chat's setup either.
      setup: undefined,
      // There is no chat to be current, and nothing a location may name: a
      // refusal is carried through as the refusal it is rather than as an
      // execution that happens to hold no conversations.
      current: true,
      availability: Object.freeze({
        chats: Object.freeze([]),
        sessions: Object.freeze([]),
        refusal: read.error.message,
      }),
    });
  }
  const live = owner.live;
  const active = read.value.active;
  // Which chat these rows are of. The selector pins it; omission follows the
  // current association, which is what a person who has not chosen is reading.
  const reading = selected ?? active;
  const saved = read.value.recoveries.find(
    (one) =>
      !one.used &&
      !one.withdrawn &&
      (one.decision.conversation === reading || one.decision.target === reading),
  )?.decision;
  return Object.freeze({
    savedRecovery:
      saved === undefined ? undefined : Object.freeze({ id: saved.id, text: saved.text }),
    recovery: owner.recoveryPending,
    uncertainFeedback: reading === undefined ? undefined : owner.uncertainFeedback(reading),
    ...projectRows(read.value, owner.previewing, live),
    feedback: read.value.feedback,
    ...(owner.loopStopped === undefined ? {} : { loopStopped: loopProblemText(owner.loopStopped) }),
    ...(owner.loopFailed === undefined ? {} : { loopFailed: loopProblemText(owner.loopFailed) }),
    responseActivity:
      live?.componentActivity !== undefined
        ? { reply: itemKey(live.conversation, live.response), activity: live.componentActivity }
        : undefined,
    liveRoundDelivery:
      live?.roundDelivery === undefined
        ? undefined
        : { ...live.roundDelivery, conversation: live.conversation },
    pending:
      owner.busyStarted === undefined
        ? undefined
        : {
            started: owner.busyStarted,
            response: live?.response,
            evaluating: live?.phase === "evaluating",
            answered: owner.answered,
            asked: live?.asked,
            phase: live?.phase,
          },
    inspectUsage: selected !== undefined,
    busy: owner.busy,
    // The agent of the chat being read, which is that chat's own: a
    // conversation never changes agent in place, so an older one says what
    // actually answered in it rather than what is selected now.
    agent: read.value.conversations.find((one) => one.id === reading)?.agent ?? owner.agent,
    refusal: undefined,
    question,
    // What was asked for, read back out of the history rather than out of
    // anything this process remembered.
    requested: requestedBy(read.value, active),
    configurationRefusal: owner.configurationRefusal,
    // And what an agent was actually verified on, which is Core's own saved
    // account of a turn that started.
    verified: read.value.conversations.find((one) => one.id === active)?.verified,
    conversation: active,
    reading,
    // The setup facts of the chat being read, which an older or interrupted
    // one carries as much as the current one does.
    setup: setupOf(read.value, reading),
    // Omission follows the current chat, so it is always current — including
    // before this Sidekick has opened one at all, where the composer is for
    // the conversation the first message would establish. An explicit selector
    // is current only where it names the actual active association; every
    // other saved chat is a reading of acknowledged history and is read-only.
    current: selected === undefined || selected === active,
    availability: sidekickAvailability(read.value, owner.observed, live),
  });
}

/** The rows one Sidekick reading composes, with whatever is in flight beside it. */
interface SidekickRows {
  readonly immutableChat: true | undefined;
  readonly chat: readonly ReplSidekickChatRow[];
  readonly submits: ReplSidekickReading["submits"];
  readonly turns: readonly ReplSidekickTurnRow[];
  readonly usageTotal: ReturnType<typeof usageSummary>;
  readonly answered: readonly ReplSidekickAnswer[];
}

/** What one retained reading composes into, whatever is in flight beside it. */
interface RetainedSidekickRows {
  readonly answered: readonly ReplSidekickAnswer[];
  readonly known: SidekickReading;
  readonly submits: ReplSidekickReading["submits"];
  readonly usageTotal: ReturnType<typeof usageSummary>;
  chat?: { readonly addressed: SidekickAddress | undefined; readonly rows: SavedChatRows };
  turns?: { readonly addressed: SidekickAddress | undefined; readonly rows: SavedTurnRows };
}

/**
 * The rows depend on the owner's retained reading, preview and live turn.
 * The owner's refresh replaces the reading with a new frozen projection when
 * it rereads the records. It never edits that reading in place, so its
 * identity, together with the response a saved attempt is already shown
 * under, is enough to reuse the saved rows. The rows of what is in flight are
 * composed afresh on every call, because live facts move without the
 * retained reading changing.
 *
 * Exported so what it retains can be checked against a fresh projection of
 * the same facts without a terminal under it.
 */
export function createSidekickRowProjection(): (
  known: SidekickReading,
  preview: SidekickPreview | undefined,
  live: SidekickLiveTurn | undefined,
) => SidekickRows {
  let retained: RetainedSidekickRows | undefined;
  return (known, preview, live) => {
    if (retained?.known !== known) {
      retained = {
        known,
        submits: submitRows(known),
        answered: answeredQuestions(known),
        usageTotal: usageSummary(known.turns, "Sidekick total"),
      };
    }
    const chatAt = previewAddress(known, preview);
    if (retained.chat === undefined || !sameAddress(retained.chat.addressed, chatAt)) {
      retained.chat = { addressed: chatAt, rows: savedChatRows(known, chatAt) };
    }
    const turnAt = liveAddress(live);
    if (retained.turns === undefined || !sameAddress(retained.turns.addressed, turnAt)) {
      retained.turns = { addressed: turnAt, rows: savedTurnRows(known, turnAt) };
    }
    return {
      immutableChat: preview === undefined && live === undefined ? true : undefined,
      chat: withSpeakingRows(known, retained.chat.rows, preview, live),
      submits: retained.submits,
      turns: withLiveTurnRow(retained.turns.rows, live),
      usageTotal: retained.usageTotal,
      answered: retained.answered,
    };
  };
}

/** What each question of this history was answered with, where its outcome was saved. */
function answeredQuestions(known: SidekickReading): readonly ReplSidekickAnswer[] {
  return Object.freeze(
    known.operations.flatMap(({ answered, arguments: given, conversation, order, response }) => {
      if (answered === undefined) {
        return [];
      }
      const message =
        typeof given === "object" && given !== null && "message" in given ? given.message : "";
      return [
        Object.freeze({
          key: `${conversation}:${response}:${order}`,
          conversation,
          response,
          message: typeof message === "string" ? message : "",
          answer: answered,
        }),
      ];
    }),
  );
}

/**
 * What the replies of this history actually did to this execution's entries,
 * as the coordinates their records hold. Detached from the chat beside it: a
 * row is what a conversation said, and these are what one of them admitted.
 */
function submitRows(known: SidekickReading): ReplSidekickReading["submits"] {
  return Object.freeze(
    known.submits.map((one) =>
      Object.freeze({
        conversation: one.conversation,
        response: one.response,
        ordinal: one.ordinal,
        entry: one.entry,
        source: one.source,
        settled: one.settled,
        admitted: one.admitted,
      }),
    ),
  );
}

/**
 * The response this process registered for one saved turn of one chat.
 *
 * Display bookkeeping, and the only live fact the saved rows depend on: it
 * decides which item a saved attempt is shown in.
 */
interface SidekickAddress {
  readonly conversation: string;
  readonly turn: number;
  readonly response: string;
}

function sameAddress(
  left: SidekickAddress | undefined,
  right: SidekickAddress | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  return (
    left.conversation === right.conversation &&
    left.turn === right.turn &&
    left.response === right.response
  );
}

/**
 * The item this process already has on the screen for a saved attempt.
 *
 * Display bookkeeping and nothing else: a failed turn produces no response
 * record, so the only thing that can keep the row somebody is already
 * watching is this process's own memory of which response it registered for
 * the request that became that turn. Acknowledgement says what the item is
 * showing; it does not rename it. A reader without a live item of its own —
 * a cold reopen, another command — has none of this and addresses the same
 * attempt by the turn it was, which is truthful and distinct either way.
 *
 * It names one conversation as well as one turn. Every chat is composed here,
 * each numbering its turns from one, so a name matched on the number alone
 * would reach the same ordinal in an older chat — and an older chat whose
 * message and turn counts diverged may already hold a saved reply under
 * exactly that response.
 */
function previewAddress(
  known: SidekickReading,
  previewing: SidekickPreview | undefined,
): SidekickAddress | undefined {
  return previewing !== undefined &&
    previewing.conversation === known.active &&
    previewing.turn !== null
    ? {
        conversation: previewing.conversation,
        turn: previewing.turn,
        response: previewing.response,
      }
    : undefined;
}

/** The saved turn the turn in flight already names, and the response it runs under. */
/** The response a saved turn carried: its reply's, or the one this process is still answering. */
function ownResponse(
  turn: SidekickReading["turns"][number],
  addressed: SidekickAddress | undefined,
): string | undefined {
  return (
    turn.reply?.response ??
    (addressed !== undefined &&
    addressed.conversation === turn.conversation &&
    addressed.turn === turn.turn
      ? addressed.response
      : undefined)
  );
}

function liveAddress(live: SidekickLiveTurn | undefined): SidekickAddress | undefined {
  return live !== undefined && live.turn !== null
    ? { conversation: live.conversation, turn: live.turn, response: live.response }
    : undefined;
}

/**
 * What a location may name about one Sidekick reading.
 *
 * One function for the cold validation before a session is opened and for the
 * running screen, so a key a filter offers is a key a location resolves and a
 * chat a row opens is a chat a copied location reopens.
 *
 * Saved chats come from this history's own order. Provider conversations come
 * from the saved turns that actually name one, then from this owner's exact
 * live facts — an ephemeral key stays known for the owner's lifetime so a
 * selected filter does not become guessed emptiness when its attempt stops,
 * and a cold reader of the files establishes none of it.
 */
function sidekickAvailability(
  known: SidekickReading,
  observed: readonly string[] = [],
  live: SidekickLiveTurn | undefined = undefined,
): ReplSidekickAvailability {
  const sessions: string[] = [];
  for (const turn of known.turns) {
    if (turn.sessionKey !== undefined && !sessions.includes(turn.sessionKey)) {
      sessions.push(turn.sessionKey);
    }
  }
  for (const key of [...observed, ...(live?.sessionKey === undefined ? [] : [live.sessionKey])]) {
    if (!sessions.includes(key)) {
      sessions.push(key);
    }
  }
  // The responses a Submit of theirs admitted from, whose source is readable:
  // retained with the reply, or, for the turn this process is still answering,
  // with the completed turn that carried it.
  const address = liveAddress(live);
  const submitted = new Set(known.submits.map((one) => `${one.conversation}:${one.response}`));
  const started = known.turns.flatMap((turn) => {
    const own = ownResponse(turn, address);
    const id = `${turn.conversation}:${own}`;
    return own !== undefined && turn.source !== undefined && submitted.has(id) ? [id] : [];
  });
  return Object.freeze({
    receipts: known.feedback,
    started: Object.freeze(started),
    chats: Object.freeze(known.conversations.map((one) => one.id)),
    sessions: Object.freeze(sessions),
    refusal: undefined,
  });
}

/**
 * The Sessions rows one Sidekick reading and the turn in flight compose into.
 *
 * Exported for the same reason the chat rows are: this is where the screen's
 * own account of a Sidekick turn is decided — which rows exist, and which of
 * them are the same item — and that is worth checking without a
 * terminal under it.
 *
 * The live row carries the response it was registered under, and a saved turn
 * that produced an evaluated reply carries that same response from its own
 * record — so one turn is one row from the moment it began to the account that
 * replaces it, with nothing inferred. A saved turn with no response record is
 * addressed by the turn it was, except while this process is the one that
 * attempted it: then the row somebody is already watching keeps its identity,
 * which is the same bridge the chat rows use.
 */
export function sidekickTurnRows(
  known: SidekickReading,
  live: SidekickLiveTurn | undefined,
): readonly ReplSidekickTurnRow[] {
  return withLiveTurnRow(savedTurnRows(known, liveAddress(live)), live);
}

/** The frozen rows of every saved turn, for one reading and one live address. */
type SavedTurnRows = readonly ReplSidekickTurnRow[];

function savedTurnRows(
  known: SidekickReading,
  addressed: SidekickAddress | undefined,
): SavedTurnRows {
  const answers = new Map(
    known.answers.map((one) => [`${one.conversation}:${one.turn}`, one.message]),
  );
  const controls = new Map<string, string[]>();
  const operations = new Map<string, SidekickOperation[]>();
  for (const operation of known.operations) {
    const key = `${operation.conversation}:${operation.response}`;
    const ran = operations.get(key);
    if (ran === undefined) {
      operations.set(key, [operation]);
    } else {
      ran.push(operation);
    }
    const names = controls.get(key);
    if (names === undefined) {
      controls.set(key, [operation.component]);
    } else if (!names.includes(operation.component)) {
      names.push(operation.component);
    }
  }
  const rows = known.turns.map((turn): ReplSidekickTurnRow => {
    const own = ownResponse(turn, addressed);
    const failed = turn.status !== "completed" || turn.reply?.failure !== undefined;
    return Object.freeze({
      key:
        own === undefined
          ? `sidekick:turn:${turn.conversation}:${turn.turn}`
          : `sidekick:${turn.conversation}:${own}`,
      conversation: turn.conversation,
      agent: turn.agent,
      turn: turn.turn,
      answer: answers.get(`${turn.conversation}:${turn.turn}`),
      response: own,
      // A response still being answered has no reply yet. Its source is the
      // completed turn that carried it.
      source: own === undefined ? undefined : (turn.reply?.source ?? turn.source),
      controls:
        own === undefined
          ? undefined
          : Object.freeze(controls.get(`${turn.conversation}:${own}`) ?? []),
      operations:
        own === undefined
          ? undefined
          : Object.freeze(operations.get(`${turn.conversation}:${own}`) ?? []),
      title: titleOf(turn.asked, turn.title),
      state: savedState(turn),
      usage: turn.usage,
      contextCompactions: turn.contextCompactions,
      usageLine: turnUsage(turn.usage),
      running: false,
      failed,
      sessionKey: turn.sessionKey,
      // What it said to a person: the evaluated Output where a reply recorded
      // one, and the literal Output of what an unfinished attempt streamed.
      // Never its source, its chapters or its feedback envelope.
      text: turn.reply?.hasOutput === true ? turn.reply.output : (turn.incomplete?.output ?? ""),
      failure: turn.reply?.failure ?? turn.incomplete?.failure,
    });
  });
  return Object.freeze(rows);
}

/**
 * The turn in flight, where the acknowledged history does not already hold
 * the row it belongs to. One row either way: the live row carries the key its
 * acknowledged counterpart will, so the two are never both drawn.
 */
function withLiveTurnRow(
  saved: SavedTurnRows,
  live: SidekickLiveTurn | undefined,
): readonly ReplSidekickTurnRow[] {
  if (live === undefined) {
    return saved;
  }
  const key = `sidekick:${live.conversation}:${live.response}`;
  if (saved.some((row) => row.key === key)) {
    return saved;
  }
  return Object.freeze([
    ...saved,
    Object.freeze({
      key,
      conversation: live.conversation,
      agent: live.agent,
      turn: live.turn,
      title: titleOf(live.asked, live.title),
      origin: live.origin,
      state:
        live.phase === "pending"
          ? "asking"
          : live.phase === "generating"
            ? "generating"
            : "evaluating the reply",
      running: true,
      failed: false,
      sessionKey: live.sessionKey,
      text: live.output,
      contextCompactions: live.contextCompactions,
      failure: undefined,
    }),
  ]);
}

/** What one Sidekick turn is called, from what it was actually asked for. */
function titleOf(asked: "person" | "automatic" | undefined, title: string | undefined): string {
  if (asked === "automatic") {
    // Agent work, said as agent work. Its request is this host's own account of
    // what a previous reply did, so it is labelled and never quoted.
    return "Automatic feedback";
  }
  // A turn whose request this history cannot bound says so. Substituting the
  // most recent message would attribute somebody's words to a turn that may
  // never have carried them.
  return title ?? "(request not recorded)";
}

/**
 * How far one saved Sidekick turn got, in words a reader can act on.
 *
 * Three answers, because those are the three a reader has to tell apart. A
 * turn that failed or was cancelled is that, in its own terms. A turn whose
 * evaluated reply was recorded is the result they came for. And a completed
 * turn with no evaluated-response record is neither: the provider finished and
 * nothing says the program it returned was ever run, so the row says exactly
 * that rather than reporting a reply nobody recorded — or, where secret
 * detection withheld the reply, that it was withheld and never run.
 */
function savedState(turn: SidekickSavedTurn): string {
  if (turn.status !== "completed") {
    return turn.status;
  }
  if (turn.reply === undefined) {
    return turn.withheld === true ? REPLY_WITHHELD : SAVED_WITHOUT_REPLY;
  }
  return turn.reply.failure === undefined ? "completed" : "reply failed";
}

/**
 * The chat rows one reading and whatever is being said right now compose into.
 *
 * Exported because this is where the screen's own account of a response is
 * decided — which rows exist, and which of them are the same item — and that
 * is worth checking without a terminal under it. It reads facts and
 * returns frozen display data: no record, no handle, no writer, no source.
 */
export function sidekickChatRows(
  known: SidekickReading,
  /** What the response in flight is saying, where one is saying anything. */
  previewing: SidekickPreview | undefined,
  live?: SidekickLiveTurn,
): readonly ReplSidekickChatRow[] {
  return withSpeakingRows(
    known,
    savedChatRows(known, previewAddress(known, previewing)),
    previewing,
    live,
  );
}

/** The frozen rows of every saved chat item, for one reading and one preview address. */
type SavedChatRows = readonly ReplSidekickChatRow[];

function savedChatRows(
  known: SidekickReading,
  addressed: SidekickAddress | undefined,
): SavedChatRows {
  const saved = new Map(
    known.turns.map((turn) => [JSON.stringify([turn.conversation, turn.turn]), turn]),
  );
  const chat: ReplSidekickChatRow[] = known.chat
    // Every chat, because which of them is drawn is the reading the location
    // selects: an older chat is read-only and still has to be readable, and a
    // list filtered to the active association could not show one.
    .map((item) => {
      const turn = saved.get(JSON.stringify([item.conversation, item.turn]));
      const usageLine =
        item.kind === "person"
          ? undefined
          : turn === undefined
            ? "Usage unavailable · turn not recorded"
            : turnUsage(turn.usage);
      const details =
        turn?.usage === undefined ? undefined : Object.freeze(usageDetails(turn.usage));
      if (item.kind === "incomplete") {
        // What that turn actually streamed, read as a root by the pure preview
        // reader. The record crossed the durable disclosure gate on its way in,
        // so projecting it starts no scan, no provider and no write — and what
        // comes out is literal Output or nothing, never source.
        const projected = previewGeneratedXmdRoot(item.text);
        return Object.freeze({
          // The item this attempt is already being shown in, where this process
          // is the one that attempted it in this chat, and otherwise the saved
          // turn's own identity. A response name is never *recovered* from a
          // turn, and never carried across chats: the
          // owner names a response for where it begins in the history, and Core
          // numbers its turns independently — so inferring one from the other
          // hands this attempt somebody else's row.
          key:
            addressed !== undefined &&
            addressed.conversation === item.conversation &&
            addressed.turn === item.turn
              ? itemKey(item.conversation, addressed.response)
              : attemptKey(item.conversation, item.turn),
          conversation: item.conversation,
          turn: item.turn,
          kind: item.kind,
          contextCompactions: turn?.contextCompactions,
          usageLine,
          usageDetails: details,
          text: projected.ok ? projected.value.output : "",
          hasOutput: false,
          failure: item.failure,
          // The request this attempt failed, where the history can establish
          // which one it was. Asked of the same resolver the activation will
          // use, so a row that offers a retry is a row whose retry can start.
          ...retryOf(known, item.conversation, item.turn),
        });
      }
      if (item.kind === "saved") {
        // A turn the provider finished and whose evaluated reply nobody
        // recorded. Addressed by the turn it was, because that is the only
        // thing its own records hold: there is no response record to name it
        // by, and the response this process registered is this process's name.
        return Object.freeze({
          key: `chat:${item.conversation}:turn:${item.turn}:saved`,
          conversation: item.conversation,
          turn: item.turn,
          kind: item.kind,
          contextCompactions: turn?.contextCompactions,
          usageLine,
          usageDetails: details,
          text: item.status,
          hasOutput: false,
          failure: undefined,
          automatic: item.automatic,
        });
      }
      return Object.freeze({
        key:
          item.kind === "person"
            ? messageKey(item.conversation, item.message)
            : itemKey(item.conversation, item.response),
        conversation: item.conversation,
        turn: item.turn,
        kind: item.kind,
        ...(item.kind === "person"
          ? { origin: Object.freeze({ ...item.origin }) }
          : { usageLine, usageDetails: details }),
        text: item.text,
        hasOutput: item.kind === "reply" ? item.hasOutput : false,
        // The reply's own retained failure, carried through rather than
        // dropped. Whether a failure is visible is a fact about the evaluation,
        // so it cannot depend on whether the response that failed happened to
        // select any Output.
        failure: item.kind === "reply" ? item.failure : undefined,
        contextCompactions: item.kind === "person" ? undefined : turn?.contextCompactions,
        ...(item.kind === "reply" && item.refused !== undefined ? { refused: item.refused } : {}),
        // And the request it answered, where this history establishes one: a
        // reply that says nothing to a person draws no row of its own, and the
        // request is the visible thing a reader sent to that turn can be shown.
        ...(item.kind === "reply" ? requestOf(known, item.conversation, item.turn) : {}),
        ...(item.kind === "reply" && turn?.asked === "automatic" ? { automatic: true } : {}),
      });
    });
  return Object.freeze(chat);
}

/** The saved rows, and what the response in flight is saying beside them. */
function withSpeakingRows(
  known: SidekickReading,
  saved: SavedChatRows,
  previewing: SidekickPreview | undefined,
  live: SidekickLiveTurn | undefined,
): readonly ReplSidekickChatRow[] {
  const chat = [...saved];
  if (
    previewing === undefined &&
    live?.phase === "evaluating" &&
    (live.componentActivity !== undefined ||
      known.submits.some(
        (submit) => submit.conversation === live.conversation && submit.response === live.response,
      ))
  ) {
    const key = itemKey(live.conversation, live.response);
    if (!chat.some((row) => row.key === key)) {
      chat.push({
        key,
        conversation: live.conversation,
        turn: live.turn,
        kind: "preview",
        text: "",
        hasOutput: false,
        failure: undefined,
      });
    }
  }
  // What the response in flight is saying, where the acknowledged history does
  // not already hold the item it belongs to. One item either way: a live row
  // carries the key its acknowledged counterpart will, so the two are never
  // both mounted.
  if (previewing !== undefined && previewing.conversation === known.active) {
    // Its own identity, settled before the request was handed over and never
    // changed by what became of it: the saved account above takes this row's
    // place by being *in* it, which is why this one is simply not drawn again.
    const key = itemKey(previewing.conversation, previewing.response);
    if (!chat.some((row) => row.key === key)) {
      chat.push(
        Object.freeze({
          key,
          conversation: previewing.conversation,
          turn: previewing.turn,
          kind: "preview",
          contextCompactions: previewing.contextCompactions,
          text: previewing.output,
          hasOutput: previewing.output.length > 0,
          failure: undefined,
          incomplete: previewing.incomplete,
          ...(previewing.incomplete ? { usageLine: "Usage unavailable · turn not recorded" } : {}),
        }),
      );
    }
  }
  return chat.length === saved.length ? saved : Object.freeze(chat);
}

/**
 * One attempt's own identity on the screen, by the turn it was.
 *
 * A saved turn is the only thing a reader can address a failed attempt by when
 * it has no live item for it: the attempt produced no response record, and the
 * response the owner had registered is this process's own name rather than
 * anything the history holds. So a cold reopen, or any other command reading
 * this history, says this — and says it of an attempt whichever response the
 * process that made it had in mind.
 */
function attemptKey(conversation: string, turn: number): string {
  return `chat:${conversation}:turn:${turn}:incomplete`;
}

/**
 * One response's own identity on the screen, from its first word to its reply.
 *
 * Process-local view data. The response is registered before the request is
 * handed over and is what the reply records, so Preview, the evaluation and
 * that reply are one item without anything being inferred. It names nothing
 * durable, and it is not a turn — an attempt it ends up showing stays in this
 * item while this process is showing it, and is addressed by the turn it was
 * by everyone else, because that is what its own record holds.
 */
function itemKey(conversation: string, response: string): string {
  return `chat:${conversation}:${response}`;
}

/** One saved message's own identity on the screen, by the ID it was written with. */
function messageKey(conversation: string, message: number): string {
  return `chat:${conversation}:message:${message}`;
}

/**
 * The person request one reply answered, as the row that holds it.
 *
 * For the reveal a Sessions selection asks for, and for nothing else. A
 * successful reply that said nothing to a person has no row of its own, so the
 * visible associated context is the request it answered — its own, or, for a
 * turn carrying a previous response's results, the person request that chain
 * began with. Read from the projection's own request boundaries rather than
 * matched on text or ordinal, and absent wherever the history cannot bound it.
 */
function requestOf(
  known: SidekickReading,
  conversation: string,
  turn: number | null,
): { readonly request?: string } {
  const answered = known.answers.find(
    (one) => one.conversation === conversation && one.turn === turn,
  );
  return answered === undefined ? {} : { request: messageKey(conversation, answered.message) };
}

/**
 * The saved request one failed turn belongs to, where that is established.
 *
 * Nothing where it is not. A turn whose association is unknown, one that did
 * not fail, or one whose conversation is no longer being continued offers no
 * retry — so a row that shows the control is a row whose control can start,
 * rather than one that refuses when it is pressed.
 */
function retryOf(
  known: SidekickReading,
  conversation: string,
  turn: number,
): { readonly retry?: { readonly conversation: string; readonly message: number } } {
  const asked = known.chat.find(
    (item) => item.kind === "person" && item.conversation === conversation && item.turn === turn,
  );
  if (asked === undefined || asked.kind !== "person") {
    return {};
  }
  return retryable(known, conversation, asked.message).ok
    ? { retry: Object.freeze({ conversation, message: asked.message }) }
    : {};
}

/** What one conversation has been asked to run under, where it has been. */
function requestedBy(
  known: SidekickReading,
  conversation: string | undefined,
): SessionConfiguration | undefined {
  const asked = known.preferences;
  if (conversation === undefined || asked === undefined || asked.conversation !== conversation) {
    return undefined;
  }
  const request: SessionConfiguration = {
    ...(asked.model === null ? {} : { model: asked.model }),
    ...(asked.effort === null ? {} : { effort: asked.effort }),
  };
  return request.model === undefined && request.effort === undefined ? undefined : request;
}

/**
 * What the screen says about the submission in flight, if there is one.
 *
 * Read from the reservation each time rather than stored beside it: the
 * reservation is the one record of what is being prepared, and a copy of its
 * pause request would be a second answer to "has this been asked to stop".
 */
function preparingOf(admitting: Admitting): ReplPreparing | undefined {
  const held = admitting.held;
  return held === undefined ? undefined : { requested: held.pausing };
}

function sameWorkspaceEntries(
  previous: ReplReading["model"]["entries"],
  next: ReplReading["model"]["entries"],
): boolean {
  if (previous === next) {
    return true;
  }
  // Paged readings rebuild the array even when the selected immutable entries
  // are unchanged. A reloaded page or a different prefix can safely miss.
  if (previous.length !== next.length) {
    return false;
  }
  for (let index = 0; index < next.length; index++) {
    if (previous[index] !== next[index]) {
      return false;
    }
  }
  return true;
}

function createWorkspaceProjection() {
  let retained:
    | {
        readonly entries: ReplReading["model"]["entries"];
        readonly chat: ReplSidekickReading["chat"];
        readonly turns: ReplSidekickReading["turns"];
        readonly submits: ReplSidekickReading["submits"];
        readonly feedback: ReplSidekickReading["feedback"];
        readonly loop: ReplWorkspace["loop"];
        readonly working: boolean;
        readonly workspace: ReturnType<typeof workspaceOf>;
      }
    | undefined;
  return (
    model: ReplReading["model"],
    sidekick: ReplSidekickReading,
    queue: SidekickDispatch["queue"],
    loop: ReplWorkspace["loop"],
  ): ReturnType<typeof workspaceOf> => {
    // The owner's retained rows are immutable. A live overlay or a nonempty
    // queue has no corresponding stable identity at this boundary.
    const reusable =
      sidekick.immutableChat === true && queue.pending.length === 0 && queue.held === undefined;
    if (
      reusable &&
      retained !== undefined &&
      retained.chat === sidekick.chat &&
      retained.turns === sidekick.turns &&
      retained.submits === sidekick.submits &&
      retained.feedback === sidekick.feedback &&
      retained.loop === loop &&
      retained.working === queue.working &&
      sameWorkspaceEntries(retained.entries, model.entries)
    ) {
      return retained.workspace;
    }
    const workspace = workspaceOf(
      model,
      sidekick,
      {
        held: queue.held,
        working: queue.working,
        pending: queue.pending.map(({ key, text, exchange }) => ({
          key,
          text,
          origin: exchange.snapshot.origin,
        })),
      },
      loop,
    );
    retained = reusable
      ? {
          entries: model.entries,
          chat: sidekick.chat,
          turns: sidekick.turns,
          submits: sidekick.submits,
          feedback: sidekick.feedback,
          loop,
          working: queue.working,
          workspace,
        }
      : undefined;
    return workspace;
  };
}

/** Wake the loop whenever this session's history or visible overlay moves. */
function* watch(
  session: ReplSession,
  wakes: Wakes,
  activityVisible: () => boolean,
  roundVisible: () => boolean,
): Operation<void> {
  const lifecycle = yield* session.lifecycleChanges;
  yield* spawn(function* () {
    while (!(yield* lifecycle.next()).done) {
      if (roundVisible()) {
        wakes.send({ kind: "session" });
      }
    }
  });
  if (session.activity !== undefined) {
    const changes = yield* session.activity.activityChanges;
    yield* spawn(function* () {
      while (!(yield* changes.next()).done) {
        if (activityVisible()) {
          wakes.send({ kind: "session" });
        }
      }
    });
  }
  // How far an Agent turn has got is a fact no record carries until the turn
  // has ended: a queued turn, the text streaming into one, and a permission
  // request waiting on somebody are all live-only. Without this the surface
  // showing them is drawn only when something else happens to wake the loop, so
  // a turn a person is watching appears already finished.
  //
  // Subscribed here, in the scope that outlives the spawn, and drained there.
  // A spawned body starts a turn after the spawn returns, and a turn is long
  // enough for the first of those changes to be sent to nobody.
  const agents = yield* session.agentChanges;
  let previous = session.agent.requests;
  yield* spawn(function* conversations(): Operation<void> {
    while (true) {
      const next = yield* agents.next();
      if (next.done === true) {
        return;
      }
      const requests = next.value.requests;
      const arrivals = requests
        .filter((one) => !previous.some((old) => old.key === one.key))
        .map((one) => one.key);
      previous = requests;
      wakes.send({ kind: "session", arrivals });
    }
  });
  yield* spawn(function* projections(): Operation<void> {
    const changes = yield* session.changes;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        return;
      }
      wakes.send({ kind: "session" });
    }
  });
  yield* spawn(function* printing(): Operation<void> {
    // Output is the one thing a frame shows that leaves no record behind, so
    // nothing else will ever announce it. A document that only writes
    // reprojects nothing, asks nothing and expands nothing; without this its
    // text would sit in the overlay until some unrelated event happened to
    // draw a frame, and a run that printed and then finished would show it all
    // at the end, which is the opposite of what an overlay is for.
    const changes = yield* session.outputs;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        return;
      }
      wakes.send({ kind: "session" });
    }
  });
  yield* spawn(function* questions(): Operation<void> {
    const changes = yield* session.elicitation.changes;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        return;
      }
      wakes.send({ kind: "session" });
    }
  });
  yield* spawn(function* expansion(): Operation<void> {
    const changes = yield* session.expansion.states;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        return;
      }
      wakes.send({ kind: "session" });
    }
  });
}

/**
 * One normalized issue as a form message.
 *
 * The field is read from the issue's own instance path, so a message sits under
 * the field it is about. A missing required name has no such path and its
 * parameters are withheld, so its field is one the form requires and the answer
 * left out: the one the sentence names, or, where the sentence is withheld too,
 * the next one in the form's order. An issue that fits none of them carries no
 * field and is shown against the form.
 */
function reported(
  outcome: Extract<ReplFormOutcome, { readonly kind: "invalid" }>,
  form: ReplQuestionForm,
  values: Readonly<Record<string, string>>,
): ReplFormMessage[] {
  if (outcome.fields !== undefined) {
    return outcome.fields.map(({ name, message }) => ({ field: name, message }));
  }
  const missing = form.fields
    .filter((one) => values[one.name] === undefined && requiredNow(form, values, one))
    .map((one) => one.name);
  return outcome.issues.map((issue) => {
    const named = /^\/([^/]+)/.exec(issue.instancePath)?.[1];
    const absent =
      issue.keyword !== "required" || named !== undefined
        ? undefined
        : (missing.find((name) => issue.message.includes(`'${name}'`)) ?? missing[0]);
    if (absent !== undefined) {
      missing.splice(missing.indexOf(absent), 1);
    }
    const field = named ?? absent;
    return { ...(field === undefined ? { field: undefined } : { field }), message: issue.message };
  });
}

/** What performing one intent produced. */
interface Performed {
  /**
   * The exact object a question took, when one did and is now over.
   *
   * The object rather than a flag: the record it causes appends later, and this
   * is what will tell that record apart from every other answer in the history.
   */
  readonly answered?: Json;
  /**
   * Why the object it was given is not yet an answer.
   *
   * The question is untouched and still pending; these go back into application
   * state so the form a person is looking at can say what is wrong with it.
   */
  readonly messages?: readonly ReplFormMessage[];
  /**
   * Whether the Sidekick's own question took the object it was given.
   *
   * A flag rather than the object, unlike the entry's: an entry's answer
   * appends a record this screen then focuses, and the Sidekick's is delivered
   * to the reply by the existing feedback cycle — there is nothing here for the
   * screen to go and find.
   */
  readonly askingAnswered?: true;
  /** Why the Sidekick's form is not yet an answer, for the form to say. */
  readonly askingMessages?: readonly ReplFormMessage[];
  /**
   * The turn a permission request was really settled for, when one was.
   *
   * Only a successful authority call reports one: the drawer closes because the
   * request it was opened over is gone, and focus returns to the turn that was
   * waiting.
   */
  readonly settled?: string;
  /**
   * Whether the person asked to leave.
   *
   * The same lifecycle outcome end of input produces, so it is reported rather
   * than acted on here: ending the command means returning from the loop that
   * owns the scope, and a helper that tore the scope down from inside it would be
   * cancelling the task it was running in.
   */
  readonly exited?: true;
  /** Why it could not be done, for the screen to say. */
  readonly refusal?: string;
  /**
   * Whether that refusal was this execution's readiness refusing a submission.
   *
   * Reported rather than recognized from the message, because what becomes of a
   * refusal depends on where it came from. One the readiness gave is true only
   * of the moment it was given — the entry it named finishes, the teardown it
   * named completes — so the loop drops it once a submission would be admitted,
   * rather than leave the screen explaining that Entry 1 has not finished above
   * a sentence announcing that Entry 2 may start. Every other refusal is about
   * the action somebody took and stands until they take another.
   */
  readonly refusedByReadiness?: true;
  /**
   * Whether this action changed which controls the screen offers.
   *
   * Reported so the loop can mount them before it dispatches the next event of
   * the same burst. A burst is one frame — that is what keeps a paste from
   * drawing a hundred of them — but it is *not* one tree: a person who presses
   * Run and reaches straight back for Pause sends both keys before anything is
   * drawn, and a tree still describing the screen as it was before Run would
   * answer the second key with whatever control used to be there.
   *
   * Only the actions that change the offer report it. Nothing is redrawn and no
   * frame is acknowledged; the batch still owns the frame it paints at the end.
   */
  readonly remounted?: true;
}

/**
 * Do the one thing a component asked for and cannot do itself.
 *
 * The session is the authority for its own history, so admitting an entry is the
 * one action that produces a different session rather than a different view. A
 * refusal comes back rather than being swallowed: a person who pressed Enter is
 * owed either an entry or a reason.
 */
function* perform(
  intent: ReplIntent,
  session: ReplSession,
  execution: ReplExecution,
  options: ReplProgramOptions,
  wakes: Wakes,
  /**
   * The draft facts the gate decides on, as the reduction that produced this
   * intent saw them. Carried rather than re-derived: a root that read the draft
   * again could reserve a different text from the one the person submitted.
   */
  facts: DraftFacts,
  /** The slot, which the loop owns. */
  admitting: Admitting,
  /** What a reopened history still requires, and the state as it stands. */
  reopening: Reopening,
  /**
   * This execution's Sidekick, and the one cycle the screen reserves for it.
   *
   * The owner is handed in rather than reached: the loop acquired it and the
   * loop owns the task its work is spawned on, so this performs the asking and
   * owns neither the conversation nor the slot.
   */
  chat: {
    readonly owner: SidekickOwner;
    /**
     * The one outstanding Sidekick decision per pending permission request.
     *
     * Held by the loop, which halts and joins an attempt as soon as its request
     * stops waiting for it.
     */
    readonly delegations: Map<string, Delegation>;
    startNewChat(conversation: string): void;
    reference(accept: boolean, reference: string): void;
    sendRecovery(text: string, held: Instruction): void;
    /** Start the stopped loop again. */
    retryLoop(): Operation<void>;
    readonly dispatch: SidekickDispatch;
    /** Say why the Sidekick refused, on the next pass of the loop. */
    refuse(refusal: string): void;
    /**
     * Start one explicit configuration job, or say why it cannot start.
     *
     * Reserved synchronously before anything is spawned: two activations in one
     * input burst find the job taken rather than both starting, and a person
     * whose action refuses is told rather than left watching a queue.
     */
    admit(
      kind: "inspect" | "save" | "replace",
      conversation: string | undefined,
      work: () => Operation<void>,
    ): Operation<string | undefined>;
    /**
     * The pending question this key names, or none because it names no longer.
     *
     * The root's own mapping, asked rather than carried: which object a name
     * belongs to is the loop's, and a copy handed down here would answer for a
     * question that had already ended.
     */
    asked(question: string): ReplQuestion | undefined;
    /** Apply what an explicit inspection advertised, for the conversation it was read of. */
    inspected(
      conversation: string | undefined,
      model: string | undefined,
      read: Result<AgentOptions>,
    ): void;
    /** Say in the drawer why an explicit action could not start at all. */
    unavailable(conversation: string | undefined, reason: string): void;
    /**
     * Apply what a preference save answered: closes on success, says why on failure.
     *
     * The selection that asked travels rather than the values it asked with: a
     * drawer reopened on the saved preference holds the same values, and an
     * answer may not close it.
     */
    saved(conversation: string | undefined, revision: number, answer: Result<void>): void;
    /** Apply what a replacement answered, for the selection that asked for it. */
    replaced(conversation: string | undefined, revision: number, answer: Result<void>): void;
    accepted(held: Instruction): void;
    /**
     * The exact text of the saved failed request this names, or why not.
     *
     * Resolve against acknowledged history before dispatch captures the text.
     * Pending work retains that exact text and its conversation association.
     */
    retrying(
      conversation: string,
      message: number,
    ): Result<{ text: string; held: Instruction; options?: SidekickSendOptions }>;
  },
  /**
   * Say why something this performed refused, on the next pass of the loop.
   *
   * For the work that is spawned and answers later: the record a person reads
   * is the screen's, and a refusal decided after this returned has no
   * `Performed` left to travel on.
   */
  refuse: (refusal: string) => void,
  copyText: (text: string) => Operation<void>,
): Operation<Performed> {
  switch (intent.kind) {
    case "start-new-chat":
      chat.startNewChat(intent.conversation);
      return {};
    case "recovery-reference":
      chat.reference(intent.accept, intent.reference);
      return {};
    case "copy-text":
      yield* copyText(intent.text);
      return {};
    case "none":
      return {};
    case "exit":
      // Nothing. No append, no close, no cancellation, no denial, no answer: a
      // person leaving has not decided anything that was waiting, and an entry
      // whose root never closed stays unfinished because that is what it is.
      return { exited: true };
    case "pause": {
      // The live entry first, always. An entry that is already expanding keeps
      // its own control, so a submission sitting refused behind it cannot
      // retarget Pause at a successor — and the reservation below is only ever
      // the target while there is no expansion to stop.
      const expanding = session.controller;
      if (expanding !== undefined) {
        expanding.pause();
        wakes.send({ kind: "session" });
        return {};
      }
      if (admitting.held !== undefined) {
        // Recorded against the exact reservation, and read again when that
        // submission's entry starts. Asking twice records the same request, so
        // Pause is idempotent; it withdraws nothing and cancels no work.
        admitting.held.pausing = true;
        wakes.send({ kind: "session" });
        // The row beside Pause now says `pausing` rather than `preparing`, and
        // the next event in this burst is dispatched against what is mounted.
        return { remounted: true };
      }
      // Neither a live expansion nor a preparation: the reduction refuses this
      // before it reaches here, so there is nothing to ask and nothing to say.
      wakes.send({ kind: "session" });
      return {};
    }
    case "continue":
      session.controller?.resume();
      wakes.send({ kind: "session" });
      return {};
    case "send-message": {
      if (chat.owner.recoveryPending) {
        chat.sendRecovery(intent.text, intent.held);
        return { remounted: true };
      }
      const admitted = yield* chat.dispatch.send(intent.text, intent.held);
      if (!admitted.ok) {
        return { refusal: admitted.error.message };
      }
      chat.accepted(intent.held);
      yield* spawn(function* (): Operation<void> {
        const sent = yield* admitted.value.completion;
        if (!sent.ok && !skipCompletionNotice(sent.error)) {
          chat.refuse(sent.error.message);
        }
        wakes.send({ kind: "session" });
      });
      return { remounted: true };
    }
    case "remove-sidekick-message": {
      const pending = chat.dispatch.queue.pending.find((one) => one.key === intent.message);
      if (pending !== undefined) {
        yield* pending.exchange.cancel();
      }
      return { remounted: true };
    }
    case "retry-loop": {
      yield* spawn(chat.retryLoop);
      return { remounted: true };
    }
    case "start-sidekick": {
      yield* spawn(function* (): Operation<void> {
        const started = yield* chat.dispatch.start();
        if (!started.ok) {
          chat.refuse(started.error.message);
        }
        wakes.send({ kind: "session" });
      });
      return { remounted: true };
    }
    case "delegate-permission":
      return yield* delegatePermission(intent, session, chat.owner, chat.delegations, wakes);
    case "stop-sidekick": {
      // A Stop ends any Sidekick decision too. The requests stay pending and
      // directly answerable.
      for (const [key, held] of chat.delegations) {
        // Invalidated first, so a reply that lands during cancellation cannot
        // decide; its cancellation is joined off the frame loop.
        session.permissions.undelegate(
          key,
          held.attempt,
          "Sidekick was stopped before it decided.",
        );
        yield* retireDelegation(held);
      }
      chat.delegations.clear();
      // Spawned for the same reason Send is: Stop joins everything the
      // Sidekick had in flight — the generation, the response's controls, the
      // wait for an entry's outcome — and returns only once all of it has come
      // down. A person who pressed it keeps a usable keyboard while it does.
      const exchange = chat.dispatch.current;
      if (chat.dispatch.queue.working) {
        chat.dispatch.stop();
      }
      yield* spawn(function* (): Operation<void> {
        if (exchange !== undefined) {
          yield* exchange.cancel("human");
        }
        wakes.send({ kind: "session" });
      });
      return { remounted: true };
    }
    case "stop-entry": {
      // Spawned, for the reason the Sidekick's Stop is: this joins everything
      // that entry owned — its root's own cancelled ending, its outcome, its
      // output consumer, its Agent attachment — and answers only once all of
      // it has come down. A person who pressed it keeps a usable keyboard
      // while it does, and the screen wakes when it is over.
      //
      // The key is the one the frame drew the control against. Whether that is
      // still the entry running, whether the history has acknowledged it and
      // whether a stop may start at all are the session's answers, not this
      // branch's: a refusal comes back and is shown rather than guessed at
      // here.
      const stopping = intent.entry;
      yield* spawn(function* (): Operation<void> {
        const stopped = yield* session.stopEntry(stopping);
        if (!stopped.ok) {
          refuse(stopped.error.message);
        }
        wakes.send({ kind: "session" });
      });
      // The row beside the field is what this frame left mounted; the next
      // event in this burst is dispatched against that.
      return { remounted: true };
    }
    case "answer": {
      // An object the schema rejects is not an answer: the question stays open,
      // nothing is appended, and the drawer stays up holding what was filled in
      // so it can be corrected. Only a valid object ends the question, and the
      // route has to end with it.
      //
      // The schema decides, through the same compiled validator the request
      // carries. Nothing here reads the form or judges a value.
      const question = session.overlay.question;
      const outcome = question?.submit(intent.values);
      wakes.send({ kind: "session" });
      if (question === undefined || outcome === undefined) {
        return {};
      }
      return outcome.kind === "answered"
        ? { answered: outcome.answer }
        : { messages: reported(outcome, question.form, intent.values) };
    }
    case "answer-sidekick": {
      // The one question this key names, checked here and nowhere else. A key
      // for a question that has since been answered, withdrawn or replaced
      // names nothing — so a keystroke that arrived late submits nothing rather
      // than answering whatever is open now with values typed for something
      // else.
      const asked = chat.asked(intent.question);
      wakes.send({ kind: "session" });
      if (asked === undefined) {
        return {};
      }
      // The schema decides, through the same compiled validator the request
      // carries, and the existing canonical operation writes the answer. This
      // reads no form and judges no value.
      const outcome = asked.submit(intent.values);
      return outcome.kind === "answered"
        ? { askingAnswered: true }
        : { askingMessages: reported(outcome, asked.form, intent.values) };
    }
    case "inspect-configuration": {
      const asked = intent.model;
      const refused = yield* chat.admit("inspect", intent.conversation, function* () {
        // Explicitly asked for, and it is the one thing here that really
        // contacts the agent: the provider takes a session of its own for it,
        // sends no prompt and journals nothing. The model travels because
        // effort belongs to one: asked about a model, the agent answers with
        // that model's levels.
        const read = yield* chat.owner.options(asked === undefined ? undefined : { model: asked });
        chat.inspected(intent.conversation, asked, read);
      });
      if (refused !== undefined) {
        // Said in the drawer, which is what the person pressed: a reason that
        // appeared beside the chat instead would read as the control doing
        // nothing at all.
        chat.unavailable(intent.conversation, refused);
        wakes.send({ kind: "session" });
        return {};
      }
      return { remounted: true };
    }
    case "save-configuration": {
      const desired = {
        ...(intent.model === undefined ? {} : { model: intent.model }),
        ...(intent.effort === undefined ? {} : { effort: intent.effort }),
      };
      const refused = yield* chat.admit("save", intent.conversation, function* () {
        // A record in this history and nothing else: no handle, no provider
        // call and no turn. So it is taken while a message cycle runs, and the
        // turn already in flight keeps the settings it was handed.
        const saved = yield* chat.owner.configure(desired);
        chat.saved(intent.conversation, intent.revision, saved);
      });
      if (refused !== undefined) {
        chat.unavailable(intent.conversation, refused);
        wakes.send({ kind: "session" });
        return {};
      }
      return { remounted: true };
    }
    case "replace-agent": {
      const refused = yield* chat.admit("replace", intent.conversation, function* () {
        // Stop first, and joined, whenever there is something running. An
        // established conversation never changes agent in place, so what was in
        // flight has to come down before another conversation starts — and
        // `select()` refuses outright while it is still up, which is why this
        // waits rather than trying and reporting the refusal.
        const exchange = chat.dispatch.current;
        if (exchange !== undefined) {
          yield* exchange.cancel();
        }
        // Explicitly a new conversation. The old chat and its association stay
        // where they are; a failed setup leaves the old one active and says why.
        const switched = yield* chat.owner.select(intent.agent);
        chat.replaced(intent.conversation, intent.revision, switched);
      });
      if (refused !== undefined) {
        chat.unavailable(intent.conversation, refused);
        wakes.send({ kind: "session" });
        return {};
      }
      return { remounted: true };
    }
    case "retry-message": {
      const asked = chat.retrying(intent.conversation, intent.message);
      if (!asked.ok) {
        return { refusal: asked.error.message };
      }
      const admitted = yield* chat.dispatch.send(
        asked.value.text,
        asked.value.held,
        asked.value.options,
      );
      if (!admitted.ok) {
        return { refusal: admitted.error.message };
      }
      yield* spawn(function* (): Operation<void> {
        const sent = yield* admitted.value.completion;
        if (!sent.ok && !skipCompletionNotice(sent.error)) {
          chat.refuse(sent.error.message);
        }
        wakes.send({ kind: "session" });
      });
      return { remounted: true };
    }
    case "settle-permission": {
      // The authority's answer, once. It is asked here and nowhere else: a
      // surface that could settle a request would hold the capability that
      // denies one, and this is the only thing that has it.
      //
      // An unknown, stale or already-settled key settles nothing and says so by
      // answering false, and the drawer stays exactly as it is — a screen that
      // closed on a call that did nothing would be claiming a decision.
      const settled =
        intent.option === undefined
          ? session.permissions.dismiss(intent.request)
          : session.permissions.choose(intent.request, intent.option);
      wakes.send({ kind: "session" });
      return settled ? { settled: intent.turn } : {};
    }
    case "submit": {
      // The slot first, and synchronously: nothing between this decision and
      // the reservation suspends, so a second submitter arriving in the same
      // turn finds the slot held rather than taking it alongside.
      if (reopening.blocked !== undefined) {
        // The two files disagree about what became of a reservation a previous
        // process took, and admitting on top of that would be choosing between
        // them. The draft stays exactly where it is.
        return { refusal: reopening.blocked };
      }
      // Named from the acknowledged history as it stands, which is what a
      // reopening reconciles the reservation against — and the same basis the
      // Sidekick reserves on, so the two submitters cannot disagree about what
      // the next entry is called. Not `session.model`: that is the projection
      // of wherever this session was opened, and merely having opened at an
      // earlier position does not rename the next entry.
      const acknowledged = session.reading(undefined);
      if (!acknowledged.ok) {
        // Read and refused, before the slot is touched. A history this process
        // cannot read is not an empty one.
        return { refusal: acknowledged.error.message };
      }
      const preceding = acknowledged.value.model.entries.length;
      const taken = take(
        "person",
        facts,
        {
          entry: entryKey(preceding + 1),
          ordinal: preceding,
        },
        admitting,
      );
      if (!taken.ok) {
        return { refusal: taken.error.message };
      }
      const held = taken.value;
      // Spawned, so the loop returns to the keyboard now. Preflight suspends —
      // a component read, an import, a provider — and the person who pressed
      // Run must be able to keep typing, press Stop, or walk back through the
      // history while it does.
      //
      // Attached to the loop's own task rather than to this call, so the work
      // outlives the keystroke that asked for it and dies with the command.
      yield* spawn(function* () {
        // The session this command already owns, rather than a second one. It
        // holds the one observer on the file and the one entry task, so an
        // entry is admitted *into* it — there is nothing here to watch again.
        //
        // Readiness stays the session's to answer, and it answers it again at
        // the moment the entry actually starts. This gate decided the slot and
        // the draft; it does not hold a second opinion about whether the entry
        // before this one has finished.
        // The pause request goes with the submission, as a question the entry
        // asks when it starts rather than a flag copied now: Pause can be
        // pressed throughout the preflight this call is about to suspend in.
        // Before the entry this action is about to admit, so the question the
        // next process would ask is answered while its answer is still
        // findable. It submits nothing and re-runs nothing.
        yield* reopening.settle();
        const submitted = yield* session.submit(
          held.source,
          () => held.pausing,
          // Asked at the entry's actual start, against the draft as it is by
          // then. Everything the reservation rested on can have moved while the
          // preflight was suspended — the person may have walked to a frozen
          // position or typed into the draft — and admitting on the strength of
          // the earlier answer admits what nobody is asking for any more.
          () => stillAdmissible(held, reopening.facts()),
        );
        admitting.reported.push(
          submitted.ok
            ? { kind: "admitted", held, submission: submitted.value }
            : {
                kind: "refused",
                held,
                refusal: lifecycleRefusal(submitted.error) ?? submitted.error.message,
                byReadiness: lifecycleRefusal(submitted.error) !== undefined,
              },
        );
        wakes.send({ kind: "session" });
      });
      // The slot is held, so Pause has a target: the control has to be mounted
      // before the next event of this burst is dispatched, or a person who
      // pressed Run and reached straight back for Pause reaches past it.
      return { remounted: true };
    }
  }
}

/**
 * Draw one frame, in the one order this product allows.
 *
 * The subscription is taken for this frame and released with the scope, so
 * holding one *is* owing a frame: nothing is subscribed while the screen is
 * quiet, and a failure before the present releases the demand without applying
 * the timestamp.
 *
 * ## A frame that cannot be drawn ends the screen
 *
 * Failing to subscribe, to reconcile or to render raises. It does not hand back
 * the frame before it: the terminal is in raw mode and on the alternate screen,
 * and a command that keeps both while showing a picture it can no longer
 * update has taken the person's terminal and stopped telling them anything.
 * Raising unwinds the scope that owns the terminal, which is the only thing
 * that puts the modes back.
 *
 * ## A frame the terminal invalidated is deferred, never presented
 *
 * Every preparation is revalidated against the size the terminal reports now,
 * without exception, and an invalidated one is abandoned before anything is
 * mounted. The work of rebuilding is bounded *per frame* rather than overall:
 * a frame whose whole budget went to preparations the terminal outran releases
 * its subscription without applying the timestamp and the next frame starts
 * again from the size that is there. Nothing presents geometry measured for a
 * terminal that has already changed, and nothing ends because a window moved.
 */
interface ReplFrameOverlay {
  readonly followHover?: ReplPointerAt;
  readonly highlights?: ReadonlyMap<string, { readonly from: number; readonly to: number }>;
  readonly copyReceipt?: string;
}

function* paint(
  frames: ReplFrames,
  tree: ReplTree<ReplAction>,
  renderer: ReplRenderer,
  screen: ReplScreen,
  compose: ReplCompose,
  store?: ReplFitStore,
  chat?: ReplChatPreparationStore,
  message?: ReplPlainFitStore,
  guidance?: ReplPlainFitStore,
  draft?: ReplPlainFitStore,
  queue?: ReplPlainFitStore,
  draftWindow?: ReplDraftWindow,
  overlay?: ReplFrameOverlay,
): Operation<ReplPainted> {
  while (true) {
    const painted = yield* prepared(
      frames,
      tree,
      renderer,
      screen,
      compose,
      store,
      chat,
      message,
      guidance,
      draft,
      queue,
      draftWindow,
      overlay,
    );
    if (painted !== undefined) {
      return painted;
    }
    // Deferred, not given up on and not presented stale. The subscription went
    // with the scope and the timestamp was never applied, so the stream is not
    // held by a frame nobody drew — and the next one is prepared for whatever
    // size the terminal has settled on by then.
  }
}

/**
 * One frame's worth of attempts: the painted frame, or none to defer.
 *
 * Scoped, so the subscription this frame owes is released however it leaves —
 * presented, deferred or cancelled.
 */
function* prepared(
  frames: ReplFrames,
  tree: ReplTree<ReplAction>,
  renderer: ReplRenderer,
  screen: ReplScreen,
  compose: ReplCompose,
  store?: ReplFitStore,
  chat?: ReplChatPreparationStore,
  message?: ReplPlainFitStore,
  guidance?: ReplPlainFitStore,
  draft?: ReplPlainFitStore,
  queue?: ReplPlainFitStore,
  draftWindow?: ReplDraftWindow,
  overlay?: ReplFrameOverlay,
): Operation<ReplPainted | undefined> {
  return yield* scoped(function* (): Operation<ReplPainted | undefined> {
    const held = yield* frames.subscribe({ owner: "repl", participants: [["repl"]] });
    if (!held.ok) {
      throw held.error;
    }
    const tick = yield* held.value.next();

    for (let attempt = 0; attempt < PREPARATIONS; attempt += 1) {
      // The size this frame is for, read now and told to both engines before
      // anything is measured against it.
      const size = yield* screen.size();
      renderer.resize(size);
      let view = yield* compose(size);
      if (
        view.live.roundStarted !== undefined ||
        view.live.componentActivity !== undefined ||
        view.live.sidekick?.responseActivity !== undefined ||
        view.live.sidekick?.pending !== undefined ||
        view.live.agent.slots.some((slot) => slot.activity && slot.activity.finished === undefined)
      ) {
        // A new subscriber can reuse the last acknowledged animation tick.
        view = withView(view, { frameAt: yield* ReplClock.operations.now() });
      }

      // 1. Measure. 2. Admit. 3. Reconcile exactly what was admitted. 4. Draw.
      //
      // The current size is handed to every attempt. There is no last attempt
      // that skips it: a frame drawn from a measurement the terminal has
      // already invalidated publishes targets naming rows nobody can see, and
      // presenting it would put that on the screen as though it were current.
      const committed = yield* commitReplFrame(
        tree,
        renderer,
        view,
        tick.delta,
        undefined,
        () => screen.size(),
        store,
        chat,
        message,
        guidance,
        draft,
        queue,
        draftWindow,
        overlay,
      );
      if (committed.ok) {
        // 5. Present the copied bytes. 6. The caller retains the returned map.
        // And only then 7. acknowledge that this timestamp has been applied.
        try {
          yield* screen.present(committed.value.rendered.output, committed.value.rendered.size);
        } catch (error) {
          if (error instanceof Error && isStaleFrame(error)) {
            // Drawn but never shown: the retry is compared against the screen,
            // not against this frame.
            renderer.invalidate();
            continue;
          }
          throw error;
        }
        held.value.acknowledge();
        return {
          rendered: committed.value.rendered,
          view,
          admission: committed.value.admission,
          context: committed.value.context,
          manifest: committed.value.manifest,
          nodeByKey: committed.value.nodeByKey,
        };
      }
      if (!isStaleFrame(committed.error)) {
        throw committed.error;
      }
      // The terminal moved while this frame was being prepared. Nothing was
      // mounted and nothing was published — abandonment costs exactly nothing —
      // so build the frame again for the size that is actually there. Resizing
      // is ordinary: a person dragging a window corner produces a stream of
      // these, and a command that ended on one would be a command that cannot
      // be resized.
    }
    // Every attempt this frame had was invalidated. Deferred to the next frame,
    // which is the only answer that neither presents what the terminal has
    // already contradicted nor stops drawing.
    return undefined;
  });
}

/** One painted frame, and the view it actually drew. */
interface ReplPainted {
  readonly rendered: ReplRendered;
  /**
   * The view this frame drew.
   *
   * Handed back because a resize may have rebuilt it: whoever reads focus out of
   * the commit has to read it against the view that was committed, not the one
   * they first composed.
   */
  readonly view: ReplView;
  /**
   * What this frame admitted.
   *
   * Handed back because settling a focus request has to keep what the request
   * moved: a window the request scrolled to show a row is the window a person is
   * now looking at, and the offset this process holds has to become that one
   * before the request is spent.
   */
  readonly admission: ReplAdmission;
  readonly context: ReplPresentationContext;
  readonly manifest: ReplLayoutManifest;
  readonly nodeByKey: ReadonlyMap<string, string>;
}

/**
 * How one frame's view is built, for whatever size the terminal is now.
 *
 * A view is built for one exact size, so whoever paints has to be able to build
 * it again when that size moves. Handing the frame a way to compose its view is
 * what makes a resize recoverable rather than fatal.
 */
type ReplCompose = (size: ReplTerminalSize) => Operation<ReplView>;

/**
 * How many preparations one frame may spend on a size that moved under it.
 *
 * Bounded per frame rather than overall, so a terminal resizing faster than
 * this product can draw gives up its subscription instead of the loop: the
 * budget is what this frame owes the stream, and exhausting it defers to the
 * next frame rather than presenting a measurement the terminal has already
 * contradicted.
 */
const PREPARATIONS = 8;

/** How soon a second press on the same cell is the second half of a double-click. */
export const DOUBLE_CLICK_SECONDS = 0.5;

/** How long a keyboard selection stands still before its passage is offered to Sidekick. */
const SELECTION_SETTLE_SECONDS = 0.25;

/** The one failure a caller recovers from by building the frame again. */
export class ReplStaleFrameError extends Error {
  override name = "ReplStaleFrameError";
}

/**
 * Whether one failure is a size that moved rather than a frame that cannot be
 * drawn.
 *
 * Read from the name rather than with `instanceof`, because a class identity is
 * not reliable across separately loaded copies of a module and this decides
 * whether the command carries on or ends.
 */
export function isStaleFrame(error: Error): boolean {
  return error.name === "ReplStaleFrameError";
}

/** What one committed frame measured, admitted and drew. */
export interface ReplCommitted {
  readonly rendered: ReplRendered;
  readonly manifest: ReplLayoutManifest;
  readonly admission: ReplAdmission;
  readonly context: ReplPresentationContext;
  readonly nodeByKey: ReadonlyMap<string, string>;
}

/**
 * Measure, admit, reconcile and draw one view. The frame's whole middle.
 *
 * Everything between holding a frame's demand and presenting its bytes, in the
 * one order this product allows, and in one place: the screen's own paint and
 * any other caller that needs a committed frame go through here, so there is no
 * second assembly of these four steps to disagree with this one.
 *
 * It subscribes to nothing and acknowledges nothing. Presentation and
 * acknowledgement belong to whoever is holding the frame.
 */
export function* commitReplFrame(
  tree: ReplTree<ReplAction>,
  renderer: ReplRenderer,
  view: ReplView,
  deltaTime: number,
  pointer: { readonly x: number; readonly y: number; readonly down: boolean } | undefined,
  /**
   * The terminal's size now, for revalidating what the measurement assumed.
   *
   * Measurement suspends, and a size that moved while it did makes every
   * capacity it reported describe a terminal that no longer exists. A caller
   * that can rebuild its view supplies this; one that cannot — a test holding
   * one exact size — leaves it out.
   */
  sizeNow?: () => Operation<ReplTerminalSize>,
  store?: ReplFitStore,
  chat?: ReplChatPreparationStore,
  message?: ReplPlainFitStore,
  guidance?: ReplPlainFitStore,
  draft?: ReplPlainFitStore,
  queue?: ReplPlainFitStore,
  draftWindow?: ReplDraftWindow,
  overlay?: ReplFrameOverlay,
): Operation<Result<ReplCommitted>> {
  // Measure before anything is mounted: this asks the engine how much room each
  // region has, so what a window shows is the frame's answer rather than this
  // boundary's guess. It mounts nothing and publishes nothing.
  const prepared = yield* prepareFrame(
    renderer,
    view,
    store,
    chat,
    message,
    guidance,
    draft,
    queue,
    draftWindow,
  );
  if (!prepared.ok) {
    return prepared;
  }
  const { presentation, admission } = prepared.value;
  const root = presentation.manifest.root;
  const offered = [...(view.focusHints ?? [])].filter(([digit, route]) => {
    const region = shortcutRegion(digit);
    return (
      route !== undefined || (region !== undefined && hasRegion(presentation.descriptions, region))
    );
  });
  const overlayGeometry =
    offered.length === 0 && overlay?.copyReceipt === undefined
      ? undefined
      : yield* renderer.measure(skeletonOps(root), view.size);
  if (overlayGeometry !== undefined && !overlayGeometry.ok) {
    return overlayGeometry;
  }
  // Revalidated here: after the measurement, and before anything is mounted.
  // This is the last moment abandoning the frame is free — one statement later
  // the tree holds controls measured for a terminal that has already changed,
  // and the targets published from them would name rows nobody can see.
  if (sizeNow !== undefined) {
    const now = yield* sizeNow();
    if (now.columns !== view.size.columns || now.rows !== view.size.rows) {
      return Err(
        new ReplStaleFrameError(
          `this frame was measured for ${view.size.columns}x${view.size.rows} and the ` +
            `terminal is now ${now.columns}x${now.rows}`,
        ),
      );
    }
  }

  // Only what was admitted is offered, so a row outside a window mounts nothing
  // and a control the row cannot hold whole is not in the tree.
  const applied = yield* tree.apply(presentation.descriptions);
  if (!applied.ok) {
    return applied;
  }

  view.adoptTabBody?.();

  // Bind the admitted manifest to the revision just reconciled, and draw its
  // contributed cells. What an element says is the cell its own mounted node
  // produced; a box whose node is not mounted is not drawn at all.
  const mountedKeys = tree.mountedKeys();
  const mounted = new Set(mountedKeys.keys());
  const nodeByKey = new Map<string, string>();
  for (const [node, key] of mountedKeys) {
    nodeByKey.set(key, node);
  }
  const cells = new Map<string, string>();
  for (const cell of tree.frame().cells) {
    cells.set(cell.node, cell.cell);
  }
  // Read after the reconcile that settled it and handed on, never stored: the
  // tree owns focus, and decoration is the one thing that needs to know where it
  // ended up. A row's own `>` cue is the view's and is therefore a frame behind;
  // this is the frame's own answer.
  const ops = committedOps(
    root,
    nodeByKey,
    mounted,
    cells,
    tree.focused(),
    overlay?.highlights,
    renderer.colour,
  );
  const follow = prepared.value.followBounds;
  const hover = overlay?.followHover;
  if (
    follow &&
    !inputHeld(view) &&
    view.model.entries.at(-1)?.terminal === undefined &&
    nodeByKey.has("work:follow") &&
    (keyOfFocus(tree) === "work:follow" ||
      (hover &&
        hover.column >= follow.x &&
        hover.column < follow.x + follow.width &&
        hover.row >= follow.y &&
        hover.row < follow.y + follow.height))
  ) {
    ops.splice(-1, 0, ...followTooltipOps(follow));
  }
  if (overlayGeometry !== undefined && offered.length > 0) {
    ops.splice(-1, 0, ...focusHintOps(root, overlayGeometry.value, view.size, offered));
  }
  if (overlayGeometry !== undefined && overlay?.copyReceipt !== undefined) {
    const scrolling = new Set(presentation.manifest.viewports.map((slot) => slot.id));
    ops.splice(
      -1,
      0,
      ...copyReceiptOps(
        view.size,
        prepared.value.footerTop,
        overlay.copyReceipt,
        standingControls(root, scrolling).flatMap((id) => overlayGeometry.value.boundsOf(id) ?? []),
      ),
    );
  }
  const drawn = yield* renderer.draw({
    ops,
    boxes: drawnBoxesOf(root, nodeByKey, mounted),
    scrolls: presentation.manifest.viewports.flatMap((slot) => {
      const node = slot.owner === undefined ? undefined : nodeByKey.get(slot.owner);
      if (node === undefined || !mounted.has(node)) {
        return [];
      }
      // The divider ends the chat and holds its Jump to latest, so the wheel
      // over it moves the chat too.
      return slot.window === SIDEKICK_WINDOW
        ? [
            { id: slot.id, node },
            { id: trayDivider(slot.region), node },
          ]
        : [{ id: slot.id, node }];
    }),
    // Every region and every viewport, so where one landed is a fact the frame
    // carries rather than something a later caller works out again.
    // Every structural box the manifest placed: the regions, the viewports, the
    // action row and the band's own rows. None of them is a target — a region is
    // not something a person activates — but where each one landed is the only
    // honest answer to how much room it had, so the frame carries it.
    regions: flatten(root)
      .filter((box) => box.key === undefined)
      .map((box) => box.id),
    tree: tree.frame().id,
    size: view.size,
    deltaTime,
    pointer,
  });
  if (!drawn.ok) {
    return drawn;
  }
  return Ok({
    rendered: drawn.value,
    manifest: presentation.manifest,
    admission,
    context: prepared.value.context,
    nodeByKey,
  });
}

/**
 * The controls standing outside every scrolling viewport.
 *
 * Rows inside a viewport are left out because they fill it: counting them would
 * leave a pane of selectable rows nowhere to show an overlay, and a person can
 * scroll one of them clear.
 */
function standingControls(root: ReplBox, scrolling: ReadonlySet<string>): readonly string[] {
  if (scrolling.has(root.id)) {
    return [];
  }
  return [
    ...(root.control ? [root.id] : []),
    ...root.children.flatMap((child) => standingControls(child, scrolling)),
  ];
}

/** Which boxes this frame may publish a target for, and under which node. */
function drawnBoxesOf(
  root: ReplBox,
  nodeByKey: ReadonlyMap<string, string>,
  mounted: ReadonlySet<string>,
): readonly ReplDrawnBox[] {
  const found: ReplDrawnBox[] = [];
  for (const box of flatten(root)) {
    if (box.key === undefined) {
      continue;
    }
    const node = nodeByKey.get(box.key);
    if (node === undefined || !mounted.has(node)) {
      continue;
    }
    found.push({ id: node, node, control: box.control });
  }
  return found;
}

/** What one bounded preparation measured, and the frame it decided on. */
export interface ReplPrepared {
  readonly context: ReplPresentationContext;
  readonly presentation: ReplPresentation;
  readonly admission: ReplAdmission;
  readonly footerTop: number | undefined;
  readonly followBounds?: ReplBounds;
}

/** One measuring context, which describes every scrolling viewport empty. */
function measuringAt(
  widths: ReplMeasuredWidths | undefined,
  entriesWindowed: boolean,
  entriesRows: number | undefined,
  /**
   * How many rows the contextual guidance block takes in this pass.
   *
   * Blank, like the composer's below: the count is the geometry question and
   * the words are not, and the pass that asks how wide the surface is cannot
   * already have fitted them to it.
   */
  guidanceRows = 1,
  /**
   * How many rows of the message's own value this pass is asking about.
   *
   * Blank rows: their count is the geometry question and their text is not,
   * and a pass still asking how wide the pane is would be fitting text to
   * nothing. Width probes use a single row.
   */
  messageRows = 1,
  /**
   * Where a route drawer goes, once this preparation has settled it.
   *
   * Absent until the guidance block has been fitted and measured. The passes
   * before that answer widths and counts and admit nothing into a drawer, so
   * the rectangle the size states is the right one for them.
   */
  drawer: ReplBounds | undefined = undefined,
): ReplPresentationContext {
  return {
    widths,
    admission: NOTHING_ADMITTED,
    measuring: true,
    entriesWindowed,
    entriesRows,
    capture: "capture",
    // The measuring pass describes no width-dependent text, so it has no
    // fitted reading, preview or chat either: text prepared against a width
    // this pass is still asking for would be text fitted to nothing.
    reading: undefined,
    preview: undefined,
    chat: undefined,
    message: Object.freeze(Array.from({ length: Math.max(1, messageRows) }, () => "")),
    guidance: Object.freeze(Array.from({ length: Math.max(1, guidanceRows) }, () => "")),
    refusal: undefined,
    rail: undefined,
    drawer,
  };
}

/**
 * The row below the whole fitted guidance block, as the engine placed it.
 *
 * Read from the boxes the frame actually published rather than counted from the
 * column's parts: the block is as many rows as its words need at this width, and
 * a second arithmetic for where it ends is a second answer to a question the
 * measurement has already given. Half-open, so a layer beginning here covers
 * none of it.
 *
 * None where this frame drew no guidance — a refusal gives its own explanation
 * in that position instead, and a frame below the minimum draws neither.
 */
function guidanceBottomOf(
  manifest: ReplLayoutManifest,
  measured: ReplMeasured,
): number | undefined {
  let bottom: number | undefined;
  for (const box of flatten(manifest.root)) {
    if (box.key === undefined) {
      continue;
    }
    if (box.key !== "guidance" && !box.key.startsWith("guidance:row:")) {
      continue;
    }
    // Guidance drawn below the body is in no drawer's way.
    if (box.region === "footer") {
      continue;
    }
    const bounds = measured.boundsOf(box.id);
    if (bounds === undefined) {
      continue;
    }
    const edge = Math.ceil(bounds.y + bounds.height);
    bottom = bottom === undefined ? edge : Math.max(bottom, edge);
  }
  return bottom;
}

/** The cells an instruction about a passage is typed in, in the box or without it. */
function instructionRoom(document: ReplEditor | undefined, width: number): number {
  const inset = -(document?.left ?? 0);
  const boxed = (document?.inlineGap?.rows ?? 0) >= INSTRUCTION_BOX_ROWS;
  return Math.max(1, width - inset - (boxed ? INSTRUCTION_BOX_CELLS : 0));
}

/**
 * Measure one view at its own size, and decide what the frame admits.
 *
 * Bounded, and in a fixed order, because each answer the engine gives is what
 * the next question needs. The region widths come first, since the text a row
 * holds has to fit one. Then the Entries catalog is measured without its window
 * controls, because whether it needs them is what decides whether they take a
 * row away from it. Then every region is measured once more with everything that
 * stays put in place — headings, both window controls, the complete action
 * labels — and what is left over is what the moving windows get.
 *
 * None of these renders is a committed frame. They mount nothing, publish no
 * target, acknowledge nothing and leave the drawn display exactly as it was,
 * which is why they run on the measuring engine and their bytes are discarded.
 */
/**
 * The Error details body, fitted to the page.
 *
 * Each wrapped row keeps what the wrap took out of the text, so a copy across
 * it gives back the text as written.
 */
function* fitErrorDetails(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  details: ReplErrorDetails,
): Operation<Result<readonly ReplErrorDetailsRow[]>> {
  const paragraphs = errorDetailsParagraphs(details);
  const fitted = yield* fitPlain(
    renderer,
    size,
    paragraphs.map(({ key, text }) => ({ key, text })),
    size.columns - 2 * ERROR_DETAILS_INDENT,
  );
  if (!fitted.ok) {
    return fitted;
  }
  const byKey = new Map(paragraphs.map((one) => [one.key, one] as const));
  const rows: ReplErrorDetailsRow[] = [];
  let cursor = 0;
  for (const piece of fitted.value) {
    const paragraph = byKey.get(piece.line);
    const whole = paragraph?.text ?? piece.text;
    if (!piece.continuation) {
      cursor = 0;
    }
    const at = whole.indexOf(piece.text, cursor);
    const joinBefore = piece.continuation && at > cursor ? whole.slice(cursor, at) : undefined;
    cursor = at < 0 ? cursor : at + piece.text.length;
    rows.push({
      key: piece.key,
      text: piece.text,
      indent: piece.continuation ? piece.indent : 0,
      heading: paragraph?.heading === true,
      continuation: piece.continuation,
      ...(joinBefore === undefined ? {} : { joinBefore }),
    });
  }
  return Ok(rows);
}

export function* prepareFrame(
  renderer: ReplRenderer,
  view: ReplView,
  /**
   * Where this process keeps the reading geometry it has already measured.
   *
   * Absent for a caller holding one frame — a test, or a measurement taken
   * for its own sake — which measures everything every time.
   */
  store?: ReplFitStore,
  /**
   * Where this command is holding chat preparation and its measured cuts.
   *
   * Separate from `store` and for the same reason it exists: a typed key moves
   * neither the entry reading nor the chat, and refitting every chat line was
   * what a keystroke came to cost once a conversation had any length to it.
   */
  chatStore?: ReplChatPreparationStore,
  /**
   * Where this command is holding the message's own cuts.
   *
   * Its own storage, never the chat's: settling composer lines into the chat
   * store would evict the whole chat on every keystroke, which is the cost
   * that store exists to avoid.
   */
  messageStore?: ReplPlainFitStore,
  /**
   * Where this command is holding the directions' own cuts.
   *
   * The guidance block and a refusal's explanation both, because a frame gives
   * one or the other and never both. Its own storage again: directions change
   * when focus or readiness does, which is not when the chat changes, and one
   * store for both would evict the chat every time a reader moved.
   */
  guidanceStore?: ReplPlainFitStore,
  /**
   * Where this command is holding the staged Draft's own cuts.
   *
   * Its own storage for the third time. The Draft is somebody's next entry and
   * the composer is their next message: typing in one changes nothing about the
   * other, and a shared store would evict whichever was not being typed into.
   */
  draftStore?: ReplPlainFitStore,
  queueStore?: ReplPlainFitStore,
  draftWindow?: ReplDraftWindow,
): Operation<Result<ReplPrepared>> {
  view = withView(view, {
    initialPresentation: view.initialPresentation ?? renderer.last() === undefined,
  });
  // No widths at all for the pass that answers what the widths are. Every row
  // whose text has to fit a region is left out of it, because a growing column
  // takes its minimum from its widest child: one unbounded row would make the
  // column wider than its share and squeeze the column beside it, and the number
  // this pass reports would be the number that row caused.
  //
  // The tray's own row is the exception, and it is the reason this pass says
  // so: the width this pass reports for a queued message's text is read off
  // that row's box, and a tray already holding more rows than its column
  // allocated it would otherwise describe none — leaving the queue no width to
  // fit against, and so no fitted rows for any later pass to admit. It is a
  // blank row until something has been fitted, so it makes no column wider.
  const timeline = stagedWorkspace(view) === undefined ? undefined : timelineOf(view);
  const probe = presentationFor(view, {
    timeline,
    ...measuringAt(undefined, false, undefined),
    queueProbe: true,
  });
  const first = yield* renderer.measure(skeletonOps(probe.manifest.root), view.size);
  if (!first.ok) {
    return first;
  }
  const widths = widthsOf(probe.manifest, first.value);
  const staged = stagedWorkspace(view);
  const workspace = staged !== undefined;
  let actionRefusal: string | undefined;
  if (workspace && view.state.refusal !== undefined) {
    // The Round buttons span both readings. Leave a cell at either edge.
    const room =
      (view.state.refusalOwner ?? "round") === "round" ? widths.surface - 2 : widths.body;
    const fitted = yield* fitCells(
      renderer,
      view.size,
      `× ${view.state.refusal.replace(/\s+/g, " ").trim()}`,
      "",
      room,
    );
    if (!fitted.ok) {
      return fitted;
    }
    actionRefusal = fitted.value.text;
  }
  const documentAsks = documentVisible(view) ? documentAsked(view.live.document) : undefined;
  // The question starts the row its answers end where it fits there whole, and
  // takes the rows above them where it does not.
  // No room at all there fits no row, so the question goes above.
  const footerRoom = roundFooterWidth(widths.surface) ?? 0;
  const askedRoom = footerRoom - DOCUMENT_QUESTION_INSET;
  const besideRoom =
    questionRoomBeside(
      footerRoom,
      (view.live.document?.controls ?? []).map(({ label }) => label.length + 2),
    ) - DOCUMENT_QUESTION_INSET;
  const besideQuestion =
    documentAsks === undefined
      ? Ok(undefined)
      : yield* fitPlain(
          renderer,
          view.size,
          [{ key: "document:question", text: documentAsks }],
          besideRoom,
        );
  if (!besideQuestion.ok) {
    return besideQuestion;
  }
  const savingTo = documentVisible(view) ? view.live.document?.savingTo : undefined;
  const questionBeside = besideQuestion.value?.length === 1 && savingTo === undefined;
  const documentQuestion =
    documentAsks === undefined || questionBeside
      ? besideQuestion
      : yield* fitPlain(
          renderer,
          view.size,
          [{ key: "document:question", text: documentAsks }],
          askedRoom,
        );
  if (!documentQuestion.ok) {
    return documentQuestion;
  }
  const questionRows = documentQuestion.value?.map((one) => one.text);
  const said = documentVisible(view) ? view.live.document?.notice : undefined;
  const documentNotice =
    said?.about !== "format" && said?.about !== "loop-refused"
      ? Ok(undefined)
      : yield* fitPlain(
          renderer,
          view.size,
          [
            {
              key: "document:notice",
              text: said.about === "loop-refused" ? `× ${said.text}` : said.text,
            },
          ],
          (roundFooterWidth(widths.surface) ?? 0) - 1,
        );
  if (!documentNotice.ok) {
    return documentNotice;
  }
  const noticeRows = documentNotice.value?.map((one) => one.text);
  // The collapsed document row's path, cut through the engine at a character:
  // a wide character takes two cells and counts as one code unit, and the
  // row's Open keeps all of its own cells beside whatever the path is. The
  // cut is a binary search of renders, so the process keeps the last one for
  // every frame that changes nothing it was fitted to.
  const collapsed = workspace && !documentVisible(view) ? view.live.document : undefined;
  const labelRoom = documentLabelRoom(widths.surface);
  let documentLabel: string | undefined;
  if (collapsed !== undefined && labelRoom !== undefined) {
    const state = documentState(collapsed);
    const held = view.documentFit?.label;
    if (
      held !== undefined &&
      held.renderer === renderer &&
      held.columns === view.size.columns &&
      held.rows === view.size.rows &&
      held.path === collapsed.path &&
      held.state === state &&
      held.room === labelRoom
    ) {
      documentLabel = held.text;
    } else {
      const fitted = yield* fitCells(
        renderer,
        view.size,
        documentTitle(collapsed),
        state,
        labelRoom,
      );
      if (!fitted.ok) {
        return fitted;
      }
      documentLabel = fitted.value.text;
      if (view.documentFit !== undefined) {
        view.documentFit.label = Object.freeze({
          renderer,
          columns: view.size.columns,
          rows: view.size.rows,
          path: collapsed.path,
          state,
          room: labelRoom,
          text: documentLabel,
        });
      }
    }
  }
  const drawerRoom = widths.drawer ?? 0;
  const help =
    !workspace ||
    !modalOpen(view) ||
    // A live permission and the entry's own question show what is asked and
    // the controls that answer it, without a block of key instructions.
    view.selection.drawers.at(-1)?.kind === "live-permission" ||
    view.selection.drawers.at(-1)?.kind === "live-elicit" ||
    presentedDrawer(view)?.kind === "configure" ||
    drawerRoom < 1
      ? Ok([])
      : yield* fitPlain(
          renderer,
          view.size,
          [
            {
              key: "drawer-help",
              text: drawerGuidance(view),
            },
          ],
          drawerRoom,
        );
  if (!help.ok) {
    return help;
  }
  const drawerHelp = help.value.map((row) => row.text);

  // The staged queue, fitted to the text column its first message measured.
  // Before every pass below, because each message is as many rows as its text
  // needs and the chat above it is what is left.
  const queueLines = queueLinesOf(view);
  const queued =
    queueLines === undefined || (widths.queue ?? 0) < 1
      ? Ok(undefined)
      : yield* fitPlain(renderer, view.size, queueLines, widths.queue ?? 0, queueStore);
  if (!queued.ok) {
    return queued;
  }
  const recovery = yield* prepareInlineRecovery(renderer, view, widths.body);
  if (!recovery.ok) {
    return recovery;
  }
  const queueStatus = yield* fitPlain(
    renderer,
    view.size,
    queueStatusLinesOf(view),
    widths.inspection - 2,
  );
  if (!queueStatus.ok) {
    return queueStatus;
  }
  const plugin = view.tabBody;
  const list = plugin?.list;
  let tabTextWidth: number | undefined;
  let tabControls: Map<string, number> | undefined;
  let tabList: FittedTabList | undefined;
  if (plugin !== undefined && list !== undefined && view.fitTabList !== undefined) {
    tabControls = new Map();
    const available = widthOf(first.value, SIDEKICK_TAB_PROBE);
    const measuredText = widthOf(first.value, SIDEKICK_TAB_TEXT);
    tabTextWidth = available;
    for (const control of list.controls ?? []) {
      const width = widthOf(first.value, tabControlProbe(control.name));
      if (width < 1 || tabTextWidth - width - 1 <= LABEL_ROOM) {
        break;
      }
      tabControls.set(control.name, width);
      tabTextWidth -= width + 1;
    }
    if (tabControls.size === (list.controls?.length ?? 0)) {
      tabTextWidth = measuredText;
    }
    const fitted = yield* view.fitTabList(
      plugin.id,
      list,
      Math.max(0, tabTextWidth - LABEL_ROOM),
      view.size,
      renderer,
    );
    if (!fitted.ok) {
      return fitted;
    }
    tabList = fitted.value;
  }
  // The Transcript's selector, fitted once. Before the header rows below,
  // because what this answers is how wide that control is and the wrap decision
  // is made against it — and before every pass after that, because a label one
  // pass measured and another spelled differently is a control drawn where
  // nothing measured it.
  //
  // Through the engine and at grapheme boundaries. The name is a provider's
  // session key, which nothing in this product bounds and whose cells are not
  // its code units in either direction: measured, twenty-five wide characters
  // declared twenty-nine cells and needed fifty-four, and combining accents
  // declared more than they used and published a target over the column beside
  // them.
  const selectorRoom = selectorRoomOf(widths);
  const filterName = selectorName(view);
  let selector: ReplFittedLabel | undefined;
  if (selectorRoom !== undefined && selectorRoom > 0 && filterName.length > 0) {
    const fitted = yield* fitCells(renderer, view.size, filterName, "", selectorRoom);
    if (!fitted.ok) {
      return fitted;
    }
    selector = fitted.value;
  }
  // Which staged headers need two rows, asked of the engine rather than
  // counted: each header's one-row width is measured against the room the
  // engine gave it, and a header that overflows draws as two rows of its own
  // pane's body.
  const configureLabel = workspace ? configureLabelOf(view) : undefined;
  let configure: ReplFittedLabel | undefined;
  const headerContext = measuringAt(widths, false, undefined);
  const wrapped = new Set<string>();
  const initialHeaders = workspaceHeaderLines(view, headerContext, widths);
  const trayLine = initialHeaders.find((line) => line.key === "header:tray");
  let loopBrief = false;
  // The settings name comes first in the row and may hold the same word.
  const loopWord = view.workspace?.loop === undefined ? "" : LOOP_BUTTON_WORD;
  const wordAt = trayLine?.text.lastIndexOf(loopWord) ?? -1;
  const briefTray =
    trayLine === undefined || wordAt < 0
      ? undefined
      : trayLine.text.slice(0, wordAt) + trayLine.text.slice(wordAt + loopWord.length);
  const headerBatch = [
    ...initialHeaders.map((line) => line.text),
    ...(briefTray === undefined
      ? []
      : [briefTray, briefTray.replace(configureLabel ?? "", () => "")]),
  ];
  if (headerBatch.length > 0) {
    const measuredHeaders = yield* measureCellWidths(renderer, view.size, headerBatch);
    if (!measuredHeaders.ok) {
      return measuredHeaders;
    }
    for (const [index, line] of initialHeaders.entries()) {
      if (measuredHeaders.value[index] <= line.room) {
        continue;
      }
      if (line !== trayLine) {
        wrapped.add(line.key);
        continue;
      }
      // The loop's word goes before any of the settings name does. Without it the
      // row is measured again, because a measurement stops at the window's width.
      const [brief, others] = measuredHeaders.value.slice(initialHeaders.length);
      loopBrief = loopWord !== "";
      if (brief > line.room && configureLabel !== undefined) {
        // The settings name is the only part of this row without a fixed length,
        // and the panel it opens says all of it.
        const fitted = yield* fitCells(
          renderer,
          view.size,
          configureLabel,
          "",
          Math.max(1, line.room - others),
        );
        if (!fitted.ok) {
          return fitted;
        }
        configure = fitted.value;
      }
    }
  }
  let messageText: number | undefined;
  let sourceRows: number | undefined;
  const queuing = (context: ReplPresentationContext): ReplPresentationContext => ({
    ...context,
    ...(sourceRows === undefined ? {} : { sourceRows }),
    timeline,
    actionRefusal,
    ...(questionRows === undefined
      ? {}
      : { documentQuestion: questionRows, documentQuestionBeside: questionBeside }),
    ...(noticeRows === undefined ? {} : { documentNotice: noticeRows }),
    ...(documentLabel === undefined ? {} : { documentLabel }),
    drawerHelp,
    ...(tabList === undefined ? {} : { tabList, tabTextWidth, tabControls }),
    ...(queued.value === undefined ? {} : { queue: queued.value }),
    recovery: recovery.value,
    queueStatus: queueStatus.value,
    ...(wrapped.size === 0 ? {} : { headers: wrapped }),
    ...(messageText === undefined ? {} : { queueText: messageText }),
    ...(configure === undefined ? {} : { configure }),
    ...(loopBrief ? { loopBrief } : {}),
    ...(selector === undefined ? {} : { selector }),
  });

  // The catalog without its controls: if it fits, it keeps its natural footprint
  // and the column keeps the rows those controls would have taken.
  const trial = presentationFor(view, queuing(measuringAt(widths, false, undefined)));
  const second = yield* renderer.measure(skeletonOps(trial.manifest.root), view.size);
  if (!second.ok) {
    return second;
  }
  // Source keeps under half of what the pair has while the Round runs, so the
  // heading's row and any odd row go to Output, and the rows the running
  // status gives back on settling go to Output too: Source never moves.
  const stack = second.value.boundsOf(ROUND_STACK);
  const bar = second.value.boundsOf(ROUND_BAR);
  const pair =
    stack === undefined
      ? undefined
      : bar === undefined
        ? stack.height
        : bar.y - stack.y - roundActivityRows(view.size);
  sourceRows = pair === undefined ? undefined : Math.floor(Math.max(0, Math.floor(pair) - 1) / 2);
  const catalog = entriesRowCount(view.model);
  const windowed = catalog > capacityOf(second.value.boundsOf(entriesViewportOf(trial.manifest)));
  const entriesRows = windowed ? undefined : catalog;

  // The directions, fitted to the surface they are drawn on. Before the frame
  // below, because they are fixed content: the room the composer may grow into
  // is what is left once they have taken theirs.
  const guidanceRoom = widths.surfaceBody;
  const guidance =
    workspace || guidanceRoom < 1
      ? Ok(undefined)
      : yield* fitPlain(
          renderer,
          view.size,
          [{ key: "guidance", text: guidanceSentence(view) }],
          guidanceRoom,
          guidanceStore,
        );
  if (!guidance.ok) {
    return guidance;
  }
  const guidanceRows =
    guidance.value === undefined
      ? undefined
      : Object.freeze(guidance.value.map((own) => `${" ".repeat(own.indent)}${own.text}`));
  // A refusal's own explanation, through the same fitter. It and the guidance
  // never share a frame — a refusal is the whole of what its screen says — so
  // one store holds whichever of them this frame is giving.
  // The session error page wraps its reason inside its own block, after `× `,
  // one cell short of it so a clipped last row still has room for `…`.
  const refusalRoom = view.sessionError === undefined ? widths.surfaceBody : RESTORE_WIDTH - 3;
  const refused =
    workspace || view.refusal === undefined || refusalRoom < 1
      ? Ok(undefined)
      : yield* fitPlain(
          renderer,
          view.size,
          view.refusal.split("\n").map((text, index) => ({ key: `refusal:${index}`, text })),
          refusalRoom,
          guidanceStore,
        );
  if (!refused.ok) {
    return refused;
  }
  const refusalRows =
    refused.value === undefined
      ? undefined
      : Object.freeze(refused.value.map((own) => `${" ".repeat(own.indent)}${own.text}`));
  const errorDetails =
    view.errorDetails === undefined || profileFor(view.size) === "too-small"
      ? Ok(undefined)
      : yield* fitErrorDetails(renderer, view.size, view.errorDetails);
  if (!errorDetails.ok) {
    return errorDetails;
  }

  // An empty staged queue has no row to probe, and the staged layout has
  // neither the Entries column nor the guidance block. Its first measured
  // presentation already answers the fitted-control widths.
  const reuseTrial = staged?.queued.length === 0;
  const probed = reuseTrial
    ? trial
    : presentationFor(view, {
        ...queuing(measuringAt(widths, windowed, entriesRows, guidanceRows?.length ?? 1)),
        queueProbe: true,
      });
  const fitted = reuseTrial
    ? second
    : yield* renderer.measure(skeletonOps(probed.manifest.root), view.size);
  if (!fitted.ok) {
    return fitted;
  }
  messageText = queueTextWidth(
    probed.manifest,
    (id) => fitted.value.boundsOf(id)?.width,
    widths.body,
  );
  // Where a route drawer goes, now that the block it must stay clear of has
  // been fitted and placed. The guidance is as many rows as its words need, so
  // this is read from the rows the frame published rather than counted here.
  //
  // One more measurement under that envelope, and only when it actually moved:
  // the drawer's own window admits rows against this rectangle, so the pass
  // that counts them has to be a pass that knows where it starts. Bounded, not
  // a loop — a floating layer takes no row out of any column's flow, so the
  // guidance it was moved clear of cannot move because it moved.
  const envelope = routeDrawerRect(
    view.size,
    guidanceBottomOf(probed.manifest, fitted.value),
    workspace,
    permissionBesidePane(view),
    sessionsFolded(view),
  );
  // The structural skeleton, under that envelope: every scrolling viewport
  // empty, with the controls that sit around it already in place. This is the
  // measurement an admission may be derived from, which is why it is measured
  // again rather than reusing the probe above — the probe was holding a row
  // inside the tray's viewport so the engine would size that row's control,
  // and a viewport stretched by its own contents reports the room its contents
  // wanted.
  const measuringComposerAt = (rows: number, configureDrawer?: ReplBounds): ReplPresentation =>
    presentationFor(
      view,
      queuing({
        ...measuringAt(widths, windowed, entriesRows, guidanceRows?.length ?? 1, rows, envelope),
        ...(configureDrawer === undefined ? {} : { configureDrawer }),
      }),
    );
  const inspection = profileFor(view.size) === "narrow" ? "content" : "inspection";
  const messageBox = `box:${inspection}:sidekick:message`;
  // The measured viewport can spare all but one row for composer growth.
  const maxComposerRows = (rows: number, roomCapacity: number): number =>
    roomCapacity === 0 ? 1 : rows + roomCapacity - 1;
  const measureComposer = function* (rows: number): Operation<
    Result<{
      readonly rows: number;
      readonly presentation: ReplPresentation;
      readonly measured: ReplMeasured;
      readonly capacity: number;
      readonly hasMessage: boolean;
      readonly readingViewport: ReplLayoutManifest["viewports"][number] | undefined;
    }>
  > {
    let nextRows = rows;
    let presentation = measuringComposerAt(nextRows);
    let measured = yield* renderer.measure(skeletonOps(presentation.manifest.root), view.size);
    if (!measured.ok) {
      return measured;
    }
    const hasMessage = measured.value.boundsOf(messageBox) !== undefined;
    const readingViewport = presentation.manifest.viewports.find(
      (slot) => slot.window === SIDEKICK_WINDOW || slot.window === SIDEKICK_TAB_WINDOW,
    );
    const messageRoom = readingViewport?.id ?? SIDEKICK_BODY;
    const room = measured.value.boundsOf(messageRoom);
    let capacity = capacityOf(room);
    // A collapsed viewport loses the overflow amount. Measure with one editor
    // row to distinguish a screen that can keep two editable rows from one
    // that only has room for one.
    if (nextRows > 1 && room !== undefined && capacity === 0 && hasMessage) {
      nextRows = 1;
      presentation = measuringComposerAt(nextRows);
      measured = yield* renderer.measure(skeletonOps(presentation.manifest.root), view.size);
      if (!measured.ok) {
        return measured;
      }
      capacity = capacityOf(measured.value.boundsOf(messageRoom));
    }
    return Ok({
      rows: nextRows,
      presentation,
      measured: measured.value,
      capacity,
      hasMessage,
      readingViewport,
    });
  };
  // A waiting queue can change its own height as the composer grows.
  const initialComposer = yield* measureComposer(
    (staged?.queued.length ?? 0) > 0 ? 1 : workspaceMessageRows(view.size),
  );
  if (!initialComposer.ok) {
    return initialComposer;
  }
  const {
    rows: measuredRows,
    presentation: measured,
    measured: third,
    capacity,
    hasMessage,
    readingViewport,
  } = initialComposer.value;
  // The entry reading, fitted to the transcript's measured inner width. It
  // happens here — after the widths are known and before anything is admitted —
  // because the rows it produces are what the window has to admit and what the
  // descriptions have to say. Preparing it later would admit a count from one
  // list and describe another.
  //
  // Independent probe elements, so nothing about this measurement touches the
  // tree the frame is about to draw.
  //
  // A profile with no pane for it has no reading: a frame refused for being too
  // small publishes no transcript and no routed outlet, so there is no measured
  // region to fit one to. That is different from a pane too narrow to hold a
  // grapheme, which is a refusal and stays one.
  const sides = sidesShown(view);
  const shownReading = sides ? sideView(view, "output") : view;
  // The rows this frame measured for Output, which decide whether a running
  // step's band has room to be set apart.
  const outputSlot = measured.manifest.viewports.find((slot) => slot.window === READING_WINDOW);
  const outputRows =
    outputSlot === undefined ? undefined : capacityOf(third.boundsOf(outputSlot.id));
  const reading =
    widths.surfaceBody < 1
      ? Ok(undefined)
      : yield* prepareReading(
          renderer,
          view.size,
          selectedWorkLines(shownReading, store?.formatted, store?.sourceInspections, outputRows),
          widths.surfaceBody,
          store,
          readingColumns(shownReading),
        );
  const sourceBody = sides ? (widths.sourceBody ?? 0) : 0;
  const sourceView = sourceBody < 1 ? undefined : sideView(view, "source");
  const sourceReading =
    sourceView === undefined
      ? Ok(undefined)
      : yield* prepareReading(
          renderer,
          view.size,
          selectedWorkLines(sourceView, store?.formatted, store?.sourceInspections),
          sourceBody,
          store?.source,
          readingColumns(sourceView),
        );
  // What this frame formatted is all the reading goes on holding.
  store?.formatted.settle();
  store?.sourceInspections.settle();
  if (!reading.ok) {
    return reading;
  }
  if (!sourceReading.ok) {
    return sourceReading;
  }
  // A drawer row is one displayed row: fitting the presented question or
  // permission text before admission keeps wrapped content reachable.
  const asked = previewedMessage(view);
  const preview =
    asked === undefined || widths.drawer < 1
      ? Ok(undefined)
      : yield* fitPlain(renderer, view.size, messageLines(asked), widths.drawer);
  if (!preview.ok) {
    return preview;
  }
  // The chat, fitted to the pane that holds it. The width is the pane's own:
  // wide and medium draw the chat in the right-hand column, and a narrow frame
  // routes it into the one outlet it has, which is the width the lists use.
  // The body's own width, which is the pane less its gutter — and what every
  // row inside the inset is built to.
  const chatRoom = widths.body;
  // And only where this frame has a chat window to put it in, which the frame
  // it just measured already answers. A wide frame showing Bindings still has a
  // positive inspection width and describes no chat row at all, so fitting one
  // there measured text nobody was going to draw — and measured it again on
  // every keystroke. Showing or revealing the chat publishes that window again,
  // and this is the pass that fits it against the geometry it has now.
  const chat =
    chatRoom < 1 || readingViewport?.window !== SIDEKICK_WINDOW
      ? Ok(undefined)
      : yield* (chatStore ?? createChatPreparationStore(createPlainFitStore())).prepare(
          view,
          renderer,
          chatRoom,
        );
  if (!chat.ok) {
    return chat;
  }
  const asking = chat.value === undefined ? undefined : askingShown(view);
  const askingRoom = askingWidth(chatRoom);
  const askingPreview =
    asking === undefined || askingRoom < 1
      ? Ok(undefined)
      : yield* fitPlain(renderer, view.size, messageLines(asking.question.message), askingRoom);
  if (!askingPreview.ok) {
    return askingPreview;
  }
  const askingNotices =
    asking === undefined || askingRoom <= NOTICE_INDENT.length
      ? Ok(undefined)
      : yield* fitNotices(
          renderer,
          view.size,
          formNotices(asking.question.form, asking.held.form, "asking"),
          NOTICE_INDENT,
          askingRoom - NOTICE_INDENT.length,
        );
  if (!askingNotices.ok) {
    return askingNotices;
  }
  // The message's own value, cut to the inside of the composer's edge. Its
  // rows are what the composer is as tall as, so this is fitted before the
  // height is chosen and the height is chosen before the chat is admitted
  // against what is left.
  //
  // Soft wrapping is display only: the string below is the one the person is
  // editing, and the cuts put no newline into it.
  // A Sidekick tab shares this composer with the conversation.
  const messageWidth = widthOf(third, messageBox);
  const editors = new Map<string, ReplEditor>();
  const message =
    chatRoom < 1 || messageWidth < 1
      ? Ok(undefined)
      : yield* fitEditor(
          renderer,
          view.size,
          caretFor(view.state.message, view.state.messageCaret),
          messageWidth,
          view.focused === "sidekick:message",
          messageStore,
        );
  if (!message.ok) {
    return message;
  }
  if (message.value !== undefined) {
    editors.set("sidekick:message", message.value);
  }
  const maxRows = maxComposerRows(measuredRows, capacity);
  const fittedRows = message.value?.display.length ?? 0;
  const height =
    message.value === undefined
      ? 1
      : Math.min(
          Math.max(workspaceMessageRows(view.size), fittedRows),
          MESSAGE_VALUE_ROWS,
          maxRows,
        );
  // The newest rows, because the end is where somebody is typing.
  const messageSlice = (rows: number): readonly string[] | undefined =>
    message.value === undefined
      ? undefined
      : Object.freeze(
          message.value.display
            .slice(
              Math.max(0, Math.min(message.value.active, fittedRows - rows)),
              Math.max(0, Math.min(message.value.active, fittedRows - rows)) + rows,
            )
            .map((own) => own.text)
            .concat(Array.from({ length: Math.max(0, rows - fittedRows) }, () => "")),
        );
  const notices = yield* prepareNotices(renderer, view, widths.drawer);
  if (!notices.ok) {
    return notices;
  }
  const placeAt = function* (
    rows: number,
    reused?: { readonly presentation: ReplPresentation; readonly measured: ReplMeasured },
  ): Operation<
    Result<{
      readonly rows: number;
      readonly presentation: ReplPresentation;
      readonly measured: ReplMeasured;
      readonly configureDrawer: ReplBounds | undefined;
    }>
  > {
    let nextRows = rows;
    let presentation: ReplPresentation;
    let layout: ReplMeasured;
    if (reused !== undefined) {
      presentation = reused.presentation;
      layout = reused.measured;
    } else {
      const probed = yield* measureComposer(rows);
      if (!probed.ok) {
        return probed;
      }
      nextRows = probed.value.hasMessage
        ? Math.min(rows, maxComposerRows(probed.value.rows, probed.value.capacity))
        : rows;
      if (nextRows === probed.value.rows) {
        presentation = probed.value.presentation;
        layout = probed.value.measured;
      } else {
        presentation = measuringComposerAt(nextRows);
        const next = yield* renderer.measure(skeletonOps(presentation.manifest.root), view.size);
        if (!next.ok) {
          return next;
        }
        layout = next.value;
      }
    }
    let drawer: ReplBounds | undefined;
    if (workspace && presentedDrawer(view)?.kind === "configure") {
      const trigger = layout.boundsOf(trayDivider(inspection));
      const layer = layout.boundsOf("box:drawer:layer");
      if (trigger !== undefined && layer !== undefined) {
        const bottom = Math.floor(trigger.y);
        const top = Math.max(
          Math.floor(layer.y) + 1,
          bottom - configurePanelHeight(view, widths.drawer, notices.value),
        );
        drawer = {
          x: Math.floor(trigger.x),
          y: top,
          width: Math.floor(trigger.width),
          height: Math.max(0, bottom - top),
        };
        presentation = measuringComposerAt(nextRows, drawer);
        const next = yield* renderer.measure(skeletonOps(presentation.manifest.root), view.size);
        if (!next.ok) {
          return next;
        }
        layout = next.value;
      }
    }
    return Ok({ rows: nextRows, presentation, measured: layout, configureDrawer: drawer });
  };
  const initialPlacement = yield* placeAt(
    height,
    !hasMessage || height === measuredRows
      ? { presentation: measured, measured: third }
      : undefined,
  );
  if (!initialPlacement.ok) {
    return initialPlacement;
  }
  const placed = initialPlacement.value.presentation;
  const geometry = initialPlacement.value.measured;
  const configureDrawer = initialPlacement.value.configureDrawer;
  const shown = messageSlice(initialPlacement.value.rows);
  // The History band, measured against the terminal's own width. Prepared
  // beside the reading: where a mark lands is a proportion of the rail's
  // measured columns, so the pass that asks how wide the band is cannot
  // already have placed anything on it.
  // Below the minimum there is no band to measure: that frame is one
  // sentence and publishes no footer at all, so preparing a rail for it
  // would turn a refusal the product already handles into a measurement
  // failure.
  // And the staged composition has no band either: its footer carries one
  // compact row built from the navigation itself, and nothing it draws reads a
  // prepared rail. Measuring five rows for it is an engine render a frame
  // spent on a band that is never drawn — 65ms over a sixteen-second typing
  // workload.
  const rail =
    workspace || profileFor(view.size) === "too-small"
      ? Ok(undefined)
      : yield* prepareRail(
          renderer,
          view.size,
          view.navigation,
          view.state.route.at,
          view.size.columns,
        );
  if (!rail.ok) {
    return rail;
  }
  const editorBounds = third.boundsOf(ROUND_EDITOR_BODY);
  const highlighted = roundEditorVisible(view)
    ? sourceDocumentRuns(view.state.draft.split("\n"))
    : [];
  const editorWidth = Math.floor(editorBounds?.width ?? 0);
  const drafted =
    !roundEditorVisible(view) || editorWidth < 1
      ? Ok(undefined)
      : yield* fitEditor(
          renderer,
          view.size,
          caretFor(view.state.draft, view.state.draftCaret),
          editorWidth,
          view.focused === "footer:input",
          draftStore,
          (_text, line) => highlighted[line],
          "horizontal",
        );
  if (!drafted.ok) {
    return drafted;
  }
  let draftRows: readonly string[] | undefined;
  let draftFrom: number | undefined;
  if (drafted.value !== undefined) {
    editors.set("footer:input", drafted.value);
    const count = Math.max(1, capacityOf(editorBounds));
    const from = followDraftWindow(
      count,
      drafted.value.display.length,
      drafted.value.active,
      draftWindow,
      view.state.draft,
      view.state.draftCaret?.offset ?? view.state.draft.length,
    );
    if (draftWindow !== undefined) {
      Object.assign(draftWindow, {
        from,
        count,
        length: drafted.value.display.length,
        manual:
          draftWindow.manual === true &&
          draftWindow.draft === view.state.draft &&
          draftWindow.caret === (view.state.draftCaret?.offset ?? view.state.draft.length),
        draft: view.state.draft,
        caret: view.state.draftCaret?.offset ?? view.state.draft.length,
      });
    }
    draftFrom = from;
    const shown = drafted.value.display.slice(from, from + count).map((one) => one.text);
    draftRows = [...shown, ...Array.from({ length: count - shown.length }, () => "")];
  } else if (draftWindow !== undefined) {
    for (const key of Object.keys(draftWindow)) {
      Reflect.deleteProperty(draftWindow, key);
    }
  }
  let document: ReplPresentationContext["document"];
  let documentWidth: number | undefined;
  let documentProposal: ReplFittedProposal | undefined;
  let documentPassage: ReplPassageWords | undefined;
  const documentBounds = third.boundsOf(DOCUMENT_BODY);
  const measuredDocumentWidth = Math.floor(documentBounds?.width ?? 0);
  if (
    view.live.document !== undefined &&
    view.documentFit !== undefined &&
    documentVisible(view) &&
    measuredDocumentWidth > 0
  ) {
    documentWidth = measuredDocumentWidth;
    const { caret, passage, loaded, changed } = view.live.document;
    const { layout, window, proposal } = view.documentFit;
    const offered = passage?.kind === "ready" ? passage.range : undefined;
    const marked = passage?.kind === "drafting" ? passage.range : undefined;
    const capacity = Math.max(1, capacityOf(documentBounds));
    let inlineRows = 0;
    if (passage !== undefined && passage.kind !== "ready" && passage.kind !== "drafting") {
      const fittedWords = yield* fitPassageWords(
        renderer,
        view.size,
        passage,
        Math.max(1, measuredDocumentWidth - layout.gutterWidth(caret.value)),
        passageControlCells(passage.controls),
        view.frameAt,
      );
      if (!fittedWords.ok) {
        return fittedWords;
      }
      documentPassage = fittedWords.value;
    }
    if (passage !== undefined) {
      // Reuse the layout's cached line index so Ask frames never rescan the whole document.
      const gutter = layout.gutterWidth(caret.value);
      if (passage.kind === "conflict" && proposal !== undefined) {
        const conflictKey = `${loaded}:${passage.replacement}`;
        if (proposal.key !== conflictKey) {
          proposal.key = conflictKey;
          proposal.window.first = { line: 0, row: 0 };
        }
        const baseActionRows = documentPassageControlRowCount(
          passage.controls,
          measuredDocumentWidth,
          gutter,
        );
        const scrollActionRows = documentPassageControlRowCount(
          [...passage.controls, { label: "Earlier" }, { label: "More" }],
          measuredDocumentWidth,
          gutter,
        );
        const proposalRoom = Math.max(1, measuredDocumentWidth - gutter - 2);
        const headerRows = documentPassage?.said.length ?? 1;
        const maxNoScroll = Math.max(1, capacity - 1 - headerRows - baseActionRows);
        const maxWithScroll = Math.max(1, capacity - 2 - headerRows - scrollActionRows);
        const fittedProposal = yield* proposal.layout.fit(
          renderer,
          view.size,
          passage.replacement,
          proposalRoom,
          maxNoScroll,
          maxWithScroll,
          proposal.window,
        );
        if (!fittedProposal.ok) {
          return fittedProposal;
        }
        documentProposal = fittedProposal.value;
        proposal.pageRows = Math.max(1, documentProposal.rows.length);
        const bodyRows = documentProposal.empty ? 1 : documentProposal.rows.length;
        inlineRows =
          headerRows +
          bodyRows +
          (documentProposal.scrollable ? 1 + scrollActionRows : baseActionRows);
      } else {
        if (proposal !== undefined) {
          proposal.key = undefined;
          proposal.window.first = { line: 0, row: 0 };
        }
        inlineRows = documentPassageRowCount(
          passage,
          documentPassage,
          measuredDocumentWidth,
          gutter,
        );
      }
    } else if (proposal !== undefined) {
      proposal.key = undefined;
      proposal.window.first = { line: 0, row: 0 };
    }
    const keepVisible =
      passage !== undefined &&
      (passage.kind === "drafting" ||
        view.focused?.startsWith("document:passage:control:") === true ||
        (caret.offset >= passage.range.from && caret.offset <= passage.range.to));
    const inline =
      passage !== undefined && inlineRows > 0
        ? { range: passage.range, rows: inlineRows, keepVisible }
        : undefined;
    const fitted = yield* layout.fit(
      renderer,
      view.size,
      caret,
      measuredDocumentWidth,
      capacity,
      view.focused === DOCUMENT_INPUT,
      window,
      marked,
      inline,
      offered,
      [
        ...documentPassageBars(passage),
        ...(changed?.marks ?? []).map((mark) => ({
          ...mark,
          token: "successful-outcome" as const,
        })),
      ],
      documentFaultLine(view.live.document),
    );
    if (!fitted.ok) {
      return fitted;
    }
    editors.set(DOCUMENT_INPUT, fitted.value);
    document = fitted.value.display.map((one) => one.text);
  }
  const detailLines = widths.drawer < 1 ? [] : retainedDetailsOf(view);
  const details =
    detailLines.length === 0
      ? Ok(undefined)
      : yield* fitPlain(renderer, view.size, detailLines, widths.drawer);
  if (!details.ok) {
    return details;
  }
  const sessions = (chatStore ?? createChatPreparationStore(createPlainFitStore())).sessions;
  const fittedSessions = sessionsFolded(view)
    ? Ok(NO_SESSION_ROWS)
    : yield* sessions.fit(view, renderer, widths.listBody);
  if (!fittedSessions.ok) {
    return fittedSessions;
  }
  const sessionSequence = fittedSessions.value;
  const chatted = chatAsking(
    view,
    chat.value,
    {
      width: chatRoom,
      rows: capacityOf(geometry.boundsOf(readingViewport?.id ?? SIDEKICK_BODY)),
    },
    askingPreview.value,
    askingNotices.value,
  );
  const admitFrom = (manifest: ReplLayoutManifest, measured: ReplMeasured): ReplAdmission =>
    admissionFor({
      sessions: sessionSequence,
      view,
      manifest,
      widths,
      reading: reading.value,
      sourceReading: sourceReading.value,
      preview: preview.value,
      chatSequence: chatted,
      queue: queued.value,
      ...(tabList === undefined ? {} : { tabList }),
      notices: notices.value,
      details: details.value,
      boundsOf: (id: string) => measured.boundsOf(id),
    });
  const admission = admitFrom(placed.manifest, geometry);
  const context: ReplPresentationContext = {
    timeline,
    widths,
    admission,
    measuring: false,
    entriesWindowed: windowed,
    entriesRows,
    capture: "capture",
    reading: reading.value,
    sourceReading: sourceReading.value,
    preview: preview.value,
    chat: chat.value?.fitted,
    chatSequence: chatted,
    chatMaterialize: chatStore?.materialize,
    sessions: sessionSequence,
    sessionMaterialize: sessions.materialize,
    message: shown,
    guidance: guidanceRows,
    actionRefusal,
    ...(questionRows === undefined
      ? {}
      : { documentQuestion: questionRows, documentQuestionBeside: questionBeside }),
    ...(noticeRows === undefined ? {} : { documentNotice: noticeRows }),
    ...(documentLabel === undefined ? {} : { documentLabel }),
    drawerHelp,
    refusal: refusalRows,
    ...(errorDetails.value === undefined ? {} : { errorDetails: errorDetails.value }),
    rail: rail.value,
    drawer: envelope,
    ...(configureDrawer === undefined ? {} : { configureDrawer }),
    queueText: messageText,
    ...(sourceRows === undefined ? {} : { sourceRows }),
    ...(configure === undefined ? {} : { configure }),
    ...(selector === undefined ? {} : { selector }),
    ...(loopBrief ? { loopBrief } : {}),
    draft: draftRows,
    draftFrom,
    ...(document === undefined ? {} : { document }),
    ...(documentWidth === undefined ? {} : { documentWidth }),
    ...(documentProposal === undefined ? {} : { documentProposal }),
    ...(documentPassage === undefined ? {} : { documentPassage }),
    editors,
    notices: notices.value,
    details: details.value,
    ...(tabList === undefined ? {} : { tabList, tabTextWidth, tabControls }),
    queue: queued.value,
    recovery: recovery.value,
    queueStatus: queueStatus.value,
    headers: wrapped.size === 0 ? undefined : wrapped,
  };
  const prepareField = function* (
    field: ReplDescribedView<ReplAction>,
    room: number,
  ): Operation<Result<void>> {
    const input = fields(field.input);
    const value = input?.["text"];
    const prompt = input?.["prompt"];
    const offset = input?.["caret"];
    const column = input?.["column"];
    const focused = input?.["focused"] === true;
    if (typeof value !== "string" || typeof prompt !== "string" || typeof offset !== "number") {
      return Ok(undefined);
    }
    const tabEditors = input?.["purpose"] === "sidekick-tab" ? view.tabEditors : undefined;
    const backward = input?.["backward"] === true;
    const inputs =
      tabEditors === undefined
        ? undefined
        : JSON.stringify([
            value,
            prompt,
            offset,
            column,
            focused,
            backward,
            room,
            view.size.columns,
            view.size.rows,
          ]);
    const cached = tabEditors?.get(field.key);
    if (cached !== undefined && cached.inputs === inputs) {
      editors.set(field.key, cached.value);
      return Ok(undefined);
    }
    const editor = yield* fitField(renderer, view.size, field.input, room);
    if (!editor.ok) {
      return editor;
    }
    editors.set(field.key, editor.value);
    if (inputs !== undefined) {
      tabEditors?.set(field.key, { inputs, value: editor.value });
    }
    return Ok(undefined);
  };
  if (placed.inlineFields !== undefined) {
    for (const { id, field } of placed.inlineFields) {
      const edited = yield* prepareField(field, widthOf(geometry, id));
      if (!edited.ok) {
        return edited;
      }
    }
  }
  for (const key of view.tabEditors?.keys() ?? []) {
    if (!editors.has(key)) {
      view.tabEditors?.delete(key);
    }
  }
  const collect = function* (
    descriptions: readonly ReplDescription<ReplAction>[],
  ): Operation<Result<void>> {
    for (const description of descriptions) {
      const read = readDescription(description);
      if (read.component === FIELD && !editors.has(read.key)) {
        const edited = yield* prepareField(
          read,
          read.key === DOCUMENT_ASK_INPUT && documentWidth !== undefined
            ? view.live.document?.savingTo === undefined
              ? instructionRoom(editors.get(DOCUMENT_INPUT), documentWidth)
              : Math.max(
                  1,
                  (roundFooterWidth(widths.surface) ?? documentWidth) -
                    DOCUMENT_QUESTION_INSET -
                    (savePathRows(view.size) > 1 ? INSTRUCTION_BOX_CELLS : 0),
                )
            : read.key.startsWith("asking:")
              ? askingRoom
              : read.key.startsWith("drawer:")
                ? widths.drawer
                : widths.surfaceBody,
        );
        if (!edited.ok) {
          return edited;
        }
      }
      const result = yield* collect(read.children);
      if (!result.ok) {
        return result;
      }
    }
    return Ok(undefined);
  };
  const documentAskVisible =
    documentVisible(view) &&
    (view.live.document?.savingTo !== undefined ||
      (view.live.document?.passage?.kind === "drafting" &&
        (editors.get(DOCUMENT_INPUT)?.inlineGap?.rows ?? 0) > 0));
  // A question's fields can appear only after admission.
  const editorsPrepared =
    workspace &&
    chatted?.asking === undefined &&
    view.selection.drawers.length === 0 &&
    !modalOpen(view) &&
    editors.has("sidekick:message") &&
    (!view.state.draftOpen || editors.has("footer:input")) &&
    (!documentVisible(view) ||
      (editors.has(DOCUMENT_INPUT) && (!documentAskVisible || editors.has(DOCUMENT_ASK_INPUT))));
  if (!editorsPrepared) {
    const edited = yield* collect(presentationFor(view, context).descriptions);
    if (!edited.ok) {
      return edited;
    }
  }
  const footerBounds = geometry.boundsOf("box:footer");
  const footerTop = footerBounds === undefined ? undefined : Math.floor(footerBounds.y);
  const followBounds =
    geometry.boundsOf("box:transcript:work:follow") ?? geometry.boundsOf("box:content:work:follow");
  return Ok({
    context,
    admission,
    presentation: presentationFor(view, context),
    footerTop,
    followBounds,
  });
}

/** The one-line text the document's editor is asking for, and its caret. */
function askedText(document: ReplDocumentReading | undefined): ReplCaret | undefined {
  return (
    document?.savingTo ??
    (document?.passage?.kind === "drafting" ? document.passage.caret : undefined)
  );
}

/** A question's message as the lines there are to fit. */
function messageLines(message: string) {
  return message.split("\n").map((text, offset) => ({
    key: `message:${offset}`,
    text,
    runs: sourceRuns(text),
  }));
}

/**
 * Fit each of the drawer's notices onto the rows its interior has room for.
 *
 * Through the engine and the original graphemes, which is what the width of a
 * row actually is: a pure builder counting code units gave a seventy-character
 * ASCII token a seventy-two cell row inside thirty and drew none of it, and
 * twelve spaced CJK words a forty-eight cell row inside thirty.
 *
 * The declared indent is taken out of the room and put back on every row, so a
 * wrapped notice still reads as one thing set in from the drawer's edge and the
 * rows it is paid out over are each as wide as the drawer's own. A room of less
 * than one cell is a frame that has measured nothing, and prepares nothing.
 */
function* prepareNotices(
  renderer: ReplRenderer,
  view: ReplView,
  width: number,
): Operation<Result<ReplPreparedNotices | undefined>> {
  const notices = drawerNoticesOf(view);
  const indent =
    presentedDrawer(view)?.kind === "configure" ? " ".repeat(CONFIGURE_LABEL_WIDTH) : NOTICE_INDENT;
  const room = width - indent.length;
  if (notices.length === 0 || room < 1) {
    return Ok(undefined);
  }
  const prepared = new Map<string, { lines: string[]; cells?: number }>();
  const prefix = "drawer:configure:model:";
  const models = notices.filter((one) => one.key.startsWith(prefix));
  if (models.length) {
    const available = Math.max(2, width - CONFIGURE_LABEL_WIDTH - 5);
    const names = yield* fitCellsTogether(
      renderer,
      view.size,
      models.map((one) => ({ text: one.text, keep: "" })),
      Math.floor(available / 2),
    );
    if (!names.ok) {
      return names;
    }
    const sizes = yield* measureCellWidths(
      renderer,
      view.size,
      names.value.map((one) => one.text),
    );
    if (!sizes.ok) {
      return sizes;
    }
    const longest = Math.max(...sizes.value);
    const ids = yield* fitCellsTogether(
      renderer,
      view.size,
      models.map((one) => ({ text: one.key.slice(prefix.length), keep: "" })),
      available - longest,
    );
    if (!ids.ok) {
      return ids;
    }
    for (const [i, model] of models.entries()) {
      prepared.set(model.key, {
        lines: [names.value[i].text, " ".repeat(3 + longest - sizes.value[i]) + ids.value[i].text],
      });
    }
  }
  const choice = (key: string) =>
    key.startsWith("drawer:configure:effort:") ||
    key.startsWith("drawer:permission:choice:") ||
    key === "drawer:permission:delegate";
  const sentences = yield* fitNotices(
    renderer,
    view.size,
    notices.filter((one) => !one.key.startsWith(prefix) && !choice(one.key)),
    indent,
    room,
  );
  if (!sentences.ok) {
    return sentences;
  }
  const choices = notices.filter((one) => !one.key.startsWith(prefix) && choice(one.key));
  if (choices.length > 0) {
    const inset =
      view.selection.drawers.at(-1)?.kind === "live-permission" ? 2 : CONFIGURE_LABEL_WIDTH + 4;
    const fitted = yield* fitPlain(renderer, view.size, choices, Math.max(1, width - inset));
    if (!fitted.ok) {
      return fitted;
    }
    const first = fitted.value.filter((one) => !one.continuation);
    const measured = yield* measureCellWidths(
      renderer,
      view.size,
      first.map((one) => one.text),
    );
    if (!measured.ok) {
      return measured;
    }
    for (const [index, one] of first.entries()) {
      prepared.set(one.line, { lines: [], cells: measured.value[index] });
    }
    for (const one of fitted.value) {
      prepared.get(one.line)?.lines.push(one.text);
    }
  }
  return Ok(new Map([...sentences.value, ...prepared]));
}

/** Which region's width the text that must fit one is bounded by. */
function widthsOf(manifest: ReplLayoutManifest, measured: ReplMeasured): ReplMeasuredWidths {
  // The inside of a pane where the pane has edges, and the pane itself where it
  // has none. A row written to the outer bound of a bordered pane is as wide as
  // the pane *and* its edges, which is two columns more room than it has — and a
  // row wider than its column widens that column and publishes a hit box
  // reaching into the one beside it. The outer bounds stay in `regions`, which
  // is what the pane geometry contract keeps asking.
  // The pane's own content, asked for by what it answers rather than by which
  // box happens to come first. Every shared column publishes two: the pane the
  // heading band spans, and the body inset inside it that the rows under that
  // heading are built to. A lookup that took either one would build a header as
  // narrow as the reading beneath it, or a reading as wide as its heading.
  const paneOf = (...names: readonly ReplRegion[]): number => {
    for (const name of names) {
      const inside = manifest.contents.find(
        (content) => content.region === name && content.kind === "pane",
      );
      if (inside !== undefined) {
        return widthOf(measured, inside.id);
      }
      const found = manifest.regions.find((region) => region.region === name);
      if (found !== undefined) {
        return widthOf(measured, found.id);
      }
    }
    return 0;
  };
  /**
   * One named body's own width, or the pane's where this frame drew no body.
   *
   * By its own id and not by its region, because the narrow outlet is one
   * region for all three readings: a frame routing the Sidekick there publishes
   * that chat's inset body under `content`, and a lookup by region would hand
   * the Transcript's directions the chat's width. Falling back to the pane is
   * what keeps the narrow outlet's rows exactly as wide as they have always
   * been — it draws no Transcript or sidebar inset and is not given one.
   */
  const bodyOf = (id: string, ...names: readonly ReplRegion[]): number => {
    const found = manifest.contents.find((content) => content.id === id);
    return found === undefined ? paneOf(...names) : widthOf(measured, found.id);
  };
  const drawer = manifest.viewports.find((slot) => slot.region === "drawer");
  return {
    // Narrow has one routed outlet and no columns, so every row that would land
    // in a column lands there instead.
    surface: paneOf("transcript", "content"),
    list: paneOf("sidebar", "content"),
    inspection: paneOf("inspection", "content"),
    // Each column's body, which is its pane less the gutter on each side.
    surfaceBody: bodyOf(TRANSCRIPT_BODY, "transcript", "content"),
    sourceBody: manifest.contents.some((content) => content.id === SOURCE_BODY)
      ? widthOf(measured, SOURCE_BODY)
      : undefined,
    listBody: bodyOf(SIDEBAR_BODY, "sidebar", "content"),
    body: bodyOf(SIDEKICK_BODY, "inspection", "content"),
    drawer: Math.max(0, widthOf(measured, drawer?.id) - (drawer?.gutter ?? 0)),
    queue: widthOf(measured, manifest.contents.find((content) => content.id === QUEUE_TEXT)?.id),
  };
}

function widthOf(measured: ReplMeasured, id: string | undefined): number {
  if (id === undefined) {
    return 0;
  }
  return Math.max(0, Math.floor(measured.boundsOf(id)?.width ?? 0));
}

/** The Entries viewport's structural id, or one nothing measures. */
function entriesViewportOf(manifest: ReplLayoutManifest): string {
  return manifest.viewports.find((slot) => slot.window === ENTRIES_WINDOW)?.id ?? "";
}

/**
 * Process-local memory of the draft editor's visible window, kept outside
 * ReplState and cleared when the editor closes.
 */
export interface ReplDraftWindow {
  /** Whether wheel input holds the window away from caret following. */
  manual?: boolean;
  /** First visible row. */
  from?: number;
  /** Visible row count of the last frame, used to clamp wheel movement. */
  count?: number;
  /** Total draft rows of the last frame, used to clamp wheel movement. */
  length?: number;
  /** Draft text the window last followed. */
  draft?: string;
  /** Caret offset the window last followed. */
  caret?: number;
}

/** Keeps the caret inside the remembered window, clamped to the available rows. */
export function draftWindowFrom(
  count: number,
  length: number,
  active: number,
  remembered?: number,
): number {
  const last = Math.max(0, length - count);
  let from = remembered ?? Math.min(active, last);
  if (active < from) {
    from = active;
  } else if (active >= from + count) {
    from = active - count + 1;
  }
  return Math.max(0, Math.min(from, last));
}

/**
 * Keeps a manually wheeled row while the caret and draft are unchanged, so a wheel
 * move survives repaints; otherwise applies draftWindowFrom.
 */
export function followDraftWindow(
  count: number,
  length: number,
  active: number,
  held: ReplDraftWindow | undefined,
  draft: string,
  caret: number,
): number {
  return held?.manual === true && held.draft === draft && held.caret === caret
    ? Math.max(0, Math.min(held.from ?? 0, Math.max(0, length - count)))
    : draftWindowFrom(count, length, active, held?.from);
}

/**
 * Keep the draft's window through a Format, and put it back when one is undone.
 *
 * Formatting keeps every line on its row, so a wheeled window holds the same
 * lines against the formatted text. The state that comes back remembers where
 * the window stood before the Format.
 */
export function reindentedWindow(
  before: ReplState,
  after: ReplState,
  window: ReplDraftWindow,
): ReplState {
  if (after.draft === before.draft) {
    return after;
  }
  const caretOf = (state: ReplState): number => state.draftCaret?.offset ?? state.draft.length;
  const held = {
    from: window.from,
    manual:
      window.manual === true && window.draft === before.draft && window.caret === caretOf(before),
  };
  Object.assign(window, before.formatUndo?.window ?? held, {
    draft: after.draft,
    caret: caretOf(after),
  });
  return after.formatUndo === undefined
    ? after
    : Object.freeze({ ...after, formatUndo: { ...after.formatUndo, window: held } });
}
