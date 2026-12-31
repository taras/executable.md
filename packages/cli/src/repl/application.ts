import type { ReplActivity } from "./lifecycle.ts";
import {
  SIDEKICK_TAB_CONTINUATION,
  SIDEKICK_TAB_HEADER,
  SIDEKICK_TAB_ITEM,
  SIDEKICK_TAB_PART,
  SIDEKICK_TAB_TRAILING,
  SIDEKICK_TAB_WINDOW,
  tabHeader,
  tabItem,
  tabPart,
  tabTrailing,
  type TabBody,
} from "./tabs.ts";
import {
  tabText,
  type FittedTabList,
  type TabEditorFit,
  type createTabListFit,
} from "./tab-fitting.ts";
import {
  explorationOf,
  explores,
  type ReplExploration,
  type ReplResponseOperation,
} from "./exploring.ts";
import { turnUsageInDetails, turnUsageSummary, usageSummary, type ReplUsage } from "./usage.ts";
/**
 * Own screen state and reduce semantic actions against one resolved model prefix
 * and this process's live overlay. Components receive detached view data, with
 * no session, repository, route mutator or host operation.
 *
 * A frozen prefix fills nothing from the live head: no output, waiting question
 * or pause capability. Navigation resolves a whole candidate route before
 * adoption; a refusal preserves the standing route, selection and draft.
 */

import { FOLLOW_RUNNING_COMPONENT, type ReplFocusHint } from "./focus-hints.ts";

import { VIEWPORT } from "./components/viewport.ts";

import { boundaries, caretFor, reindentedCaret, selectedText } from "./caret.ts";
import type { ReplCaret } from "./caret.ts";

import type { SidekickQueueSnapshot } from "./sidekick/dispatch.ts";
import { messageOrigin } from "./sidekick/origin.ts";
import { delegationPrompt } from "./sidekick/permission-delegation.ts";
import type { MessageOrigin } from "./sidekick/history.ts";
import { formatSource } from "@executablemd/core";
import { Ok, type Result } from "effection";
import type { Json } from "@executablemd/durable-streams";
import type { AgentOption, AgentOptions, SessionConfiguration } from "@executablemd/agent/api";

import {
  describe as describeNode,
  fields,
  readDescription,
  runText,
  tokenRuns,
} from "./description.ts";
import type {
  ReplComponent,
  ReplDescribedView,
  ReplDescription,
  ReplTokenRun,
  ReplViewData,
} from "./description.ts";
import {
  actionRowProps,
  bandProps,
  bodyProps,
  insetBodyProps,
  headerBandProps,
  headerRowProps,
  headerTitleProps,
  box,
  columnProps,
  COLUMN_TOP_GAP,
  stackProps,
  CONTROL_PROPS,
  detailsProps,
  drawerLayerProps,
  formBodyProps,
  formHeadingProps,
  conversationTabsPlacement,
  routeDrawerRect,
  sidekickDrawerRect,
  footerProps,
  inspectionWidth,
  paneColumnProps,
  paneContentProps,
  paneProps,
  NARROW,
  profileFor,
  refusalProps,
  refusalText,
  rootProps,
  rowProps,
  sharedColumnRows,
  sidebarWidth,
  tabProps,
  tabRowProps,
  viewportProps,
  bandRowProps,
  BODY_GUTTER,
  fittedPartProps,
  fittedRowProps,
  INSTRUCTION_BOX_CELLS,
  INSTRUCTION_BOX_ROWS,
  instructionBoxProps,
  passageTriggerProps,
  flatten,
  GROWING_STACK_PROPS,
  inlineActionRowProps,
  partsRowProps,
  roundEditorOutlineProps,
  composerOutlineProps,
  COMPOSER_EDGES,
  dividerRowProps,
  TRAY_DIVIDER_ROWS,
  composerInputProps,
  trayPartProps,
  SPACER_PROPS,
  statedPartProps,
  WORKSPACE_DRAFT_GAP,
  roundFooterWidth,
  questionRoomBeside,
  roundFooterRowProps,
  WORKSPACE_LIST_GUTTER,
  workspaceQueueRows,
  documentTextSpacing,
  workspaceActivitySpacing,
  workspaceBarRows,
  workspaceBodyRows,
  WORKSPACE_HISTORY_ROWS,
  workspaceHeadingGap,
  ANSWER_SIDEKICK_ROW_CELLS,
  DIVIDER_TAIL_CELLS,
  WORKSPACE_QUEUE_GAP,
  workspaceQueueMessages,
  workspaceTopRows,
  DRAWER_INSET,
  formRowProps,
  TAB_GAP,
  TAB_INSET,
  BUTTON_GAP,
  BUTTON_PROPS,
  workspaceBlockProps,
  workspaceBodyProps,
  workspaceColumnProps,
  workspaceConversationWidth,
  viewSwitcherProps,
  workspaceHeaderProps,
  workspaceInsideWidth,
  workspaceTranscriptWidth,
  workspaceWorkWidth,
  sideProps,
  stackedProps,
  sidesFit,
  sidesRowProps,
  sideWidths,
} from "./layout.ts";
import type {
  ReplBounds,
  ReplBox,
  ReplLayoutManifest,
  ReplRegion,
  ReplViewportSlot,
} from "./layout.ts";
import {
  admitActions,
  admitRows,
  endOf,
  capacityOf,
  NOTHING_ADMITTED,
  scrolled,
} from "./layout-admission.ts";
import type { ReplAdmission, ReplWindow } from "./layout-admission.ts";
import {
  controlStyle,
  ORDINARY,
  REPL_PALETTE,
  styleOf,
  terminalColour,
} from "./presentation-style.ts";
import type { EntryRestoreProgress } from "./paged-history.ts";
import { placeScreen } from "./screen-regions.ts";
import type { ReplPresentationRole, ReplRowStyle } from "./presentation-style.ts";
import { firstTextLine, jsonRuns, sourceRuns, trimLeadingBlankLines } from "./presentation-text.ts";
import { NO_NAVIGATION } from "./navigation.ts";
import { arrivedAt, stepTo } from "./back-forward.ts";
import type { ReplBackForward, ReplDestination, ReplRoundPaneChoice } from "./back-forward.ts";
import { entryKey } from "./entries.ts";
import type { ReplHistoryNavigation } from "./navigation.ts";
import { blankBand, EMPTY_BAND } from "./history-rail.ts";
import type { ReplPreparedRail } from "./history-rail.ts";
import { roundSteps } from "./model.ts";
import {
  documentLines,
  breadcrumbReading,
  entryReading,
  receiptReading,
  NO_READING,
  readingLines,
  stepReading,
} from "./source-reading.ts";
import { commandLinesOf, runningBands, runningSteps } from "./round-output.ts";
import type { ReplOutputBand } from "./round-output.ts";
import { roundDocument, roundSources, scopeOccurrence } from "./round-document.ts";
import type { SidekickFeedback } from "./sidekick/model.ts";
import { replyFailureText } from "./sidekick/model.ts";
import { DRAFT_FILLED } from "./sidekick/controls.ts";
import type { SidekickRoundDelivery } from "./sidekick/history.ts";
import { commandStreams, inertCommandText, styledParts } from "./command-output.ts";
import type { ReplCommandOutput } from "./command-output.ts";
import type { ReplReading, ReplSourceInspectionStore } from "./source-reading.ts";
import {
  fitCells,
  fitCellsTogether,
  layoutTableAt,
  readingRuns,
  fitPlain,
  slicedRuns,
} from "./fitting.ts";
import {
  createMarkdownStore,
  markdownLines,
  styledOutputText,
  withoutStrayLinkEnds,
} from "./markdown.ts";
import type { ReplCellLine, ReplFittedCells, ReplTableLayouts } from "./fitting.ts";
import type { ReplMarkdownLine, ReplMarkdownStore } from "./markdown.ts";
import type { ReplPlainFitStore, ReplReadingColumns, ReplRowCut } from "./fitting.ts";
import type { ReplRenderer } from "./renderer.ts";
import type { Operation } from "effection";
import type {
  ReplEditor,
  ReplFittedLabel,
  ReplFittedLine,
  ReplPreparedReading,
  ReplPreparedRow,
} from "./fitting.ts";
// The one gate, reached from here as well as from the root. A pure decision
// module: no session, no repository, no resolver and no authority crosses it,
// so the reduction stays a reduction while still refusing on exactly the terms
// the root admits on.
import {
  cleared,
  acceptedMessage,
  acknowledgedInstruction,
  edited,
  initialRevisions,
  submittable,
} from "./sidekick/gate.ts";
import type { Instruction, Reservation, Revisions, Submitter } from "./sidekick/gate.ts";
import type { ReplTerminalSize } from "./terminal.ts";
import {
  decodeLocation,
  locationReader,
  receiptKey,
  resolveLocation,
  surfaceForDrawer,
} from "./route.ts";
import type {
  ReplBindingsView,
  ReplDrawerRef,
  ReplLiveAvailability,
  ReplRoundTab,
  ReplRoute,
  ReplSelection,
  ReplSidekickAvailability,
  ReplSurface,
} from "./route.ts";
import { entryInputBindings, entryOutput } from "./model.ts";
import type {
  ReplAgentPermission,
  ReplAgentTurn,
  ReplBinding,
  ReplEntry,
  ReplEntryOutput,
  ReplModel,
  ReplRow,
  ReplScope,
} from "./model.ts";
import { elapsedTime } from "./elapsed-time.ts";
import { SIDEKICK_SPINNER } from "./passage-words.ts";
import type { ReplPassageWords } from "./passage-words.ts";
import { CHECKED } from "./elicitation.ts";
import type { ReplQuestion, ReplQuestionForm } from "./elicitation.ts";
import type {
  ReplAgentReading,
  ReplAgentSlot,
  ReplLiveChoice,
  ReplLivePermission,
  ReplLiveTurn,
  ReplLiveTurnState,
  ReplPermissionDecision,
  ReplToolCall,
} from "./agent.ts";
import type { ExpansionState } from "./expansion.ts";
import type { ReplTree } from "./reconcile.ts";
import {
  ASKING,
  DETAILS,
  DRAWER,
  READING,
  FIELD,
  fieldLabel,
  fieldText,
  controlRoomOf,
  controlText,
  LINE,
  SELECT_ROW,
} from "./components/rows.ts";
import type { ReplAction } from "./components/actions.ts";
import type {
  ReplDocumentLayout,
  ReplDocumentWindow,
  ReplFittedProposal,
  ReplProposalLayout,
  ReplLineBar,
  ReplProposalWindow,
} from "./document-layout.ts";
import {
  DOCUMENT_ASK_INPUT,
  DOCUMENT_INPUT,
  LOOP_BUTTON,
  DOCUMENT_PASSAGE_TRIGGER,
  DOCUMENT_QUESTION_TRIGGER,
} from "./document-mount.ts";
import type {
  ReplDocumentControl,
  ReplDocumentNotice,
  ReplDocumentReading,
} from "./document-mount.ts";
import {
  drawerLine,
  field,
  fittedField,
  fittedFieldRuns,
  isControl,
  line,
  requesting,
  row,
  type Described,
} from "./described-row.ts";
import {
  ASKING_SUBMIT,
  blankRow,
  chosenForm,
  controlKey,
  editedCaret,
  editedForm,
  EMPTY_FORM,
  fieldRowsAt,
  fieldWidth,
  FORM_SUBMIT,
  formNotices,
  formOptionKey,
  formProblems,
  formRowBox,
  formRows,
  messageRows,
  NOTICE_INDENT,
  refusedForm,
  requiredNow,
} from "./question-form.ts";
import type {
  DrawerRow,
  ReplDrawerNotice,
  ReplFormMessage,
  ReplFormPlace,
  ReplFormState,
  ReplPreparedNotices,
} from "./question-form.ts";
import { NO_LIFECYCLE } from "./lifecycle.ts";
import type { ReplLifecycleReading } from "./lifecycle.ts";
import type { TerminalPassage } from "@executablemd/core/host";

export type { ReplAction };

/** What this process holds that the Journal does not. */
export interface ReplLive {
  readonly componentActivity?: ReplActivity;
  readonly commandOutput?: readonly ReplCommandOutput[];
  /** Output no recorded outcome has replaced yet. */
  readonly output: string;
  /** Where command text lies in that output. */
  readonly passages?: readonly TerminalPassage[];
  /** The question waiting right now, or none. */
  readonly question: ReplQuestion | undefined;
  readonly expansion: ExpansionState;
  /** When expansion entered that state, in seconds of this process's clock. */
  readonly expansionStarted?: number;
  /** Whether this process holds the continuations, and so may pause at all. */
  readonly pausable: boolean;
  /**
   * The submission being prepared for the next entry, where there is one.
   *
   * Present from the moment a submission reserves the next slot until its entry
   * exists or its refusal arrives. It is what makes Pause available during a
   * preflight that suspends: the person who pressed Run can ask that entry to
   * stop before it expands anything, without waiting to find out whether it
   * was admitted.
   *
   * Absent — rather than a preparation nothing is preparing — because the
   * difference between "a submission is in flight" and "none is" is the whole
   * fact. Preparation is not execution: an entry that does not exist yet is not
   * running, paused, admitted or settled, and this adds no history-head state.
   */
  readonly preparing?: ReplPreparing;
  /**
   * Whether an entry's execution is still running in this process.
   *
   * The durable side cannot answer this. A root close is recorded the moment the
   * document settles, while the task that produced it is still unwinding — so a
   * screen reading only `model.settled` would offer the next entry during a
   * teardown that has not finished, and announce readiness the session would
   * refuse. Readiness is a fact about both halves, and this is the live half.
   */
  readonly running: boolean;
  /**
   * When the running Round started, in seconds of this process's clock.
   *
   * Absent for a Round an earlier process started, because no record holds it.
   */
  readonly roundStarted?: number;
  /** How many seconds each Round this process started and finished took, by its key. */
  readonly roundSeconds?: ReadonlyMap<string, number>;
  /**
   * What this process knows about Agent work no record holds yet.
   *
   * Empty for a replay, a document with no Agent work and a frozen prefix — a
   * live reading describes work this process is doing, and none of those is.
   */
  readonly agent: ReplAgentReading;
  /**
   * What this process is doing element by element, for the entry that is open.
   *
   * Empty wherever a live reading has nothing to say: a replay, a document
   * with no element in flight, and every frozen prefix. What is here is what
   * this process watched happen, which is why retained syntax and a recorded
   * admission add nothing to it.
   */
  readonly lifecycle: ReplLifecycleReading;
  /**
   * What this process's Sidekick says, where this screen has one.
   *
   * Optional because a frame can be built without one — a measurement, a
   * refusal, a proof about the reducer — and an absent Sidekick draws no chat
   * rather than an empty one.
   */
  readonly sidekick?: ReplSidekickReading;
  /** The document the bundled editor holds open, whichever view the Round pane shows. */
  readonly document?: ReplDocumentReading;
}

/**
 * One row of acknowledged chat, as the screen reads it.
 *
 * Detached values. A row carries no record, no response handle and no operation,
 * so what is drawn is what the chat history says and a component cannot reach
 * past it. `key` is its mounted identity, which is what keeps focus on the row a
 * reader left it on when the next reply arrives.
 */
export interface ReplSidekickChatRow {
  readonly contextCompactions?: number;
  readonly usageLine?: string;
  readonly usageDetails?: readonly string[];
  readonly origin?: MessageOrigin;
  /**
   * The saved request this failed attempt could be asked again, or none.
   *
   * Present only where the history establishes which request failed — a turn
   * whose association is unknown, or one that did not fail, offers nothing,
   * because asking again would be guessing about a turn that really happened.
   */
  readonly retry?: { readonly conversation: string; readonly message: number };
  /**
   * The row holding the person request this reply answered, or none.
   *
   * Present only on a `reply`, and only where the history's own request
   * boundaries establish which request this turn carried. It exists for the
   * one case where this row is not drawn: a successful reply that said nothing
   * to a person contributes no utterance, and a reader sent to that turn is
   * shown the request it answered rather than a row nothing drew. Derived
   * presentation, never an identity anything durable holds.
   */
  readonly request?: string;
  readonly key: string;
  /**
   * The chat this row belongs to.
   *
   * Every chat's rows are composed, and which of them is drawn is the reading
   * this location selects — because selecting a saved chat has to be able to
   * show a chat this process is not continuing, and a reading that held only
   * the current one could not.
   */
  readonly conversation: string;
  /**
   * The saved turn this row is about, or none where none is established.
   *
   * None is unknown rather than unsent, exactly as the history's own reading
   * has it: a request whose canonical record never landed may well have been
   * accepted. It is what a selected turn is found by, because a title names
   * nothing — two turns may read identically.
   */
  readonly turn: number | null;
  /**
   * Whose turn this was, and what kind of account it is.
   *
   * `incomplete` is deliberately its own kind rather than a reply with a flag:
   * it is source nobody finished writing, performed no control, and saying it
   * was a reply would present an attempt as an account of one.
   *
   * `preview` is what a turn is saying *now*: literal Output from source that
   * has arrived and has been cleared, with nothing evaluated, nothing performed
   * and nothing saved. It is not a reply and is never presented as one — and it
   * carries the same `key` the reply that replaces it will, so a response is
   * one item on the screen from its first word to its last.
   *
   * `saved` is the inert one: a turn the provider finished and whose evaluated
   * reply nobody recorded. It is the turn, in its own place, saying exactly
   * that — never a reply rebuilt from its source and never a person's words.
   */
  readonly kind: "person" | "reply" | "incomplete" | "preview" | "saved";
  readonly text: string;
  /** Whether a reply selected person-facing chat at all. */
  readonly hasOutput: boolean;
  /** Why an incomplete attempt stopped, in the terms its record holds. */
  readonly failure: string | undefined;
  /** On a failed `reply`: how many programs in a row, this one included, failed the check. */
  readonly refused?: number;
  /**
   * A live candidate whose generation ended with nothing saved.
   *
   * Only on a `preview` row. What the agent said is still true; what is not
   * true is that any turn, acceptance or recorded failure came of it, so the
   * row says it did not finish instead of reporting either.
   */
  readonly incomplete?: boolean;
  /**
   * A saved turn that carried a previous response's results.
   *
   * Only on a `saved` row, and what makes it readable as agent work rather
   * than as something a person said: its request is this host's own account of
   * what a reply did, so it is labelled rather than quoted.
   */
  readonly automatic?: boolean;
}

/**
 * What this process's Sidekick says about itself, as the screen reads it.
 *
 * Facts, not a capability: the screen draws them and produces ordinary actions,
 * and the root is the only thing that can act. Absent — rather than an empty
 * chat — where a frame is built without one, because "this screen has no
 * Sidekick" and "this Sidekick has said nothing" are different, and an empty
 * reading would present the first as the second.
 */
/**
 * One Sidekick turn as the Sessions surface shows it, live or saved.
 *
 * Beside {@link ReplSessionTurn} rather than folded into it, because the two
 * have different owners: an entry turn is read at the history position its
 * record holds, and a Sidekick turn is read by opening the chat that contains
 * it. One type for live and saved work for the same reason the entry one is —
 * a person is looking at one turn either way, and `key` survives publication so
 * the row they had focus on is the same row afterwards.
 */
export interface ReplSidekickTurnRow {
  readonly contextCompactions?: number;
  readonly usage?: ReplUsage;
  readonly usageLine?: string;
  readonly origin?: MessageOrigin;
  /** The mounted identity: this process's response, or the saved turn's own. */
  readonly answer?: number;
  readonly response?: string;
  readonly source?: string;
  readonly controls?: readonly string[];
  /** Every command this turn's response ran, in the order it ran them. */
  readonly operations?: readonly ReplResponseOperation[];
  readonly key: string;
  /** The chat this turn belongs to, which is what activating it opens. */
  readonly conversation: string;
  /** The agent that answered in that chat, from that chat and this turn. */
  readonly agent: string;
  /** Its canonical ordinal, or none for work no record holds yet. */
  readonly turn: number | null;
  /**
   * What this turn is called.
   *
   * A person's exact saved message, or that it was automatic feedback. A
   * machine input, a bootstrap, a reference chapter and a control argument are
   * none of them something anybody said, so none of them appears here.
   */
  readonly title: string;
  /** How far it has got, in the owner's own terms. */
  readonly state: string;
  /** Whether it is work in flight rather than a saved account of work. */
  readonly running: boolean;
  /** Whether it failed, so the row reads as the failure it is. */
  readonly failed: boolean;
  /**
   * The provider conversation this turn names, or none.
   *
   * None has no filter membership at all, which is a different answer from an
   * empty conversation: such a turn appears under All and nowhere else.
   */
  readonly sessionKey: string | undefined;
  /** What it said to a person, which may be nothing. */
  readonly text: string;
  /** Why it did not succeed, when it did not. */
  readonly failure: string | undefined;
}

/**
 * How far one chat's own setup got, for a chat being read rather than continued.
 *
 * A conversation is `activated` before it may be prompted. One left `prepared`
 * was interrupted while it was being set up, and a `failed` one preserved the
 * association before it and kept the reason. Either is a real saved chat a
 * location may select and a reader may open — and what such a chat holds is
 * that status, not an absence of messages, so the pane says it.
 */
export interface ReplSidekickSetup {
  readonly phase: "prepared" | "activated" | "failed";
  /** Why setup failed, where a reason was recorded. */
  readonly failure: string | undefined;
}

/**
 * One acknowledged Submit, as the coordinates that identify what it admitted.
 *
 * A detached reading of a record this history already holds, carrying no
 * handle, no source to re-run and nothing a caller could reach a writer
 * through: which chat and which response performed the control, which entry
 * slot it reserved, which entry key it named and the exact source it reserved
 * that slot with.
 *
 * All five, because a retained intent is not by itself an admission. The slot
 * says where in this history the reservation was taken, the key says what it
 * named, and the source says what it reserved — an entry that is not the one
 * this reservation named, or not at the slot it took, or not holding the source
 * it reserved, is a different entry and this Submit admitted nothing a reader
 * may be shown.
 */
export interface ReplSidekickSubmit {
  readonly conversation: string;
  readonly response: string;
  /** How many entries preceded the reservation, which names the slot. */
  readonly ordinal: number;
  readonly entry: string;
  readonly source: string;
  /** Whether this history retained what became of it. */
  readonly settled: boolean;
  /**
   * Whether that retained outcome observed an entry this control admitted.
   *
   * The history's own answer, written by the only thing that knew: a Submit
   * observes its entry once it has one to observe, a submission refused before
   * any entry started observes nothing, and a late reconciliation of a
   * reservation nobody resolved writes the entry it found or nothing where it
   * found the slot was never taken.
   *
   * Separate from whether what was admitted then succeeded. An entry that ran
   * and failed was still admitted by the control that submitted it.
   */
  readonly admitted: boolean;
}

export interface ReplSidekickReading {
  /** Why the loop waits to be started again. */
  readonly loopStopped?: string;
  /** Which step of the loop failed after the last message was sent. */
  readonly loopFailed?: string;
  readonly responseActivity?: { readonly reply: string; readonly activity: ReplActivity };
  readonly feedback?: readonly SidekickFeedback[];
  readonly liveRoundDelivery?: SidekickRoundDelivery & {
    readonly conversation: string;
    readonly response: string;
  };
  readonly usageTotal?: string;
  readonly inspectUsage?: boolean;
  /**
   * Every Submit this history acknowledged, in its own record order.
   *
   * Beside the chat rather than inside it, because they answer different
   * questions: a chat row is what a conversation said, and this is what a reply
   * of that conversation actually did to this execution's entries. Absent is a
   * reading that establishes none — not a reading that establishes there were
   * none, which is why nothing reads its absence as an empty list of facts.
   */
  readonly submits?: readonly ReplSidekickSubmit[];
  /**
   * Every chat's acknowledged rows, oldest first, each naming its own chat.
   *
   * All of them rather than the current one's, because the reading this screen
   * draws is the chat the location selects — and that may be a chat this
   * Sidekick is no longer continuing.
   */
  readonly chat: readonly ReplSidekickChatRow[];
  /** The retained row projection owns immutable display data. */
  readonly immutableChat?: true;
  /** Whether the current exchange is running. */
  readonly recovery?: boolean;
  readonly uncertainFeedback?: readonly string[];
  readonly savedRecovery?: { readonly id: string; readonly text: string };
  readonly busy: boolean;
  readonly inspectionBlocked?: boolean;
  readonly pending?: {
    readonly started: number;
    readonly response?: string;
    readonly evaluating: boolean;
    /** The message is answered, and only its document has steps left. */
    readonly answered?: boolean;
    readonly asked?: "person" | "automatic";
    readonly phase?: "pending" | "generating" | "evaluating";
  };
  /** The agent the chat being read was held with. */
  readonly agent: string;
  /**
   * Every Sessions row this execution's Sidekick holds, in its history's order.
   *
   * Across every chat, because that is what the section shows: Sidekick work
   * outlives an agent change, and a list that stopped at the current chat would
   * lose the conversations somebody came to Sessions to find.
   */
  readonly turns: readonly ReplSidekickTurnRow[];
  /**
   * The chat whose rows are drawn, which is the selected one or the current one.
   *
   * None where this Sidekick has held none at all.
   */
  readonly reading: string | undefined;
  /**
   * Whether that chat is the one this Sidekick is actually continuing.
   *
   * What decides whether the pane has its usual controls. A chat that is not
   * the active association is read-only: it has no composer, no Send, no
   * Retry, no Configure and no pending question addressing it, because a
   * reading of acknowledged history is not a conversation anybody may continue.
   */
  readonly current: boolean;
  /**
   * What a location may name about this Sidekick, for resolving one.
   *
   * The same facts the route validates against and the same ones the filter
   * offers, so a key a control offers is a key a location resolves.
   */
  readonly availability: ReplSidekickAvailability;
  /**
   * Why this chat cannot be read, when that is the answer.
   *
   * A refusal rather than an empty chat: showing somebody no conversation for a
   * file that holds one is the single answer that cannot be corrected later.
   */
  readonly refusal: string | undefined;
  /**
   * The question this conversation is waiting on an answer to, or none.
   *
   * Facts and a name, never the question itself: `submit` is the root's, and a
   * component holding it would be a second way to answer, answerable to nobody.
   */
  readonly question: ReplSidekickQuestion | undefined;
  /** What each question that was answered asked and was told, in order. */
  readonly answered?: readonly ReplSidekickAnswer[];
  /** The conversation these facts are about, for a control that names it. */
  readonly conversation: string | undefined;
  /**
   * How far the setup of the chat being read got, or none where there is no
   * such chat to say it of.
   *
   * The chat being *read*, not the active association: a reader who opened an
   * interrupted or failed chat is owed that chat's own status, and the active
   * one's would describe a different conversation.
   *
   * Optional as well as absent, like the location's own Sidekick availability:
   * a reading assembled without it establishes no chat's setup, which is the
   * same thing absence means. Nothing reads it as a default.
   */
  readonly setup?: ReplSidekickSetup | undefined;
  /**
   * What this conversation has been *asked* to run under, or none.
   *
   * A preference somebody saved, read back out of the history. It says what
   * was requested and nothing more: the next turn is where it is applied, and
   * an agent may still refuse it there.
   */
  readonly requested: SessionConfiguration | undefined;
  /**
   * What this conversation was last actually running under, or none.
   *
   * Core's own saved account of a turn that started. Shown beside the request
   * rather than instead of it, because they answer different questions: one is
   * what somebody asked for, the other is what an agent was verified on. Where
   * there is no saved verification, there is nothing to show.
   */
  readonly verified: SessionConfiguration | undefined;
  readonly configurationRefusal?: string | undefined;
}

/**
 * The Sidekick's pending question, as the screen reads it.
 *
 * `key` is this process's own name for the exact pending object. It has to be:
 * a reply may answer one question and ask another with the same words and the
 * same schema, so text, shape or a count would all name whichever question
 * happened to be pending by the time a keystroke arrived.
 */
export interface ReplSidekickQuestion {
  readonly key: string;
  readonly message: string;
  readonly form: ReplQuestionForm;
}

/**
 * One submission on its way to becoming an entry, as the screen reads it.
 *
 * Facts, not a capability: the screen says what is being prepared and produces
 * the ordinary Pause action, and the root resolves that action against whatever
 * the target actually is. A preparation that handed the screen something to
 * call would be a second way to stop expansion, answerable to nobody.
 */
export interface ReplPreparing {
  /**
   * Whether Pause has already been asked for and has not yet stopped anything.
   *
   * It stays true across the handoff to the entry: the request is answered when
   * that entry holds, not when it starts, so a screen that cleared this at
   * startup would say `preparing` again about work already asked to stop.
   */
  readonly requested: boolean;
}

/**
 * One live or retained Sessions turn. Publication changes its source of facts;
 * `key` preserves mounted identity and focus across that transition.
 */
export interface ReplSessionTurn {
  readonly contextCompactions?: number;
  /** The mounted identity: this process's slot, or a record's own marker. */
  readonly key: string;
  /**
   * The admission-order key of the Round whose execution owns this turn.
   *
   * Carried from the turn's own record or live slot, never derived from the
   * Round a reader has open: a turn belongs to the entry whose range recorded
   * it, and the staged Transcript groups each turn under that Round and no
   * other.
   */
  readonly entry: string;
  readonly prompt: string;
  readonly inputResults?: ReplLiveTurn["inputResults"];
  /** `retained` once a record holds it, and the live states until then. */
  readonly state: ReplLiveTurnState | "retained";
  readonly text: string;
  readonly agent: string | undefined;
  /**
   * The conversation this turn joined, or none.
   *
   * None means the provider has not said yet — a queued turn — or never did.
   * Either way there is no conversation to filter it by, and the authored
   * Session name is not one.
   */
  readonly sessionKey: string | undefined;
  /** The authored `<Session name>` for this turn, when available. */
  readonly sessionName?: string | undefined;
  readonly status: "completed" | "failed" | "cancelled" | undefined;
  readonly stopReason: string | undefined;
  readonly failure: string | undefined;
  /** What its record reported using, where it reported anything. */
  readonly usage?: ReplUsage;
  /** The history position this turn is recorded at, once it has one. */
  readonly marker: string | undefined;
  /** The request waiting on this turn right now, when one is. */
  readonly request: ReplLivePermission | undefined;
  /** What this turn was granted, once its record holds the audit. */
  readonly audits: readonly ReplAgentPermission[];
}

/**
 * Order turns by Prompt scheduling, not publication: concurrent providers can
 * publish a later Prompt first. Unobserved turns belong to the replayed prefix
 * and precede observed slots, whose own scheduling order is retained.
 */
function chronology(model: ReplModel, live: ReplLive): readonly ReplSessionTurn[] {
  const observed = new Set<string>();
  for (const slot of live.agent.slots) {
    if (slot.durable !== undefined) {
      observed.add(correlation(slot.entry, slot.durable));
    }
  }
  const shown: ReplSessionTurn[] = [];
  for (const turn of model.turns) {
    if (!observed.has(correlation(turn.entry, turn.name))) {
      shown.push(retainedTurn(turn.marker, turn));
    }
  }
  for (const slot of [...live.agent.slots].sort((left, right) => left.order - right.order)) {
    const turn = resolved(slot, model, live);
    if (turn !== undefined) {
      shown.push(turn);
    }
  }
  return Object.freeze(shown);
}

/**
 * Correlate by each slot's and record's own entry plus durable Prompt name.
 * Names restart in every entry, so name alone conflates repeated source; the
 * current entry, sequence and completion order cannot identify a publication.
 */
function correlation(entry: string, name: string): string {
  return `${entry}\u0000${name}`;
}

/** What one observed slot shows now: its record, or the turn as it still stands. */
function resolved(
  slot: ReplAgentSlot,
  model: ReplModel,
  live: ReplLive,
): ReplSessionTurn | undefined {
  if (slot.durable === undefined) {
    const turn = live.agent.turns.find((candidate) => candidate.key === slot.key);
    return turn === undefined ? undefined : liveTurn(slot.key, turn, live);
  }
  const record = model.turns.find(
    (candidate) => candidate.entry === slot.entry && candidate.name === slot.durable,
  );
  if (record !== undefined) {
    // Keyed by the slot, not by the marker: this is the row it already was.
    return retainedTurn(slot.key, record);
  }
  // Accounted for here before the history it belongs to was projected. The facts
  // it had are still the facts, and a row that vanished for this one frame is
  // the turn a person was reading disappearing under them.
  return slot.last === undefined ? undefined : liveTurn(slot.key, slot.last, live);
}

function liveTurn(key: string, turn: ReplLiveTurn, live: ReplLive): ReplSessionTurn {
  return Object.freeze({
    key,
    entry: turn.entry,
    prompt: turn.prompt,
    sessionName: turn.sessionName,
    state: turn.state,
    text: turn.text,
    contextCompactions: turn.contextCompactions,
    inputResults: turn.inputResults,
    agent: turn.agent,
    sessionKey: turn.sessionKey,
    ...(turn.sessionName === undefined ? {} : { sessionName: turn.sessionName }),
    status: turn.status,
    stopReason: turn.stopReason,
    failure: turn.failure,
    marker: undefined,
    request: live.agent.requests.find((request) => request.turn === turn.key),
    audits: Object.freeze([]),
  });
}

function retainedTurn(key: string, turn: ReplAgentTurn): ReplSessionTurn {
  return Object.freeze({
    key,
    entry: turn.entry,
    prompt: turn.input,
    sessionName: turn.sessionName,
    state: "retained",
    text: turn.text,
    contextCompactions: turn.contextCompactions,
    agent: turn.agent,
    sessionKey: turn.sessionKey.length === 0 ? undefined : turn.sessionKey,
    ...(turn.sessionName === undefined ? {} : { sessionName: turn.sessionName }),
    status: turn.status,
    stopReason: turn.stopReason,
    failure: turn.failure,
    usage: turn.usage,
    marker: turn.marker,
    // A record cannot be waiting on anybody: what it holds is what it was
    // granted, and it is read rather than answered.
    request: undefined,
    audits: turn.permissions,
  });
}

/**
 * The conversations this screen offers to filter by, earliest turn first.
 *
 * Earliest, never latest activity: a list that reordered itself when a provider
 * streamed would move the control somebody was reaching for.
 */
function conversationTabOf(state: ReplState): "sessions" | "transcript" {
  return state.conversationTab ?? "transcript";
}

function transcriptFilterKeyOf(route: ReplRoute): string {
  return route.session ?? "*";
}

function transcriptOffsetOf(state: ReplState): number {
  const key = transcriptFilterKeyOf(state.route);
  return state.viewports.transcript?.[key] ?? 0;
}

function transcriptFollowingOf(state: ReplState): boolean {
  const key = transcriptFilterKeyOf(state.route);
  return state.viewports.transcriptFollowing?.[key] ?? true;
}

/**
 * The state once the visible Sessions or Transcript window starts at `moved`.
 *
 * Each tab keeps its own offset, and only the visible one moves. A Transcript
 * left at its newest rows follows them again; one left above them stops, and
 * remembers what it had seen so the newer rows below are announced rather
 * than pulled into view.
 */
function sessionsScrolledTo(
  state: ReplState,
  model: ReplModel,
  live: ReplLive,
  window: { readonly total: number; readonly capacity: number },
  moved: number,
): ReplState {
  if (conversationTabOf(state) === "sessions") {
    return Object.freeze({
      ...state,
      viewports: Object.freeze({ ...state.viewports, sessionsTab: moved }),
    });
  }
  const filterKey = transcriptFilterKeyOf(state.route);
  const atBottom = moved >= Math.max(0, window.total - window.capacity);
  const nextSeen = { ...state.viewports.transcriptSeenTurns };
  if (atBottom) {
    delete nextSeen[filterKey];
  } else if (nextSeen[filterKey] === undefined) {
    nextSeen[filterKey] = transcriptRevisionOf(chronology(model, live), state.route.session);
  }
  return Object.freeze({
    ...state,
    viewports: Object.freeze({
      ...state.viewports,
      sessions: moved,
      transcript: Object.freeze({ ...state.viewports.transcript, [filterKey]: moved }),
      transcriptFollowing: Object.freeze({
        ...state.viewports.transcriptFollowing,
        [filterKey]: atBottom,
      }),
      transcriptSeenTurns: Object.freeze(nextSeen),
    }),
  });
}

function transcriptRevisionOf(
  turns: readonly ReplSessionTurn[],
  filter: string | undefined,
): string {
  const parts: string[] = [];
  for (const turn of turns) {
    if (filter !== undefined && turn.sessionKey !== filter) {
      continue;
    }
    parts.push(
      `${turn.key}:${turn.state}:${turn.status ?? ""}:${turn.text.length}:${turn.failure?.length ?? 0}`,
    );
  }
  return parts.join("|");
}

function transcriptHasUnseen(view: ReplView, turns: readonly ReplSessionTurn[]): boolean {
  if (conversationTabOf(view.state) !== "transcript") {
    return false;
  }
  if (transcriptFollowingOf(view.state)) {
    return false;
  }
  const key = transcriptFilterKeyOf(view.state.route);
  const seen = view.state.viewports.transcriptSeenTurns?.[key];
  if (seen === undefined) {
    return false;
  }
  return transcriptRevisionOf(turns, view.state.route.session) !== seen;
}

function displayAgentName(agent: string | undefined): string {
  if (agent === undefined || agent.length === 0) {
    return "Agent";
  }
  return agent[0]!.toUpperCase() + agent.slice(1);
}

function sessionDisplayParts(
  agent: string | undefined,
  sessionName: string | undefined,
  preserveFullName = false,
): { readonly agent: string; readonly name: string } {
  const cleanName =
    sessionName === undefined
      ? ""
      : preserveFullName
        ? (inertCommandText(sessionName).split("\n")[0] ?? "").trim()
        : headline(inertCommandText(sessionName)).trim();
  return {
    agent: displayAgentName(agent),
    name: cleanName.length > 0 ? cleanName : "Unnamed session",
  };
}

function sessionDisplayForFilter(
  turns: readonly ReplSessionTurn[],
  sessionKey: string,
  preserveFullName = false,
): { readonly agent: string; readonly name: string } {
  for (const turn of turns) {
    if (turn.sessionKey === sessionKey) {
      return sessionDisplayParts(turn.agent, turn.sessionName, preserveFullName);
    }
  }
  return sessionDisplayParts(undefined, undefined, preserveFullName);
}

function conversations(turns: readonly ReplSessionTurn[]): readonly string[] {
  const keys: string[] = [];
  for (const turn of turns) {
    const key = turn.sessionKey;
    if (key !== undefined && key.length > 0 && !keys.includes(key)) {
      keys.push(key);
    }
  }
  return Object.freeze(keys);
}

/** A process running no Agent work, which is what a frozen view also shows. */
export const NO_AGENT: ReplAgentReading = Object.freeze({
  turns: Object.freeze([]),
  requests: Object.freeze([]),
  decisions: Object.freeze([]),
  slots: Object.freeze([]),
});

/**
 * What one explicit inspection advertised, and what it was read for.
 *
 * Bound to the conversation, the agent and — for effort — the exact model it
 * was read against. Effort levels belong to a model, so a list read for one
 * model says nothing about another; and a result that arrives after somebody
 * has selected something else is a result for a question nobody is asking any
 * more. Keeping the identity beside the choices is what lets a late one be
 * ignored rather than drawn.
 */
export interface ReplOffered {
  readonly conversation: string;
  readonly agent: string;
  /** The models this agent offers, as it names them. */
  readonly models: readonly ReplOfferedChoice[];
  /** Display names read for the composer label, separate from the current picker. */
  readonly effortNames: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** The effort levels of one exact model, when they have been read. */
  readonly effort:
    | { readonly model: string; readonly levels: readonly ReplOfferedChoice[] }
    | undefined;
}

/** One value a provider offers, in the provider's own words. */
export interface ReplOfferedChoice {
  /** The exact id a configuration names, which is what is saved. */
  readonly id: string;
  /** What the agent calls it for a reader, which is never what is saved. */
  readonly name: string;
  readonly description: string | undefined;
  /** The heading the agent filed it under, for an agent that groups them. */
  readonly group: string | undefined;
}

/**
 * The Configure drawer's own state, while this screen has one.
 *
 * Process-local, like the question form beside it: which choices somebody has
 * made and not yet applied, what the last Apply was told, and what an
 * inspection advertised are all facts about this process holding a drawer open.
 * None of it is in the location or in any record, and reopening initializes
 * from the saved preferences rather than from anything remembered here.
 *
 * `conversation` binds the whole of it. A replacement, or any other change of
 * active conversation, invalidates these choices rather than carrying them
 * over: they were made about an agent and a conversation, and neither survives
 * being pointed at another one.
 */
export interface ReplRecovering {
  readonly conversation: string;
  readonly reference?: string;
  readonly refusal?: string;
  readonly canStartNewChat?: boolean;
}

export interface ReplConfiguring {
  readonly caret?: ReplCaret;
  readonly conversation: string | undefined;
  readonly open: boolean;
  /** The agent name as typed, exactly — never a value chosen from a list. */
  readonly agent: string;
  /** The model this would ask for, or none because it asks for no change. */
  readonly model: string | undefined;
  /** The effort this would ask for, which belongs to `model`. */
  readonly effort: string | undefined;
  /** Whether the agent field is the one text acts on. */
  readonly naming: boolean;
  /** Why the last Apply did not happen, for the drawer to say. */
  readonly refusal: string | undefined;
  /** What an explicit inspection advertised, where one has answered. */
  readonly offered: ReplOffered | undefined;
  /** Whether an explicit inspection is being waited on right now. */
  readonly reading: boolean;
  /**
   * Which selection this is, counted up and never reused.
   *
   * An Apply's answer belongs to the selection that asked for it, and *which*
   * one that was cannot be told from its values: a drawer deliberately
   * reopened on the saved preference holds the same model and effort as the
   * Apply that saved it, and a drawer whose agent was edited while a save ran
   * holds the same model and effort it was applied with. So an Apply carries
   * this number, and an answer naming an earlier one leaves the drawer alone.
   */
  readonly revision: number;
}

/** A Configure drawer nobody has opened. */
export const NOT_CONFIGURING: ReplConfiguring = Object.freeze({
  conversation: undefined,
  open: false,
  agent: "",
  model: undefined,
  effort: undefined,
  naming: false,
  refusal: undefined,
  offered: undefined,
  reading: false,
  revision: 0,
});

/** One answered question of a chat, as its retained outcome projects it. */
export interface ReplSidekickAnswer {
  readonly key: string;
  readonly conversation: string;
  readonly response: string;
  readonly message: string;
  /** The answer without what a password held. */
  readonly answer: unknown;
}

/**
 * The Sidekick's own question form, and whether its fields are showing.
 *
 * The entry and Sidekick each own a draft for their pending question.
 *
 * `key` binds the form to the exact question it was filled in for, so a reply
 * that asks again starts empty rather than inheriting the last one's values.
 * None of it is durable and none of it is in the route.
 */
export interface ReplAsking {
  /** The question this form belongs to, by the view's own name for it. */
  readonly key: string;
  /** Whether the chat shows its fields and buttons, or its heading and message alone. */
  readonly open: boolean;
  readonly form: ReplFormState;
}

/**
 * Which control focus goes back to, because the drawer that held it went.
 *
 * Freedom restores the control that was focused before a modal was pushed, which
 * is where focus *was* rather than where the question now is: answering leaves a
 * retained invocation to look at, and dismissing leaves one still being asked.
 * Both are named here rather than resolved, because which row that is depends on
 * what is mounted and only the view knows that.
 */
export type ReplFocusRestore =
  /**
   * The control that opens the Sidekick's question, while it still has one.
   *
   * Closing the form takes away what had focus, and this is what opens it again.
   */
  | { readonly kind: "sidekick-answer" }
  /**
   * The control that opens Configure, once its drawer has gone.
   *
   * Where somebody was when they opened it, which is where closing puts them
   * back rather than at the top of a pane they have to walk down again.
   */
  | { readonly kind: "sidekick-configure" }
  /**
   * The invocation whose answer this was, once its record is projected.
   *
   * Named by what it caused rather than by where it sits: the record appends
   * after the drawer is gone, so the row does not exist yet at the moment the
   * association is recorded. `known` is every answer already retained when this one was
   * taken and `answer` is exactly what was sent, which together name one
   * record — not the newest one, and not an answer somebody else caused.
   */
  | {
      readonly kind: "answered";
      readonly known: readonly string[];
      readonly answer: Json;
    }
  /** The invocation still asking, now that its drawer is not up. */
  | { readonly kind: "asked" }
  /**
   * The turn a permission drawer was answering for.
   *
   * The turn rather than the request: the request is gone — that is what
   * answering it means — and the turn it was waiting on is the thing still on
   * screen to come back to.
   */
  | { readonly kind: "turn"; readonly turn: string }
  /**
   * The Sidekick's own box, for somebody who has just asked to read it.
   *
   * Explicit activation only. A reader who selected the Sidekick is going to
   * type into it, and leaving focus on the draft would send their first
   * sentence to their document. Cold default visibility states no such thing:
   * the pane is simply the one showing, and the draft still holds focus.
   */
  | { readonly kind: "message" }
  /**
   * A row of a windowed list somebody moved to past the window's edge.
   *
   * Spent by the commit that focuses it, like every restoration: the window
   * moves to show it in the frame that focuses it, and keeps that position.
   */
  | { readonly kind: "reveal"; readonly key: string }
  /**
   * A control to focus where the window already is.
   *
   * `pinned` holds a following Transcript at its stored offset for the row,
   * which **Back** asks for to return that row to its physical terminal row.
   * Otherwise a following reading stays at its latest Round, and the control is
   * focused when that frame draws it.
   */
  | { readonly kind: "focus"; readonly key: string; readonly pinned?: true }
  /**
   * Whatever the page of the Sidekick's form that a paging key showed holds.
   *
   * The page can leave the focused field out, and this is what stops the window
   * going back to it before focus has moved.
   */
  | { readonly kind: "page" };

/**
 * The saved turn a selection asked to be shown, until a frame can show it.
 *
 * Process-local root state, beside the window offsets and never in the
 * location: it names a turn, which is a durable fact, but *being brought into
 * view* is a fact about this screen, and a location carrying one would promise
 * a scroll position the process reading it has not fitted.
 *
 * It is retained rather than resolved on the spot because the frame a selection
 * is answered in is not the frame the turn is read in. A Sessions reading at a
 * size with no room for the chat beside it, and a pane showing Bindings, have
 * measured no chat window at all — so the offset that would put this turn on
 * screen is not a number that frame knows. The destination's own measurement
 * places it, and until then the request is kept exactly as it was asked.
 */
export interface ReplSidekickReveal {
  /** The chat the turn belongs to, which is the chat now being read. */
  readonly conversation: string;
  /** The turn, by the canonical ordinal its own records carry. */
  readonly turn: number;
}

/**
 * Where a Round's Output is read: the row at its top, and the last step it
 * followed on its own.
 */
export interface OutputAnchor {
  readonly row: string;
  /**
   * When the top row is a band's, which goes once its step ends: the nearest
   * row of the Output's own beside it, and how far below the top it stood.
   */
  readonly near?: { readonly row: string; readonly delta: number };
  /**
   * The step Output followed, or `HELD_BY_PARALLEL` once several ran at once:
   * either way its place is kept when the step ends and when the Round settles.
   */
  readonly step?: string;
}

/** Output held its place while several steps ran, rather than following one. */
const HELD_BY_PARALLEL = "*";

/**
 * How far each windowed reading is scrolled, in rows.
 *
 * Process-local, and deliberately not in the route: where somebody scrolled to
 * is not a place another process can be sent to, and a location carrying it
 * would reopen somewhere else at a row describing a different reading. Two
 * separate numbers because the windows are open at once — a wide frame carries
 * both readings in its sidebar, and a drawer scrolls the request it is asking
 * while the reading behind it keeps the row it was left on.
 *
 * Each is clamped where it is read, because publication, a filter, a background
 * change and a resize all change how many rows there are with nobody pressing
 * anything.
 */
export interface ReplViewports {
  /** The first visible fitted row after a person scrolls away from the live instruction. */
  readonly roundAnchor?: { readonly reading: string; readonly row: string; readonly top: number };
  /**
   * The row at the top of each Round's Output, which keeps its place as rows
   * arrive above it, and the last step that Output followed on its own.
   */
  readonly outputAnchors?: Readonly<Record<string, OutputAnchor>>;
  /** Rows the non-staged Sessions reading is scrolled by. */
  readonly sessions: number;
  /** Rows the staged Sessions tab is scrolled by. */
  readonly sessionsTab?: number;
  /** Rows the Transcript tab is scrolled by, keyed by exact session filter or "*". */
  readonly transcript?: Readonly<Record<string, number>>;
  /** Whether the Transcript tab is following arrivals at the bottom, keyed by filter or "*". */
  readonly transcriptFollowing?: Readonly<Record<string, boolean>>;
  /** Matching turn revision when the reader scrolled up, used to show a single jump-to-latest cue. */
  readonly transcriptSeenTurns?: Readonly<Record<string, string>>;
  /** Fitted rows the live queue is scrolled by. */
  readonly queue?: number;
  /**
   * Rows the Sidekick pane is scrolled by, one entry per chat it has read.
   *
   * Keyed by chat because reading an older one is reading somewhere else: a
   * single offset let scrolling a read-only chat decide where the current chat
   * returned to, and somebody who came back found their newest reply gone.
   *
   * Process-local like the rest, and deliberately not in the location: a copied
   * location restores the chat somebody selected and promises no scroll offset,
   * because a row number describes a reading the other process has not fitted.
   */
  readonly sidekick: Readonly<Record<string, number>>;
  /**
   * Which chats are following their newest rows rather than holding a place.
   *
   * A flag and not a row number, because what "the bottom" is changes every
   * time a message arrives: a stored offset could only ever describe the bottom
   * the list had when it was stored, which is one message ago. Following is
   * where a chat starts; scrolling up is how somebody leaves it, and reaching
   * the end again is how they return.
   *
   * Keyed by chat, like the offsets beside it and for the same reason: reading
   * an older chat is reading somewhere else, and scrolling it must not decide
   * where the current one comes back to.
   */
  readonly sidekickFollowing: Readonly<Record<string, boolean>>;
  /**
   * Which Round Outputs are following their newest line, by reading key.
   *
   * Recorded while the Round runs, so a reading still following when the
   * Round settles keeps its end in view. Scrolling away from the end clears it
   * and returning to the end sets it again.
   */
  readonly outputFollowing?: Readonly<Record<string, boolean>>;
  /** Rows the Entries catalog is scrolled by. */
  readonly entries: number;
  /** Rows the open permission drawer is scrolled by. */
  readonly permission: number;
  /** Rows the Configure drawer is scrolled by. */
  readonly configure: number;
  /**
   * Rows each retained drawer reading is scrolled by, one per reading.
   *
   * Keyed by what the reading **is** — the execution, the prefix being read, and
   * the binding or occurrence being shown — rather than by the drawer's title or
   * its position in the stack. Two bindings with the same name in different
   * scopes are different readings and keep different offsets, and revisiting one
   * finds its own position again instead of wherever the last drawer was left.
   *
   * Process-local, like every other window: no location, record or Journal holds
   * one, so a location read in another process opens each reading at its start.
   */
  readonly readings: Readonly<Record<string, number>>;
}

/** Every window at its first row, which is where a fresh reading starts. */
export const AT_TOP: ReplViewports = Object.freeze({
  sessions: 0,
  sessionsTab: 0,
  transcript: Object.freeze({}),
  transcriptFollowing: Object.freeze({}),
  transcriptSeenTurns: Object.freeze({}),
  queue: 0,
  sidekick: Object.freeze({}),
  sidekickFollowing: Object.freeze({}),
  entries: 0,
  permission: 0,
  configure: 0,
  readings: Object.freeze({}),
});

/**
 * The newest Sidekick failure this process saw arrive, by its turn.
 *
 * Process-local: a reopened session starts without one. `seen` records that a
 * frame drew the failure's own row, which is what ends the mark on the
 * control that shows Sidekick.
 */
interface ReplSidekickNotice {
  readonly conversation: string;
  readonly turn: number;
  readonly seen?: true;
  /** Asks the next frame that measures the chat to place this failure in its window. */
  readonly reveal?: true;
}

interface ReplInspection {
  readonly kind: "feedback" | "exchange" | "person" | "event" | "prompt" | "reply";
  readonly key: string;
  readonly entry?: string;
  readonly marker?: string;
  readonly expanded?: boolean;
  readonly turn?: number;
  readonly offset?: number;
}

interface ReplConversationReturn {
  readonly tab: "sessions" | "transcript";
  readonly filter: string | undefined;
  readonly focus: string;
  readonly scroll: number;
  readonly following: boolean;
  readonly surface: ReplRoute["surface"];
}

/** Everything typed and not yet committed anywhere. */
export interface ReplState {
  readonly receiptReturn?: {
    readonly receipt: string;
    readonly tab: "source" | "output";
    readonly entry: string;
  };
  readonly packetOpen?: string;
  readonly linkedEntry?: string;
  readonly showUsage?: boolean;
  /** Whether the XMD REPL button's details are open. In no location and no record. */
  readonly details?: boolean;
  readonly inspection?: ReplInspection;
  /** Route, item and viewport from which a recorded event was opened. */
  readonly conversationOrigin?: {
    readonly route: ReplRoute;
    readonly key: string;
    readonly from: number;
  };
  readonly conversationTab?: "sessions" | "transcript";
  /** Whether the Sessions and Transcript column is folded away. In no location and no record. */
  readonly sessionsFolded?: boolean;
  readonly conversationFocus?: Readonly<{
    readonly sessions?: string;
    readonly transcript?: Readonly<Record<string, string>>;
  }>;
  readonly conversationSelected?: Readonly<{
    readonly sessions?: string;
    readonly transcript?: string;
  }>;
  readonly conversationReturn?: ReplConversationReturn;
  readonly sidekickNotice?: ReplSidekickNotice;
  readonly sidekickTab?: string;
  readonly lastSidekickTab?: string;
  readonly tabOffsets?: ReadonlyMap<string, number>;
  /**
   * The route a permission drawer interrupted, held while that request is answered.
   *
   * Set when the request opened over another modal, or from Answer over the
   * Round editor. What was typed there stays in its own state members; this is
   * how the screen returns to it once the request is settled or withdrawn.
   */
  readonly permissionReturn?: {
    readonly route: ReplRoute;
    /** The control that held focus in the interrupted modal, where known. */
    readonly focus?: string;
    /** Whether the Round editor is what it returns to. */
    readonly draft?: true;
  };
  /**
   * The Round whose group inline History asked the visible Sessions or
   * Transcript tab to show: one entry, or the newest Round on returning Live.
   *
   * A request rather than an offset, because only the next frame that measures
   * that tab knows its height, its rows and where its window stands. That frame
   * places it and the commit after it spends it, keeping the placed offset only
   * when the window moved. The newest Round is read there too, since the
   * reading Live was activated from may be a prefix that ends earlier.
   */
  readonly roundReveal?: { readonly entry: string } | { readonly latest: true };
  readonly draftCaret?: ReplCaret;
  readonly draftOpen?: boolean;
  /** The opening of the document somebody chose a Round over, so opening it again shows it. */
  readonly documentLeft?: number;
  /** The destinations shown since this screen opened, for Back and Forward. In no location and no record. */
  readonly backForward?: ReplBackForward;
  /**
   * What the last Format replaced, while the draft is still what it produced.
   *
   * Every other change to the draft drops it. The window belongs to the
   * program's frame memory, which records where it stood when Format ran.
   */
  readonly formatUndo?: {
    readonly draft: string;
    readonly caret: ReplCaret | undefined;
    readonly window?: { readonly from: number | undefined; readonly manual: boolean };
  };
  readonly confirmingDiscard?: boolean;
  readonly humanRound?: string;
  readonly pinnedDocument?: NonNullable<ReturnType<typeof roundDocument>>;
  readonly messageCaret?: ReplCaret;
  readonly route: ReplRoute;
  /**
   * The text of the entry that would be submitted next.
   *
   * Execution-wide, and independent of what is selected: an admitted entry is
   * immutable, so this is always the *next* one. It survives a refused
   * submission, remains editable while an entry is running and while a history
   * position is being inspected, and leaves only when it has become an entry.
   */
  readonly draft: string;
  /** The form being filled into the waiting question. */
  readonly form: ReplFormState;
  /**
   * The Sidekick's own question form, while it has one to fill in.
   *
   * Process-local and absent from the location: which question is open, what
   * has been typed into it and what was wrong with the last attempt are facts
   * about this process holding a suspended request, and a printed location that
   * carried them would describe a screen nobody else can be shown.
   */
  readonly asking: ReplAsking | undefined;
  /**
   * Whether the Sidekick has asked something since the Round's question opened.
   *
   * The Round's drawer then leaves the rest of the screen to the keyboard and
   * the pointer where the screen has room for both. It stays that way until it
   * closes, because holding the keys again would take focus from wherever it is.
   */
  readonly beside?: boolean;
  /**
   * The Configure drawer, while this screen has one.
   *
   * Beside the question form rather than sharing it: they are alternative
   * contents of the same pane, and one is not a state of the other. Both are
   * process-local and absent from the location.
   */
  readonly configuring: ReplConfiguring;
  readonly recovering?: ReplRecovering;
  /** Why the last action changed nothing, or none. */
  readonly refusal: string | undefined;
  readonly refusalOwner?: "round" | "sidekick" | `tab:${string}`;
  /**
   * The pending permission request this screen has selected, or none.
   *
   * This process's own opaque key, never a location: which request is being
   * answered is a fact about the process holding it, and a key in a URL would
   * publish a live identity nothing else can use.
   */
  readonly permission: string | undefined;
  /**
   * Where focus starts again, for the one commit after a drawer went.
   *
   * One-shot and process-local. A focus request repeated every frame would drag focus
   * back after every Tab, so the next action clears it: from then on focus is
   * the tree's, which is the only thing that knows where it is.
   */
  readonly restore: ReplFocusRestore | undefined;
  /** How far each windowed reading is scrolled. */
  readonly viewports: ReplViewports;
  /**
   * The saved turn a Sessions selection asked to be brought into view, or none.
   *
   * Held until something else moves that window — a scroll, a different
   * selection, or going back to the current chat — because the frame that can
   * place it is the one that measures the chat it is in.
   */
  readonly revealing: ReplSidekickReveal | undefined;
  /**
   * What the Sidekick's own message box holds.
   *
   * Beside the shared draft rather than in it: they are two texts with two
   * owners, and the one thing a shared draft must never do is lose what
   * somebody is typing to something typed elsewhere.
   */
  readonly message: string;
  /**
   * A monotonic revision for each of them, raised by every edit.
   *
   * What makes "the thing I admitted" nameable after the fact. Process-local,
   * like the viewports: a revision counts edits in this run and means nothing
   * in another, so a location never carries one.
   */
  readonly revisions: Revisions;
  /**
   * Whether a person has taken the shared draft over.
   *
   * Set by an edit a person made and cleared by the next explicit instruction
   * to the Sidekick. While it stands, the Sidekick's automatic replacement and
   * submission are paused — not refused forever, and not silently resumed.
   */
  readonly takenOver: boolean;
  /** The Sessions tab is active when true. The initial tab is Transcript. */
  readonly filtering: boolean;
  readonly otherConversationOffset?: number;
  /**
   * A Round number on the page of History a person browsed to. Absent, the
   * page follows the selected Round, or the newest Rounds as they are admitted.
   */
  readonly historyPage?: number;
  /**
   * Whether the Bindings pane reads the selected entry's Input or its Output.
   *
   * Process-local and absent from the location. It is a way
   * of reading every entry, so selecting another entry or history position
   * keeps it, and an entry finishing never changes it.
   */
  readonly bindingsView: ReplBindingsView;
}

/** What the root must perform, because a component cannot. */
export type ReplIntent =
  | { readonly kind: "start-new-chat"; readonly conversation: string; readonly decision: string }
  | { readonly kind: "recovery-reference"; readonly accept: boolean; readonly reference: string }
  | { readonly kind: "copy-text"; readonly text: string }
  | { readonly kind: "none" }
  /**
   * Admit this exact source as the next entry.
   *
   * The revision travels with it, because the root reserves the slot against
   * it and a later admission clears only the revision it admitted. A source
   * alone would be a text with no way to say which edit it was.
   */
  | { readonly kind: "submit"; readonly source: string; readonly revision: number }
  /**
   * Ask the Sidekick for this exact text, at these exact revisions.
   *
   * All three travel together for the reason the submission's revision does:
   * the root saves the text and later clears the box it came from, and it has
   * to clear the edit it sent rather than whatever is there by then. The draft
   * revision comes too, because the same instruction hands the shared draft
   * back — and only if the person has not taken it back since.
   */
  | {
      readonly kind: "send-message";
      readonly text: string;
      readonly held: Instruction;
    }
  /** Stop the Sidekick's own work, and join it. */
  | { readonly kind: "stop-sidekick" }
  | { readonly kind: "remove-sidekick-message"; readonly message: string }
  | { readonly kind: "start-sidekick" }
  /**
   * Stop this exact entry, and join everything it owned.
   *
   * The key travels with it because the root performs this against a session
   * that may have moved on: the frame that drew the control knew which entry
   * it was drawing against, and that is the entry a person pressed Stop on.
   */
  | { readonly kind: "stop-entry"; readonly entry: string }
  | { readonly kind: "pause" }
  | { readonly kind: "continue" }
  | { readonly kind: "answer"; readonly values: Readonly<Record<string, string>> }
  /**
   * Answer the Sidekick's own pending question, by the name this view gave it.
   *
   * The key travels so the root can check it still names the exact question it
   * holds before submitting anything: a reply that answered one question and
   * asked another would otherwise be handed the values typed for the first.
   */
  | {
      readonly kind: "answer-sidekick";
      readonly question: string;
      readonly values: Readonly<Record<string, string>>;
    }
  /**
   * Ask this conversation's agent what it offers, explicitly.
   *
   * The conversation travels so a result that arrives after it has been
   * replaced can be ignored rather than drawn: choices belong to the
   * conversation and the agent they were read for.
   */
  | {
      readonly kind: "inspect-configuration";
      readonly conversation: string | undefined;
      /**
       * The model whose effort levels this reads, or none for what is current.
       *
       * Effort belongs to a model, so a read has to say which model it is
       * asking about — and the answer is bound to that model when it arrives,
       * because levels read for one model are not another's.
       */
      readonly model: string | undefined;
    }
  /**
   * Save this complete preference for the conversation it was chosen in.
   *
   * The whole of what was asked for, never a patch: an omitted member asks for
   * no change to that setting, and nothing here resets one.
   */
  | {
      readonly kind: "save-configuration";
      readonly conversation: string | undefined;
      /** The selection that asked, so its answer cannot be applied to another. */
      readonly revision: number;
      readonly model?: string;
      readonly effort?: string;
    }
  /**
   * Start a new conversation with this agent, by the exact name entered.
   *
   * The conversation it was asked *from* and the selection that asked travel
   * with it, so a late outcome cannot close or overwrite a drawer that has
   * since been reopened, edited or pointed somewhere else.
   */
  | {
      readonly kind: "replace-agent";
      readonly agent: string;
      readonly conversation: string | undefined;
      /** The selection that asked, so its answer cannot be applied to another. */
      readonly revision: number;
    }
  /** Send the saved failed request this names again, as a new message. */
  | {
      readonly kind: "retry-message";
      readonly conversation: string;
      readonly message: number;
    }
  /** Start the stopped loop again. */
  | { readonly kind: "retry-loop" }
  /**
   * Answer one pending permission request with one option it offered.
   *
   * Scalars only, and the turn it belongs to comes along because the root needs
   * it after the request is gone: answering removes the request, and focus has
   * to land on the turn that was waiting.
   */
  | {
      readonly kind: "settle-permission";
      readonly request: string;
      readonly option: string | undefined;
      readonly turn: string;
    }
  /**
   * Ask the Sidekick to decide one pending request, once.
   *
   * The prompt is assembled from the request and its originating exchange at
   * the moment of activation. A decision still has to name the waiting request.
   */
  | {
      readonly kind: "delegate-permission";
      readonly request: string;
      readonly entry: string;
      readonly prompt: string;
    }
  /**
   * End the command.
   *
   * The root's to perform because only the root owns the scope that holds the
   * session, the observer, each entry task and the terminal. Nothing is appended
   * for it: ending is the absence of further work, not an outcome.
   */
  | { readonly kind: "exit" };

/**
 * The field name the Sidekick's message box emits its text under.
 *
 * Named, because a field name is what tells typing where to go: focus belongs
 * to the mounted tree and the action vocabulary does not, so a control that
 * emitted bare text would have its characters delivered to whichever
 * destination the application last recorded. One spelling, used by the row that
 * draws the box and the reduction that answers it.
 */
export const MESSAGE_FIELD = "message";

/** One reduction: the state that stands now, and what the root owes. */
export interface ReplTransition {
  readonly state: ReplState;
  readonly intent: ReplIntent;
}

const RESTORE_STEPS = [
  { label: "Session", phases: ["resolve", "store"] },
  { label: "Rounds", phases: ["rounds"] },
  { label: "Sidekick", phases: ["sidekick"] },
] as const;

export const RESTORE_WIDTH = 56;

export function restoreTop(size: ReplTerminalSize): number {
  return Math.floor((size.rows - 12) / 2);
}

export interface ReplRestorePhase {
  readonly phase: (typeof RESTORE_STEPS)[number]["phases"][number] | "repl";
  readonly started: number;
  readonly finished?: number;
}

interface ReplRestoreView {
  readonly started: number;
  readonly at: number;
  readonly phases: readonly ReplRestorePhase[];
  readonly entries: EntryRestoreProgress | undefined;
  readonly diagnostic: readonly string[];
  readonly stopped: boolean;
}

/** What the session error page says besides its reason. */
export interface ReplSessionError {
  /** Whether the workspace had not opened yet, which makes leaving Quit. */
  readonly opening: boolean;
  /** Whether Retry can read again without repeating anything startup already did. */
  readonly retry: boolean;
  /** The Round this process is still running, from the session's own facts. */
  readonly running?: { readonly round: number; readonly started: number | undefined };
  /** Whether an unsent message is held. */
  readonly unsent: boolean;
}

/**
 * The open Error details.
 *
 * Only what the error page already disclosed or this command made itself: the
 * message the page and stderr show, the error's class name, the session ID and
 * the reopen command. Never a stack or a cause.
 */
export interface ReplErrorDetails {
  readonly kind: string | undefined;
  readonly message: string;
  readonly session: string;
  readonly command: string;
  /** The first body row shown. */
  readonly offset: number;
}

/** The rows above the Error details body: the top bar, a blank, the title and the divider. */
export const ERROR_DETAILS_TOP = 4;

/** The cells in front of every Error details row, as on its title. */
export const ERROR_DETAILS_INDENT = 2;

/** The Error details body as paragraphs, before they are fitted to a width. */
export function errorDetailsParagraphs(
  details: ReplErrorDetails,
): readonly { readonly key: string; readonly text: string; readonly heading: boolean }[] {
  const [reason = "", ...rest] = details.message.split("\n");
  const sections: [string, readonly string[]][] = [
    ["Error", [...(details.kind === undefined ? [] : [details.kind]), reason]],
    ["Session", [details.session]],
    ["Reopen", [details.command]],
    ["Details", [reason, ...rest]],
  ];
  const paragraphs: { key: string; text: string; heading: boolean }[] = [];
  for (const [heading, lines] of sections) {
    paragraphs.push({ key: `${heading}:above`, text: "", heading: false });
    paragraphs.push({ key: heading, text: heading, heading: true });
    for (const [index, text] of lines.entries()) {
      paragraphs.push({ key: `${heading}:${index}`, text, heading: false });
    }
  }
  return paragraphs;
}

/** One fitted Error details row, with what a copy puts back between it and the row before. */
export interface ReplErrorDetailsRow {
  readonly key: string;
  readonly text: string;
  /** The cells a continuation is drawn in from, which are not part of the text. */
  readonly indent: number;
  readonly heading: boolean;
  readonly continuation: boolean;
  readonly joinBefore?: string;
}

/**
 * An error's class name, where it is one.
 *
 * Read, not trusted: a name that is not a plain identifier is left out rather
 * than shown.
 */
export function errorKind(error: Error): string | undefined {
  return /^[A-Za-z_$][\w$]{0,79}$/u.test(error.name) ? error.name : undefined;
}

/** One complete reading of the product, ready to describe. */
export interface ReplView {
  /** The document's own fit and window, kept apart from the draft's. */
  readonly documentFit?: {
    readonly layout: ReplDocumentLayout;
    readonly window: ReplDocumentWindow;
    readonly proposal?: {
      readonly layout: ReplProposalLayout;
      readonly window: ReplProposalWindow;
      key?: string;
      pageRows: number;
    };
    /** The collapsed row's label as the last frame fitted it, one entry replaced by the next fit. */
    label?: ReplDocumentLabelFit;
  };
  readonly roundDocument?: ReturnType<typeof roundDocument>;
  readonly sidekickTabs?: readonly { readonly id: string; readonly label: string }[];
  readonly tabBody?: TabBody;
  readonly fitTabList?: ReturnType<typeof createTabListFit>;
  readonly tabEditors?: Map<string, TabEditorFit>;
  readonly adoptTabBody?: () => void;
  readonly frameAt?: number;
  readonly restore?: ReplRestoreView;
  /** The session error page that replaces the workspace, where one is shown. */
  readonly sessionError?: ReplSessionError;
  /** The Error details in front of the error page or a stopped restore. */
  readonly errorDetails?: ReplErrorDetails;
  readonly detachable?: boolean;
  /** Digits on this route or reachable through a different route. */
  readonly focusHints?: ReadonlyMap<string, ReplFocusHint>;
  readonly state: ReplState;
  readonly model: ReplModel;
  /**
   * Every position the history retained, and what the head is doing.
   *
   * The explicit exception to this view being a reading of one prefix: the
   * band is a map of the whole recorded order, because the positions after
   * the selected one are where a reader can go next. It is a marker and a
   * kind each — nothing a later position holds crosses — and it reaches the
   * History band only. Every other pane gets the prefix.
   */
  readonly navigation: ReplHistoryNavigation;
  readonly selection: ReplSelection;
  readonly live: ReplLive;
  /** The canonical location this view is at. */
  readonly location: string;
  /**
   * Why there is no view at all, when that is what happened.
   *
   * Only that. A refusal of one *action* is `state.refusal` and belongs in the
   * footer beside the control that was refused — replacing the whole screen with
   * it would take away the thing the person was working on in order to explain
   * why it did not change.
   */
  readonly refusal: string | undefined;
  /**
   * How much terminal there is.
   *
   * Carried because what a row may contain depends on where it will be put: a
   * row longer than its region is reflowed into rows the layout never allocated,
   * so whoever writes one has to know how wide it will be.
   */
  readonly size: ReplTerminalSize;
  /**
   * The key of the control that held focus when this view was built.
   *
   * Derived, and therefore one frame behind: focus belongs to the mounted tree,
   * and the tree is what answers where it is. A person has to be able to see
   * which control their next keystroke reaches, so the marker is part of the view
   * rather than something the renderer decorates.
   */
  readonly focused: string | undefined;
  /** Whether this renderer has yet to commit a frame. */
  readonly initialPresentation?: boolean;
  /**
   * Detached workspace facts, with no owner, writer or provider handles.
   */
  readonly workspace?: ReplWorkspace;
}

/** One waiting message projected for the live Sidekick queue. */
export interface ReplQueuedMessage {
  readonly key: string;
  readonly origin: MessageOrigin;
  readonly text: string;
}

/** The entry one Sidekick message submitted, shown after that message as work. */
interface ReplAssociatedWork {
  readonly settled?: boolean;
  readonly usageLine?: string;
  /** The chat row the work follows, by the key the reading gives that row. */
  readonly message: string;
  /** The entry, by its catalog key. Its state and output are read from the model. */
  readonly entry: string;
}

/** A Round, by its catalog key and its number. */
interface ReplRoundRef {
  readonly key: string;
  readonly round: number;
}

interface ReplRecordedFeedback extends SidekickFeedback {
  readonly key: string;
  readonly label: string;
  /**
   * The one Round this receipt's row is listed under, where the recorded result
   * and response associations establish exactly one.
   */
  readonly round?: ReplRoundRef;
  /** The one Round whose result the receiving turn's own work answers. */
  readonly answers?: ReplRoundRef;
  /** The recorded reason a draft or Submit of this response failed before any Round existed. */
  readonly startFailure?: string;
  /** What the response did to find something out, where that is all it did. */
  readonly exploration?: ReplExploration;
  readonly fileOutput?: string;
  readonly containingSource?: string;
  readonly controls: readonly string[];
  readonly entries: readonly { readonly key: string; readonly round: number }[];
  /** What the Sidekick turn this feedback prompted reported using. */
  readonly usageLine?: string;
}

/** Acknowledged work and live-only queue presentation. */
export interface ReplWorkspace {
  /** The loop in use, never one that is only edited or saved for later. */
  readonly loop?: "default" | "customized";
  readonly queued: readonly ReplQueuedMessage[];
  /** The live queue hold, without an execution handle. */
  readonly queueHeld?: NonNullable<SidekickQueueSnapshot["held"]>;
  /** Whether Sidekick has an exchange, or the preparation of one, to stop or to join. */
  readonly working?: true;
  readonly work: readonly ReplAssociatedWork[];
  readonly feedback?: readonly ReplRecordedFeedback[];
  /** The saved response that started each Round, readable before its result is delivered. */
  readonly started?: readonly ReplReceiptReading[];
  /**
   * How far the tray's own window is scrolled through those messages.
   *
   * Part of this inert presentation rather than of the screen's state, for the
   * reason the rest of it is: nothing here admits, orders, withdraws or holds a
   * message. Admission clamps it against the room the frame measured, so a
   * value past the end shows the last messages rather than nothing.
   */
  readonly queueOffset?: number;
}

/** The same view, drawn as the staged workspace composition where it is wide. */
export function withWorkspace(view: ReplView, workspace: ReplWorkspace): ReplView {
  return Object.freeze(withView(view, { workspace }));
}

/** Copy a view for composition without reading its location. */
export function withView(view: ReplView, changes: Partial<Omit<ReplView, "location">>): ReplView {
  const descriptors = Object.getOwnPropertyDescriptors(view);
  for (const descriptor of Object.values(descriptors)) {
    descriptor.configurable = true;
    if ("value" in descriptor) {
      descriptor.writable = true;
    }
  }
  return Object.create(Object.prototype, {
    ...descriptors,
    ...Object.getOwnPropertyDescriptors(changes),
  });
}

/** Project acknowledged work and detached live queue facts for this frame. */
export function workspaceOf(
  /**
   * The reading this frame is drawn from, which is the selected prefix.
   *
   * An association is only ever shown for an entry this reading holds: a
   * person standing at an earlier position is reading a history in which the
   * later entry was never admitted, and a row for it there would be a row
   * about something that has not happened in the history they are looking at.
   */
  model?: ReplModel,
  /** What this execution's Sidekick acknowledged, where the frame has one. */
  sidekick?: ReplSidekickReading,
  queue?: {
    readonly pending: readonly ReplQueuedMessage[];
    readonly held: ReplWorkspace["queueHeld"];
    readonly working?: boolean;
  },
  loop?: ReplWorkspace["loop"],
): ReplWorkspace {
  const work = associatedWork(model, sidekick);
  const feedback = recordedFeedback(model, sidekick, work);
  return Object.freeze({
    ...(loop === undefined ? {} : { loop }),
    queued: Object.freeze((queue?.pending ?? []).map((one) => Object.freeze({ ...one }))),
    ...(queue?.held === undefined ? {} : { queueHeld: queue.held }),
    ...(queue?.working === true ? { working: true as const } : {}),
    work,
    feedback,
    started: startedReceipts(model, sidekick, work, feedback),
  });
}

/**
 * What a receipt's reading is drawn from: a delivered packet, or the saved
 * response that started a Round whose result has not been delivered.
 */
type ReplReceiptReading = Pick<
  ReplRecordedFeedback,
  "key" | "text" | "fileOutput" | "containingSource" | "entries" | "round"
> & {
  /** The receiving turn, which a result not yet delivered has none of. */
  readonly turn?: number;
  readonly pending?: true;
};

/**
 * The saved response behind each Round a Sidekick Submit admitted, keyed by
 * the conversation and response alone.
 *
 * Its Source is retained once the response is saved, before any result is
 * delivered. Once one is, the key reads that delivered receipt. A response
 * whose source this history does not hold has none.
 */
function startedReceipts(
  model: ReplModel | undefined,
  reading: ReplSidekickReading | undefined,
  work: readonly ReplAssociatedWork[],
  feedback: readonly ReplRecordedFeedback[],
): readonly ReplReceiptReading[] {
  if (model === undefined || reading === undefined || work.length === 0) {
    return [];
  }
  const orders = new Map(model.entries.map((entry) => [entry.key, entry.order]));
  const byMessage = new Map<string, ReplRoundRef[]>();
  for (const item of work) {
    const round = orders.get(item.entry);
    if (round !== undefined) {
      byMessage.set(item.message, [
        ...(byMessage.get(item.message) ?? []),
        { key: item.entry, round },
      ]);
    }
  }
  const turns = new Map(reading.turns.map((turn) => [turn.key, turn]));
  const delivered = new Map(
    feedback.map((packet) => [`${packet.conversation}:${packet.response}`, packet]),
  );
  return [...byMessage].flatMap(([message, entries]): ReplReceiptReading[] => {
    const id = message.slice("chat:".length);
    const origin = turns.get(`sidekick:${id}`);
    if (origin === undefined || origin.running || origin.source === undefined) {
      return [];
    }
    const packet = delivered.get(id);
    return [
      Object.freeze(
        packet === undefined
          ? { key: id, text: "", containingSource: origin.source, entries, pending: true as const }
          : { ...packet, key: id },
      ),
    ];
  });
}

/** Read only the File.Read wire shapes emitted by sealedFeedback. Unknown packets stay whole. */
function fileReceiptOutput(packet: string): string | undefined {
  const batch =
    /^## REPL\.File\.Read\n\n(`{3,})json\n([\s\S]*?)\n\1\n\n## REPL\.Submit\n\nREPL\.Submit refused: ([^\n]+)$/.exec(
      packet,
    );
  let value: unknown;
  try {
    value = JSON.parse(batch?.[2] ?? packet);
  } catch {
    return undefined;
  }
  if (
    typeof value !== "object" ||
    value === null ||
    !("text" in value) ||
    typeof value.text !== "string" ||
    !("source" in value)
  ) {
    return undefined;
  }
  const source = value.source;
  if (
    typeof source !== "object" ||
    source === null ||
    !("kind" in source) ||
    source.kind !== "file" ||
    !("path" in source) ||
    typeof source.path !== "string"
  ) {
    return undefined;
  }
  const reason = batch?.[3];
  const outcome =
    reason === "the shared entry draft is empty, so there is nothing to submit yet."
      ? "The draft was empty. No Round started."
      : reason;
  return (
    source.path +
    "\n" +
    value.text +
    (outcome === undefined ? "" : "\n\nRound submission declined\n\n" + outcome)
  );
}

function recordedFeedback(
  model: ReplModel | undefined,
  reading: ReplSidekickReading | undefined,
  work: readonly ReplAssociatedWork[],
): readonly ReplRecordedFeedback[] {
  if (model === undefined || reading?.feedback === undefined) {
    return [];
  }
  const entries = new Map(model.entries.map((entry) => [entry.key, entry.order]));
  const turns = new Map(reading.turns.map((turn) => [turn.key, turn]));
  const used = new Map(
    reading.turns.map((turn) => [
      `${turn.conversation}:${turn.turn}`,
      turn.usageLine === undefined ? undefined : turnUsageSummary(turn.usage),
    ]),
  );
  const links = new Map<string, { key: string; round: number }[]>();
  for (const item of work) {
    const round = entries.get(item.entry);
    if (item.settled && round !== undefined) {
      let linked = links.get(item.message);
      if (linked === undefined) {
        linked = [];
        links.set(item.message, linked);
      }
      linked.push({ key: item.entry, round });
    }
  }
  const submitted = new Set(work.map((item) => item.message));
  const unadmitted = new Set(
    (reading.submits ?? []).flatMap((one) =>
      one.settled && !one.admitted ? [`${one.conversation}:${one.response}`] : [],
    ),
  );
  // The Round each saved turn's own work answers, carried from the receipt that
  // turn received. Null where what it received establishes no single Round.
  const carried = new Map<string, ReplRoundRef | null>();
  const carry = (at: string, round: ReplRoundRef | null): void => {
    const prior = carried.get(at);
    carried.set(at, prior === undefined || prior?.key === round?.key ? round : null);
  };
  return reading.feedback.map((packet) => {
    const id = `${packet.conversation}:${packet.response}`;
    const origin = turns.get(`sidekick:${id}`);
    const controls = origin?.controls ?? [];
    const linked = links.get(`chat:${id}`) ?? [];
    const containingSource = origin?.turn === packet.source ? origin.source : undefined;
    const exploration =
      linked.length > 0
        ? undefined
        : explorationOf(origin?.operations, { source: containingSource, packet: packet.text });
    const startFailure = submitted.has(`chat:${id}`)
      ? undefined
      : failedStart(origin?.operations, packet.text, unadmitted.has(id));
    // Only a silent automatic step continues the Round it answers. A reply
    // that said something starts a group of its own.
    const silent = origin !== undefined && origin.text === "" && !origin.failed;
    const round =
      linked.length === 1
        ? linked[0]
        : linked.length === 0 && silent && (exploration !== undefined || startFailure !== undefined)
          ? (carried.get(`${packet.conversation}:${packet.source}`) ?? undefined)
          : undefined;
    const answers = packet.roundDelivery === undefined ? round : undefined;
    carry(`${packet.conversation}:${packet.turn}`, answers ?? null);
    const label =
      linked.length > 0
        ? `${linked.map((entry) => `Round ${entry.round}`).join(", ")} result sent to Sidekick`
        : controls.length === 1
          ? `${controls[0]} result sent to Sidekick`
          : controls.length > 0
            ? "Control result sent to Sidekick"
            : "Feedback sent to Sidekick";
    return Object.freeze({
      ...packet,
      key: receiptKey(packet),
      containingSource,
      exploration,
      ...(round === undefined ? {} : { round }),
      ...(answers === undefined ? {} : { answers }),
      ...(startFailure === undefined ? {} : { startFailure }),
      fileOutput: controls.includes("REPL.File.Read") ? fileReceiptOutput(packet.text) : undefined,
      label,
      controls,
      entries: Object.freeze(linked),
      usageLine: used.get(`${packet.conversation}:${packet.turn}`),
    });
  });
}

/**
 * Why a response's draft or Submit failed before any Round existed, where its
 * records establish that one did.
 *
 * The packet can carry any text a read returned, so a line in it proves
 * nothing alone. A recorded failed draft or Submit is the witness, and so is a
 * Submit whose recorded outcome admitted nothing. A Submit refused before it
 * reserved anything writes no record, so its refusal is read from the packet
 * only where the response recorded nothing that could have put text there: no
 * Submit, and only drafts, whose answer is fixed. The packet must then be
 * exactly what those answers and that one refusal compose to.
 */
function failedStart(
  operations: readonly ReplResponseOperation[] | undefined,
  packet: string,
  unadmitted: boolean,
): string | undefined {
  if (operations === undefined) {
    return undefined;
  }
  const failed = operations.find(
    (one) =>
      (one.component === "REPL.EntryInput" || one.component === "REPL.Submit") &&
      one.status === "failed",
  );
  if (failed !== undefined) {
    return inertCommandText(failed.failure ?? `${failed.component} failed`);
  }
  const sections = packet.split("\n\n## ").map((one, at) => (at === 0 ? one : `## ${one}`));
  const whole = /^REPL\.Submit refused: ([^\n]+)$/.exec(packet)?.[1];
  const refusals = sections.flatMap((one) => {
    const said = /^## REPL\.Submit\n\nREPL\.Submit refused: ([^\n]+)$/.exec(one)?.[1];
    return said === undefined ? [] : [said];
  });
  const [only] = refusals;
  const reason = whole ?? (refusals.length === 1 ? only : undefined);
  if (unadmitted) {
    return inertCommandText(reason ?? "No Round was admitted.");
  }
  if (
    reason === undefined ||
    operations.some((one) => one.component !== "REPL.EntryInput" || one.status !== "ok")
  ) {
    return undefined;
  }
  const drafted = `## REPL.EntryInput\n\n${DRAFT_FILLED}`;
  const composed =
    operations.length === 0
      ? whole !== undefined
      : sections.length === operations.length + 1 &&
        sections.filter((one) => one === drafted).length === operations.length;
  return composed ? inertCommandText(reason) : undefined;
}

/**
 * The entries this reading's own acknowledged Submits admitted, by the row
 * that performed each one.
 *
 * Every association is an identity this history already holds, matched whole.
 * A reply names the chat and the response it was, which is the row's own key;
 * a Submit record names the slot it reserved, the entry key it named and the
 * exact source it reserved that slot with. An entry is this Submit's work when
 * the reading holds one at that slot, under that key, with that source — all
 * three, because any one of them alone would hand a reply somebody else's
 * entry:
 *
 * - the **slot** alone would follow admission order, so a Submit whose
 *   reservation was never honoured would take whatever landed there next;
 * - the **key** alone would survive a prefix that admitted a different entry
 *   under the same ordinal name;
 * - the **source** alone is not an identity at all — two entries may hold the
 *   same source, and often do.
 *
 * And the three of them together are still not enough, because a person may
 * type the very source a refused reply reserved and run it themselves at the
 * same slot. So what the control itself came to is asked first, from the
 * observation its own outcome retained.
 *
 * So a reservation nobody honoured, a refusal whose slot was later reused, a
 * startup that never admitted, and an entry outside the selected prefix each
 * produce no row, which is the truthful answer in all four cases.
 *
 * Nothing here reads a receipt's prose, infers from the latest entry, its order
 * or its title, or supplies an entry for a reply that admitted none. What the
 * row then *says* — running, completed, failed, interrupted, and whatever that
 * entry actually printed — is read from the model where it is drawn, never from
 * a reply's wording.
 */
function associatedWork(
  model: ReplModel | undefined,
  sidekick: ReplSidekickReading | undefined,
): readonly ReplAssociatedWork[] {
  if (model === undefined || sidekick === undefined || sidekick.submits === undefined) {
    return Object.freeze([]);
  }
  const found: ReplAssociatedWork[] = [];
  let chatKeys: Set<string> | undefined;
  const entriesByMessage = new Map<string, Set<string>>();
  for (const submit of sidekick.submits) {
    // What this history says became of the control itself, before anything is
    // asked about the slot. A settled Submit that observed no entry admitted
    // none — it was refused before one started, or a reopening found the slot
    // it reserved was never taken — and the slot being occupied afterwards is
    // not an account of what this control did. Measured: a Submit refused in
    // preflight, whose exact reserved source was then typed in and run by hand
    // at the same slot under the same key, was credited with that person's
    // entry and its output.
    //
    // An *unsettled* one is the other state and not the same one: this process
    // is still in the submission, so what it admitted is the entry it reserved
    // and the row says what that entry is doing. A reopening never reads one —
    // the cold path resolves a reservation nobody answered, and what it finds
    // is retained as the outcome this reads.
    if (submit.settled && !submit.admitted) {
      continue;
    }
    const admitted = model.entries[submit.ordinal];
    if (
      admitted === undefined ||
      admitted.key !== submit.entry ||
      admitted.source !== submit.source
    ) {
      continue;
    }
    // The row that performed it, by the identity a reply is drawn under. A
    // response this reading composed no row for is a response nothing on this
    // screen could put the work after.
    const message = `chat:${submit.conversation}:${submit.response}`;
    chatKeys ??= new Set(sidekick.chat.map((row) => row.key));
    if (!chatKeys.has(message)) {
      continue;
    }
    let entries = entriesByMessage.get(message);
    if (entries === undefined) {
      entries = new Set();
      entriesByMessage.set(message, entries);
    }
    if (entries.has(admitted.key)) {
      continue;
    }
    entries.add(admitted.key);
    found.push(
      Object.freeze({
        message,
        entry: admitted.key,
        settled: submit.settled && submit.admitted,
        usageLine:
          admitted.terminal === undefined
            ? undefined
            : usageSummary(admitted.turns, "Entry agents"),
      }),
    );
  }
  return Object.freeze(found);
}

/** The workspace is available once the screen has a reading and room to draw it. */
function staged(view: ReplView): ReplWorkspace | undefined {
  if (view.refusal !== undefined || profileFor(view.size) === "too-small") {
    return undefined;
  }
  return view.workspace;
}

export function sidekickTabsEligible(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    view.live.sidekick !== undefined &&
    currentChat(view) &&
    view.live.sidekick.refusal === undefined
  );
}

export function sidekickTabPresented(view: ReplView): boolean {
  return sidekickTabsEligible(view) && showingSidekick(view) && !modalOpen(view);
}

/** The staged presentation one view carries, for a caller outside this module. */
export function stagedWorkspace(view: ReplView): ReplWorkspace | undefined {
  return staged(view);
}

/**
 * The state after an entry was admitted.
 *
 * The draft leaves the state and the location together, because what was typed is
 * now the entry and a location carrying both would describe two different things
 * at once.
 */
export function admitted(state: ReplState, held?: Reservation): ReplState {
  // Only the revision that was admitted is cleared. A person who typed while a
  // slow preflight was running has a newer one, and that edit survives — which
  // is the difference between clearing "the draft" and clearing "the draft I
  // admitted". With no reservation to compare against there is nothing that
  // could have moved, so the draft goes as it always did.
  const draft = held === undefined ? "" : cleared(held, state).draft;
  return Object.freeze({
    ...state,
    draft,
    draftOpen: draft.length === 0 ? false : state.draftOpen,
    formatUndo: draft.length === 0 ? undefined : state.formatUndo,
    confirmingDiscard: draft.length > 0 && state.confirmingDiscard,
    route: Object.freeze({ ...state.route, draft: draft.length === 0 ? undefined : draft }),
    refusal: undefined,
  });
}

/**
 * The state after a question refused what it was offered.
 *
 * The question is the same one and every value is where it was typed. An
 * authored form also takes focus to the first field there is to correct.
 */
export function answerRefused(
  state: ReplState,
  question: ReplQuestionForm | undefined,
  messages: readonly ReplFormMessage[],
): ReplState {
  const { form, reveal } = refusedForm(question, state.form, messages);
  return Object.freeze({
    ...state,
    form,
    ...(reveal === undefined
      ? {}
      : { restore: Object.freeze({ kind: "reveal" as const, key: reveal }) }),
  });
}

/**
 * The state after a question accepted its answer.
 *
 * `model` is the history as it stood *before* the answer and `answer` is the
 * object the question took, because together they name the record this answer is
 * about to add.
 *
 * The question is over, so the drawer that was asking it is over too. Leaving
 * `+elicit` in the route would print a location naming a drawer the topology no
 * longer mounts — a URL that describes a screen nobody can be shown — and
 * leaving the typed text in `answer` would offer it again as though it were
 * still waiting to be sent.
 */
export function answered(state: ReplState, model: ReplModel, answer: Json): ReplState {
  return Object.freeze({
    ...state,
    form: EMPTY_FORM,
    // The answer is what there is to look at now, so focus goes to the
    // invocation that has it rather than wherever the drawer was opened from.
    // Which invocation that is cannot be read yet: its record appends after this,
    // so the claim carries what will identify it when it arrives.
    restore: Object.freeze({ kind: "answered", known: retainedAnswers(model), answer }),
    route: Object.freeze({
      ...state.route,
      drawers: Object.freeze(state.route.drawers.filter((drawer) => drawer.kind !== "live-elicit")),
    }),
    refusal: undefined,
  });
}

/**
 * The state after a permission request was really settled.
 *
 * Only a successful authority call reaches this: the drawer goes because the
 * request it was opened over is gone, and focus returns to the turn that was
 * waiting rather than to wherever the drawer was opened from.
 */
export function permissionSettled(state: ReplState, turn: string): ReplState {
  if (state.permissionReturn !== undefined) {
    return permissionReturned(state);
  }
  return Object.freeze({
    ...state,
    permission: undefined,
    route: Object.freeze({
      ...state.route,
      drawers: Object.freeze(
        state.route.drawers.filter((drawer) => drawer.kind !== "live-permission"),
      ),
    }),
    restore: Object.freeze({ kind: "turn", turn }),
    // The drawer is over, so the window over it is too: the next request opens
    // at its own first row rather than at wherever this one was read to.
    viewports: Object.freeze({ ...state.viewports, permission: 0 }),
    refusal: undefined,
  });
}

/**
 * The state after the request a drawer was opened over stopped existing.
 *
 * Teardown and publication can both remove a request nobody answered. The drawer
 * it left behind can resolve to nothing, so it is withdrawn — and nothing here
 * reports a choice or a denial, because none was made.
 */
export function permissionWithdrawn(state: ReplState): ReplState {
  if (state.permissionReturn !== undefined) {
    return permissionReturned(state);
  }
  return Object.freeze({
    ...state,
    permission: undefined,
    route: Object.freeze({
      ...state.route,
      drawers: Object.freeze(
        state.route.drawers.filter((drawer) => drawer.kind !== "live-permission"),
      ),
    }),
    viewports: Object.freeze({ ...state.viewports, permission: 0 }),
  });
}

/**
 * The state after somebody closed the drawer over a request that is still waiting.
 *
 * Nothing was answered, so what comes back is the draft or modal the request
 * interrupted, or else the button that opens it again.
 */
function permissionHidden(state: ReplState): ReplState {
  const hidden = permissionWithdrawn(state);
  return Object.freeze({
    ...hidden,
    restore:
      state.permissionReturn === undefined ? Object.freeze({ kind: "asked" }) : hidden.restore,
    refusal: undefined,
  });
}

/**
 * The submitting Sidekick reply and Round a pending request may be delegated from.
 *
 * Only while that reply's Submit is still waiting on the Round whose turn asked.
 */
export function delegationOrigin(
  model: ReplModel,
  live: ReplLive,
  request: ReplLivePermission,
): { readonly entry: string; readonly message: string } | undefined {
  const entry = live.agent.turns.find((turn) => turn.key === request.turn)?.entry;
  if (entry === undefined || live.sidekick === undefined || live.sidekick.current === false) {
    return undefined;
  }
  const work = associatedWork(model, live.sidekick).find(
    (one) => one.entry === entry && one.settled !== true,
  );
  return work === undefined ? undefined : { entry, message: work.message };
}

/** Where focus starts in the permission form. */
const PERMISSION_ANCHOR = "drawer:permission:anchor";
const PERMISSION_SPACE = "drawer:permission:space:";
const DENY_BUTTON = "drawer:permission:deny";
const DELEGATE_BUTTON = "drawer:permission:delegate";
const DELEGATE_LABEL = "Let Sidekick decide";

function permissionButton(key: string): boolean {
  return (
    key.startsWith("drawer:permission:choice:") || key === DENY_BUTTON || key === DELEGATE_BUTTON
  );
}

function hasPermissionRejection(request: ReplLivePermission): boolean {
  return request.choices.some(
    (choice) => choice.kind === "reject_once" || choice.kind === "reject_always",
  );
}

/**
 * The Sidekick-submitted Round a pending request may be delegated from, or why not.
 *
 * Bound to the exact request key, the Round entry whose turn asked, and the
 * Sidekick reply whose Submit admitted that entry and is still waiting on it.
 */
function delegationTarget(
  model: ReplModel,
  live: ReplLive,
  key: string,
  entry: string,
  message: string,
): { readonly request: ReplLivePermission; readonly prompt: string } | string {
  const request = live.agent.requests.find((candidate) => candidate.key === key);
  if (request === undefined) {
    return "that permission request is no longer waiting.";
  }
  if (request.delegation?.state === "asking") {
    return "Sidekick is already deciding this request.";
  }
  const origin = delegationOrigin(model, live, request);
  if (origin === undefined || origin.entry !== entry || origin.message !== message) {
    return "the Sidekick reply that submitted this Round is no longer waiting on it.";
  }
  const sidekick = live.sidekick;
  const turn = live.agent.turns.find((candidate) => candidate.key === request.turn);
  if (sidekick === undefined || turn === undefined) {
    return "the Sidekick reply that submitted this Round is no longer waiting on it.";
  }
  const round = model.entries.find((candidate) => candidate.key === entry)?.order ?? 0;
  // The person's message the submitting reply answered: its own request link
  // where the history establishes one, otherwise the nearest earlier person row
  // of the same conversation.
  const at = sidekick.chat.findIndex((item) => item.key === message);
  const reply = sidekick.chat[at];
  const asked =
    reply === undefined
      ? undefined
      : reply.request !== undefined
        ? sidekick.chat.find((item) => item.key === reply.request)?.text
        : sidekick.chat
            .slice(0, at)
            .reverse()
            .find((item) => item.kind === "person" && item.conversation === reply.conversation)
            ?.text;
  return {
    request,
    prompt: delegationPrompt(request, { message: asked, round, turn: turn.prompt }),
  };
}

/**
 * The modal a permission drawer interrupted, given back once that request is over.
 *
 * Its route comes back exactly as it was. Its typed values
 * never left their own state members, so returning restores the input that was
 * interrupted rather than a fresh form.
 */
function permissionReturned(state: ReplState): ReplState {
  const held = state.permissionReturn;
  if (held === undefined) {
    return state;
  }
  const { permissionReturn: _, ...rest } = state;
  return Object.freeze({
    ...rest,
    permission: undefined,
    route: held.route,
    restore:
      held.draft === true
        ? Object.freeze({ kind: "asked" })
        : held.focus === undefined
          ? undefined
          : Object.freeze({ kind: "reveal", key: held.focus }),
    viewports: Object.freeze({ ...state.viewports, permission: 0 }),
    refusal: undefined,
  });
}

/**
 * Whether nothing modal stands where an arriving permission would be presented.
 *
 * Read from state rather than from a frame, and conservatively: a held form,
 * Configure, a discard confirmation, an inspection or any route
 * drawer counts as occupied, so an arriving request never covers input somebody
 * is in the middle of. A frozen position is never free, because the live head's
 * requests do not reach it.
 */
export function permissionPresentable(state: ReplState, focused?: string): boolean {
  // Unfinished text somebody is typing is occupied too: the request waits for
  // Answer in the timeline rather than taking the keys mid-word.
  // A question that just closed over the editor is giving it back, which the
  // focus of the last frame does not say yet.
  const returning =
    state.draftOpen === true &&
    (state.restore?.kind === "asked" || state.restore?.kind === "answered");
  const typingDraft =
    state.draft.length > 0 &&
    (returning || focused === "footer:input" || focused?.startsWith("draft:value:") === true);
  const typingDocument = focused === DOCUMENT_INPUT || focused === DOCUMENT_ASK_INPUT;
  const typingMessage =
    state.message.length > 0 &&
    (focused === "sidekick:message" || focused?.startsWith("sidekick:message:value:") === true);
  return (
    !typingDraft &&
    !typingDocument &&
    !typingMessage &&
    state.details !== true &&
    state.route.at === undefined &&
    state.permission === undefined &&
    state.route.drawers.length === 0 &&
    state.confirmingDiscard !== true &&
    focused?.startsWith("asking:") !== true &&
    !state.configuring.open &&
    state.inspection === undefined
  );
}

/**
 * The state to adopt at a history position the selected entry predates, or none.
 *
 * A prefix earlier than an entry's admission holds no such entry, so the entry
 * and the nested scopes beneath it name nothing there. The position is what was
 * asked for, so what goes is the suffix that has become invalid — and nothing
 * guesses another entry in its place, because the person chose a position
 * rather than a selection.
 *
 * Everything else stands: the draft, the surface, the conversation filter and
 * the marker itself. The drawers that go are the ones that open over a scope.
 *
 * Only at a frozen position, and only when the entry is really absent. A
 * directly opened location naming an entry its prefix never admitted refuses
 * whole rather than arriving somewhere adjacent, and that path never comes here.
 */
export function withoutAbsentEntry(state: ReplState, model: ReplModel): ReplState | undefined {
  const selected = state.route.scopes[0];
  if (state.route.at === undefined || selected === undefined) {
    return undefined;
  }
  if (model.entries.some((entry) => entry.key === selected)) {
    return undefined;
  }
  return Object.freeze({
    ...state,
    route: Object.freeze({
      ...state.route,
      step: undefined,
      scopes: Object.freeze([]),
      tab: undefined,
      drawers: Object.freeze(
        state.route.drawers.filter((drawer) => drawer.kind === "live-permission"),
      ),
    }),
  });
}

/** The empty route one fresh execution starts at. */
export function initialRoute(execution: string): ReplRoute {
  return Object.freeze({
    execution,
    surface: "entries",
    scopes: Object.freeze([]),
    drawers: Object.freeze([]),
    at: undefined,
    inspect: false,
    draft: undefined,
    session: undefined,
    // A fresh execution has selected no reading and no pane of its own: what it
    // shows is its surface, and a narrow frame therefore opens on Entries
    // rather than on a Sidekick nobody asked for.
    view: undefined,
    right: undefined,
    // And it has selected no saved chat, so the Sidekick it shows is the chat
    // it is actually in rather than one named on its behalf.
    sidekick: undefined,
  });
}

/** The state one fresh execution starts in. */
export function initialState(execution: string): ReplState {
  return Object.freeze({
    route: initialRoute(execution),
    draft: "",
    form: EMPTY_FORM,
    asking: undefined,
    configuring: NOT_CONFIGURING,
    refusal: undefined,
    permission: undefined,
    restore: undefined,
    viewports: AT_TOP,
    revealing: undefined,
    message: "",
    revisions: initialRevisions(),
    takenOver: false,
    filtering: false,
    bindingsView: "input",
  });
}

/** Read one location into the state it names. */
export function stateFor(location: string): Result<ReplState> {
  const decoded = decodeLocation(location);
  if (!decoded.ok) {
    return decoded;
  }
  // A saved `+history` opens nothing, so the route this state adopts and every
  // location it later prints omits it.
  const route = decoded.value.drawers.some((drawer) => drawer.kind === "history")
    ? Object.freeze({
        ...decoded.value,
        drawers: Object.freeze(decoded.value.drawers.filter((drawer) => drawer.kind !== "history")),
      })
    : decoded.value;
  return Ok(
    Object.freeze({
      route,
      draft: decoded.value.draft ?? "",
      draftOpen:
        decoded.value.draft !== undefined &&
        decoded.value.tab === undefined &&
        decoded.value.step === undefined &&
        decoded.value.document === undefined,
      form: EMPTY_FORM,
      asking: undefined,
      configuring: NOT_CONFIGURING,
      refusal: undefined,
      permission: undefined,
      restore: undefined,
      // Never decoded: a window position is this process's, so a location read
      // here opens the reading at its first row rather than at a row the
      // process that wrote the location happened to be on. A location names a
      // chat and never a turn to reveal in it, for the same reason.
      viewports: AT_TOP,
      revealing: undefined,
      // Never decoded either, and for a stronger reason. A revision counts the
      // edits of one run, so a number from another process names a text this
      // one has never held; a takeover is a fact about somebody typing here.
      // Reading a location starts both over, which is what makes the Sidekick
      // free to act again and the draft it finds the only one there is.
      message: "",
      revisions: initialRevisions(),
      takenOver: false,
      // Closed, for the same reason: a reader arriving at a location is shown
      // the conversation it names, not somebody else's open chooser.
      filtering: false,
      bindingsView: "input",
    }),
  );
}

/**
 * Build one view, or say why there is none.
 *
 * The selection is resolved here and nowhere else, so every surface below reads
 * the same exact model objects rather than looking them up again and possibly
 * differently.
 */
export function viewFor(
  state: ReplState,
  model: ReplModel,
  live: ReplLive,
  size: ReplTerminalSize,
  focused?: string,
  navigation: ReplHistoryNavigation = NO_NAVIGATION,
  sources: ReturnType<typeof roundSources> = roundSources(),
): Result<ReplView> {
  // This process is the only thing that can say a question is waiting, so it
  // says so here rather than leaving resolution to infer it from a history that
  // does not record it.
  const resolved = resolveLocation(model, state.route, availabilityOf(state, live));
  if (!resolved.ok) {
    return resolved;
  }
  // A frozen prefix shows nothing of the present. Stated once, here, rather
  // than remembered at each surface that would otherwise reach for the overlay.
  const shown: ReplLive =
    state.route.at === undefined
      ? live
      : {
          output: "",
          question: undefined,
          expansion: live.expansion,
          pausable: false,
          // A frozen prefix is a reading of the file, not of this process: it
          // fills nothing from the live head, and what the head is doing is not
          // a fact about the position being inspected.
          running: false,
          agent: NO_AGENT,
          // And the elements this process is expanding are the head's, not
          // this position's: a reading frozen before them describes a file
          // that had not reached them yet.
          lifecycle: NO_LIFECYCLE,
          // No preparation either, which is why it is left out rather than
          // carried over: a submission in flight belongs to the live head, and
          // the position being inspected is not where it will land. Submitting
          // from here is refused, so Pause offered here would be a control over
          // work this reading cannot reach.
          //
          // The Sidekick is kept, and that is the one exception. Freezing a
          // prefix freezes the *entry* history: a chat is a separate file with
          // no position in this one, so a reading frozen at an entry checkpoint
          // is not a reading of an earlier chat — and dropping it would make
          // somebody's current conversation disappear for the length of a
          // History selection.
          ...(live.sidekick === undefined ? {} : { sidekick: live.sidekick }),
        };
  const selected = resolved.value;
  const latest = model.entries.at(-1);
  const entry =
    selected.entry === undefined || selected.entry.key === latest?.key ? latest : undefined;
  const document =
    entry === undefined || state.route.step !== undefined || state.route.receipt !== undefined
      ? undefined
      : state.route.at === undefined && entry.key === state.pinnedDocument?.crumbs[0]?.key
        ? state.pinnedDocument
        : roundDocument(entry, shown.lifecycle, undefined, selected.scope, sources);
  const location = locationReader(state.route);
  return Ok(
    Object.freeze({
      state,
      model,
      navigation,
      selection: resolved.value,
      roundDocument: document,
      live: shown,
      get location() {
        return location();
      },
      // Not `state.refusal`: a view exists, and what one action refused is said in
      // the footer rather than in place of everything.
      refusal: undefined,
      size,
      focused,
    }),
  );
}

/**
 * What the session error page stands on when a reading fails: the position
 * that was asked for, so an earlier point keeps its own page and Jump to latest
 * leaves that point even when the latest cannot be read either.
 */
export function unreadableAt(attempted: ReplState, error: Error): ReplState {
  return Object.freeze({ ...attempted, refusalOwner: "round", refusal: error.message });
}

/**
 * The one view a cold open that cannot be projected gets.
 *
 * With a session error, a reason is drawn as the session error page. Without
 * one it is the empty view a restoration or a question before the workspace
 * draws over.
 */
export function refusedView(
  state: ReplState,
  reason: string,
  size: ReplTerminalSize = NARROW,
  focused?: string,
  sessionError?: ReplSessionError,
): ReplView {
  const location = locationReader(state.route);
  const started = sessionError?.opening === false ? sessionError.running?.started : undefined;
  return Object.freeze({
    ...(sessionError === undefined ? {} : { sessionError }),
    state,
    model: EMPTY_MODEL,
    // A refusal navigates nowhere: there is no validated reading to draw a
    // rail from, and a stale one beside a refusal would be the worst of both.
    navigation: NO_NAVIGATION,
    selection: Object.freeze({
      route: state.route,
      surface: state.route.surface,
      entry: undefined,
      ancestry: Object.freeze([]),
      scope: undefined,
      session: undefined,
      sidekick: undefined,
      drawers: Object.freeze([]),
    }),
    live: Object.freeze({
      output: "",
      question: undefined,
      expansion: "playing",
      pausable: false,
      running: false,
      // The one live fact the error page draws, so frames keep its time current.
      ...(started === undefined ? {} : { roundStarted: started }),
      agent: NO_AGENT,
      lifecycle: NO_LIFECYCLE,
    }),
    get location() {
      return location();
    },
    refusal: reason,
    size,
    // Where focus actually is, once a commit has said: this screen has a control
    // on it, and a marker that named a different node would draw it on nothing.
    focused: focused ?? "refusal",
  });
}

/**
 * What this process can say about state no history holds.
 *
 * `permission` is not "a request is waiting": it is "the request this screen has
 * selected is still waiting". A drawer opens over one exact request, so a route
 * that named one which has since settled resolves to nothing rather than to
 * whatever is pending now.
 *
 * `sessions` is the conversations live turns have actually started under. A
 * queued turn has none yet, and the authored Session name, the Prompt name and
 * the agent are not conversations — inferring one from them would offer a filter
 * for a key the provider never issued.
 */
function availabilityOf(state: ReplState, live: ReplLive): ReplLiveAvailability {
  const selected = state.permission;
  const keys: string[] = [];
  for (const turn of live.agent.turns) {
    const key = turn.sessionKey;
    if (key !== undefined && key.length > 0 && !keys.includes(key)) {
      keys.push(key);
    }
  }
  return {
    elicit: live.question !== undefined,
    permission:
      selected !== undefined && live.agent.requests.some((request) => request.key === selected),
    sessions: Object.freeze(keys),
    // The Sidekick's own, passed through rather than derived here: the chat is
    // a separate history, so the facts a location may name about it come from
    // the reading that was composed for this frame and from nowhere else. A
    // frame built without a Sidekick passes none, and a selector then refuses.
    ...(live.sidekick === undefined ? {} : { sidekick: live.sidekick.availability }),
  };
}

const EMPTY_MODEL: ReplModel = Object.freeze({
  selection: undefined,
  head: true,
  entries: Object.freeze([]),
  settled: false,
  terminal: undefined,
  checkpoints: Object.freeze([]),
  transcript: Object.freeze([]),
  turns: Object.freeze([]),
  sessions: Object.freeze([]),
});

/**
 * Whether answering this action needs the frame's measured admission.
 *
 * Viewport actions use the measured window. Other branches of `reduceRepl`
 * decide from the state, the model and this process's overlay alone. It
 * lives here because the reducer reads `admission`.
 *
 * The root measures a frame before the action when this is true. For a
 * keystroke into the draft it is false, and measuring the reading beside that
 * draft would be work for an answer nothing consults.
 */
export function readsGeometry(action: ReplAction): boolean {
  return (
    action.kind === "viewport-wheel" ||
    action.kind === "reading-key" ||
    action.kind === "scroll" ||
    // The Sidekick form's own window, for the same reason: how far it may
    // travel is what this frame measured, and an unmeasured frame has admitted
    // nothing to clamp against.
    action.kind === "scroll-sidekick-question" ||
    action.kind === "scroll-sidekick" ||
    action.kind === "jump-to-latest" ||
    // The Transcript window a reader is leaving or jumping within, whose
    // followed bottom no stored offset records.
    action.kind === "jump-transcript-latest" ||
    action.kind === "inspect-transcript-event" ||
    action.kind === "open-round-output" ||
    action.kind === "scroll-configure" ||
    action.kind === "scroll-sessions" ||
    action.kind === "scroll-entries" ||
    action.kind === "scroll-reading" ||
    action.kind === "scroll-bindings"
  );
}

/**
 * Where one wheel tick moves a measured window, clamped to the
 * reading and to the focused control's displayed extent.
 *
 * The root carries a wheel batch's geometry forward from this answer, so the
 * reduction and that carry read one destination.
 */
export function wheelDestination(
  window: ReplWindow,
  direction: "up" | "down",
  key: string,
): number {
  // A short queue can have hidden rows on both sides even when both edges
  // are fewer than three rows apart. A step longer than its window would pass
  // over a message without showing it.
  const step =
    key === QUEUE_WINDOW
      ? Math.max(1, Math.min(3, window.capacity, window.total - window.capacity - 1))
      : 3;
  const requested = scrolled(window, direction === "up" ? -step : step);
  const focus = window.focus;
  return focus === undefined
    ? requested
    : Math.min(
        Math.max(requested, Math.max(0, focus.to - window.capacity)),
        Math.min(focus.from, Math.max(0, window.total - window.capacity)),
      );
}

/**
 * Answer one action.
 *
 * Total over the union, and pure: nothing here appends, opens, pauses or
 * answers. What needs doing comes back as an intent for the root to perform, so
 * the decision and the effect are separable and the decision is testable alone.
 */
export function reduceRepl(
  given: ReplState,
  action: ReplAction,
  model: ReplModel,
  live: ReplLive,
  admission: ReplAdmission = NOTHING_ADMITTED,
  presented: ReplPresented | undefined = undefined,
): ReplTransition {
  const next = reduced(given, action, model, live, admission, presented);
  const form = live.question?.form;
  // Close is one of many ways off this drawer: a new Round, another Round, a
  // surface and a permission request each take its place too. So what hides a
  // password is that the drawer has gone and not which action took it.
  return form?.authored === true && asksRound(given) && !asksRound(next.state)
    ? { ...next, state: Object.freeze({ ...next.state, form: hiddenForm(form, next.state.form) }) }
    : next;
}

/** Whether the Round's question drawer is on this screen. */
function asksRound(state: ReplState): boolean {
  return state.route.drawers.some((drawer) => drawer.kind === "live-elicit");
}

function reduced(
  given: ReplState,
  action: ReplAction,
  model: ReplModel,
  live: ReplLive,
  // What the frame measured and admitted, for the decisions that depend on it:
  // how far each window may move, and from where. It is the same answer the
  // descriptions were built from, so a scroll cannot clamp against a capacity
  // the screen is not showing. A caller that states none moves no window — an
  // unmeasured frame has admitted nothing.
  admission: ReplAdmission,
  /**
   * The editable drawer that frame presented, including its question owner.
   *
   * A frame-derived fact like the admission beside it, and for the same reason:
   * what a key means depends on what was on the screen when it was pressed, and
   * only the frame knows that. A caller that states none presents no form,
   * which is the safe answer — typing then reaches the visible input.
   */
  presented: ReplPresented | undefined,
): ReplTransition {
  // Whoever pressed this key has moved on from wherever the last drawer put
  // focus, so the claim does not outlive the commit it was made for.
  const state =
    given.restore === undefined ? given : Object.freeze({ ...given, restore: undefined });
  const answering = asksRound(state);
  const asking = openAsking(state, live);
  // Configure, while its drawer is what is drawn. The frame's own answer rather
  // than the held flag, exactly as the question form above: a drawer open in
  // state behind another pane, another tab or a route drawer is state and not
  // presentation, and it owns no keystroke. It decides both the one text
  // destination this drawer has — before either composer, because a field in a
  // drawer holding focus is where the keys a person presses are going — and
  // whether Escape is addressed to this drawer.
  const configuring = presented?.kind === "configure" && state.configuring.open;

  switch (action.kind) {
    case "use-saved-recovery": {
      const sidekick = live.sidekick;
      const saved = sidekick?.savedRecovery;
      if (
        sidekick?.current !== true ||
        sidekick.conversation !== action.conversation ||
        saved?.id !== action.decision ||
        state.recovering?.reference !== undefined
      ) {
        return settled(state);
      }
      if (state.message !== "" && state.message !== saved.text) {
        return refuse(state, "Clear Message before using the saved instruction.", "sidekick");
      }
      return settled({
        ...messaging(state, saved.text).state,
        messageCaret: undefined,
        restore: { kind: "message" },
      });
    }
    case "start-new-chat":
      return live.sidekick?.current !== true ||
        live.sidekick.recovery !== true ||
        live.sidekick.conversation !== action.conversation ||
        state.recovering?.conversation !== action.conversation ||
        state.recovering.canStartNewChat !== true ||
        (live.sidekick.savedRecovery?.id ?? "") !== action.decision ||
        state.recovering.reference !== undefined
        ? settled(state)
        : { state, intent: action };
    case "recovery-reference":
      return live.sidekick?.current !== true || state.recovering?.reference !== action.reference
        ? settled(state)
        : { state, intent: action };
    case "noop":
    case "retry-restore":
    case "show-restore-error":
    case "close-error-details":
      return settled(state);
    case "viewport-wheel": {
      const window = admission.windows.get(action.window);
      const next =
        window === undefined || window.capacity < 1
          ? undefined
          : wheelDestination(window, action.direction, action.window);
      if (window === undefined || next === undefined || next === window.from) {
        // A form with no more rows that way moves the chat it stands in.
        return action.window === ASKING_WINDOW
          ? reduceRepl(given, { ...action, window: SIDEKICK_WINDOW }, model, live, admission)
          : settled(given);
      }
      if (action.window === SIDEKICK_TAB_WINDOW && state.sidekickTab !== undefined) {
        return settled(withTabOffset(state, state.sidekickTab, next));
      }
      if (action.window === SOURCE_WINDOW) {
        return reduceRepl(
          state,
          { kind: "scroll-reading", side: "source", delta: next - window.from },
          model,
          live,
          admission,
          presented,
        );
      }
      if (action.window === QUEUE_WINDOW) {
        return settled({ ...state, viewports: Object.freeze({ ...state.viewports, queue: next }) });
      }
      const kind =
        action.window === SIDEKICK_WINDOW
          ? "scroll-sidekick"
          : action.window === SESSIONS_WINDOW
            ? "scroll-sessions"
            : action.window === ENTRIES_WINDOW
              ? "scroll-entries"
              : action.window === READING_WINDOW
                ? "scroll-reading"
                : action.window === BINDINGS_WINDOW
                  ? "scroll-bindings"
                  : action.window === ASKING_WINDOW
                    ? "scroll-sidekick-question"
                    : action.window === DRAWER_WINDOW
                      ? presented?.kind === "configure"
                        ? "scroll-configure"
                        : "scroll"
                      : undefined;
      return kind === undefined
        ? settled(given)
        : reduceRepl(state, { kind, delta: next - window.from }, model, live, admission, presented);
    }
    case "reading-key": {
      const name =
        action.reading === "selected"
          ? READING_WINDOW
          : action.reading === "source"
            ? SOURCE_WINDOW
            : action.reading === "chat"
              ? SIDEKICK_WINDOW
              : action.reading === "asking"
                ? ASKING_WINDOW
                : DRAWER_WINDOW;
      const window = admission.windows.get(name);
      if (window === undefined || action.reading === "empty") {
        return settled(state);
      }
      const delta =
        action.key === "Home"
          ? -window.total
          : action.key === "End"
            ? window.total
            : (action.key === "ArrowUp" || action.key === "PageUp" ? -1 : 1) *
              (action.key === "PageUp" || action.key === "PageDown"
                ? Math.max(1, window.capacity - 1)
                : 1);
      if (action.reading === "source") {
        return reduceRepl(
          state,
          { kind: "scroll-reading", side: "source", delta },
          model,
          live,
          admission,
          presented,
        );
      }
      const kind =
        action.reading === "selected"
          ? "scroll-reading"
          : action.reading === "chat"
            ? "scroll-sidekick"
            : action.reading === "asking"
              ? "scroll-sidekick-question"
              : presented?.kind === "configure"
                ? "scroll-configure"
                : "scroll";
      const read = reduceRepl(state, { kind, delta }, model, live, admission, presented);
      return action.reading === "asking"
        ? settled({ ...read.state, restore: { kind: "page" } })
        : read;
    }
    // Typing is always typing the *next* entry. Which entry is selected, and
    // whether one is running, decide nothing here: an admitted entry is
    // immutable, so there is never an entry these keystrokes could be editing.
    case "type":
    case "erase":
    case "move-caret":
      return editCaret(state, live, action, configuring, asking, answering, presented);
    case "copy-selection":
      return copyCaretSelection(state, action, configuring, presented);
    case "reveal":
      if (action.key === "footer:input" && state.confirmingDiscard) {
        // A press on the draft's text answers its discard question by editing on.
        return settled(keptDraft(state));
      }
      return settled({
        ...(action.key.startsWith("asking:") ? atNewestChat(state, live) : state),
        restore: Object.freeze({ kind: "reveal", key: action.key }),
      });
    case "open-round-draft": {
      const routed = navigate(
        state,
        model,
        { ...state.route, surface: "entries", drawers: [], view: undefined },
        live,
      );
      return {
        ...routed,
        state: Object.freeze({
          ...routed.state,
          draftOpen: true,
          inspection:
            routed.state.inspection?.kind === "event" ? undefined : routed.state.inspection,
          conversationReturn: undefined,
          restore: Object.freeze<NonNullable<ReplState["restore"]>>({
            kind: "reveal",
            key: "footer:input",
          }),
        }),
      };
    }
    case "open-document": {
      const routed = navigate(
        state,
        model,
        { ...state.route, surface: "entries", drawers: [], view: undefined },
        live,
      );
      return {
        ...routed,
        state: Object.freeze({
          ...routed.state,
          draftOpen: false,
          documentLeft: undefined,
          inspection:
            routed.state.inspection?.kind === "event" ? undefined : routed.state.inspection,
          conversationReturn: undefined,
          restore: Object.freeze<NonNullable<ReplState["restore"]>>({
            kind: "reveal",
            key: DOCUMENT_INPUT,
          }),
        }),
      };
    }
    case "format-draft":
      return formatDraft(state);
    case "undo-format":
      return state.formatUndo === undefined
        ? settled(state)
        : settled({
            ...drafting(state, state.formatUndo.draft).state,
            draftCaret: state.formatUndo.caret,
          });
    case "close-round-draft":
      if (state.draft.length > 0) {
        return settled({
          ...state,
          confirmingDiscard: true,
          restore: { kind: "reveal", key: DRAFT_DISCARD_CANCEL },
        });
      }
      // An empty draft needs no confirmation.
      return discardRoundDraft(state);
    case "confirm-discard":
      return state.confirmingDiscard ? discardRoundDraft(state) : settled(state);
    case "cancel-discard":
      return settled(keptDraft(state));
    case "submit": {
      // The one gate, over the part of its facts this reduction can see.
      // Inspection freezes durable state, not the draft, and submitting from a
      // frozen position would have to choose an inheritance boundary that is
      // not the live head — so the gate refuses it here on exactly the terms it
      // refuses a reply's request at the root.
      const drafted = submittable("person", {
        live: state.route.at === undefined,
        revisions: state.revisions,
        takenOver: state.takenOver,
        draft: state.draft,
      });
      if (!drafted.ok) {
        return refuse(state, drafted.error.message);
      }
      // The draft stays until the entry exists. Clearing it here would lose
      // somebody's document to a preflight refusal, which is the one moment they
      // most need it back — and whether this is a moment to submit at all is the
      // session's to answer, because only it knows whether the entry before this
      // one has both settled and joined.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "submit", source: state.draft, revision: state.revisions.draft },
      };
    }
    case "send-message": {
      // Nothing to ask for. An empty box is not a message, and a Send that
      // sent one would start a turn nobody asked a question in.
      if (state.message.length === 0 || live.sidekick?.current === false) {
        return settled(state);
      }
      // Both revisions captured here, in the reduction, because this is the
      // moment the person asked: the text is saved and the box cleared against
      // this edit, and what happens to either of them while the append is in
      // flight belongs to whoever did it.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "send-message",
          text: state.message,
          // This box's own text, so the record that saves it clears this box.
          held: {
            message: state.revisions.message,
            draft: state.revisions.draft,
            from: "composer",
          },
        },
      };
    }
    case "interrupt-message": {
      // An empty box has nothing to clear, so Control-C means what it means
      // everywhere else.
      if (state.message.length === 0) {
        return {
          state: Object.freeze({ ...state, refusal: undefined }),
          intent: { kind: "exit" },
        };
      }
      return settled({ ...messaging(state, "").state, messageCaret: { value: "", offset: 0 } });
    }
    case "remove-sidekick-message":
    case "start-sidekick":
      return { state, intent: action };
    // The root's: the loop's text is the editor's to read.
    case "open-loop":
      return settled(state);
    case "toggle-usage":
      return settled({ ...state, showUsage: !state.showUsage });
    case "open-details":
      return settled({ ...state, details: true });
    // The root's: returning to a document may open it, which no reduction can.
    case "travel":
      return settled(state);
    case "close-details":
      return settled({ ...state, details: undefined });
    case "stop-sidekick": {
      // Unguarded, like `exit`. Stopping something that is not running is
      // nothing, and a control that refused on a screen where the work had
      // just finished would be refusing the person's own timing.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "stop-sidekick" },
      };
    }
    case "stop-entry": {
      // The key is carried through exactly as the frame drew it. Which entry
      // is actually running, whether the history has acknowledged it and
      // whether it may be stopped at all are the session's to answer, and
      // answering any of them here would be this screen deciding from a
      // reading instead of from the session that owns the work.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "stop-entry", entry: action.entry },
      };
    }
    case "exit": {
      // No guard, from any state. Leaving is available while an entry runs, while
      // a question waits, while a request is pending and while a position is being
      // inspected — a person who cannot leave the screen they are on has not been
      // given a way out, they have been given four.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "exit" },
      };
    }
    case "select-surface": {
      // Explicitly asking for a surface is also asking to read it, so an
      // explicit Sidekick reading goes: the alternative is somebody activating
      // Entries and staying where they were.
      const cleared =
        state.inspection?.kind === "event"
          ? { ...state, inspection: undefined, conversationReturn: undefined }
          : state;
      return navigate(
        cleared,
        model,
        { ...state.route, surface: action.surface, drawers: [], view: undefined },
        live,
      );
    }
    case "sidekick-tab-input":
    case "document-control":
    case "copy-document-location":
      return settled(given);
    case "select-sidekick-tab":
    case "select-pane": {
      // Selecting the Sidekick selects it as the reading too, because that is
      // what a person who activated it asked to see — and the saved surface,
      // the selected entry and the frozen position all stay exactly as they
      // are, since reading the Sidekick is what somebody comes back from.
      //
      // Bindings is a pane and not a reading, so selecting it puts the saved
      // surface back in front of whoever was reading the Sidekick rather than
      // leaving them on a reading they just navigated away from.
      const sidekick = action.kind === "select-sidekick-tab" || action.pane !== "bindings";
      const cleared =
        state.inspection?.kind === "event"
          ? { ...state, inspection: undefined, conversationReturn: undefined }
          : state;
      // The live Round can be visible before a location names its scope.
      // Its already selected timeline number deliberately does nothing.
      const latest = model.entries.at(-1);
      const moved = navigate(
        cleared,
        model,
        {
          ...state.route,
          ...(!sidekick && state.route.scopes.length === 0 && state.route.at === undefined && latest
            ? { scopes: [latest.key] }
            : {}),
          right: sidekick ? "sidekick" : "bindings",
          view: sidekick ? "sidekick" : undefined,
        },
        live,
      );
      // Somebody who activated the Sidekick is about to type into it. The
      // claim is made only for that activation, and only when the navigation
      // actually happened: a refused route leaves focus where it was.
      if (
        !sidekick ||
        moved.state.refusal !== undefined ||
        moved.state.route.right !== "sidekick"
      ) {
        return moved;
      }
      if (action.kind === "select-sidekick-tab") {
        return settled({
          ...moved.state,
          sidekickTab: action.tab,
          lastSidekickTab: action.tab,
          restore: { kind: "reveal", key: tabHeader(action.tab) },
        });
      }
      // A marked failure is what this activation shows, with focus on its
      // first button where it has one. The frame that measures the chat places it.
      // Only one the control could be marking: a question's mark, or a turn
      // still working, leaves the activation what it always was.
      const failure = markableFailure(state, live);
      const notice = moved.state.sidekickNotice;
      if (
        failure !== undefined &&
        notice !== undefined &&
        live.sidekick?.reading === failure.conversation
      ) {
        const first = failureFocus(state, live, failure);
        return settled({
          ...moved.state,
          revealing: undefined,
          sidekickNotice: Object.freeze({ ...notice, reveal: true as const }),
          sidekickTab: undefined,
          restore: first === undefined ? { kind: "message" } : { kind: "reveal", key: first },
        });
      }
      return settled({ ...moved.state, sidekickTab: undefined, restore: { kind: "message" } });
    }
    case "read-round":
      return navigate(
        {
          ...state,
          pinnedDocument: undefined,
          inspection: undefined,
          conversationReturn: undefined,
          conversationOrigin:
            action.origin === undefined
              ? state.conversationOrigin
              : {
                  route: state.route,
                  key: action.origin,
                  from: admission.windows.get(SESSIONS_WINDOW)?.from ?? state.viewports.sessions,
                },
          restore: {
            kind: "reveal",
            key: action.origin === undefined ? `round-tab:${action.tab}` : "work:back",
          },
        },
        model,
        {
          ...state.route,
          surface: "entries",
          scopes: [action.entry],
          receipt: undefined,
          tab: action.tab,
          step: undefined,
          view: undefined,
          drawers: [],
        },
        live,
      );
    case "select-bindings-view":
      return settled(Object.freeze({ ...state, bindingsView: action.view }));
    case "select-scope": {
      const chosen = navigate(
        {
          ...state,
          receiptReturn:
            action.fromReceipt && state.route.receipt && action.scopes[0]
              ? {
                  receipt: state.route.receipt,
                  tab: state.route.tab ?? "output",
                  entry: action.scopes[0],
                }
              : undefined,
        },
        model,
        {
          ...state.route,
          surface: "entries",
          view:
            action.revealEntries || state.inspection !== undefined ? undefined : state.route.view,
          tab:
            action.scopes.length === 1 &&
            model.entries.some(
              (entry) => entry.key === action.scopes[0] && entry.terminal !== undefined,
            )
              ? "output"
              : undefined,
          receipt: undefined,
          scopes: Object.freeze([...action.scopes]),
          step: undefined,
          // A drawer named a thing inside the scope that was open. Selecting a
          // different scope cannot keep it.
          drawers: Object.freeze([]),
        },
        live,
      );
      const entry = model.entries.at(-1);
      let pinned = action.occurrence;
      if (
        pinned === undefined &&
        entry &&
        entry.key === action.scopes[0] &&
        entry.key === live.lifecycle.entry &&
        entry.terminal === undefined
      ) {
        const selection = resolveLocation(
          model,
          chosen.state.route,
          availabilityOf(chosen.state, live),
        );
        if (selection.ok && selection.value.scope) {
          pinned = scopeOccurrence(selection.value.scope, live.lifecycle);
        }
      }
      const previous = state.pinnedDocument;
      const index = previous?.crumbs.findIndex((crumb) => crumb.key === pinned) ?? -1;
      const crumb = previous?.crumbs[index];
      const pinnedDocument =
        previous && crumb && entry?.key === previous.crumbs[0]?.key
          ? {
              ...previous,
              crumbs: previous.crumbs.slice(0, index + 1),
              source: crumb.source,
              inspection: crumb.inspection,
              leaf: undefined,
            }
          : entry !== undefined && pinned !== undefined
            ? roundDocument(entry, live.lifecycle, pinned, undefined, roundSources())
            : undefined;
      return chosen.state.refusal === undefined
        ? {
            ...chosen,
            state: Object.freeze({
              ...chosen.state,
              restore:
                action.occurrence !== undefined
                  ? {
                      kind: "reveal" as const,
                      key: "work:crumbs",
                    }
                  : chosen.state.restore,
              pinnedDocument,
              inspection: undefined,
              conversationReturn: undefined,
              ...showingRound(live.document),
            }),
          }
        : chosen;
    }
    case "history-page":
      return settled({
        ...state,
        historyPage: action.anchor,
        restore: { kind: "reveal", key: action.focus },
      });
    case "history-round": {
      const chosen = reduceRepl(
        state,
        { kind: "select-scope", scopes: [action.entry], revealEntries: true },
        model,
        live,
      );
      if (chosen.state.refusal !== undefined) {
        return chosen;
      }
      // Source, whatever the Round's outcome: History browses what each Round
      // asked for, and Output stays one tab away.
      const sourced = navigate(chosen.state, model, { ...chosen.state.route, tab: "source" }, live);
      if (sourced.state.refusal !== undefined) {
        return sourced;
      }
      return settled({
        ...sourced.state,
        // The page stays the one holding this Round, whatever is admitted later.
        historyPage: action.order,
        // Focus stays on the number, so the arrows walk on from it.
        restore: { kind: "reveal", key: roundNumberKey(action.order) },
        roundReveal: { entry: action.entry },
      });
    }
    case "open-drawer": {
      if (action.drawer.kind === "live-elicit") {
        if (state.route.at !== undefined) {
          return refuse(
            state,
            "a historical view cannot answer the question this process is asking. " +
              "Activate Live to return to the head.",
          );
        }
        if (live.question === undefined) {
          return refuse(state, "nothing is being asked right now.");
        }
      }
      // A drawer belongs to one surface, so activating a control that opens one
      // goes to that surface as part of the same explicit act. The alternative is
      // refusing somebody on the surface they are standing on for asking to see
      // something that exists — which is what a waiting question on Sessions used
      // to be. A surface this crosses starts a fresh stack: a drawer was opened
      // over a surface, and carrying it to another one would stack it over a
      // screen it was never in front of.
      const owning = surfaceForDrawer(action.drawer);
      const crossing = owning !== state.route.surface;
      const beside = live.sidekick?.question !== undefined;
      const first = live.question?.form.fields[0];
      return navigate(
        action.drawer.kind !== "live-elicit"
          ? state
          : !beside
            ? { ...state, beside }
            : {
                ...state,
                beside,
                // Beside another form it is not modal, so it has to ask for the keys.
                restore: Object.freeze({
                  kind: "reveal",
                  key: first === undefined ? FORM_SUBMIT : controlKey(first, state.form.values),
                }),
              },
        model,
        {
          ...state.route,
          surface: owning,
          // The question belongs to the entry still running, and that is the entry
          // whose transcript it has to be read against.
          scopes:
            action.drawer.kind === "live-elicit"
              ? askingEntry(model, state.route.scopes)
              : state.route.scopes,
          drawers: Object.freeze(
            crossing ? [action.drawer] : [...state.route.drawers, action.drawer],
          ),
        },
        live,
      );
    }
    case "return-conversation":
      return settled(returnToConversation(state));
    case "inspect-round-event": {
      const turn = model.turns.find((candidate) => candidate.marker === action.marker);
      if (turn === undefined) {
        return refuse(state, "The recorded event is unavailable.");
      }
      const route = {
        ...state.route,
        surface: "entries" as const,
        scopes: [turn.entry],
        view: undefined,
        tab: "output" as const,
        step: undefined,
        drawers: [],
      };
      const opened = navigate(state, model, route, live);
      if (opened.state.refusal !== undefined) {
        return opened;
      }
      return settled({
        ...opened.state,
        ...showingRound(live.document),
        pinnedDocument: undefined,
        inspection: { kind: action.role, key: turn.marker },
        conversationOrigin: {
          route: state.route,
          key: action.origin,
          from: admission.windows.get(SESSIONS_WINDOW)?.from ?? state.viewports.sessions,
        },
        restore: { kind: "reveal", key: "drawer:inspection:back" },
      });
    }
    case "inspect-sidekick": {
      if (action.target === "feedback") {
        const tab = action.tab ?? "output";
        // A row opened from the chat is where Escape returns, with the reading
        // the receipt replaced. Another row opened while a receipt is showing
        // replaces only the row: the reading to go back to is still the first.
        const prior = state.route.receipt === undefined ? undefined : state.conversationOrigin;
        return navigate(
          {
            ...state,
            ...showingRound(live.document),
            inspection: undefined,
            packetOpen: undefined,
            linkedEntry: action.entry,
            receiptReturn: undefined,
            conversationOrigin:
              action.origin === undefined
                ? undefined
                : {
                    route: prior?.route ?? state.route,
                    key: action.origin,
                    from:
                      prior?.from ??
                      admission.windows.get(SESSIONS_WINDOW)?.from ??
                      state.viewports.sessions,
                  },
            restore: { kind: "reveal", key: `round-tab:${tab}` },
          },
          model,
          {
            ...state.route,
            surface: "entries",
            receipt: action.key,
            scopes: [],
            drawers: [],
            view: undefined,
            step: undefined,
            tab,
          },
          live,
        );
      }
      const prior = state.inspection;
      const closing = prior?.kind === action.target && prior.key === action.key;
      return settled({
        ...leavingRoundQuestion(state),
        inspection: closing ? undefined : { kind: action.target, key: action.key },
        restore: undefined,
      });
    }
    case "inspect-saved-turn": {
      const inspection = state.inspection;
      return inspection?.kind === "exchange"
        ? settled({
            ...state,
            inspection: { ...inspection, turn: action.turn ?? undefined, offset: 0 },
          })
        : settled(state);
    }
    case "read-receipt":
      return navigate(
        { ...state, restore: { kind: "reveal", key: `round-tab:${action.tab}` } },
        model,
        { ...state.route, tab: action.tab },
        live,
      );
    case "next-receipt-link":
      return settled({ ...state, linkedEntry: action.entry });
    case "receipt-packet":
      return settled({
        ...state,
        packetOpen: state.packetOpen === state.route.receipt ? undefined : state.route.receipt,
      });
    case "receipt-back": {
      const back = state.receiptReturn;
      return back === undefined
        ? settled(state)
        : navigate(
            {
              ...state,
              receiptReturn: undefined,
              restore: { kind: "reveal", key: `work:receipt:${back.entry}` },
            },
            model,
            {
              ...state.route,
              scopes: [],
              drawers: [],
              step: undefined,
              view: undefined,
              surface: "entries",
              receipt: back.receipt,
              tab: back.tab,
            },
            live,
          );
    }
    case "close-drawer": {
      const origin = state.conversationOrigin;
      if (
        origin !== undefined &&
        state.route.drawers.length === 0 &&
        (state.inspection?.kind === "prompt" || state.inspection?.kind === "reply")
      ) {
        return settled(returnToConversation(state));
      }
      if (state.route.drawers.length === 0) {
        // Escape over Configure closes Configure, by the one transition its own
        // Close control produces. Two ways out of a modal that disagreed about
        // what closing means would be two different closes, and the one a
        // person reaches by habit was the one that did nothing.
        if (configuring) {
          return closedConfigure(state);
        }
        if (state.conversationReturn !== undefined && state.inspection?.kind === "event") {
          return reduceRepl(
            state,
            { kind: "return-from-conversation" },
            model,
            live,
            admission,
            presented,
          );
        }
        return state.inspection === undefined
          ? state.conversationReturn !== undefined
            ? reduceRepl(
                state,
                { kind: "return-from-conversation" },
                model,
                live,
                admission,
                presented,
              )
            : refuse(state, "no drawer is open.")
          : settled({ ...state, inspection: undefined });
      }
      const closing = state.route.drawers[state.route.drawers.length - 1];
      if (closing?.kind === "live-permission") {
        return settled(permissionHidden(state));
      }
      const remaining = Object.freeze(state.route.drawers.slice(0, -1));
      const closed = navigate(state, model, { ...state.route, drawers: remaining }, live);
      return closing.kind === "live-elicit"
        ? {
            ...closed,
            // Still being asked, so focus returns to the control that opens this
            // drawer again, or to the draft the question stood in place of.
            state: Object.freeze({
              ...closed.state,
              form: hiddenForm(live.question?.form, state.form),
              restore: Object.freeze({ kind: "asked" }),
            }),
          }
        : closed;
    }
    case "select-session": {
      const filterKey = action.session;
      const savedScroll = state.viewports.transcript?.[filterKey];
      const turns = chronology(model, live);
      const routed = navigate(
        chosen(
          {
            ...state,
            conversationTab: "transcript",
            conversationReturn: undefined,
            inspection: state.inspection?.kind === "event" ? undefined : state.inspection,
            restore: undefined,
            conversationSelected: Object.freeze({
              ...state.conversationSelected,
              ...(action.fromKey === undefined ? {} : { sessions: action.fromKey }),
            }),
            conversationFocus: Object.freeze({
              ...state.conversationFocus,
              ...(action.fromKey === undefined ? {} : { sessions: action.fromKey }),
            }),
            viewports: Object.freeze({
              ...state.viewports,
              sessions: 0,
              transcript: Object.freeze({
                ...state.viewports.transcript,
                [filterKey]: savedScroll ?? 0,
              }),
              transcriptFollowing: Object.freeze({
                ...state.viewports.transcriptFollowing,
                [filterKey]: state.viewports.transcriptFollowing?.[filterKey] ?? true,
              }),
              transcriptSeenTurns: Object.freeze({
                ...state.viewports.transcriptSeenTurns,
                [filterKey]: transcriptRevisionOf(turns, action.session),
              }),
            }),
          },
          action.session,
        ),
        model,
        { ...state.route, session: action.session },
        live,
      );
      return routed;
    }
    case "all-sessions": {
      const savedScroll = state.viewports.transcript?.["*"];
      const turns = chronology(model, live);
      return navigate(
        chosen(
          {
            ...state,
            conversationTab: "transcript",
            conversationReturn: undefined,
            inspection: state.inspection?.kind === "event" ? undefined : state.inspection,
            restore: Object.freeze({ kind: "focus" as const, key: "conversation:tab:transcript" }),
            viewports: Object.freeze({
              ...state.viewports,
              sessions: 0,
              transcript: Object.freeze({
                ...state.viewports.transcript,
                "*": savedScroll ?? 0,
              }),
              transcriptSeenTurns: Object.freeze({
                ...state.viewports.transcriptSeenTurns,
                "*": transcriptRevisionOf(turns, undefined),
              }),
            }),
          },
          undefined,
        ),
        model,
        { ...state.route, session: undefined },
        live,
      );
    }
    case "fold-sessions": {
      // Its button leaves with the column, so focus goes to the one that brings
      // the same tab back.
      const tab = conversationTabOf(state);
      return settled({
        ...state,
        sessionsFolded: true,
        filtering: false,
        refusal: undefined,
        restore: Object.freeze({ kind: "focus" as const, key: `conversation:tab:${tab}` }),
      });
    }
    case "open-sessions":
      return reduceRepl(
        { ...state, sessionsFolded: undefined },
        { kind: "select-conversation-tab", tab: action.tab },
        model,
        live,
        admission,
        presented,
      );
    case "conversation-tab":
    case "select-conversation-tab": {
      const filterKey = transcriptFilterKeyOf(state.route);
      const remembered =
        action.tab === "sessions"
          ? state.conversationFocus?.sessions
          : state.conversationFocus?.transcript?.[filterKey];
      const tabKey =
        action.tab === "sessions" ? "conversation:tab:sessions" : "conversation:tab:transcript";
      const next = Object.freeze({
        ...state,
        conversationTab: action.tab,
        conversationReturn: undefined,
        filtering: false,
        refusal: undefined,
        restore: Object.freeze({ kind: "focus" as const, key: remembered ?? tabKey }),
      });
      return settled(next);
    }
    case "open-round-output": {
      const tab = conversationTabOf(state);
      const filter = state.route.session;
      const filterKey = transcriptFilterKeyOf(state.route);
      const scroll =
        admission.windows.get(SESSIONS_WINDOW)?.from ??
        (tab === "sessions" ? (state.viewports.sessionsTab ?? 0) : transcriptOffsetOf(state));
      const following = tab === "transcript" ? transcriptFollowingOf(state) : false;
      const origin: ReplConversationReturn | undefined =
        action.fromKey === undefined
          ? state.conversationReturn
          : Object.freeze({
              tab,
              filter,
              focus: action.fromKey,
              scroll,
              following,
              surface: state.route.surface,
            });
      const nextFocus =
        action.fromKey === undefined
          ? state.conversationFocus
          : tab === "sessions"
            ? Object.freeze({ ...state.conversationFocus, sessions: action.fromKey })
            : Object.freeze({
                ...state.conversationFocus,
                transcript: Object.freeze({
                  ...state.conversationFocus?.transcript,
                  [filterKey]: action.fromKey,
                }),
              });
      const routed = navigate(
        {
          ...state,
          inspection: undefined,
          ...showingRound(live.document),
          confirmingDiscard: false,
          conversationReturn: origin,
          conversationSelected: Object.freeze({
            ...state.conversationSelected,
            ...(action.fromKey === undefined ? {} : { [tab]: action.fromKey }),
          }),
          conversationFocus: nextFocus,
        },
        model,
        {
          ...state.route,
          surface: "entries",
          scopes: Object.freeze([action.entry]),
          // The position and its inspect flag carry over: a frozen reading opens
          // the Round inside its own prefix.
          view: undefined,
          tab: "output",
          step: undefined,
          drawers: Object.freeze([]),
        },
        live,
      );
      return routed;
    }
    case "inspect-transcript-event": {
      const tab = conversationTabOf(state);
      const filter = state.route.session;
      const filterKey = transcriptFilterKeyOf(state.route);
      const scroll =
        admission.windows.get(SESSIONS_WINDOW)?.from ??
        (tab === "sessions" ? (state.viewports.sessionsTab ?? 0) : transcriptOffsetOf(state));
      const following = tab === "transcript" ? transcriptFollowingOf(state) : false;
      const origin: ReplConversationReturn = Object.freeze({
        tab,
        filter,
        focus: action.fromKey,
        scroll,
        following,
        surface: state.route.surface,
      });
      const nextFocus =
        tab === "sessions"
          ? Object.freeze({ ...state.conversationFocus, sessions: action.fromKey })
          : Object.freeze({
              ...state.conversationFocus,
              transcript: Object.freeze({
                ...state.conversationFocus?.transcript,
                [filterKey]: action.fromKey,
              }),
            });
      const routed = navigate(
        {
          ...state,
          ...showingRound(live.document),
          confirmingDiscard: false,
          conversationSelected: Object.freeze({
            ...state.conversationSelected,
            [tab]: action.fromKey,
          }),
          conversationFocus: nextFocus,
          restore: Object.freeze({ kind: "reveal" as const, key: "drawer:inspection:back" }),
        },
        model,
        {
          ...state.route,
          surface: "entries",
          scopes: Object.freeze([action.entry]),
          // The position and its inspect flag carry over: a frozen reading opens
          // the Round inside its own prefix.
          view: undefined,
          tab: "output",
          step: undefined,
          drawers: Object.freeze([]),
        },
        live,
      );
      if (routed.state.refusal !== undefined) {
        return routed;
      }
      return {
        ...routed,
        state: Object.freeze({
          ...routed.state,
          conversationReturn: origin,
          inspection: Object.freeze({
            kind: "event" as const,
            key: action.turnKey,
            entry: action.entry,
            ...(action.marker === undefined ? {} : { marker: action.marker }),
          }),
        }),
      };
    }
    case "return-from-conversation": {
      const origin = state.conversationReturn;
      if (origin === undefined) {
        return settled({
          ...state,
          inspection: state.inspection?.kind === "event" ? undefined : state.inspection,
        });
      }
      const filterKey = origin.filter ?? "*";
      const nextViewports =
        origin.tab === "sessions"
          ? Object.freeze({ ...state.viewports, sessionsTab: origin.scroll })
          : Object.freeze({
              ...state.viewports,
              transcript: Object.freeze({
                ...state.viewports.transcript,
                [filterKey]: origin.scroll,
              }),
              transcriptFollowing: Object.freeze({
                ...state.viewports.transcriptFollowing,
                [filterKey]: origin.following,
              }),
            });
      return navigate(
        {
          ...state,
          conversationTab: origin.tab,
          // The row this returns focus to is in that column.
          sessionsFolded: undefined,
          conversationReturn: undefined,
          inspection: undefined,
          viewports: nextViewports,
          restore: Object.freeze({ kind: "focus" as const, key: origin.focus, pinned: true }),
        },
        model,
        {
          ...state.route,
          surface: origin.surface,
          session: origin.filter,
          view: undefined,
        },
        live,
      );
    }
    case "jump-transcript-latest": {
      const filterKey = transcriptFilterKeyOf(state.route);
      const window = admission.windows.get(SESSIONS_WINDOW);
      const bottom = window === undefined ? 0 : Math.max(0, window.total - window.capacity);
      const turns = chronology(model, live).filter(
        (turn) => state.route.session === undefined || turn.sessionKey === state.route.session,
      );
      const lastTurn = turns.at(-1);
      const nextSeen = { ...state.viewports.transcriptSeenTurns };
      delete nextSeen[filterKey];
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          transcript: Object.freeze({ ...state.viewports.transcript, [filterKey]: bottom }),
          transcriptFollowing: Object.freeze({
            ...state.viewports.transcriptFollowing,
            [filterKey]: true,
          }),
          transcriptSeenTurns: Object.freeze(nextSeen),
        }),
        restore:
          lastTurn === undefined
            ? undefined
            : Object.freeze({ kind: "reveal" as const, key: `sessions:turn:${lastTurn.key}` }),
        refusal: undefined,
      });
    }
    case "read-sidekick-turn": {
      // The reading moves and nothing else does: the surface, the selected
      // entry, its scopes, the history position, the filter and both drafts
      // stay exactly as they stand. Selecting a reading starts no provider,
      // writes no record and stops no work.
      const chosen = navigate(
        state,
        model,
        {
          ...state.route,
          view: "sidekick",
          right: "sidekick",
          sidekick: action.conversation,
        },
        live,
      );
      if (chosen.state.refusal !== undefined) {
        return chosen;
      }
      // And the turn asked for, retained until a frame measuring that chat can
      // place it. The frame answering this action is the one being left: a
      // Sessions reading at a size with no room for the chat beside it, and a
      // pane showing Bindings, measured no chat window — so the offset is not
      // a number this frame knows, and the destination's own measurement is
      // what puts the turn on screen.
      //
      // The window itself is left exactly where it was. Nothing guesses a
      // position here; the request is what is kept.
      return settled({
        ...chosen.state,
        revealing:
          action.turn === undefined
            ? undefined
            : Object.freeze({ conversation: action.conversation, turn: action.turn }),
      });
    }
    case "read-current-chat": {
      // Only the selector. The pane stays selected, because this is where
      // somebody came back *to* rather than away from, and the current chat's
      // own window opens where this process left it — which is why the turn
      // that was being revealed in the chat being left goes with it.
      const back = navigate(state, model, { ...state.route, sidekick: undefined }, live);
      return { ...back, state: Object.freeze({ ...back.state, revealing: undefined }) };
    }
    case "jump-to-latest":
    case "scroll-sidekick": {
      const window = admission.windows.get(SIDEKICK_WINDOW);
      // Which chat is being scrolled: the one this frame is reading, which is
      // the only one its measured window describes. A frame with no Sidekick
      // has no window either, so the two are absent together.
      const chat = live.sidekick?.reading;
      if (window === undefined || chat === undefined) {
        return settled({ ...state, refusal: undefined });
      }
      // From the clamp the frame is showing, which is where a pending reveal
      // already put it — and the reveal is spent by this press, because the
      // window is now being moved by the person reading it.
      const end = endOf(window);
      const moved = action.kind === "jump-to-latest" ? end : scrolled(window, action.delta);
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          sidekick: Object.freeze({ ...state.viewports.sidekick, [chat]: moved }),
          // Reaching the end is what resumes following, and leaving it is what
          // stops it: the press says where somebody wants to be reading, and a
          // reader standing at the newest row is asking for the newest row.
          // For this chat alone — the one being read.
          sidekickFollowing: Object.freeze({
            ...state.viewports.sidekickFollowing,
            [chat]: moved >= end,
          }),
        }),
        revealing: undefined,
        refusal: undefined,
      });
    }
    case "scroll-sessions": {
      // From the clamp the frame is **showing**, over the window it measured for
      // the size and reading this action is being answered at. A delta added to
      // a stored number instead would spend a press normalizing state nobody can
      // see — a resize or a filter changes what the window holds, and the region
      // is already drawing the clamped position.
      const window = admission.windows.get(SESSIONS_WINDOW);
      if (window === undefined) {
        // Nothing measured a window here, so there is nothing to move. A reading
        // that fits its region is not scrolled; it is shown.
        return settled({ ...state, refusal: undefined });
      }
      return settled({
        ...sessionsScrolledTo(state, model, live, window, scrolled(window, action.delta)),
        refusal: undefined,
      });
    }
    case "scroll-entries": {
      const window = admission.windows.get(ENTRIES_WINDOW);
      if (window === undefined) {
        return settled({ ...state, refusal: undefined });
      }
      return settled({
        ...state,
        viewports: Object.freeze({ ...state.viewports, entries: scrolled(window, action.delta) }),
        refusal: undefined,
      });
    }
    case "scroll-reading": {
      // The same rule again, over the window the frame measured for the reading
      // that is showing. Which reading that is decides the offset this moves,
      // so selecting an earlier entry and scrolling it leaves the live entry's
      // own position where the reader left it.
      const window = admission.windows.get(
        action.side === "source" ? SOURCE_WINDOW : READING_WINDOW,
      );
      if (window === undefined) {
        return settled({ ...state, refusal: undefined });
      }
      const key = entryReadingKeyOf(
        admission.windows.has(SOURCE_WINDOW) ? onSide(state, action.side ?? "output") : state,
        model,
      );
      const from = scrolled(window, action.delta);
      const round = window.round;
      const row = round?.rows[from];
      const output = admission.windows.has(SOURCE_WINDOW) && action.side !== "source";
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          ...(output
            ? {
                outputFollowing: Object.freeze({
                  ...state.viewports.outputFollowing,
                  [key]: from >= window.total - window.capacity,
                }),
              }
            : {}),
          readings: Object.freeze({
            ...state.viewports.readings,
            [key]: from,
          }),
          ...(round !== undefined && row !== undefined && from !== window.from
            ? output
              ? {
                  outputAnchors: Object.freeze({
                    ...state.viewports.outputAnchors,
                    [key]: {
                      ...outputAnchorAt(round.rows, from),
                      ...(state.viewports.outputAnchors?.[key]?.step === undefined
                        ? {}
                        : { step: state.viewports.outputAnchors[key].step }),
                    },
                  }),
                }
              : { roundAnchor: { reading: key, row: row.key, top: round.top } }
            : {}),
        }),
        refusal: undefined,
      });
    }
    case "scroll-bindings": {
      // The same rule over the Bindings pane's measured window, held for the
      // scope and view it is showing.
      const window = admission.windows.get(BINDINGS_WINDOW);
      if (window === undefined) {
        return settled({ ...state, refusal: undefined });
      }
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          readings: Object.freeze({
            ...state.viewports.readings,
            [bindingsReadingKeyOf(state)]: scrolled(window, action.delta),
          }),
        }),
        refusal: undefined,
      });
    }
    case "select-permission": {
      // The key is taken first, because a `+permission` candidate resolves only
      // while the request it names is pending — so the state that navigates has
      // to be the one already holding it. A refusal keeps neither.
      // Another modal keeps its input underneath: its route is held aside and
      // given back when this request is over. The Sessions surface holds only
      // this drawer, so the interrupted stack cannot stay mounted beside it.
      const interrupting =
        state.permissionReturn === undefined &&
        (state.route.drawers.some((drawer) => drawer.kind !== "live-permission") ||
          state.configuring.open ||
          state.inspection !== undefined);
      const holding = Object.freeze({
        ...state,
        ...(interrupting
          ? {
              permissionReturn: Object.freeze({ route: state.route }),
            }
          : action.draft === true && state.permissionReturn === undefined
            ? { permissionReturn: Object.freeze({ route: state.route, draft: true as const }) }
            : {}),
        permission: action.request,
        // On the request's reading rather than on a choice: a key already in
        // flight decides nothing, and a person moves to a choice before Enter
        // can select it.
        restore: Object.freeze({ kind: "reveal", key: PERMISSION_ANCHOR }),
        viewports: Object.freeze({ ...state.viewports, permission: 0 }),
      });
      // Declared, so the drawer this adds is the one the grammar defines rather
      // than a string this case happens to spell the same way.
      const opening: ReplDrawerRef = { kind: "live-permission" };
      const opened = navigate(
        holding,
        model,
        {
          ...state.route,
          // The surface this drawer belongs to, taken by the act of selecting
          // the request. The grammar answers a permission on Sessions, and the
          // ordinary composition only offers this control there — but the
          // staged composition draws that same list as its Transcript column,
          // so an activation from it would otherwise be refused for standing
          // where the screen put it. Selecting a request is a statement about
          // going to the request, so the location says so.
          surface: "sessions",
          drawers: Object.freeze(
            interrupting || holding.permissionReturn !== undefined
              ? [opening]
              : [
                  ...state.route.drawers.filter((drawer) => drawer.kind !== "live-permission"),
                  opening,
                ],
          ),
        },
        live,
      );
      return opened.state.refusal === undefined ? opened : refuse(state, opened.state.refusal);
    }
    case "choose-permission": {
      const pending = offered(state, live, action.request);
      if (pending === undefined) {
        return refuse(state, "that permission request is not the one being answered.");
      }
      if (!pending.choices.some((choice) => choice.optionId === action.option)) {
        // Re-checked against the reading as it stands: a choice drawn one frame
        // ago is not a choice the provider is still offering.
        return refuse(state, "that choice is not one this request offered.");
      }
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "settle-permission",
          request: action.request,
          option: action.option,
          turn: pending.turn,
        },
      };
    }
    case "delegate-permission": {
      const target = delegationTarget(model, live, action.request, action.entry, action.message);
      if (typeof target === "string") {
        return refuse(state, target);
      }
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "delegate-permission",
          request: action.request,
          entry: action.entry,
          prompt: target.prompt,
        },
      };
    }
    case "deny-permission": {
      const pending = offered(state, live, action.request);
      if (pending === undefined || hasPermissionRejection(pending)) {
        return refuse(state, "that denial is not available for this request.");
      }
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "settle-permission",
          request: pending.key,
          option: undefined,
          turn: pending.turn,
        },
      };
    }
    case "dismiss-permission": {
      const pending = offered(state, live, action.request);
      if (pending === undefined) {
        return refuse(state, "that permission request is not the one being answered.");
      }
      return settled(permissionHidden(state));
    }
    case "select-marker": {
      // Adopted rather than resolved here: a position is a *different reading* of
      // the file, and this model is the one the view being left was built from.
      // The root reprojects at the named position and verifies there, which is
      // the only place the answer exists.
      const { document: _doc, documentLine: _line, ...withoutDocument } = state.route;
      return settled({
        ...state,
        inspection: state.inspection?.kind === "event" ? undefined : state.inspection,
        conversationReturn: undefined,
        route: Object.freeze({
          ...withoutDocument,
          step: undefined,
          at: action.marker,
          inspect: true,
        }),
        historyPage: action.marker === state.route.at ? state.historyPage : undefined,
        refusal: undefined,
      });
    }
    case "go-live": {
      // Live reads the head's newest Round the way a Round chosen in
      // History reads its own, and keeps focus. A reading already inside that
      // Round keeps its scopes, tab and step; any other is replaced by it.
      const kept =
        state.pinnedDocument === undefined ? state.route.scopes : state.route.scopes.slice(0, 1);
      const round = action.round;
      const opening = round !== undefined && kept[0] !== round.entry;
      return settled({
        ...state,
        roundReveal: { latest: true },
        ...(round === undefined
          ? {}
          : {
              restore: { kind: "focus" as const, key: roundNumberKey(round.order) },
              ...(live.document === undefined ? {} : showingRound(live.document)),
            }),
        historyPage: undefined,
        pinnedDocument: undefined,
        inspection: state.inspection?.kind === "event" ? undefined : state.inspection,
        conversationReturn: undefined,
        viewports: { ...state.viewports, roundAnchor: undefined },
        route: Object.freeze({
          ...state.route,
          at: undefined,
          inspect: false,
          scopes: opening ? Object.freeze([round.entry]) : kept,
          ...(round === undefined ? {} : { surface: "entries" as const, view: undefined }),
          ...(opening
            ? {
                tab: round.settled ? ("output" as const) : undefined,
                step: undefined,
                receipt: undefined,
              }
            : {}),
          // A recorded drawer may name something the head no longer selects.
          drawers: Object.freeze([]),
        }),
        refusal: undefined,
      });
    }
    case "pause": {
      // A submission being prepared is as pausable as one already expanding:
      // what Pause asks for is that the entry stop before it expands anything,
      // and the whole window this covers is the one where that entry does not
      // exist yet. Asking twice asks for the same thing, so a request already
      // standing is not refused — it is the same request.
      if (!live.pausable && live.preparing === undefined) {
        return refuse(state, "this process holds no live expansion to pause.");
      }
      return { state: Object.freeze({ ...state, refusal: undefined }), intent: { kind: "pause" } };
    }
    case "continue": {
      if (!live.pausable) {
        return refuse(state, "this process holds no live expansion to continue.");
      }
      if (live.expansion !== "paused") {
        // Nothing is held yet, so there is nothing to release. Resuming here
        // would withdraw a pause that has not finished taking effect.
        return refuse(state, "expansion is not paused, so nothing is held to continue.");
      }
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "continue" },
      };
    }
    case "answer": {
      if (state.route.at !== undefined) {
        return refuse(
          state,
          "a historical view cannot answer the question this process is asking.",
        );
      }
      if (live.question === undefined) {
        return refuse(state, "nothing is being asked right now.");
      }
      // The whole object, however it was assembled. Whether it is an answer is
      // the schema's to say, and the root asks it — a reducer that guessed here
      // would be a second validator disagreeing with the first.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: { kind: "answer", values: state.form.values },
      };
    }
    case "select-field": {
      if (!answering || live.question === undefined) {
        return refuse(state, "nothing is being asked right now.");
      }
      if (!live.question.form.fields.some((one) => one.name === action.field)) {
        return refuse(state, "this question has no such field.");
      }
      return settled({
        ...state,
        form: Object.freeze({ ...state.form, field: action.field }),
        refusal: undefined,
      });
    }
    case "choose": {
      if (!answering || live.question === undefined) {
        return refuse(state, "nothing is being asked right now.");
      }
      const chosen = chosenForm(live.question.form, state.form, action);
      if (!chosen.ok) {
        return refuse(state, chosen.error.message);
      }
      // A click on an option takes the keys from the form beside it.
      const next =
        action.next ?? (sharesKeys(state) ? formOptionKey(action.field, action.option) : undefined);
      return settled({
        ...state,
        form: chosen.value,
        ...(next === undefined ? {} : { restore: Object.freeze({ kind: "reveal", key: next }) }),
        refusal: undefined,
      });
    }
    case "open-sidekick-question": {
      const pending = live.sidekick?.question;
      if (pending === undefined || pending.key !== action.question) {
        // The question this control was drawn for is not the one pending now.
        // Opening "whatever is pending" would put somebody in front of a
        // question they never asked to see.
        return refuse(state, "that Sidekick question is no longer waiting.", "sidekick");
      }
      const form = state.asking?.key === pending.key ? state.asking.form : EMPTY_FORM;
      const first = pending.form.fields[0];
      return settled({
        ...atNewestChat(state, live),
        asking: Object.freeze({ key: pending.key, open: true, form }),
        restore: Object.freeze({
          kind: "reveal",
          key: first === undefined ? ASKING_SUBMIT : controlKey(first, form.values, "asking"),
        }),
        refusal: undefined,
      });
    }
    case "close-sidekick-question": {
      if (state.asking === undefined || !state.asking.open) {
        return refuse(state, "the Sidekick's question form is not open.", "sidekick");
      }
      return settled({
        ...state,
        asking: Object.freeze({
          ...state.asking,
          open: false,
          form: hiddenForm(live.sidekick?.question?.form, state.asking.form),
        }),
        restore: Object.freeze({ kind: "sidekick-answer" }),
        refusal: undefined,
      });
    }
    case "select-sidekick-field": {
      if (asking === undefined || asking.key !== action.question) {
        return refuse(state, "that Sidekick question is not open.", "sidekick");
      }
      if (!asking.question.form.fields.some((one) => one.name === action.field)) {
        return refuse(state, "this question has no such field.", "sidekick");
      }
      return settled({
        ...state,
        asking: Object.freeze({
          ...asking.held,
          form: Object.freeze({ ...asking.held.form, field: action.field }),
        }),
        refusal: undefined,
      });
    }
    case "choose-sidekick": {
      if (asking === undefined || asking.key !== action.question) {
        return refuse(state, "that Sidekick question is not open.", "sidekick");
      }
      const chosen = chosenForm(asking.question.form, asking.held.form, action);
      if (!chosen.ok) {
        return refuse(state, chosen.error.message, "sidekick");
      }
      return settled({
        ...state,
        asking: Object.freeze({
          ...asking.held,
          form: chosen.value,
        }),
        restore: Object.freeze({
          kind: "reveal",
          key: action.next ?? formOptionKey(action.field, action.option, "asking"),
        }),
        refusal: undefined,
      });
    }
    case "answer-sidekick": {
      if (asking === undefined || asking.key !== action.question) {
        return refuse(state, "that Sidekick question is not open.", "sidekick");
      }
      // The whole object, however it was assembled, and the key it belongs to.
      // Whether it is an answer is the schema's to say and the root asks it; a
      // reducer that judged here would be a second validator.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "answer-sidekick",
          question: asking.key,
          values: asking.held.form.values,
        },
      };
    }
    case "open-configure": {
      const inspect =
        Boolean(live.sidekick?.agent) && !live.sidekick?.busy && !live.sidekick?.inspectionBlocked;
      // Bound to the conversation it was asked of. A drawer opened for one
      // conversation cannot be applied to another, so a reply that finished and
      // opened a new one while somebody was reaching for this control opens a
      // drawer about the new one rather than carrying stale choices into it.
      const held = state.configuring;
      return {
        state: Object.freeze({
          ...leavingRoundQuestion(state),
          configuring: Object.freeze({
            conversation: action.conversation,
            open: true,
            naming: false,
            refusal: undefined,
            // Initialized from what was *saved*, never from what this drawer
            // last held: unapplied selections were discarded when it closed,
            // and the saved preference is the thing a next turn will use.
            agent: live.sidekick?.agent ?? "",
            model: live.sidekick?.requested?.model,
            effort: live.sidekick?.requested?.effort,
            // What the agent advertised, kept across a close for the
            // conversation it was read of. Choices are not selections: a list
            // this agent gave for this conversation is still true, so
            // reopening reuses it rather than asking again — and a different
            // conversation starts with none, because they are not its.
            offered: held.conversation === action.conversation ? held.offered : undefined,
            reading: inspect,
            // A new selection, even where it opens on exactly the values the
            // last one applied: opening is a deliberate act, and an Apply
            // still in flight was asked by the drawer before this one.
            revision: held.revision + 1,
          }),
          refusal: undefined,
        }),
        // Explicitly asked for, so it explicitly inspects. Opening a drawer is
        // the one moment a person has said they want to know what the agent
        // offers; nothing else here asks.
        intent: !inspect
          ? { kind: "none" }
          : {
              kind: "inspect-configuration",
              conversation: action.conversation,
              // The model this drawer is actually showing, which is the saved
              // preference rather than whatever the drawer held last: asking about
              // one model and labelling the answer with another is how an
              // inspection's defaults get relabelled as somebody's saved choice.
              model: live.sidekick?.requested?.model,
            },
      };
    }
    case "refresh-configure": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      if (!canRefresh(state.configuring, live.sidekick)) {
        return settled(state);
      }
      return {
        state: Object.freeze({
          ...state,
          configuring: Object.freeze({ ...state.configuring, reading: true, refusal: undefined }),
          refusal: undefined,
        }),
        intent: {
          kind: "inspect-configuration",
          conversation: state.configuring.conversation,
          // The model selected *now*, so what comes back is this model's own
          // effort levels rather than whatever the agent happens to be on.
          model: state.configuring.model,
        },
      };
    }
    case "close-configure": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      return closedConfigure(state);
    }
    case "choose-model": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      const offered = state.configuring.offered;
      if (offered === undefined || !offered.models.some((one) => one.id === action.model)) {
        // Never a value this agent did not offer: a stray id puts nothing in
        // the drawer rather than something the next turn will be refused for.
        return refuse(state, "this agent did not offer that model.", "sidekick");
      }
      return settled({
        ...state,
        configuring: Object.freeze({
          ...state.configuring,
          model: action.model,
          // Effort belongs to a model. Choosing another model leaves the effort
          // of the one before it behind rather than carrying a level that
          // model may not have at all.
          effort: undefined,
          refusal: undefined,
          revision: state.configuring.revision + 1,
        }),
        refusal: undefined,
      });
    }
    case "choose-effort": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      const levels = state.configuring.offered?.effort;
      if (
        levels === undefined ||
        levels.model !== state.configuring.model ||
        !levels.levels.some((one) => one.id === action.effort)
      ) {
        // Only the levels of the model selected now. A list read for another
        // model is not this model's, and an unread one is not a list.
        return refuse(state, "that effort does not belong to the model chosen here.", "sidekick");
      }
      return settled({
        ...state,
        configuring: Object.freeze({
          ...state.configuring,
          effort: action.effort,
          refusal: undefined,
          revision: state.configuring.revision + 1,
        }),
        refusal: undefined,
      });
    }
    case "name-agent": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      return settled({
        ...state,
        configuring: Object.freeze({ ...state.configuring, naming: true, refusal: undefined }),
        refusal: undefined,
      });
    }
    case "apply-configure": {
      if (!state.configuring.open) {
        return refuse(state, "Configure is not open.", "sidekick");
      }
      const held = state.configuring;
      if (held.agent === "") {
        return settled(state);
      }
      const current = live.sidekick?.agent;
      if (held.agent !== "" && current !== undefined && held.agent !== current) {
        // A different agent is a different conversation, explicitly. The old
        // chat and its association stay; nothing of this drawer's choices goes
        // with it, because they were made about another agent.
        return {
          state: Object.freeze({ ...state, refusal: undefined }),
          intent: {
            kind: "replace-agent",
            agent: held.agent,
            conversation: held.conversation,
            revision: held.revision,
          },
        };
      }
      // The whole of what is asked for, every time, and never a patch: an
      // omitted setting asks for no change to it.
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "save-configuration",
          conversation: held.conversation,
          revision: held.revision,
          ...(held.model === undefined ? {} : { model: held.model }),
          ...(held.effort === undefined ? {} : { effort: held.effort }),
        },
      };
    }
    case "retry-loop":
      return { state: Object.freeze({ ...state, refusal: undefined }), intent: action };
    case "retry-message": {
      return {
        state: Object.freeze({ ...state, refusal: undefined }),
        intent: {
          kind: "retry-message",
          conversation: action.conversation,
          message: action.message,
        },
      };
    }
    case "scroll-sidekick-question": {
      const window = admission.windows.get(ASKING_WINDOW);
      if (asking === undefined || window === undefined) {
        // A form that fits its chat has nothing to scroll.
        return settled(state);
      }
      return settled({
        ...state,
        asking: Object.freeze({
          ...asking.held,
          form: Object.freeze({
            ...asking.held.form,
            offset: scrolled(window, action.delta),
          }),
        }),
        refusal: undefined,
      });
    }
    case "scroll-configure": {
      // Presented rather than merely open: a drawer behind a route drawer, or
      // one a narrower frame drew nothing of, is not what these controls
      // belong to — and the controls are drawn by the same answer.
      if (presented?.kind !== "configure") {
        return refuse(state, "Configure is not the drawer on screen.", "sidekick");
      }
      const window = admission.windows.get(DRAWER_WINDOW);
      if (window === undefined) {
        return refuse(state, "this frame has not measured that drawer yet.", "sidekick");
      }
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          configure: scrolled(window, action.delta),
        }),
        refusal: undefined,
      });
    }
    case "scroll": {
      const open = state.route.drawers[state.route.drawers.length - 1];
      if (open === undefined) {
        const inspection = state.inspection;
        const window = admission.windows.get(DRAWER_WINDOW);
        if (inspection !== undefined && window !== undefined) {
          return settled({
            ...state,
            inspection: { ...inspection, offset: scrolled(window, action.delta) },
          });
        }
        return refuse(state, "no drawer is open to scroll.");
      }
      // The window the frame measured for the drawer that is open. One viewport
      // moves at a time, because one drawer is read at a time; which offset the
      // new position is stored in is decided by what is being read.
      const window = admission.windows.get(DRAWER_WINDOW);
      if (open.kind === "live-permission") {
        const pending =
          state.permission === undefined ? undefined : offered(state, live, state.permission);
        if (pending === undefined) {
          return refuse(state, "no permission request is being answered.");
        }
        if (window === undefined) {
          return settled({ ...state, refusal: undefined });
        }
        return settled({
          ...state,
          viewports: Object.freeze({
            ...state.viewports,
            permission: scrolled(window, action.delta),
          }),
          refusal: undefined,
        });
      }
      if (open.kind === "live-elicit") {
        if (!answering) {
          return refuse(state, "nothing is being asked right now.");
        }
        if (window === undefined) {
          return settled({ ...state, refusal: undefined });
        }
        return settled({
          ...state,
          form: Object.freeze({ ...state.form, offset: scrolled(window, action.delta) }),
          refusal: undefined,
        });
      }
      // A retained reading: History, a binding's value or a recorded answer.
      // Scrolling one changes that reading's own offset and nothing else — no
      // canonical location, no Journal, no History selection and no answer.
      const reading = readingKeyOf(state, open);
      if (reading === undefined || window === undefined) {
        return settled({ ...state, refusal: undefined });
      }
      return settled({
        ...state,
        viewports: Object.freeze({
          ...state.viewports,
          readings: Object.freeze({
            ...state.viewports.readings,
            [reading]: scrolled(window, action.delta),
          }),
        }),
        refusal: undefined,
      });
    }
  }
}

/**
 * The Sidekick's form while its fields are open, with the question it is for.
 *
 * Both halves or neither: a form whose key names no pending question is a form
 * nobody can answer, so there is nothing for a keystroke to edit. Which form a
 * keystroke edits is not decided here: every control names its own question.
 */
function openAsking(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
):
  | {
      readonly key: string;
      readonly held: ReplAsking;
      readonly question: ReplSidekickQuestion;
    }
  | undefined {
  const held = state.asking;
  const question = live.sidekick?.question;
  return held === undefined ||
    !held.open ||
    question?.key !== held.key ||
    live.sidekick?.current === false
    ? undefined
    : { key: held.key, held, question };
}

/** The chat at its newest rows, where the Sidekick's question is. */
function atNewestChat(state: ReplState, live: Pick<ReplLive, "sidekick">): ReplState {
  const chat = live.sidekick?.reading;
  return chat === undefined
    ? state
    : {
        ...state,
        revealing: undefined,
        viewports: Object.freeze({
          ...state.viewports,
          sidekickFollowing: Object.freeze({
            ...state.viewports.sidekickFollowing,
            [chat]: true,
          }),
        }),
      };
}

/** The same state with the Round's question closed, for what takes its place. */
function leavingRoundQuestion(state: ReplState): ReplState {
  return asksRound(state)
    ? {
        ...state,
        route: Object.freeze({
          ...state.route,
          drawers: Object.freeze(
            state.route.drawers.filter((drawer) => drawer.kind !== "live-elicit"),
          ),
        }),
      }
    : state;
}

/** Whether the Round's question leaves the Sidekick's pane to the keyboard. */
function sharesKeys(state: ReplState): boolean {
  return state.beside === true && state.route.drawers.at(-1)?.kind === "live-elicit";
}

function editCaret(
  state: ReplState,
  live: ReplLive,
  action: Extract<ReplAction, { readonly kind: "type" | "erase" | "move-caret" }>,
  configuring: boolean,
  asking: ReturnType<typeof openAsking>,
  answering: boolean,
  presented: ReplPresented | undefined,
): ReplTransition {
  if (action.purpose !== undefined) {
    const top = state.route.drawers.at(-1);
    const available =
      action.purpose === "sidekick-answer"
        ? asking !== undefined && action.question === asking.key
        : action.purpose === "answer"
          ? top?.kind === "live-elicit" &&
            live.question !== undefined &&
            presented?.kind === "entry-question" &&
            presented.question === live.question
          : action.purpose === "configure-agent"
            ? top === undefined && configuring
            : !configuring &&
              ((top === undefined && presented === undefined) ||
                (action.purpose === "message" && sharesKeys(state)));
    if (
      !available ||
      ((action.purpose === "answer" || action.purpose === "sidekick-answer") &&
        action.field === undefined)
    ) {
      return refuse(state, "this field is no longer presented for its owner.");
    }
  }
  if (configuring) {
    const caret = editedCaret(action, state.configuring.agent, state.configuring.caret);
    const next =
      caret.value === state.configuring.agent
        ? state
        : renaming(state, caret.value, live.sidekick).state;
    return settled({ ...next, configuring: { ...next.configuring, caret } });
  }
  const own = action.purpose === "sidekick-answer" ? asking : undefined;
  if (own !== undefined || (answering && action.purpose !== "message")) {
    const form = own?.held.form ?? state.form;
    const question = own?.question.form ?? live.question?.form;
    if (question === undefined) {
      return refuse(state, "this question has no such field.");
    }
    const next = editedForm(question, form, action);
    if (!next.ok) {
      return refuse(state, next.error.message);
    }
    const edited = next.value;
    return own === undefined
      ? settled({ ...state, form: edited })
      : settled({ ...state, asking: { ...own.held, form: edited } });
  }
  if (action.field === MESSAGE_FIELD) {
    const caret = editedCaret(action, state.message, state.messageCaret);
    const next = action.kind === "move-caret" ? state : messaging(state, caret.value).state;
    return settled({ ...next, messageCaret: caret });
  }
  const caret = editedCaret(action, state.draft, state.draftCaret);
  const next = action.kind === "move-caret" ? state : drafting(state, caret.value).state;
  return settled({ ...next, draftCaret: caret });
}

function copyCaretSelection(
  state: ReplState,
  action: Extract<ReplAction, { readonly kind: "copy-selection" }>,
  configuring: boolean,
  presented: ReplPresented | undefined,
): ReplTransition {
  if (
    configuring ||
    ((state.route.drawers.length > 0 || presented !== undefined) &&
      !(action.purpose === "message" && sharesKeys(state)))
  ) {
    return settled(state);
  }
  const text =
    action.purpose === "message"
      ? selectedText(caretFor(state.message, state.messageCaret))
      : action.purpose === "draft"
        ? selectedText(caretFor(state.draft, state.draftCaret))
        : "";
  return text.length === 0 ? settled(state) : { state, intent: { kind: "copy-text", text } };
}

/**
 * The state after one explicit inspection answered.
 *
 * Ignored unless it is still the drawer's own question: a result for a
 * conversation that has since been replaced, or for a drawer that has been
 * closed, is an answer to something nobody is asking any more — and drawing it
 * would put another agent's choices in front of somebody.
 *
 * The effort levels come with the model they were read against, because effort
 * belongs to a model: a list read for one says nothing about another.
 */
export function offering(
  state: ReplState,
  conversation: string | undefined,
  /** The model these effort levels were read for, as the read asked. */
  model: string | undefined,
  read: Result<AgentOptions>,
  agent: string,
): ReplState {
  const held = state.configuring;
  if (!held.open || held.conversation !== conversation) {
    return state;
  }
  if (!read.ok) {
    return Object.freeze({
      ...state,
      configuring: Object.freeze({ ...held, reading: false, refusal: read.error.message }),
    });
  }
  const models = (read.value.model?.options ?? []).map(offeredChoice);
  const levels = (read.value.effort?.options ?? []).map(offeredChoice);
  const effortNames = new Map(
    (held.offered?.agent === agent ? models : []).flatMap(({ id }) => {
      const names = held.offered?.effortNames.get(id);
      return names === undefined
        ? []
        : [[id, names] satisfies readonly [string, ReadonlyMap<string, string>]];
    }),
  );
  if (model !== undefined && model === held.model) {
    effortNames.set(model, new Map(levels.map(({ id, name }) => [id, name])));
  }
  return Object.freeze({
    ...state,
    configuring: Object.freeze({
      ...held,
      reading: false,
      refusal: undefined,
      offered: Object.freeze({
        conversation: conversation ?? "",
        agent,
        // `null` is an agent that offers no model choice at all, which is a
        // different answer from offering choices none of which is yours — so it
        // becomes no selector rather than an empty one.
        models: Object.freeze(models),
        effortNames,
        // Tagged with the model the read *asked about*, and kept only while
        // that is still the model selected here. An agent asked about one model
        // answers with that model's levels, so labelling them with whatever is
        // selected by the time they arrive offers a choice the selected model
        // may not have at all.
        effort:
          model === undefined || model !== held.model
            ? undefined
            : Object.freeze({
                model,
                levels: Object.freeze(levels),
              }),
      }),
    }),
  });
}

/** One provider-authored choice, copied out as the drawer reads it. */
function offeredChoice(choice: AgentOption): ReplOfferedChoice {
  return Object.freeze({
    id: choice.id,
    name: choice.name,
    // The provider's own words, kept as the provider wrote them or absent. A
    // label is never what is saved: the id is.
    description: choice.description ?? undefined,
    group: choice.group?.name ?? undefined,
  });
}

/**
 * The state after an explicit configuration action could not even start.
 *
 * Said in the drawer rather than only beside the chat, because the drawer is
 * what somebody is looking at when they press one of its controls: a reason
 * that appeared somewhere else would read as the control doing nothing.
 */
export function unavailable(
  state: ReplState,
  conversation: string | undefined,
  reason: string,
): ReplState {
  const held = state.configuring;
  if (!held.open || held.conversation !== conversation) {
    return state;
  }
  return Object.freeze({
    ...state,
    configuring: Object.freeze({ ...held, reading: false, refusal: reason }),
  });
}

/**
 * The state after an Apply answered.
 *
 * Success closes Configure, because the choices are saved and there is nothing
 * left in the drawer that is not in the history. A failure keeps every choice
 * and says why, so it can be corrected rather than retyped.
 */
export function applied(
  state: ReplState,
  /** The conversation this Apply was asked of, so a late one cannot close a newer drawer. */
  conversation: string | undefined,
  /** The selection that asked for it, by its own number rather than its values. */
  revision: number,
  answer: Result<void>,
): ReplState {
  const held = state.configuring;
  // Still the drawer this answer is about, and still the selection that asked.
  // A drawer opened again, pointed at another conversation, or edited since is
  // a different selection — closing it on an older answer would take a person
  // out of something they are in the middle of, and comparing values instead
  // cannot tell a deliberate reopen from the Apply that preceded it.
  if (!held.open || held.conversation !== conversation || held.revision !== revision) {
    return state;
  }
  if (!answer.ok) {
    return Object.freeze({
      ...state,
      configuring: Object.freeze({ ...held, refusal: answer.error.message }),
    });
  }
  return Object.freeze({
    ...state,
    configuring: closed(state.configuring),
    restore: Object.freeze({ kind: "sidekick-configure" }),
    refusal: undefined,
  });
}

/**
 * The state after an agent replacement answered.
 *
 * The drawer first, by the same rules every other Apply answers by. Then the
 * reading: a replacement asked for from the chat somebody is explicitly
 * reading leaves that chat behind, so a success clears the selector and puts
 * them in the new current chat — which is the conversation their next message
 * would go to anyway.
 *
 * Only where the selector still names the chat that was replaced. A failure
 * preserves both the reading and the association it was asked of, and a
 * selector pointing somewhere else is a newer deliberate reading that a
 * replacement finishing afterwards must not overwrite.
 */
export function replacedAgent(
  state: ReplState,
  conversation: string | undefined,
  revision: number,
  answer: Result<void>,
): ReplState {
  const settledState = applied(state, conversation, revision, answer);
  if (!answer.ok || conversation === undefined || settledState.route.sidekick !== conversation) {
    return settledState;
  }
  return Object.freeze({
    ...settledState,
    route: Object.freeze({ ...settledState.route, sidekick: undefined }),
  });
}

/**
 * Configure, closed, by whichever of its two exits somebody reached.
 *
 * One transition for both, because closing a drawer is one act: the visible
 * `[close]` control and Escape are two ways to ask for it, not two meanings of
 * it. Written once so they cannot drift — a modal whose keyboard exit discarded
 * something its button kept, or vice versa, would make the way out depend on
 * how a person found it.
 *
 * Closing saves nothing and asks the provider for nothing. What was chosen and
 * not applied is discarded, so reopening starts from the saved preference again
 * — which is the only thing a next turn will use. What the agent advertised
 * stays: a list it gave for this conversation is not a selection somebody made.
 * An Apply already acknowledged is a saved preference and is not touched; it
 * stopped being part of this drawer when it landed.
 *
 * Focus goes back to the control that opened it, which is the one thing on the
 * screen that is about this drawer.
 */
function closedConfigure(state: ReplState): ReplTransition {
  return settled({
    ...state,
    configuring: closed(state.configuring),
    restore: Object.freeze({ kind: "sidekick-configure" }),
    refusal: undefined,
  });
}

/**
 * The state after the agent name in Configure was edited.
 *
 * An exact name rather than a choice from a list: which agents exist is the
 * provider's to answer, and `select()` validates what is typed against the real
 * one. Editing the name discards staged settings; returning to the applied
 * agent restores only its saved preference.
 */
function renaming(
  state: ReplState,
  agent: string,
  reading: ReplSidekickReading | undefined,
): ReplTransition {
  const selection = agent === reading?.agent ? reading.requested : undefined;
  return settled({
    ...state,
    configuring: Object.freeze({
      ...state.configuring,
      agent,
      model: selection?.model,
      effort: selection?.effort,
      naming: true,
      refusal: undefined,
      // The agent is part of what Apply would do, so editing it is a different
      // selection: a save already in flight was asked by the one before it.
      revision: state.configuring.revision + 1,
    }),
    refusal: undefined,
  });
}

/**
 * The drawer with nothing selected, closed, and its advertisements kept.
 *
 * The one shape both ways of leaving Configure produce. Selections go because
 * they were never saved; what the agent offered stays, because it is a fact
 * about this agent and this conversation rather than a choice anybody made.
 */
function closed(held: ReplConfiguring): ReplConfiguring {
  return Object.freeze({
    ...NOT_CONFIGURING,
    conversation: held.conversation,
    offered: held.offered,
    // Kept, so the next drawer counts on from here rather than reusing a
    // number an Apply in flight is still naming.
    revision: held.revision,
  });
}

/**
 * What this process names one pending Sidekick question, and the form for it.
 *
 * Called once per pass of the loop, before anything is drawn. A question that
 * ended takes its form with it; a *different* question starts empty and open,
 * because values typed for one question are not an answer to another; and the
 * same question keeps its form as it is, through tab changes, History selection
 * and resizing.
 */
export function askingFor(
  state: ReplState,
  question: ReplSidekickQuestion | undefined,
  focused?: string,
): ReplState {
  if (state.asking?.key === question?.key) {
    return state;
  }
  // A form that goes while somebody is in it leaves them at the message box.
  const from: Pick<ReplState, "restore"> | undefined = focused?.startsWith("asking:")
    ? { restore: Object.freeze({ kind: "message" }) }
    : undefined;
  if (question === undefined) {
    return Object.freeze({ ...state, asking: undefined, ...from });
  }
  // The Round's drawer lets go of the keys, and focus stays where it is.
  const letting: Partial<Pick<ReplState, "beside" | "restore">> | undefined =
    asksRound(state) && state.beside !== true
      ? {
          beside: true,
          ...(focused === undefined
            ? {}
            : { restore: Object.freeze({ kind: "focus", key: focused }) }),
        }
      : undefined;
  return Object.freeze({
    ...state,
    asking: Object.freeze({ key: question.key, open: true, form: EMPTY_FORM }),
    ...letting,
    ...from,
  });
}

/**
 * The state after the Sidekick's question was not answered by what was offered.
 *
 * The same question with every value where it was typed. Focus goes to the first
 * field in error, and the form shows what is about no field where none is.
 */
export function askingRefused(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
  messages: readonly ReplFormMessage[],
): ReplState {
  const asking = openAsking(state, live);
  if (asking === undefined) {
    return state;
  }
  const { form, reveal } = refusedForm(asking.question.form, asking.held.form, messages, "asking");
  return Object.freeze({
    ...atNewestChat(state, live),
    asking: Object.freeze({
      ...asking.held,
      form: reveal === undefined ? { ...form, offset: Number.MAX_SAFE_INTEGER } : form,
    }),
    ...(reveal === undefined
      ? {}
      : { restore: Object.freeze({ kind: "reveal" as const, key: reveal }) }),
  });
}

/** A form as closing it leaves it: every value, and no password, its caret or its error. */
function hiddenForm(question: ReplQuestionForm | undefined, held: ReplFormState): ReplFormState {
  if (question === undefined) {
    return EMPTY_FORM;
  }
  const secrets = new Set(
    question.fields.filter((field) => field.secret).map((field) => field.name),
  );
  if (secrets.size === 0) {
    return held;
  }
  const kept = <T>(all: Readonly<Record<string, T>>): Readonly<Record<string, T>> =>
    Object.freeze(Object.fromEntries(Object.entries(all).filter(([name]) => !secrets.has(name))));
  return Object.freeze({
    ...held,
    values: kept(held.values),
    ...(held.carets === undefined ? {} : { carets: kept(held.carets) }),
    messages: Object.freeze(
      held.messages.filter((one) => one.field === undefined || !secrets.has(one.field)),
    ),
  });
}

/**
 * The request this action may act on, or none.
 *
 * One request: the one this screen selected *and* the one still pending. An
 * unknown key, a stale key and a key for a request that has since settled all
 * answer none, so nothing is settled on their behalf.
 */
function offered(
  state: ReplState,
  live: ReplLive,
  request: string,
): ReplLivePermission | undefined {
  if (state.permission !== request) {
    return undefined;
  }
  return live.agent.requests.find((candidate) => candidate.key === request);
}

/**
 * One offset, inside the window it is over.
 *
 * The one place either window decides where it is, so what a reducer moves from
 * and what a frame draws cannot be two different rows.
 */
function clamped(offset: number, furthest: number): number {
  return Math.min(Math.max(0, offset), furthest);
}

/**
 * The head's newest Round, as Live carries it.
 *
 * Read from the navigation rather than the model, because a view frozen at an
 * earlier position projects a prefix that ends before it. Entry keys follow
 * admission order, and a Round is settled once its outcome is recorded.
 */
/** The timeline control that stands for the Round numbered `order`. */
function roundNumberKey(order: number): string {
  return `rail:round:${order}`;
}

function newestRound(
  view: ReplView,
): { readonly entry: string; readonly order: number; readonly settled: boolean } | undefined {
  let order = 0;
  let settled = false;
  for (const { kind } of view.navigation.checkpoints) {
    if (kind === "entry") {
      order += 1;
      settled = false;
    } else if (kind === "terminal") {
      settled = true;
    }
  }
  return order < 1 ? undefined : { entry: entryKey(order), order, settled };
}

/**
 * The entry root a live question is answered against.
 *
 * The last entry this prefix admitted, because entries are serial and only that
 * one can still be asking. The scopes already selected are kept when they are
 * already inside it, so opening the drawer from a nested scope of the running
 * entry does not throw away the place somebody was reading.
 */
function askingEntry(model: ReplModel, scopes: readonly string[]): readonly string[] {
  const asking = model.entries[model.entries.length - 1];
  if (asking === undefined) {
    return scopes;
  }
  return scopes[0] === asking.key ? scopes : Object.freeze([asking.key]);
}

/**
 * The same route without the drawers only this process could mount.
 *
 * A waiting question and a pending request exist in this process and in no
 * history, so a location naming one is a location nobody — including this
 * machine, a moment later — can reopen. Printing the route a person left is only
 * useful if it is a route they can come back to, so the live-only members come
 * off on the way out. Nothing is settled to do it: the drawer is removed, not
 * answered, and what the file holds is untouched.
 */
export function withoutLiveDrawers(state: ReplState): ReplState {
  const remaining = state.route.drawers.filter(
    (drawer) => drawer.kind !== "live-elicit" && drawer.kind !== "live-permission",
  );
  if (remaining.length === state.route.drawers.length) {
    return state;
  }
  return Object.freeze({
    ...state,
    route: Object.freeze({ ...state.route, drawers: Object.freeze(remaining) }),
  });
}

/**
 * The same state once the question its drawer was asking has gone.
 *
 * Teardown and a settlement elsewhere can both end a question while its drawer is
 * up. The drawer and what was typed into it go, and neither becomes an answer:
 * the form is discarded rather than submitted, because a person who was still
 * filling it in never offered it.
 */
export function elicitWithdrawn(state: ReplState): ReplState {
  const held = state.permissionReturn;
  if (held !== undefined && held.route.drawers.some((drawer) => drawer.kind === "live-elicit")) {
    // The question ended while a permission drawer covered it, so the route
    // that drawer returns to no longer holds the question either.
    return Object.freeze({
      ...state,
      form: EMPTY_FORM,
      permissionReturn: Object.freeze({
        ...held,
        route: Object.freeze({
          ...held.route,
          drawers: Object.freeze(
            held.route.drawers.filter((drawer) => drawer.kind !== "live-elicit"),
          ),
        }),
      }),
    });
  }
  const remaining = state.route.drawers.filter((drawer) => drawer.kind !== "live-elicit");
  if (remaining.length === state.route.drawers.length) {
    // Closed, and it may still hold what was typed. The next question starts
    // empty.
    return state.form === EMPTY_FORM ? state : Object.freeze({ ...state, form: EMPTY_FORM });
  }
  return Object.freeze({
    ...state,
    form: EMPTY_FORM,
    restore: undefined,
    route: Object.freeze({ ...state.route, drawers: Object.freeze(remaining) }),
  });
}

/**
 * Where the chat window has to be for one pending reveal to be in it, or none.
 *
 * As little as it takes, exactly as a restored focus request moves the catalog:
 * a turn above the window brings it up to that turn, one below brings it down
 * until that turn is the last row shown, and a turn the window already holds
 * moves nothing.
 *
 * The capacity is the one the frame asking measured, which is the frame the
 * turn is about to be read in. None where this frame cannot place it: no
 * measured chat window, no reading, or a chat that holds no such turn.
 *
 * Positions come from the prepared sequence this frame admits and draws.
 */
function revealedAt(
  reveal: ReplSidekickReveal,
  reading: ReplSidekickReading | undefined,
  capacity: number,
  sequence: ReplChatSequence,
): number | undefined {
  if (capacity < 1 || reading === undefined) {
    return undefined;
  }
  // The turn's own result, not the first row carrying its number. A turn is a
  // request and what came back: the row a reader was sent to see is the
  // evaluated reply, the failure, or the anchor saying nothing was recorded —
  // landing on the request would put the answer below the window's last row.
  const items = reading.chat.filter(
    (item) => item.conversation === reveal.conversation && item.turn === reveal.turn,
  );
  // In the order they answer "what is this turn", and every one of them an item
  // this reading already holds. The request is last and is the one that is not
  // this turn's own result: it is what remains visible of a turn whose
  // successful reply said nothing to anybody, and nothing is composed to serve
  // as an anchor — a turn this history cannot associate reveals nothing, which
  // is the honest answer.
  const candidates = [
    ...items.filter((item) => item.kind !== "person").map((item) => item.key),
    ...items.filter((item) => item.kind === "person").map((item) => item.key),
    ...items.flatMap((item) => (item.request === undefined ? [] : [item.request])),
  ];
  if (candidates.length === 0) {
    return undefined;
  }
  const at = candidates
    .map((key) => sequence.positions.get(`sidekick:${key}`))
    .find((found) => found !== undefined);
  if (at === undefined) {
    return undefined;
  }
  return Math.min(Math.max(0, at - capacity + 1), at);
}

export function returnToConversation(state: ReplState): ReplState {
  const origin = state.conversationOrigin;
  return origin === undefined
    ? state
    : {
        ...state,
        route: origin.route,
        inspection: undefined,
        conversationOrigin: undefined,
        restore: { kind: "reveal", key: origin.key },
        viewports: { ...state.viewports, sessions: origin.from },
      };
}

/**
 * Selecting a participant opens its Transcript and retains the Sessions reading.
 *
 * Focus returns to the item the chosen filter's Transcript last held, which each
 * filter keeps independently, and otherwise to wherever the caller asked.
 */
function chosen(state: ReplState, filter: string | undefined): ReplState {
  const remembered = state.conversationFocus?.transcript?.[filter ?? "*"];
  return {
    ...state,
    filtering: false,
    otherConversationOffset: state.filtering
      ? state.viewports.sessions
      : state.otherConversationOffset,
    restore:
      remembered === undefined
        ? state.restore
        : Object.freeze({ kind: "focus" as const, key: remembered }),
  };
}

/** The same state with the Sessions reading back at its first row. */
function atFirstRow(state: ReplState): ReplState {
  return Object.freeze({
    ...state,
    viewports: Object.freeze({ ...state.viewports, sessions: 0 }),
  });
}

function settled(state: ReplState): ReplTransition {
  return { state: Object.freeze(state), intent: { kind: "none" } };
}

function refuse(
  state: ReplState,
  reason: string,
  refusalOwner: "round" | "sidekick" = "round",
): ReplTransition {
  return settled({ ...state, refusal: reason, refusalOwner });
}

function formatDraft(state: ReplState): ReplTransition {
  const formatted = formatSource(state.draft);
  if (!formatted.ok) {
    return refuse(state, `Format: ${formatted.error.message}`);
  }
  // Already formatted is not an edit: it takes nothing over and moves nothing.
  if (formatted.value === state.draft) {
    return settled(state);
  }
  return settled({
    ...drafting(state, formatted.value).state,
    draftCaret: reindentedCaret(caretFor(state.draft, state.draftCaret), formatted.value),
    formatUndo: { draft: state.draft, caret: state.draftCaret },
  });
}

/** The draft as it was before its discard question, with the editor holding the keys again. */
function keptDraft(state: ReplState): ReplState {
  return state.confirmingDiscard
    ? { ...state, confirmingDiscard: false, restore: { kind: "reveal", key: "footer:input" } }
    : state;
}

function discardRoundDraft(state: ReplState): ReplTransition {
  return settled({
    ...drafting(state, "").state,
    confirmingDiscard: false,
    draftOpen: false,
    draftCaret: undefined,
    restore: { kind: "reveal", key: "draft:new" },
  });
}

/**
 * The draft, and the canonical query that carries it.
 *
 * Every edit raises the draft's revision, because the revision is how an
 * admission names the text it took. An edit a *person* made also takes the
 * draft over: from here the Sidekick's automatic replacement and submission are
 * paused until the next explicit instruction, which is the one thing that stops
 * a reply overwriting what somebody is in the middle of typing.
 */
function drafting(state: ReplState, draft: string, by: Submitter = "person"): ReplTransition {
  return settled({
    ...state,
    draft,
    // The draft is route state, so the location always says what would be
    // submitted. It is the one thing in the URL that is not yet durable.
    route: Object.freeze({ ...state.route, draft: draft.length === 0 ? undefined : draft }),
    formatUndo: undefined,
    refusal: undefined,
    revisions: edited(state.revisions, "draft"),
    takenOver: by === "person" ? true : state.takenOver,
  });
}

/**
 * The Sidekick's reading, its input and the controls that act on it.
 *
 * Everything here is described from detached facts and answers with an ordinary
 * action: the chat and what a response is saying as it arrives, the box, Send
 * or Stop, the way into a pending question, Configure, and the retry a failed
 * request offers. Nothing stands in for an operation this screen cannot
 * perform — a placeholder promising one is worse than its absence, because a
 * reader cannot tell the difference until they press it.
 */
/**
 * One composed row of the Sidekick's reading: text to read, or a control.
 *
 * Composed before any width is known, because what a message *is* does not
 * depend on how wide the pane turned out to be. A `text` row is one logical
 * line somebody wrote or this screen wrote about them, and the frame cuts it
 * into as many rows as it needs; a `control` is activated rather than read and
 * is never cut, because a label broken over two rows is half a control on each
 * of them.
 */
type ReplChatComposed =
  | {
      readonly kind: "text";
      /** Fit this row to one terminal line when present, keeping the suffix visible. */
      readonly tail?: string;
      /** What the row says instead where `text` takes more than one terminal line. */
      readonly short?: string;
      /**
       * How long whatever starts the row has taken, at the right end of its first
       * terminal line. `text` is fitted to one line beside it.
       */
      readonly total?: string;
      /** What follows `text` beside `total`, or takes the next line where both do not fit. */
      readonly note?: { readonly text: string; readonly token: ReplPresentationRole };
      readonly key: string;
      readonly text: string;
      readonly style: ReplRowStyle;
      /** The origin drawn over the first four cells of its first row, where marked. */
      readonly mark?: ReplOriginMark;
      /** Whether every row it takes starts with {@link COMMAND_EDGE}, over two cells it leaves blank. */
      readonly edge?: true;
      readonly action?: { readonly [name: string]: Json };
      /**
       * The logical lines a written body is drawn as, with its Markdown runs.
       * They join with line breaks to exactly `text`; without them every line
       * is drawn in the row's own role.
       */
      readonly lines?: readonly ReplMarkdownLine[];
      /** The lines {@link short} is drawn as, where it is drawn instead of `text`. */
      readonly shortLines?: readonly ReplMarkdownLine[];
    }
  | (ReplChatControl & { readonly companion?: ReplChatControl });

interface ReplChatControl {
  readonly kind: "control";
  readonly key: string;
  readonly label: string;
  readonly action: { readonly [name: string]: Json };
  readonly style: ReplRowStyle;
  readonly button?: true;
  /** The text this acts on, by its key: offered only while that text is whole in the window. */
  readonly shownWith?: string;
}

/** What every Retry key starts with; the saved message it sends again follows. */
const RETRY_PREFIX = "sidekick:retry:";

function chatRetry(asked: {
  readonly conversation: string;
  readonly message: number;
}): ReplChatComposed {
  return Object.freeze({
    kind: "control",
    key: `${RETRY_PREFIX}${asked.message}`,
    label: "Retry",
    action: { select: "retry-message", conversation: asked.conversation, message: asked.message },
    style: styleOf("button-title"),
    button: true,
  });
}

function sidekickComposedRows(
  reading: ReplSidekickReading | undefined,
  /** The staged composition's associated work, where this reading is drawn there. */
  staging: ReplChatStaging | undefined,
  showUsage: boolean,
  /** Where the caller holds the bodies it has already formatted, if anywhere. */
  formatted?: ChatMarkdown,
): readonly ReplChatComposed[] {
  if (
    staging !== undefined &&
    reading !== undefined &&
    reading.refusal === undefined &&
    (reading.setup === undefined || reading.setup.phase === "activated")
  ) {
    return workspaceChatComposed(reading, staging, formatted);
  }
  const items: ReplChatComposed[] = [];
  /** One row of readable text, which a width still has to cut into rows. */
  const text = (key: string, label: string, style: ReplRowStyle): ReplChatComposed =>
    Object.freeze({ kind: "text" as const, key, text: label, style });
  if (reading === undefined) {
    // No Sidekick on this screen at all. Said rather than drawn as an empty
    // conversation, because the two are different facts.
    items.push(text("sidekick:absent", "  This screen has no Sidekick.", styleOf("metadata")));
    return items;
  }
  if (reading.refusal !== undefined) {
    // An unreadable chat history. The reason stands in the pane rather than
    // being replaced by an empty conversation.
    items.push(text("sidekick:refusal", `  ${reading.refusal}`, styleOf("failed-outcome")));
    return items;
  }
  // The chat this location selected, which is the current one unless it named
  // another. Every chat's rows are composed, so reading an older one is a
  // filter over them rather than a second reading assembled somewhere else.
  if (showUsage && reading.usageTotal !== undefined) {
    items.push(text("sidekick:usage-total", reading.usageTotal, styleOf("metadata")));
  }
  const shownChat = reading.chat.filter((item) => item.conversation === reading.reading);
  const setup = reading.setup;
  if (setup !== undefined && setup.phase !== "activated") {
    // What this chat's own setup came to. First, because it is the fact that
    // decides what the rows below it can mean: a chat that was never activated
    // was never prompted, and one whose setup failed kept the reason it did.
    items.push(
      text(
        "sidekick:setup",
        setup.phase === "failed"
          ? `  Setup failed: ${setup.failure ?? "no reason was recorded."}`
          : "  Setup did not finish: this chat was never activated.",
        setup.phase === "failed" ? styleOf("failed-outcome") : styleOf("metadata"),
      ),
    );
  }
  if (shownChat.length === 0) {
    items.push(text("sidekick:empty", "  No messages yet.", styleOf("metadata")));
  }
  for (const item of shownChat) {
    for (let index = 0; index < (item.contextCompactions ?? 0); index++) {
      items.push({
        kind: "text",
        key: `sidekick:${item.key}:compacted:${index}`,
        text: "Context compacted",
        style: styleOf("metadata"),
      });
    }
    const metadata = () => {
      if (!showUsage) {
        return;
      }
      if (item.usageLine !== undefined) {
        items.push(text(`sidekick:${item.key}:usage`, `  ${item.usageLine}`, styleOf("metadata")));
      }
      if (reading.inspectUsage) {
        for (const [index, detail] of (item.usageDetails ?? []).entries()) {
          items.push(
            text(`sidekick:${item.key}:usage:${index}`, `  ${detail}`, styleOf("metadata")),
          );
        }
      }
    };
    if (item.kind === "person") {
      items.push(
        chatBody(
          formatted,
          `sidekick:${item.key}`,
          `  ${messageOrigin(item.origin).label}: `,
          item.text,
          styleOf("source"),
        ),
      );
      metadata();
      continue;
    }
    if (item.kind === "preview" && !item.hasOutput) {
      metadata();
      continue;
    }
    if (item.kind === "preview") {
      // What the agent is saying, as it says it. Labelled, because this is not
      // a reply: nothing has been evaluated, no control has run and no turn is
      // acknowledged — and once one is, this same item becomes that reply.
      //
      // `incomplete` is the other ending. A generation that stopped with
      // nothing saved still said this, so it stays, said as the attempt it is
      // rather than as an answer or a failure anybody recorded.
      items.push(
        chatBody(
          formatted,
          `sidekick:${item.key}`,
          item.incomplete === true
            ? `  ${reading.agent} (unfinished): `
            : `  ${reading.agent} (preview): `,
          item.text,
          item.incomplete === true ? styleOf("failed-outcome") : styleOf("waiting"),
          "",
          { streamKey: item.incomplete === true ? undefined : item.key, terminalStyles: true },
        ),
      );
      metadata();
      continue;
    }
    if (item.kind === "saved") {
      // The turn, inert, where its record sits. A saved Prompt says the
      // provider finished; it says nothing about the program it returned
      // having been evaluated. So this is what a reader lands on when they
      // open the chat at this turn, and it claims nothing more than that.
      items.push(
        text(
          `sidekick:${item.key}`,
          item.automatic === true ? `  Automatic feedback \u00b7 ${item.text}` : `  ${item.text}`,
          styleOf("metadata"),
        ),
      );
      metadata();
      continue;
    }
    if (item.kind === "incomplete") {
      // The attempt, and the way to ask for the same thing again. Offered only
      // where this history can establish *which* saved request failed: the row
      // carries that request's own conversation and message id, because text
      // names nothing and two requests may read identically.
      const asked = item.retry;
      // An attempt, said as one. It performed no control and nobody finished
      // writing it, so it is not presented as a reply and its retained reason
      // travels with it.
      items.push(
        text(
          `sidekick:${item.key}`,
          `  ${reading.agent} (unfinished): ${item.failure ?? "this turn did not complete"}`,
          styleOf("failed-outcome"),
        ),
      );
      if (item.text !== "") {
        // What that turn had actually said, as the literal Output its saved
        // source projects. Said after the reason, because the reason is why
        // there is no more of it.
        items.push(
          chatBody(formatted, `sidekick:${item.key}:said`, "  ", item.text, styleOf("source"), "", {
            terminalStyles: true,
          }),
        );
      }
      if (asked !== undefined && reading.current) {
        items.push(chatRetry(asked));
      }
      metadata();
      continue;
    }
    if (item.failure !== undefined) {
      // An evaluated reply that failed, said as the failure it is and never as
      // an answer. The reason is what a reader can act on, so it stands whether
      // or not the response that failed had selected any Output.
      items.push(
        text(
          `sidekick:${item.key}`,
          `  ${replyFailureText(reading.agent, item.failure, item.refused)}`,
          styleOf("failed-outcome"),
        ),
      );
      if (item.hasOutput) {
        // And what it had already rendered, after the reason, because the
        // reason is why there is no more of it.
        items.push(
          chatBody(formatted, `sidekick:${item.key}:said`, "  ", item.text, styleOf("output"), "", {
            terminalStyles: true,
          }),
        );
      }
      metadata();
      continue;
    }
    if (!item.hasOutput) {
      // A reply that succeeded and selected no person-facing chat said nothing
      // to the person, and contributes nothing to read. The work it did is in
      // Sessions and in its own records; its body is not chat and is
      // deliberately not shown as any — a response's source, its chapters and
      // its feedback envelope are not what it told somebody, and a sentence
      // about the absence is not something it said either.
      metadata();
      continue;
    }
    items.push(
      chatBody(
        formatted,
        `sidekick:${item.key}`,
        `  ${reading.agent}: `,
        item.text,
        styleOf("output"),
        "",
        { showDestinations: true, terminalStyles: true },
      ),
    );
    metadata();
  }
  if (reading.savedRecovery !== undefined) {
    const saved = reading.savedRecovery;
    items.push(
      text(
        `sidekick:recovery-reading:${saved.id}`,
        `Saved instruction:\n${saved.text}`,
        styleOf("source"),
      ),
    );
  }
  return items;
}

/**
 * One composed row's own lines, as whoever wrote them wrote them.
 *
 * Split before anything is measured, because a line break is content and a
 * width is not: a message holding three lines holds three lines at every size,
 * and fitting measures each of them against the pane separately. A width-only
 * cut would leave the breaks inside one row's text, which is exactly how a
 * message comes to be drawn over the row below it.
 *
 * The first line keeps the row's own key, so everything that already names
 * that row — a description, a reveal, a test — still finds it. The rest are
 * derived display rows under it, and are not messages, turns or records.
 */
function chatLinesOf(one: Extract<ReplChatComposed, { kind: "text" }>): readonly ReplChatLine[] {
  const shown =
    one.lines ??
    `${one.text}${one.tail ?? ""}`
      .split("\n")
      .map((text) => ({ text, runs: tokenRuns([{ text, token: one.style.role }]) }));
  return shown.map((own, offset) => ({
    key: offset === 0 ? one.key : `${one.key}::${offset}`,
    text: own.text,
    runs: own.runs,
  }));
}

interface ReplChatLine {
  readonly key: string;
  readonly text: string;
  readonly runs: readonly ReplTokenRun[];
}

/**
 * A written body behind its lead, as the Markdown it was written in.
 *
 * The body is formatted before anything is put in front of it, so a heading or
 * a fence can begin on the first line. The lead goes before the first line and
 * the gutter before every line, both in the row's own role.
 */
function chatBody(
  formatted: ChatMarkdown | undefined,
  key: string,
  lead: string,
  body: string,
  style: ReplRowStyle,
  gutter = "",
  marked: {
    readonly mark?: ReplOriginMark;
    readonly showDestinations?: boolean;
    readonly streamKey?: string;
    /** Whether the body reads terminal styles, as an agent's text and Output do. */
    readonly terminalStyles?: boolean;
    readonly suffix?: string;
    readonly action?: { readonly [name: string]: Json };
  } = {},
): ReplChatComposed {
  const showDestinations = marked.showDestinations === true;
  const terminalStyles = marked.terminalStyles === true;
  const source =
    formatted?.lines(body, style.role, showDestinations, marked.streamKey, false, terminalStyles) ??
    markdownLines(body, style.role, showDestinations, false, terminalStyles);
  const prefixed =
    formatted?.prefix(source, style.role, lead, gutter) ??
    prefixChatBody(source, style.role, lead, gutter);
  let { text, lines } = prefixed;
  if (marked.suffix !== undefined) {
    const decorated = [...lines];
    const last = decorated.at(-1);
    const suffix = { text: marked.suffix, token: "metadata" as const };
    if (last !== undefined && last.table === undefined) {
      decorated[decorated.length - 1] = Object.freeze({
        text: last.text + suffix.text,
        runs: tokenRuns([...last.runs, suffix]),
      });
    } else {
      decorated.push(
        Object.freeze({
          text: gutter + suffix.text.trimStart(),
          runs: tokenRuns([
            { text: gutter, token: style.role },
            { ...suffix, text: suffix.text.trimStart() },
          ]),
        }),
      );
    }
    text = decorated.map((one) => one.text).join("\n");
    lines = Object.freeze(decorated);
  }
  return Object.freeze({
    kind: "text" as const,
    key,
    text,
    lines,
    style,
    mark: marked.mark,
    action: marked.action,
  });
}

interface ChatMarkdown {
  readonly lines: ReplMarkdownStore["lines"];
  readonly prefix: typeof prefixChatBody;
}

function prefixChatBody(
  source: readonly ReplMarkdownLine[],
  role: ReplRowStyle["role"],
  lead: string,
  gutter: string,
) {
  const lines = source.map((one, at) => {
    const before = at === 0 ? `${gutter}${lead}` : gutter;
    const runs = tokenRuns([{ text: before, token: role }, ...one.runs]);
    const text = `${before}${one.text}`;
    return Object.freeze(
      one.table === undefined
        ? { text, runs }
        : {
            text,
            runs,
            table: Object.freeze({
              table: one.table.table,
              prefix: before.length + one.table.prefix,
            }),
          },
    );
  });
  return Object.freeze({
    role,
    lead,
    gutter,
    text: lines.map((one) => one.text).join("\n"),
    lines: Object.freeze(lines),
  });
}

/**
 * Every readable line of the Sidekick's reading, by the key that owns it.
 *
 * What the frame preparation fits. It comes from the same composition the rows
 * below are built from, so the list a width is measured against and the list
 * that is drawn cannot be two different lists.
 */
export function sidekickChatLines(
  reading: ReplSidekickReading | undefined,
): readonly ReplChatLine[] {
  return sidekickComposedRows(reading, undefined, true).flatMap((one) =>
    one.kind === "text" ? chatLinesOf(one) : [],
  );
}

/** Counting and revealing a turn share fitted rows without describing components. */
interface ReplChatSequence {
  readonly fitted: readonly ReplFittedLine[] | undefined;
  readonly rows: readonly ReplChatPreparedRow[];
  readonly positions: ReadonlyMap<string, number>;
  /** The Sidekick's form at the end of the rows, where it asks something. */
  readonly asking?: ReplAskingRows;
}

/** The Sidekick's form as the rows it is made of, and the ones this frame shows. */
interface ReplAskingRows {
  /** Every row that scrolls, whether or not the chat has room for it. */
  readonly content: readonly DrawerRow[];
  /** Which of `content` this frame shows, where that is not all of it. */
  readonly window: ReplWindow | undefined;
}

type ReplChatPreparedRow =
  | ReplChatListedRow
  /** A row of the Sidekick's form, or the row its buttons share. */
  | { readonly kind: "form"; readonly key: string; readonly parts: readonly Described[] };

/** A row of what the chat has said, without the form it can end with. */
type ReplChatListedRow =
  | Extract<ReplChatComposed, { kind: "control" }>
  | {
      readonly kind: "text";
      readonly key: string;
      readonly label: string;
      /** What each part of `label` is. Concatenates to exactly `label`. */
      readonly runs: readonly ReplTokenRun[];
      readonly item: Extract<ReplChatComposed, { kind: "text" }>;
      readonly first: boolean;
      readonly continuation?: boolean;
      readonly indent?: number;
    };

interface SettledChatPrefix {
  readonly boundary: string;
  readonly lineKeys: ReadonlySet<string>;
  readonly texts: readonly string[];
  readonly items: readonly ReplChatComposed[];
  readonly rows: readonly ReplChatListedRow[];
  readonly fitted: readonly ReplFittedLine[];
  readonly positions: ReadonlyMap<string, number>;
}

function sameSettledChatItem(before: ReplChatComposed, next: ReplChatComposed): boolean {
  if (before === next) {
    return true;
  }
  if (
    before.kind !== next.kind ||
    before.key !== next.key ||
    before.style.role !== next.style.role ||
    before.style.selected !== next.style.selected ||
    before.style.inspected !== next.style.inspected ||
    (before.action !== next.action && JSON.stringify(before.action) !== JSON.stringify(next.action))
  ) {
    return false;
  }
  if (before.kind === "control" || next.kind === "control") {
    return (
      before.kind === "control" &&
      next.kind === "control" &&
      before.label === next.label &&
      (before.companion === next.companion ||
        (before.companion !== undefined &&
          next.companion !== undefined &&
          sameSettledChatItem(before.companion, next.companion)))
    );
  }
  if (
    before.text !== next.text ||
    before.mark?.text !== next.mark?.text ||
    before.mark?.role !== next.mark?.role ||
    before.tail !== next.tail ||
    before.short !== next.short ||
    before.total !== next.total ||
    before.note?.text !== next.note?.text ||
    before.note?.token !== next.note?.token
  ) {
    return false;
  }
  const lines = before.lines;
  const current = next.lines;
  return (
    lines === current ||
    (lines !== undefined &&
      current !== undefined &&
      lines.length === current.length &&
      lines.every(
        (line, at) =>
          line.text === current[at].text &&
          line.table === undefined &&
          current[at].table === undefined &&
          line.runs.length === current[at].runs.length &&
          line.runs.every(
            (run, part) =>
              run.text === current[at].runs[part].text &&
              run.token === current[at].runs[part].token &&
              run.terminal === current[at].runs[part].terminal,
          ),
      ))
  );
}

interface ChatRowText {
  readonly label: string;
  readonly runs: readonly ReplTokenRun[];
}

function plainChatRow(label: string, runs: readonly ReplTokenRun[]): ChatRowText {
  return { label, runs };
}

/**
 * The same row with the command's grey edge at the column its text starts from.
 *
 * Drawn after the text is cut, so a row the command wraps onto has it as well.
 */
function edgedChatRow(label: string, runs: readonly ReplTokenRun[]): ChatRowText {
  const before = `${CONTROL_ROOM}${MARKER_ROOM}`;
  const behind = before.length + COMMAND_EDGE.length;
  return {
    label: `${before}${COMMAND_EDGE}${label.slice(behind)}`,
    runs: tokenRuns([
      { text: before, token: "metadata" },
      { text: COMMAND_EDGE, token: "form-edge" },
      ...slicedRuns(runs, behind, label.length),
    ]),
  };
}

function chatSequence(
  composed: readonly ReplChatComposed[],
  fitted?: readonly ReplFittedLine[],
  prefix?: SettledChatPrefix,
): Omit<ReplChatSequence, "rows"> & { readonly rows: readonly ReplChatListedRow[] } {
  const cuts = new Map<string, ReplFittedLine[]>();
  for (const cut of fitted ?? []) {
    const held = cuts.get(cut.line);
    if (held === undefined) {
      cuts.set(cut.line, [cut]);
    } else {
      held.push(cut);
    }
  }
  const rows: ReplChatListedRow[] = prefix === undefined ? [] : [...prefix.rows];
  const positions = new Map(prefix?.positions);
  for (const one of composed) {
    positions.set(one.key, rows.length);
    if (one.kind === "control") {
      rows.push(one);
      continue;
    }
    const drawn = one.edge === true ? edgedChatRow : plainChatRow;
    for (const own of chatLinesOf(one)) {
      const pieces = cuts.get(own.key);
      if (pieces === undefined) {
        rows.push({
          kind: "text",
          key: own.key,
          ...drawn(own.text, own.runs),
          item: one,
          first: own.key === one.key,
        });
      } else {
        for (const piece of pieces) {
          const indent = " ".repeat(piece.indent);
          rows.push({
            kind: "text",
            key: piece.key,
            ...drawn(
              `${indent}${piece.text}`,
              tokenRuns([{ text: indent, token: one.style.role }, ...piece.runs]),
            ),
            item: one,
            first: own.key === one.key && !piece.continuation,
            continuation: piece.continuation,
            indent: piece.indent,
          });
        }
      }
    }
  }
  for (const [at, one] of rows.entries()) {
    positions.set(one.key, at);
    if (one.kind === "control" && one.companion !== undefined) {
      positions.set(one.companion.key, at);
    }
  }
  return {
    rows,
    positions,
    fitted: prefix === undefined ? fitted : Object.freeze(prefix.fitted.concat(fitted ?? [])),
  };
}

function materializeChatRow(one: ReplChatListedRow): Described {
  if (one.kind === "control") {
    return row(one.key, one.label, one.action, one.style, {
      ...(one.button === true ? { button: true } : {}),
    });
  }
  const { action, mark } = one.item;
  if (action !== undefined && (one.first || one.item.style.role === "feedback-receipt")) {
    if (mark === undefined) {
      return row(
        one.key,
        one.label.slice(CONTROL_ROOM.length),
        one.first ? action : { ...action, pointerOnly: true },
        one.item.style,
        { runs: slicedRuns(one.runs, CONTROL_ROOM.length, one.label.length) },
      );
    }
    const behind = CONTROL_ROOM.length + MARKER_ROOM.length;
    const label = mark.text + one.label.slice(behind);
    return row(one.key, label, action, one.item.style, {
      runs: tokenRuns([
        ...markedRuns(mark, mark.text, one.item.style.role),
        ...slicedRuns(one.runs, behind, one.label.length),
      ]),
    });
  }
  return chatRow(one.key, one.label, one.runs, one.item, one.first);
}

function chatWindow(
  view: ReplView,
  context: ReplPresentationContext,
): {
  readonly rows: readonly Described[];
  /** The Sidekick's form, as the node that holds it and the rows inside. */
  readonly form?: { readonly node: Described; readonly rows: readonly Described[] };
} {
  const held = context.admission.windows.get(SIDEKICK_WINDOW);
  const sequence = context.chatSequence;
  if (context.measuring || held === undefined || sequence === undefined) {
    return { rows: [] };
  }
  const materialize = context.chatMaterialize ?? materializeChatRow;
  const rows = sequence.rows.slice(held.from, held.from + held.count);
  const found = rows.flatMap((one) => {
    if (one.kind === "form") {
      return [];
    }
    if (one.kind !== "control") {
      return [materialize(one)];
    }
    // A control follows its text, so the text is whole where its first row is shown.
    const text = one.shownWith === undefined ? undefined : sequence.positions.get(one.shownWith);
    if (text !== undefined && text < held.from) {
      return [line(`${one.key}:hidden`, "", ORDINARY)];
    }
    return one.companion === undefined
      ? [materialize(one)]
      : [materialize(one), materialize(one.companion)];
  });
  const form =
    sequence.asking === undefined
      ? undefined
      : askingNode(
          sequence.asking,
          rows.flatMap((one) => (one.kind === "form" ? [one.parts] : [])),
          view.focused,
        );
  return { rows: commandStop(rows, found, view), ...(form === undefined ? {} : { form }) };
}

/**
 * The chat with what the Sidekick asks as its last rows.
 *
 * A form taller than the chat keeps its heading and its buttons in view and
 * scrolls the rows between them. A chat of one or two rows has no room for
 * that, so there everything scrolls.
 */
export function chatAsking(
  view: ReplView,
  chat: ReplChatSequence | undefined,
  /** The cells of the chat's body, and the rows its window has. */
  room: { readonly width: number; readonly rows: number },
  preview: readonly ReplFittedLine[] | undefined,
  notices: ReplPreparedNotices | undefined,
): ReplChatSequence | undefined {
  const asking = askingShown(view);
  const width = askingWidth(room.width);
  if (chat === undefined || asking === undefined || width < 1 || room.rows < 1) {
    return chat;
  }
  const { question, held } = asking;
  const content = formRows(
    question,
    held.form,
    width,
    preview,
    view.focused,
    question.key,
    notices,
  ).filter((one) => held.open || one.described.key.startsWith("asking:message:"));
  const formed = (one: DrawerRow): ReplChatPreparedRow => ({
    kind: "form",
    key: one.described.key,
    parts: drawerParts(one),
  });
  const blank = formed(blankRow("asking:form:gap", width));
  const heading = chatSequence([
    ...(chat.rows.length === 0 ? [] : [chatSpace("sidekick:asks:gap")]),
    {
      kind: "text",
      key: "sidekick:asks",
      text: `${CONTROL_ROOM}${MARKER_ROOM}? Sidekick asks`,
      style: styleOf("waiting-strong"),
      mark: SIDEKICK_MARK,
    },
  ]).rows;
  // The heading, a blank row and the buttons are three rows of their own.
  const whole = !held.open || content.length + 3 <= room.rows;
  const pinned = room.rows >= 3;
  const spaced = room.rows > ASKING_SPACED;
  const buttons = (more: string) => askingButtons(question, held.form, more, width);
  const scrolling = pinned ? content : [...content, buttons("")];
  const window = whole
    ? undefined
    : askingWindow(view, held.form, scrolling, pinned ? room.rows - (spaced ? 3 : 2) : room.rows);
  const seen =
    window === undefined ? content : content.slice(window.from, window.from + window.count);
  const actions = buttons(window === undefined ? "" : moreFields(question.form, content, window));
  const rows: readonly ReplChatPreparedRow[] = [
    ...(pinned || whole ? heading : []),
    ...(window === undefined || pinned
      ? seen.map(formed)
      : scrolling.slice(window.from, window.from + window.count).map(formed)),
    ...(held.open && (whole || (pinned && spaced)) ? [blank] : []),
    ...(held.open && (whole || pinned) ? [formed(actions)] : []),
  ];
  const positions = new Map(chat.positions);
  for (const [at, one] of rows.entries()) {
    for (const key of one.kind === "form" ? one.parts.map((part) => part.key) : [one.key]) {
      positions.set(key, chat.rows.length + at);
    }
  }
  return {
    ...chat,
    rows: [...chat.rows, ...rows],
    positions,
    asking: { content: scrolling, window },
  };
}

/** The rows a chat needs before its form spends one on the space above its buttons. */
const ASKING_SPACED = 8;

/** The cells a row of the Sidekick's form has, in a chat body this wide. */
export function askingWidth(body: number): number {
  return Math.max(0, body - ASKING_EDGE.length - DRAWER_INSET);
}

/**
 * The part of the Sidekick's form its chat has room for.
 *
 * It keeps the field that has focus, or is about to, with its name and its
 * errors, except where a paging key has just shown another part.
 */
function askingWindow(
  view: ReplView,
  form: ReplFormState,
  rows: readonly DrawerRow[],
  capacity: number,
): ReplWindow {
  const held = Math.min(form.offset, Math.max(0, rows.length - capacity));
  const here = (key: string | undefined): number =>
    key === undefined
      ? -1
      : rows.findIndex((one) => drawerParts(one).some((part) => part.key === key));
  const at = view.state.restore?.kind === "page" ? -1 : here(focusClaim(view) ?? view.focused);
  const keys = rows.map((one) => one.described.key);
  const name = at < 0 ? undefined : fields(readDescription(rows[at].described.description).input);
  const whole = fieldRowsAt(
    keys,
    at,
    typeof name?.["field"] === "string" ? name["field"] : undefined,
    "asking",
  );
  const { from, to } =
    whole.to - whole.from < capacity
      ? whole
      : { from: at, to: Math.min(whole.to, at + capacity - 1) };
  const focused = here(view.focused);
  return {
    ...admitRows({
      offset: at < 0 ? held : Math.min(Math.max(held, to - capacity + 1), from),
      total: rows.length,
      capacity,
    }),
    ...(focused < 0 ? {} : { focus: { from: focused, to: focused + 1 } }),
  };
}

/** How many fields have no control in the window, on the side that has any. */
function moreFields(
  form: ReplQuestionForm,
  content: readonly DrawerRow[],
  window: ReplWindow,
): string {
  const at = form.fields.map((one) => {
    const controls = content.flatMap((row, index) =>
      row.described.key.startsWith(`asking:choice:${one.name}:`) ||
      row.described.key === controlKey(one, {}, "asking")
        ? [index]
        : [],
    );
    const seen = controls.some(
      (index) => index >= window.from && index < window.from + window.count,
    );
    return seen || controls.length === 0 ? undefined : controls[0];
  });
  const hidden = at.filter((index) => index !== undefined);
  const below = hidden.filter((index) => index >= window.from).length;
  const count = below > 0 ? below : hidden.length;
  return count === 0
    ? ""
    : `${below > 0 ? "↓" : "↑"} ${count} more ${count === 1 ? "field" : "fields"}`;
}

/** The row that ends the Sidekick's form: what is out of view or wrong, then its buttons. */
function askingButtons(
  question: ReplSidekickQuestion,
  held: ReplFormState,
  /** What the fields out of view are said as, where there are any and there is room. */
  more: string,
  width: number,
): DrawerRow {
  const problems = formProblems(question.form, held);
  const count = problems === 0 ? "" : `× ${problems} to fix`;
  const submit = "Submit to Sidekick";
  const taken = [more, count, " ", " Close ", ` ${submit} `].filter((one) => one !== "");
  const fits = taken.join("").length + (taken.length - 1) * BUTTON_GAP <= width;
  const [described, ...companions] = [
    ...(more !== "" && fits ? [line(ASKING_MORE, more, styleOf("metadata"))] : []),
    ...(count === "" ? [] : [line(ASKING_COUNT, count, styleOf("failed-outcome"))]),
    row(ASKING_CLOSE, "Close", { select: "sidekick-question-close" }, styleOf("button-title"), {
      button: true,
    }),
    row(
      ASKING_SUBMIT,
      submit,
      { select: "sidekick-form-submit", question: question.key },
      styleOf("submit-title"),
      { button: true },
    ),
  ];
  return { described, companions };
}

/** The rows of the Sidekick's form this frame shows, inside the node that takes their keys. */
function askingNode(
  asking: ReplAskingRows,
  shown: readonly (readonly Described[])[],
  focused: string | undefined,
): { readonly node: Described; readonly rows: readonly Described[] } | undefined {
  if (shown.length === 0) {
    return undefined;
  }
  const mounted = new Set(shown.flat().map((part) => part.key));
  const at = asking.content.flatMap((one, index) =>
    mounted.has(one.described.key) ? [index] : [],
  );
  const from = at[0] ?? asking.content.length;
  const reveals = flatReveals(
    asking.content.flatMap((one, index) =>
      drawerParts(one).map((part) => ({
        ...part,
        at: index,
        until: lastErrorRow(asking.content, index),
      })),
    ),
    from,
    at.length,
  );
  const placed = shown.flat().map((part) => {
    const reveal = reveals.get(part.key);
    return reveal === undefined ? part : revealing(part, reveal);
  });
  // Where the form scrolls, the question's text is a stop the arrows scroll from. Between
  // the fields it would stand in the way to the next one, so there it needs an empty window.
  const reads =
    asking.window !== undefined &&
    (placed.some((one) => /^asking:(?:message|form:title|form:about)/.test(one.key)) ||
      !placed.some((one) => {
        const read = readDescription(one.description);
        return !ASKING_ACTIONS.has(one.key) && isControl(read.component, read.input);
      }));
  const rows = reads ? anchored(placed, ASKING_ANCHOR, "asking", focused) : placed;
  return {
    node: {
      key: ASKING_FORM,
      style: ORDINARY,
      description: describeNode<ReplAction>({
        key: ASKING_FORM,
        component: ASKING,
        input: {},
        children: rows.map((one) => one.description),
      }),
    },
    rows,
  };
}

/**
 * The same rows, with a request's command as a stop where focus was on its buttons.
 *
 * Only while neither button is offered in the window, or the command already has
 * focus. It asks for the focus they lose, unless this frame puts focus somewhere
 * else, and Right goes back to them. The window's own anchor stands in for a
 * command that is its first row by then.
 */
function commandStop(
  rows: readonly ReplChatPreparedRow[],
  found: readonly Described[],
  view: ReplView,
): readonly Described[] {
  const focused = view.focused;
  if (focused === undefined || found.some((one) => one.key === focused)) {
    return found;
  }
  const command = rows.find(
    (one) =>
      one.kind === "text" &&
      one.item.edge === true &&
      [":answer", ":delegate", COMMAND_STOP].some((part) => one.item.key + part === focused),
  );
  if (command?.kind !== "text") {
    return found;
  }
  const first = found.find((one) => readDescription(one.description).component === LINE);
  const key = command.item.key + COMMAND_STOP;
  if (focused !== key && found.some((one) => one.key === `${command.item.key}:answer`)) {
    return found;
  }
  return found.map((one) =>
    one.key === command.key && (focused === key || one !== first)
      ? readingStop(one, key, "chat", focused, {
          group: command.item.key,
          claims: focused !== key && focusClaim(view) === undefined,
        })
      : one,
  );
}

const COMMAND_STOP = ":command";

type ChatFacts = readonly (string | number | boolean | null | undefined)[];

function chatRowFacts(reading: ReplSidekickReading | undefined, showUsage: boolean): ChatFacts {
  const facts: (string | number | boolean | null | undefined)[] = [];
  for (const one of reading?.chat ?? []) {
    if (one.conversation !== reading?.reading) {
      continue;
    }
    facts.push(
      one.key,
      one.conversation,
      one.turn,
      one.kind,
      one.text,
      one.hasOutput,
      one.contextCompactions,
      one.failure,
      one.incomplete,
      showUsage ? one.usageLine : undefined,
      showUsage ? JSON.stringify(one.usageDetails) : undefined,
      one.automatic,
      one.request,
      one.retry?.conversation,
      one.retry?.message,
      one.origin?.kind,
      one.origin?.kind === "acp" ? one.origin.attachment : undefined,
    );
  }
  return facts;
}

function chatPermissionFacts(agent: ReplAgentReading): ChatFacts {
  const facts: (string | number | boolean | undefined)[] = [agent.requests.length];
  for (const request of agent.requests) {
    facts.push(
      request.key,
      request.turn,
      agent.turns.find((turn) => turn.key === request.turn)?.entry,
      request.command ?? headline(permissionMessage(request)),
      request.delegation?.state,
      request.delegation?.state === "failed" ? request.delegation.reason : undefined,
    );
  }
  for (const decision of agent.decisions) {
    facts.push(decision.entry, decision.request, decision.title, decision.choice, decision.by);
  }
  return facts;
}

function sameChatFacts(left: ChatFacts, right: ChatFacts): boolean {
  return (
    left === right || (left.length === right.length && left.every((one, at) => one === right[at]))
  );
}

// Scalar facts keep projected array identity and unrelated view state out of reuse.
function chatFacts(view: ReplView): readonly (string | number | boolean | null | undefined)[] {
  const reading = view.live.sidekick;
  const staging = chatStagingOf(view);
  const facts: (string | number | boolean | null | undefined)[] = [
    reading !== undefined,
    reading?.reading,
    reading?.agent,
    reading?.busy,
    reading?.current,
    reading?.refusal,
    reading?.savedRecovery?.id,
    reading?.savedRecovery?.text,
    recoveryRetryOf(view.state, view.live)?.key,
    ...(reading?.uncertainFeedback ?? []),
    view.state.showUsage === true,
    view.state.showUsage === true ? reading?.usageTotal : undefined,
    view.state.showUsage === true ? reading?.inspectUsage : undefined,
    reading?.setup?.phase,
    reading?.setup?.failure,
    staging?.pendingStatus?.text,
    staging?.pendingStatus?.total,
    staging !== undefined,
    staging?.inspection?.kind,
    staging?.inspection?.key,
    view.state.route.receipt,
    view.state.route.receipt === undefined ? undefined : view.state.route.tab,
    view.state.route.receipt === undefined ? undefined : view.state.linkedEntry,
  ];
  facts.push(undefined);
  for (const packet of staging?.feedback ?? []) {
    if (packet.conversation === reading?.reading) {
      facts.push(
        packet.key,
        packet.label,
        packet.exploration?.text,
        packet.roundDelivery?.entry,
        packet.roundDelivery?.message,
        packet.round?.key,
        packet.answers?.key,
        packet.startFailure,
        packet.entries.length,
      );
    }
  }
  facts.push(undefined);
  // Which Started rows can open their saved response before a result arrives.
  for (const one of staging?.started ?? []) {
    if (one.pending === true) {
      facts.push(one.key);
    }
  }
  const delivery = reading?.liveRoundDelivery;
  facts.push(
    undefined,
    reading === undefined ? undefined : exploringTurn(reading, staging?.pendingStatus)?.key,
    delivery?.conversation,
    delivery?.response,
    delivery?.entry,
    delivery?.message,
    reading?.pending?.response,
    ...(reading?.answered ?? []).map((one) => one.key),
  );
  const entriesByKey = new Map<string, ReplEntry>();
  if (staging !== undefined && staging.work.length > 1) {
    for (const entry of staging.model.entries) {
      if (!entriesByKey.has(entry.key)) {
        entriesByKey.set(entry.key, entry);
      }
    }
  }
  for (const one of staging?.work ?? []) {
    const entry =
      staging?.work.length === 1
        ? staging.model.entries.find((candidate) => candidate.key === one.entry)
        : entriesByKey.get(one.entry);
    facts.push(
      one.message,
      one.entry,
      one.settled,
      staging?.roundTotals.get(one.entry),
      staging?.waiting?.entry === one.entry ? staging.waiting.kind : undefined,
      view.state.showUsage === true ? one.usageLine : undefined,
      entry?.key,
      entry?.order,
      entry?.terminal?.status,
      entry?.terminal?.output,
      entry === undefined || staging === undefined
        ? undefined
        : workState(entry, staging.model, staging.live).word,
    );
  }
  const detail = staging?.componentActivity;
  if (detail !== undefined) {
    facts.push(detail.entry, detail.reply, detail.label, detail.time);
  }
  for (const slot of staging?.activity ?? []) {
    facts.push(slot.key, slot.entry, slot.identity, slot.label, slot.time);
  }
  facts.push(staging?.loopStopped, staging?.loopFailed);
  return facts;
}

export interface ReplChatPreparationStore {
  readonly sessions: ReplSessionPreparationStore;
  prepare(
    view: ReplView,
    renderer: ReplRenderer,
    room: number,
  ): Operation<Result<ReplChatSequence>>;
  materialize: typeof materializeChatRow;
}

export function createChatPreparationStore(
  cuts: ReplPlainFitStore,
  /**
   * The bodies the last composition formatted. A streamed delta changes one
   * reply, and only that one is formatted again.
   */
  formatted: ReplMarkdownStore = createMarkdownStore(),
): ReplChatPreparationStore {
  const prefixed = new WeakMap<readonly ReplMarkdownLine[], ReturnType<typeof prefixChatBody>>();
  const chatMarkdown: ChatMarkdown = {
    lines: (source, role, showDestinations, streamKey, settledDocument, terminalStyles) =>
      formatted.lines(source, role, showDestinations, streamKey, settledDocument, terminalStyles),
    prefix(source, role, lead, gutter) {
      const held = prefixed.get(source);
      if (
        held !== undefined &&
        held.role === role &&
        held.lead === lead &&
        held.gutter === gutter
      ) {
        return held;
      }
      const body = prefixChatBody(source, role, lead, gutter);
      prefixed.set(source, body);
      return body;
    },
  };
  let held:
    | {
        readonly facts: ChatFacts;
        readonly rowFacts: ChatFacts;
        readonly agent: ReplAgentReading;
        readonly permissions: ChatFacts;
        readonly projection: ReplSidekickReading["chat"] | undefined;
        readonly conversation: string | undefined;
        readonly showUsage: boolean;
        readonly room: number;
        readonly columns: number;
        readonly rows: number;
        readonly sequence: ReplChatSequence;
        readonly renderer: ReplRenderer;
        readonly prefix: SettledChatPrefix | undefined;
        readonly statusFits: ReadonlyMap<string, { text: string; tail: string; fitted: string }>;
        readonly timedRows: ReadonlyMap<string, TimedRow>;
      }
    | undefined;
  const tables: ReplTableLayouts = new WeakMap();
  let liveCuts:
    | {
        readonly renderer: ReplRenderer;
        readonly key: string;
        readonly lines: readonly Pick<ReplChatLine, "key" | "text">[];
      }
    | undefined;
  return {
    sessions: createSessionPreparationStore(),
    materialize: materializeChatRow,
    *prepare(view, renderer, room) {
      const facts = chatFacts(view);
      const previous =
        held?.renderer === renderer &&
        held.room === room &&
        held.columns === view.size.columns &&
        held.rows === view.size.rows
          ? held
          : undefined;
      const agent = view.live.agent;
      const permissions =
        previous?.agent === agent ? previous.permissions : chatPermissionFacts(agent);
      const reading = view.live.sidekick;
      const projection = reading?.immutableChat === true ? reading.chat : undefined;
      const conversation = reading?.reading;
      const showUsage = view.state.showUsage === true;
      const rowFacts =
        previous !== undefined &&
        projection !== undefined &&
        projection === previous.projection &&
        conversation === previous.conversation &&
        showUsage === previous.showUsage
          ? previous.rowFacts
          : chatRowFacts(reading, showUsage);
      if (
        previous !== undefined &&
        sameChatFacts(permissions, previous.permissions) &&
        sameChatFacts(rowFacts, previous.rowFacts) &&
        sameChatFacts(facts, previous.facts)
      ) {
        if (rowFacts !== previous.rowFacts || agent !== previous.agent) {
          held = { ...previous, agent, permissions, rowFacts, projection, conversation, showUsage };
        }
        return Ok(previous.sequence);
      }
      const chat = sidekickComposedRows(
        view.live.sidekick,
        chatStagingOf(view),
        view.state.showUsage === true,
        chatMarkdown,
      );
      formatted.settle();
      const fittedChat: ReplChatComposed[] = [];
      const statusFits = new Map<string, { text: string; tail: string; fitted: string }>();
      const timedRows = new Map<string, TimedRow>();
      for (const one of chat) {
        if (one.kind === "text" && one.total !== undefined) {
          let retained = previous?.timedRows.get(one.key);
          if (retained === undefined || !sameSettledChatItem(retained.composed, one)) {
            const fitted = yield* fitTimedRow(renderer, view.size, one, one.total, room);
            if (!fitted.ok) {
              return fitted;
            }
            retained = { composed: one, fitted: fitted.value };
          }
          timedRows.set(one.key, retained);
          fittedChat.push(retained.fitted);
        } else if (one.kind === "text" && one.short !== undefined) {
          let retained = previous?.statusFits.get(one.key);
          if (retained?.text !== one.text || retained.tail !== one.short) {
            const whole = yield* fitCells(renderer, view.size, one.text, "", room);
            if (!whole.ok) {
              return whole;
            }
            retained = {
              text: one.text,
              tail: one.short,
              fitted: whole.value.text === one.text ? one.text : one.short,
            };
          }
          statusFits.set(one.key, retained);
          fittedChat.push({
            ...one,
            text: retained.fitted,
            short: undefined,
            shortLines: undefined,
            // Each text has its own runs.
            lines: retained.fitted === one.text ? one.lines : one.shortLines,
          });
        } else if (one.kind === "text" && one.tail !== undefined) {
          let retained = previous?.statusFits.get(one.key);
          if (retained?.text !== one.text || retained.tail !== one.tail) {
            const fitted = yield* fitCells(renderer, view.size, one.text, one.tail, room);
            if (!fitted.ok) {
              return fitted;
            }
            retained = { text: one.text, tail: one.tail, fitted: fitted.value.text };
          }
          statusFits.set(one.key, retained);
          const line = one.lines?.length === 1 ? one.lines[0] : undefined;
          fittedChat.push({
            ...one,
            text: retained.fitted,
            tail: undefined,
            lines:
              line === undefined ? one.lines : [cutLine(line, retained.fitted, one.style.role)],
          });
        } else {
          fittedChat.push(one);
        }
      }
      const laid = yield* layChatTables(renderer, view.size, fittedChat, room, tables);
      if (!laid.ok) {
        return laid;
      }
      const previewIndex =
        reading?.busy === true
          ? reading.chat.findLastIndex(
              (item) =>
                item.conversation === conversation &&
                item.kind === "preview" &&
                item.incomplete !== true,
            )
          : -1;
      const preview = reading?.chat[previewIndex];
      const previewBody =
        preview === undefined
          ? undefined
          : laid.value.findLast(
              (item) => item.kind === "text" && item.key === `sidekick:${preview.key}`,
            );
      const request =
        previewBody === undefined
          ? undefined
          : reading?.chat.findLast(
              (item, at) =>
                at < previewIndex && item.conversation === conversation && item.kind === "person",
            );
      const boundaryKey = request === undefined ? undefined : `sidekick:${request.key}:gap`;
      const boundary =
        boundaryKey === undefined ? -1 : laid.value.findIndex((item) => item.key === boundaryKey);
      const retained = previous?.conversation === conversation ? previous?.prefix : undefined;
      let prefix =
        retained !== undefined &&
        boundaryKey === retained.boundary &&
        boundary === retained.items.length &&
        retained.items.every((item, at) => sameSettledChatItem(item, laid.value[at]))
          ? retained
          : undefined;
      const linesOf = (items: readonly ReplChatComposed[]) =>
        items.flatMap((one) => (one.kind === "text" ? chatLinesOf(one) : []));
      let changed = prefix === undefined ? laid.value : laid.value.slice(boundary);
      let lines = linesOf(changed);
      if (prefix !== undefined && lines.some((one) => prefix?.lineKeys.has(one.key))) {
        prefix = undefined;
        changed = laid.value;
        lines = linesOf(changed);
      }
      const live =
        previewBody?.kind === "text" && previewBody.lines?.every((line) => line.table === undefined)
          ? {
              renderer,
              key: previewBody.key,
              lines: chatLinesOf(previewBody).map(({ key, text }) => ({ key, text })),
            }
          : undefined;
      let append: { key: string; text: string; cuts: readonly ReplRowCut[] } | undefined;
      if (
        previous !== undefined &&
        live !== undefined &&
        liveCuts?.renderer === renderer &&
        liveCuts.key === live.key &&
        liveCuts.lines.length <= live.lines.length
      ) {
        const oldIndex = liveCuts.lines.length - 1;
        const old = liveCuts.lines[oldIndex];
        const next = live.lines[oldIndex];
        if (
          old !== undefined &&
          next !== undefined &&
          old.key === next.key &&
          liveCuts.lines
            .slice(0, oldIndex)
            .every((line, index) => line.text === live.lines[index].text) &&
          next.text.length > old.text.length &&
          next.text.startsWith(old.text)
        ) {
          const retained = cuts.held(old.text, room, view.size);
          if (retained !== undefined) {
            append = { key: next.key, text: old.text, cuts: retained };
          }
        }
      }
      liveCuts = undefined;
      // Prune before suspension too: a refused or cancelled fit owns no old candidates.
      // The prefix's text is still in this preparation even when fitPlain never sees it.
      const texts = prefix?.texts;
      const fittingCuts: ReplPlainFitStore =
        texts === undefined
          ? cuts
          : {
              ...cuts,
              settle(suffix, fitRoom, size) {
                cuts.settle(texts.concat(suffix), fitRoom, size);
              },
            };
      fittingCuts.settle(
        lines.map((one) => one.text),
        room,
        view.size,
      );
      let complete = false;
      try {
        const fitted = yield* fitPlain(renderer, view.size, lines, room, fittingCuts, append);
        if (!fitted.ok) {
          return fitted;
        }
        const sequence = chatSequence(changed, fitted.value, prefix);
        let nextPrefix = prefix;
        if (prefix === undefined && boundary > 0 && boundaryKey !== undefined) {
          const items = laid.value.slice(0, boundary);
          const prefixLines = linesOf(items);
          const lineKeys = new Set(prefixLines.map((one) => one.key));
          const suffix = lines.slice(prefixLines.length);
          const start = laid.value[boundary];
          const fittedStart = fitted.value.findIndex((one) => one.line === boundaryKey);
          const rowStart = sequence.rows.findIndex((one) =>
            one.kind === "text" ? one.item === start : one === start,
          );
          if (fittedStart >= 0 && rowStart >= 0 && !suffix.some((one) => lineKeys.has(one.key))) {
            const positions = new Map<string, number>();
            for (const item of items) {
              const position = sequence.positions.get(item.key);
              if (position !== undefined) {
                positions.set(item.key, position);
              }
            }
            nextPrefix = {
              boundary: boundaryKey,
              lineKeys,
              texts: [...new Set(prefixLines.map((one) => one.text))],
              items,
              rows: sequence.rows.slice(0, rowStart),
              fitted: fitted.value.slice(0, fittedStart),
              positions,
            };
          }
        }
        held = {
          renderer,
          prefix: nextPrefix,
          facts,
          rowFacts,
          agent,
          permissions,
          projection,
          conversation,
          showUsage,
          room,
          columns: view.size.columns,
          rows: view.size.rows,
          sequence,
          statusFits,
          timedRows,
        };
        liveCuts = live;
        complete = true;
        return Ok(sequence);
      } finally {
        if (!complete) {
          cuts.settle([], room, view.size);
          if (held?.prefix !== undefined) {
            held = { ...held, prefix: undefined };
          }
        }
      }
    },
  };
}

/** A row as it was composed, and as it was fitted beside its time. */
interface TimedRow {
  readonly composed: ReplChatComposed;
  readonly fitted: ReplChatComposed;
}

/**
 * One row with the time of whatever starts it at its right end.
 *
 * The time is drawn whole. The words give up what they need to: first for their
 * shorter spelling, then for the start of it. A note is never cut, because the
 * end of it is what it is there to say.
 */
function* fitTimedRow(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  one: Extract<ReplChatComposed, { kind: "text" }>,
  total: string,
  room: number,
): Operation<Result<ReplChatComposed>> {
  const width = room - total.length - 2;
  const role = one.style.role;
  const note = one.note;
  const spellings = [
    ...(note === undefined ? [] : [{ words: one.text, beside: note.text }]),
    { words: one.text, beside: "" },
    ...(one.short === undefined ? [] : [{ words: one.short, beside: "" }]),
  ];
  let words = "";
  let beside = "";
  let cells = 0;
  for (const spelling of spellings) {
    const whole = `${spelling.words}${spelling.beside}`;
    const fitted = yield* fitCells(renderer, size, whole, "", width);
    if (!fitted.ok) {
      return fitted;
    }
    const fits = fitted.value.text === whole;
    words = fits ? spelling.words : fitted.value.text;
    beside = fits ? spelling.beside : "";
    cells = fitted.value.cells;
    if (fits) {
      break;
    }
  }
  const gap = " ".repeat(Math.max(0, room - cells - total.length));
  const lines: ReplMarkdownLine[] = [
    {
      text: `${words}${beside}${gap}${total}`,
      runs: tokenRuns([
        { text: words, token: role },
        ...(note === undefined || beside === "" ? [] : [{ text: beside, token: note.token }]),
        { text: gap, token: role },
        { text: total, token: "metadata" },
      ]),
    },
  ];
  if (note !== undefined && beside === "") {
    const text = `${CONTROL_ROOM}${MARKER_ROOM}${note.text.replace(/^ · /, "")}`;
    lines.push({ text, runs: tokenRuns([{ text, token: note.token }]) });
  }
  return Ok(
    Object.freeze({
      ...one,
      text: lines.map((line) => line.text).join("\n"),
      lines,
      short: undefined,
      note: undefined,
      total: undefined,
    }),
  );
}

/**
 * A one-line row's runs once fitting has cut its text. What the two still
 * share keeps its runs, and what fitting put after that is in `role`.
 */
function cutLine(
  line: ReplMarkdownLine,
  fitted: string,
  role: ReplPresentationRole,
): ReplMarkdownLine {
  if (line.text === fitted) {
    return line;
  }
  let shared = 0;
  while (shared < fitted.length && fitted[shared] === line.text[shared]) {
    shared += 1;
  }
  const parts: ReplTokenRun[] = [];
  let at = 0;
  for (const run of line.runs) {
    if (at >= shared) {
      break;
    }
    parts.push({ text: run.text.slice(0, shared - at), token: run.token });
    at += run.text.length;
  }
  parts.push({ text: fitted.slice(shared), token: role });
  return { text: fitted, runs: tokenRuns(parts) };
}

/**
 * The chat with every written table laid out in the room it is drawn in.
 *
 * A table's lines are replaced by the rows {@link layoutTableAt} lays it out as,
 * behind the prefixes its first and second written rows were given, so a
 * table under a speaker's lead or inside a quote keeps them.
 */
function* layChatTables(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  composed: readonly ReplChatComposed[],
  room: number,
  tables: ReplTableLayouts,
): Operation<Result<readonly ReplChatComposed[]>> {
  const laid: ReplChatComposed[] = [];
  for (const one of composed) {
    if (one.kind !== "text" || one.lines?.some((each) => each.table !== undefined) !== true) {
      laid.push(one);
      continue;
    }
    const lines: ReplMarkdownLine[] = [];
    const source = one.lines;
    for (let at = 0; at < source.length; ) {
      const mark = source[at].table;
      if (mark === undefined) {
        lines.push(source[at]);
        at += 1;
        continue;
      }
      const table = yield* layoutTableAt(renderer, size, source, at, mark, room, tables);
      if (!table.ok) {
        return table;
      }
      lines.push(...table.value.lines);
      at = table.value.end;
    }
    laid.push(
      Object.freeze({
        ...one,
        text: lines.map((each) => each.text).join("\n"),
        lines: Object.freeze(lines),
      }),
    );
  }
  return Ok(laid);
}

/**
 * One drawn row of a composed chat item, with its origin over the first row.
 *
 * Only the first row of a marked item carries the mark, and only where the room
 * it was composed behind is still there: its continuations are set in to the
 * same column instead.
 */
function chatRow(
  key: string,
  label: string,
  runs: readonly ReplTokenRun[],
  one: { readonly style: ReplRowStyle; readonly mark?: ReplOriginMark },
  first: boolean,
): Described {
  const mark = one.mark;
  const room = CONTROL_ROOM + MARKER_ROOM;
  if (!first || mark === undefined || !label.startsWith(room)) {
    return line(key, label, one.style, runs);
  }
  const drawn = mark.text + label.slice(room.length);
  return line(
    key,
    CONTROL_ROOM + drawn,
    one.style,
    tokenRuns([
      { text: CONTROL_ROOM, token: one.style.role },
      { text: mark.text, token: mark.role },
      ...slicedRuns(runs, room.length, label.length),
    ]),
  );
}

/** Fit fixed recovery rows to the same inset and width as the conversation above them. */
export function* prepareInlineRecovery(
  renderer: ReplRenderer,
  view: ReplView,
  width: number,
): Operation<Result<readonly ReplChatListedRow[]>> {
  const reading = view.live.sidekick;
  if (
    !reading?.current ||
    width < 1 ||
    (reading.savedRecovery === undefined && view.state.recovering === undefined)
  ) {
    return Ok([]);
  }
  const rows: Extract<ReplChatComposed, { kind: "text" }>[] = [];
  const add = (
    key: string,
    label: string,
    role: ReplPresentationRole,
    action?: Readonly<Record<string, Json>>,
  ) => {
    rows.push({
      kind: "text",
      key: `sidekick:recovery:${key}`,
      text: label
        .split("\n")
        .map((part) => CONTROL_ROOM + MARKER_ROOM + part)
        .join("\n"),
      style: styleOf(role),
      ...(action === undefined ? {} : { action }),
    });
  };
  // The workspace draws these actions as filled buttons after the text; the
  // older layout keeps each one as a bracketed row in place.
  const workspace = staged(view) !== undefined;
  const buttons: ReplChatControl[] = [];
  const act = (
    key: string,
    label: string,
    legacy: string,
    action: Readonly<Record<string, Json>>,
  ) => {
    if (!workspace) {
      add(key, legacy, "action", action);
      return;
    }
    buttons.push({
      kind: "control",
      key: `sidekick:recovery:${key}`,
      label,
      action: { ...action, buttonGroup: RECOVERY_BUTTONS },
      style: styleOf("button-title"),
      button: true,
    });
  };
  const saved = reading.savedRecovery;
  const held = view.state.recovering;
  if (saved !== undefined && reading.conversation !== undefined) {
    add(
      `confirmation:${saved.id}`,
      "A saved recovery decision needs your confirmation.",
      "waiting",
    );
    if (held?.reference === undefined) {
      act(`use:${saved.id}`, "Use saved instruction", "[Use saved instruction]", {
        select: "use-saved-recovery",
        conversation: reading.conversation,
        decision: saved.id,
      });
    }
  }
  if (held !== undefined && held.conversation === reading.conversation) {
    if (held.reference !== undefined) {
      const reference = held.reference;
      add("command", `xmd repl --attach ${reference}`, "metadata");
      add("composition", `{sessionId: "${reference}"}`, "metadata");
      if (workspace) {
        rows.push({ kind: "text", key: "sidekick:recovery:save:space", text: "", style: ORDINARY });
        add("save:note", "Save this reference before you continue.", "output");
      }
      act("save", "Continue", "[saved reference; continue]", {
        select: "recovery-reference",
        accept: true,
        reference,
      });
      act("cancel", "Cancel", "[cancel switch]", {
        select: "recovery-reference",
        accept: false,
        reference,
      });
    } else if (reading.recovery) {
      if (held.refusal !== undefined) {
        // The spaces between this many words already fill the summary row.
        const summary = yield* fitCells(
          renderer,
          view.size,
          held.refusal.trim().split(/\s+/, width).join(" "),
          "",
          width - CONTROL_ROOM.length - MARKER_ROOM.length,
        );
        if (!summary.ok) {
          return summary;
        }
        add("refusal", summary.value.text, "failed-outcome");
      }
      if (held.canStartNewChat) {
        act(`new:${saved?.id ?? ""}`, "Start new chat", "[Start new chat]", {
          select: "start-new-chat",
          conversation: held.conversation,
          decision: saved?.id ?? "",
        });
      }
    }
  }
  const retry = buttons.length > 0 ? recoveryRetryOf(view.state, view.live)?.retry : undefined;
  if (retry !== undefined) {
    const own = chatRetry(retry);
    if (own.kind === "control") {
      buttons.unshift({ ...own, action: { ...own.action, buttonGroup: RECOVERY_BUTTONS } });
    }
  }
  if (rows.length === 0 && buttons.length === 0) {
    return Ok([]);
  }
  const fitted = yield* fitPlain(renderer, view.size, rows.flatMap(chatLinesOf), width);
  return fitted.ok
    ? Ok(chatSequence([...rows, ...recoveryButtons(buttons, width)], fitted.value).rows)
    : fitted;
}

/**
 * The keys of the recovery buttons a failure offers in the current chat, in
 * the order they are drawn. Continue and Cancel belong to a switch already
 * chosen, so they are not among them.
 */
function recoveryChoices(state: ReplState, live: Pick<ReplLive, "sidekick">): readonly string[] {
  const reading = live.sidekick;
  if (!reading?.current) {
    return [];
  }
  const saved = reading.savedRecovery;
  const held = state.recovering;
  const choices: string[] = [];
  if (saved !== undefined && reading.conversation !== undefined && held?.reference === undefined) {
    choices.push(`sidekick:recovery:use:${saved.id}`);
  }
  if (
    held !== undefined &&
    held.conversation === reading.conversation &&
    held.reference === undefined &&
    reading.recovery &&
    held.canStartNewChat
  ) {
    choices.push(`sidekick:recovery:new:${saved?.id ?? ""}`);
  }
  return choices;
}

/** The newest turn of the current chat, where it failed and its Retry joins recovery's buttons. */
function recoveryRetryOf(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
): ReplSidekickChatRow | undefined {
  const reading = live.sidekick;
  if (reading === undefined || recoveryChoices(state, live).length === 0) {
    return undefined;
  }
  const last = reading.chat.findLast(
    (item) =>
      item.conversation === reading.reading && item.kind !== "person" && item.kind !== "preview",
  );
  return last?.retry !== undefined && (last.kind === "incomplete" || last.failure !== undefined)
    ? last
    : undefined;
}

/** The group the recovery buttons share, so a row of them starts at the text's column. */
const RECOVERY_BUTTONS = "sidekick:recovery:buttons";

/**
 * Recovery's buttons after one blank row: side by side where the row holds
 * both, otherwise one to a row.
 */
function recoveryButtons(
  buttons: readonly ReplChatControl[],
  width: number,
): readonly ReplChatComposed[] {
  const [first, second, ...rest] = buttons;
  if (first === undefined) {
    return [];
  }
  const space = chatSpace("sidekick:recovery:space");
  const drawn = (one: ReplChatControl) => controlText(one.label, "both").length;
  const start = CONTROL_ROOM.length + MARKER_ROOM.length;
  if (second !== undefined && start + drawn(first) + BUTTON_GAP + drawn(second) <= width) {
    return [space, { ...first, companion: second }, ...rest];
  }
  // A group of its own each, so the layout gives each button its own row.
  return [
    space,
    ...buttons.map((one) => ({ ...one, action: { ...one.action, buttonGroup: one.key } })),
  ];
}

/**
 * The Sidekick pane's own controls, which stay put while its chat moves.
 *
 * Outside the window deliberately: a composer, a Send and the way back to the
 * current chat are not part of the reading, and a control that scrolled away
 * from whoever was reaching for it is the one thing this layout exists to
 * prevent.
 *
 * What is here depends on *which* chat is being read, and that is the whole of
 * read-only. The active association keeps every control it has; every other
 * saved chat is a reading of acknowledged history, so it has no composer, no
 * Send, no Retry, no Configure, no pending question and no Stop addressing it —
 * absent from the description rather than drawn and refused, because a control
 * a person cannot tell is inert is worse than no control.
 */
function sidekickControls(
  state: ReplState,
  reading: ReplSidekickReading | undefined,
  view: ReplView,
  claim: string | undefined,
  context: ReplPresentationContext,
): readonly Described[] {
  const items: Described[] = [];
  if (reading === undefined) {
    return items;
  }
  // The way back, wherever a selector is standing. It clears only that
  // selector: the pane stays selected, and the current message draft comes
  // back exactly as it was.
  if (state.route.sidekick !== undefined) {
    items.push(
      row(
        "sidekick:back",
        "[Back to current chat]",
        { select: "sidekick-back" },
        styleOf("action"),
      ),
    );
  }
  items.push(...(context.recovery ?? []).map((one) => materializeChatRow(one)));
  if (reading.refusal !== undefined || !reading.current) {
    // A history nobody can read has nothing to send into, and a chat this
    // Sidekick is not continuing is not a conversation anybody may continue.
    return items;
  }

  // What this conversation is with, and the way to change it. In the header,
  // because an agent and its settings are facts about the whole conversation
  // rather than about any one message in it.
  items.push(
    row(
      "sidekick:configure",
      `[configure ${reading.agent}]`,
      {
        select: "configure",
        ...(reading.conversation === undefined ? {} : { conversation: reading.conversation }),
      },
      styleOf("action"),
      { ...(claim === "sidekick:configure" ? { focus: true } : {}) },
    ),
  );
  // A question this conversation is waiting on an answer to, said in the pane
  // rather than opened over it. Arrival is an announcement: it takes no tab, no
  // focus and no History position, and opening the form is a separate
  // deliberate act — which is what this control is.
  const question = reading.question;
  if (question !== undefined) {
    items.push(line("sidekick:asking", `  ${reading.agent} has a question.`, styleOf("waiting")));
    items.push(
      row(
        "sidekick:answer",
        // Its own words rather than the footer's `[answer]`. An entry may be
        // asking at the same moment, and two controls reading the same thing
        // would leave a reader — and a pointer — unable to tell which question
        // they were reaching for.
        "[answer sidekick]",
        { select: "sidekick-question", question: question.key },
        styleOf("action"),
        { ...(claim === "sidekick:answer" ? { focus: true } : {}) },
      ),
    );
  }
  // Where a message is typed, named so the row says which of the two
  // destinations it is. It stays editable while the Sidekick is working: a
  // person composing their next question while a reply comes back is the
  // ordinary case, and what they type is not sent by the cycle finishing.
  const claiming = claim === "sidekick:message";
  items.push(
    field("sidekick:message", "> Message Sidekick: ", state.message, "message", styleOf("draft"), {
      field: MESSAGE_FIELD,
      caret: state.messageCaret,
      here: view.focused,
      block: true,
      ...(claiming ? { focus: true } : {}),
    }),
  );
  // The value itself, in the rows a width cut it into. One row for an empty
  // message, because the box a person types into is a place on the screen
  // whether or not anything is in it yet — and these are read, not reached:
  // the field above owns the value, the focus and the keyboard.
  for (const [at, own] of messageValueRows(context).entries()) {
    items.push(line(`sidekick:message:value:${at}`, own, styleOf("draft")));
  }
  if (reading.busy) {
    items.push(line("sidekick:working", `  ${reading.agent} is working...`, styleOf("waiting")));
    items.push(row("sidekick:stop", "[stop]", { select: "stop-sidekick" }, styleOf("action")));
  }
  items.push(row("sidekick:send", "[send]", { select: "send-message" }, styleOf("action")));
  return items;
}

/**
 * The state after somebody typed into the Sidekick's own message box.
 *
 * It touches neither the draft nor the takeover: the two texts have two owners,
 * and typing a question to the Sidekick is not taking the shared draft over.
 * The message is process-local and absent from the location, so nothing about
 * it is published.
 */
function messaging(state: ReplState, message: string): ReplTransition {
  return settled({
    ...state,
    message,
    refusal: undefined,
    revisions: edited(state.revisions, "message"),
  });
}

/** The state after the Sidekick filled the shared draft with exactly this. */
export function filled(
  state: ReplState,
  source: string,
  document?: ReplDocumentReading,
): ReplState {
  return Object.freeze({
    ...drafting(state, source, "sidekick").state,
    confirmingDiscard: false,
    draftCaret: undefined,
    draftOpen: source.length > 0 && !documentChosen(state, document),
  });
}

/** The state after the document's own control did what it says, with focus where it still works. */
export function documentControlled(
  state: ReplState,
  document: ReplDocumentReading | undefined,
  control: string,
  questionSent?: { readonly narrow: boolean },
): ReplState {
  if (questionSent !== undefined) {
    return Object.freeze({
      ...state,
      route: Object.freeze({
        ...state.route,
        ...(questionSent.narrow ? { view: "sidekick" as const } : {}),
        right: "sidekick",
        sidekick: undefined,
      }),
      sidekickTab: undefined,
      restore: Object.freeze({ kind: "message" }),
    });
  }
  if (control === "format") {
    return state;
  }
  if (document?.savingTo !== undefined) {
    return Object.freeze({
      ...state,
      restore: Object.freeze({ kind: "reveal" as const, key: DOCUMENT_ASK_INPUT }),
    });
  }
  if (
    (control === "ask-start" || control === "question-start" || control === "ask-again") &&
    document?.passage?.kind === "drafting"
  ) {
    return Object.freeze({
      ...state,
      restore: Object.freeze({ kind: "reveal" as const, key: DOCUMENT_ASK_INPUT }),
    });
  }
  if (control === "ask-send") {
    return Object.freeze({
      ...state,
      restore: Object.freeze({
        kind: "reveal" as const,
        key: document?.passage?.kind === "drafting" ? DOCUMENT_ASK_INPUT : DOCUMENT_INPUT,
      }),
    });
  }
  if (
    control === "ask-cancel" ||
    control === "ask-stop" ||
    control === "ask-dismiss" ||
    control === "ask-keep" ||
    control === "ask-apply"
  ) {
    return Object.freeze({
      ...state,
      restore: Object.freeze({
        kind: "reveal" as const,
        key: document === undefined ? "draft:new" : DOCUMENT_INPUT,
      }),
    });
  }
  if (
    (control === "save-open" || control === "drop-open") &&
    document !== undefined &&
    !document.prompting
  ) {
    return Object.freeze({
      ...state,
      restore: Object.freeze({
        kind: "reveal" as const,
        key: DOCUMENT_INPUT,
      }),
    });
  }
  const controls = document?.controls ?? [];
  const next = controls.some((one) => one.id === control && one.available)
    ? control
    : // The first choice of a question is the one that changes nothing.
      controls.find((one) => one.id === "keep")?.id;
  return Object.freeze({
    ...state,
    restore: Object.freeze({
      kind: "reveal" as const,
      key:
        document === undefined
          ? "draft:new"
          : next === undefined
            ? DOCUMENT_INPUT
            : `${DOCUMENT_CONTROL}${next}`,
    }),
  });
}

export function acceptedInstruction(state: ReplState, held: Instruction): ReplState {
  return Object.freeze({ ...state, ...acceptedMessage(held, state), refusal: undefined });
}

export function instructed(state: ReplState, held: Instruction): ReplState {
  return Object.freeze({
    ...state,
    ...acknowledgedInstruction(held, state),
    refusal: undefined,
  });
}

/**
 * Adopt a candidate route, or keep the one that works.
 *
 * Resolved against the model first: a route that selects nothing is not a view
 * with empty regions, it is a navigation that did not happen.
 */
function navigate(
  state: ReplState,
  model: ReplModel,
  candidate: ReplRoute,
  live: ReplLive,
): ReplTransition {
  const route = Object.freeze({ ...candidate });
  // Against `state`, because what a candidate route may name depends on what
  // this screen has selected: a `+permission` drawer resolves only while the
  // selected request is still pending, so whoever selects one navigates from the
  // state that already holds its key.
  const resolved = resolveLocation(model, route, availabilityOf(state, live));
  if (!resolved.ok) {
    return refuse(state, resolved.error.message);
  }
  const leavingEvent =
    state.inspection?.kind === "event" &&
    (route.surface !== state.route.surface ||
      route.view !== state.route.view ||
      route.right !== state.route.right ||
      route.scopes[0] !== state.route.scopes[0] ||
      route.tab !== state.route.tab ||
      route.step !== state.route.step ||
      route.at !== state.route.at ||
      route.sidekick !== state.route.sidekick);
  return settled({
    ...state,
    route,
    inspection:
      route.sidekick !== state.route.sidekick || leavingEvent ? undefined : state.inspection,
    ...(leavingEvent ? { conversationReturn: undefined } : {}),
    refusal: undefined,
  });
}

/**
 * The screen after Back or Forward showed this step, with the history at `at`.
 *
 * Only the place changes. The draft, the surface a narrow screen switches
 * between, the right-hand pane and a question drawn beside the screen stay as
 * they are. A document step shows the document the editor holds, which the
 * root has already opened when it was another one. A step at another history
 * position is adopted as a chosen position is, and verified where that reading
 * is projected; any other is resolved here, and one that no longer resolves
 * is refused with the history where it was.
 */
export function traveled(
  state: ReplState,
  model: ReplModel,
  live: ReplLive,
  destination: ReplDestination,
  at: number,
): ReplTransition {
  const place = destination.route;
  const candidate: ReplRoute = Object.freeze({
    ...state.route,
    scopes: place.scopes,
    at: place.at,
    inspect: place.inspect,
    tab: place.tab,
    step: place.step,
    receipt: place.receipt,
    session: place.session,
    sidekick: place.sidekick,
    document: undefined,
    documentLine: undefined,
    drawers: Object.freeze(
      state.route.drawers.filter(
        (drawer) => drawer.kind === "live-elicit" || drawer.kind === "live-permission",
      ),
    ),
    ...(destination.pane === "document" ? { surface: "entries" as const, view: undefined } : {}),
  });
  const routed =
    candidate.at === state.route.at
      ? navigate(state, model, candidate, live)
      : settled({ ...state, route: candidate, refusal: undefined });
  if (routed.state.refusal !== undefined || state.backForward === undefined) {
    return routed;
  }
  return settled({
    ...routed.state,
    ...choosingRoundPane(live.document, destination.pane),
    backForward: arrivedAt(state.backForward, at),
    inspection: routed.state.inspection?.kind === "event" ? undefined : routed.state.inspection,
    conversationReturn: undefined,
    historyPage: undefined,
    ...(destination.pane === "document"
      ? { restore: Object.freeze({ kind: "reveal" as const, key: DOCUMENT_INPUT }) }
      : {}),
  });
}

/** How a value reads in one line of a list. */
function summarize(value: Json): string {
  const written = JSON.stringify(cut(value)) ?? "null";
  return written.length <= SUMMARY_WIDTH ? written : `${written.slice(0, SUMMARY_WIDTH - 1)}…`;
}

/** How much of a value one line of a list shows. */
const SUMMARY_WIDTH = 20;

/**
 * The same value with every long string cut to more than a summary can show.
 *
 * A binding is as long as whatever the run bound to it, and a captured command
 * output is megabytes. Writing one out to keep its first twenty columns
 * allocated the whole of it, escapes and all, every time a frame was drawn —
 * which is on every keystroke as well as on every record.
 *
 * What a summary shows is unchanged, and that is a property of where the cut
 * is rather than of the shape of the value. Writing a string escapes each
 * character into one or more characters and never into none, so a string cut
 * to {@link SUMMARY_KEEP} characters writes at least that many — and
 * {@link SUMMARY_KEEP} is beyond the columns a summary keeps. A cut therefore
 * moves no character a reader sees, and a value that holds nothing long enough
 * to cut is written exactly as it was.
 */
function cut(value: Json): Json {
  if (typeof value === "string") {
    return value.length <= SUMMARY_KEEP ? value : value.slice(0, SUMMARY_KEEP);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cut);
  }
  const shorter: { [key: string]: Json } = {};
  for (const [key, member] of Object.entries(value)) {
    // Defined rather than assigned, as `detach()` defines the model's own
    // members: `shorter[key] = …` for the key `__proto__` reaches
    // `Object.prototype`'s inherited setter instead of creating a member, and
    // a value parsed from `{"__proto__":{…}}` would read as `{}`.
    Object.defineProperty(shorter, key, {
      value: cut(member),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return shorter;
}

/**
 * How much of one string a summary may need.
 *
 * Twice the columns it keeps, which is more than escaping can consume: the
 * summary keeps `SUMMARY_WIDTH - 1` characters of written text, and this many
 * characters of a string write as at least this many.
 */
const SUMMARY_KEEP = SUMMARY_WIDTH * 2;

/**
 * One long string as rows that fit, in order, losing nothing.
 *
 * Each row is padded to the full width. A renderer writes what changed, so a row
 * whose text got shorter would otherwise keep the tail of what used to be there —
 * and a location with somebody else's characters on the end of it is worse than
 * no location at all.
 */
function chunked(text: string, width: number): readonly string[] {
  if (width < 1) {
    // No surface to write on. A terminal too small to draw in draws a refusal
    // and nothing else, so this row is never placed — but it must still be a row.
    return [text];
  }
  const parts: string[] = [];
  for (let at = 0; at < text.length; at += width) {
    parts.push(text.slice(at, at + width).padEnd(width, " "));
  }
  return parts.length === 0 ? ["".padEnd(width, " ")] : parts;
}

/**
 * Whether the question that just closed stood in the Round editor's place.
 *
 * What comes back then is the draft somebody was in the middle of, rather than
 * the control that opened the question or the answer they just gave.
 */
function returnsToDraft(view: ReplView): boolean {
  const kind = view.state.restore?.kind;
  return (kind === "asked" || kind === "answered") && !modalOpen(view) && roundEditorVisible(view);
}

/**
 * Which control this frame requests focus for, because a drawer went.
 *
 * Resolved against what is mounted rather than stored: a request naming a row this
 * view does not draw would be focus asked for on behalf of nothing, and the
 * commit that honoured it would throw. So the request is silent for as long as the
 * row it names is not there — the answer's record has not been projected yet —
 * and the hint waits rather than being spent on nothing.
 */
/**
 * Focus asked for an editor's text while its question stands goes to Cancel:
 * the text is reached by answering, so a question is never left behind its editor.
 */
function answering(view: ReplView, key: string): string;
function answering(view: ReplView, key: string | undefined): string | undefined;
function answering(view: ReplView, key: string | undefined): string | undefined {
  if (key === "footer:input" && view.state.confirmingDiscard === true) {
    return DRAFT_DISCARD_CANCEL;
  }
  return key === DOCUMENT_INPUT && documentVisible(view) && view.live.document?.prompting === true
    ? `${DOCUMENT_CONTROL}keep`
    : key;
}

export function focusClaim(view: ReplView): string | undefined {
  const { state, selection, live } = view;
  if (state.restore === undefined || detailsOpen(view)) {
    return undefined;
  }
  if (state.restore.kind === "reveal" || state.restore.kind === "focus") {
    return answering(view, sideFocusKey(view, state.restore.key));
  }
  if (modalOpen(view) || state.restore.kind === "page") {
    return undefined;
  }
  if (returnsToDraft(view)) {
    return answering(view, "footer:input");
  }
  if (state.restore.kind === "asked") {
    return answerable(view) === undefined ? undefined : "footer:asked";
  }
  if (state.restore.kind === "message") {
    // Silent while the Sidekick is not the reading on screen — a claim naming a
    // row this view does not draw is focus asked for on behalf of nothing.
    const narrow = profileFor(view.size) === "narrow";
    const showing = narrow
      ? state.route.view === "sidekick"
      : (state.route.right ?? "sidekick") === "sidekick";
    return showing ? "sidekick:message" : undefined;
  }
  if (state.restore.kind === "sidekick-configure") {
    // Silent unless this pane is what the screen is showing, for the same
    // reason the opener beside it is: a claim naming a row this view does not
    // draw is focus asked for on behalf of nothing.
    return showingSidekick(view) ? "sidekick:configure" : undefined;
  }
  if (state.restore.kind === "sidekick-answer") {
    // The opener, while there is still a question to open and this frame draws
    // the chat it is in.
    return askingShown(view) === undefined ? undefined : "sidekick:answer";
  }
  if (state.restore.kind === "turn") {
    const turn = state.restore.turn;
    return chronology(view.model, live).some((candidate) => candidate.key === turn)
      ? `sessions:turn:${turn}`
      : undefined;
  }
  // The record this answer caused: one the history did not hold when the answer
  // was taken, holding exactly what was sent. Not the newest record — by the time
  // a frame can draw this row, another invocation may have settled after it.
  const known = new Set(state.restore.known);
  const answer = state.restore.answer;
  const caused = (selection.scope?.elicitations ?? []).find(
    (one) => !known.has(one.marker) && sameJson(one.answer, answer),
  );
  if (caused === undefined) {
    return undefined;
  }
  // A narrow frame has no inspection region, so the record's own row is not one
  // this screen offers. Focus goes to the entry that owns the record instead:
  // the control the reader can see, in the one outlet a narrow frame draws. The
  // claim stays silent while that outlet is showing the other surface, exactly as
  // it does for any row this view does not draw.
  if (profileFor(view.size) === "narrow") {
    if (staged(view) === undefined) {
      const owner = selection.entry?.key;
      return owner === undefined ? undefined : `entry:${owner}`;
    }
    return state.route.surface === "entries" && state.route.view !== "sidekick"
      ? "entries:heading"
      : undefined;
  }
  return `elicit:${caused.marker}`;
}

/**
 * The state after a commit settled focus.
 *
 * A restoration request is one request, not a standing one. It survives the frames
 * between the answer and its record — nothing can be focused that is not there
 * yet — and is spent by the commit that puts focus where it asked. Focus
 * traversal is not an action, so a request nobody retired would pull somebody back
 * after every Tab and traversal would never move.
 */
function withTabOffset(state: ReplState, id: string, from: number): ReplState {
  const tabOffsets = new Map(state.tabOffsets);
  tabOffsets.set(id, from);
  return Object.freeze({ ...state, tabOffsets });
}

/**
 * The state after the frame that placed a Round reveal.
 *
 * The request is spent whatever happened to it: it belonged to the tab visible
 * when the Round was chosen, so a frame without that tab leaves the tab's saved
 * place alone. Only a window the reveal actually moved keeps the move, through
 * the same rule a wheel scroll uses — so a group already in view, or a Round
 * with no group, leaves both the offset and following as they were, and a
 * Transcript moved above its newest rows stays where it was put.
 */
function roundRevealSettled(view: ReplView, state: ReplState, admission: ReplAdmission): ReplState {
  const spent: ReplState = Object.freeze({ ...state, roundReveal: undefined });
  const window = admission.windows.get(SESSIONS_WINDOW);
  if (
    window === undefined ||
    staged(view) === undefined ||
    window.from === standingSessionsOffset(view, window.total, window.capacity)
  ) {
    return spent;
  }
  return sessionsScrolledTo(spent, view.model, view.live, window, window.from);
}

export function focusSettled(
  view: ReplView,
  focused: string | undefined,
  /**
   * What the frame that satisfied the request admitted.
   *
   * Needed because a request can *move* a window to show the row it names, and
   * the move was computed from the request: spending the request without keeping
   * the move would scroll the catalog straight back and take the row focus has
   * just landed on off the screen. A caller with no committed frame to hand —
   * one asking only whether a request is spent — leaves it out.
   */
  admission?: ReplAdmission,
  previousFocus?: string,
): ReplState {
  let state = view.state;
  // A wheel can move the other side without taking keyboard focus. Only a
  // change of focus or an explicit press supersedes that choice.
  if (
    (focused === SOURCE_ANCHOR || focused === READING_ANCHOR) &&
    (focused !== previousFocus || focusClaim(view) === focused) &&
    sidesShown(view)
  ) {
    state = onSide(state, focused === SOURCE_ANCHOR ? "source" : "output");
  }
  const documentWindow = admission?.windows.get(documentWindowOf(view));
  if (documentWindow?.round !== undefined && documentWindow.capacity > 0) {
    const key = documentReadingKeyOf(view);
    if (documentWindow.from !== (state.viewports.readings[key] ?? 0)) {
      state = {
        ...state,
        viewports: {
          ...state.viewports,
          readings: { ...state.viewports.readings, [key]: documentWindow.from },
        },
      };
    }
  }
  const output = outputReadingKeyOf(view);
  if (
    admission?.windows.has(READING_WINDOW) === true &&
    state.viewports.outputFollowing?.[output] === undefined &&
    outputFollowing(view)
  ) {
    state = {
      ...state,
      viewports: {
        ...state.viewports,
        outputFollowing: { ...state.viewports.outputFollowing, [output]: true },
      },
    };
  }
  // The row this frame shows at the top of the Output, so the next frame finds
  // it again however many rows arrived above it.
  const outputWindow = admission?.windows.get(READING_WINDOW);
  const shown =
    outputWindow?.round?.rows[outputWindow.from] === undefined
      ? undefined
      : outputAnchorAt(outputWindow.round.rows, outputWindow.from);
  const held = state.viewports.outputAnchors?.[output];
  const panelEntry = outputPanelEntry(view);
  if (shown !== undefined && panelEntry !== undefined) {
    const running = outputRunning(view, panelEntry);
    const step =
      running.length === 1
        ? running[0]
        : running.length === 0
          ? held?.step
          : (held?.step ?? HELD_BY_PARALLEL);
    // An Output read from its first row, holding no place and following no
    // step, is where it opens anyway: nothing is kept for it.
    const opening = held === undefined && step === undefined && outputWindow?.from === 0;
    if (
      !opening &&
      (held?.row !== shown.row ||
        held.step !== step ||
        held.near?.row !== shown.near?.row ||
        held.near?.delta !== shown.near?.delta)
    ) {
      state = {
        ...state,
        viewports: {
          ...state.viewports,
          outputAnchors: Object.freeze({
            ...state.viewports.outputAnchors,
            [output]: { ...shown, ...(step === undefined ? {} : { step }) },
          }),
        },
      };
    }
  }
  const tabFrom = admission?.windows.get(SIDEKICK_TAB_WINDOW)?.from;
  if (
    tabFrom !== undefined &&
    state.sidekickTab !== undefined &&
    tabFrom !== (state.tabOffsets?.get(state.sidekickTab) ?? 0)
  ) {
    state = withTabOffset(state, state.sidekickTab, tabFrom);
  }
  const from = admission?.windows.get(DRAWER_WINDOW)?.from;
  if (
    from !== undefined &&
    (focused?.startsWith("drawer:value:") === true ||
      focused?.startsWith("drawer:choice:") === true) &&
    view.selection.drawers.at(-1)?.kind === "live-elicit" &&
    state.form.offset !== from
  ) {
    state = Object.freeze({ ...state, form: Object.freeze({ ...state.form, offset: from }) });
  }
  const asked = admission?.windows.get(ASKING_WINDOW)?.from;
  if (
    asked !== undefined &&
    focused?.startsWith("asking:") === true &&
    state.asking !== undefined &&
    state.asking.form.offset !== asked
  ) {
    state = Object.freeze({
      ...state,
      asking: Object.freeze({
        ...state.asking,
        form: Object.freeze({ ...state.asking.form, offset: asked }),
      }),
    });
  }
  if (state.roundReveal !== undefined && admission !== undefined) {
    state = roundRevealSettled(view, state, admission);
  }
  let nextState = state;
  if (focused !== undefined && focused.startsWith("sessions:") && staged(view) !== undefined) {
    const tab = conversationTabOf(state);
    const filterKey = transcriptFilterKeyOf(nextState.route);
    const prevFocus =
      tab === "sessions"
        ? nextState.conversationFocus?.sessions
        : nextState.conversationFocus?.transcript?.[filterKey];
    if (prevFocus !== focused) {
      nextState = Object.freeze({
        ...nextState,
        conversationFocus:
          tab === "sessions"
            ? Object.freeze({ ...nextState.conversationFocus, sessions: focused })
            : Object.freeze({
                ...nextState.conversationFocus,
                transcript: Object.freeze({
                  ...nextState.conversationFocus?.transcript,
                  [filterKey]: focused,
                }),
              }),
      });
    }
    if (admission !== undefined) {
      const win = admission.windows.get(SESSIONS_WINDOW);
      if (win !== undefined) {
        if (tab === "sessions") {
          if ((nextState.viewports.sessionsTab ?? 0) !== win.from) {
            nextState = Object.freeze({
              ...nextState,
              viewports: Object.freeze({
                ...nextState.viewports,
                sessionsTab: win.from,
              }),
            });
          }
        } else {
          const end = Math.max(0, win.total - win.capacity);
          const atBottom = win.from >= end;
          const currentFollowing = transcriptFollowingOf(nextState);
          const currentScroll = transcriptOffsetOf(nextState);
          if (currentScroll !== win.from || currentFollowing !== atBottom) {
            const nextSeen = { ...nextState.viewports.transcriptSeenTurns };
            if (atBottom) {
              delete nextSeen[filterKey];
            } else if (nextSeen[filterKey] === undefined) {
              nextSeen[filterKey] = transcriptRevisionOf(
                chronology(view.model, view.live),
                nextState.route.session,
              );
            }
            nextState = Object.freeze({
              ...nextState,
              viewports: Object.freeze({
                ...nextState.viewports,
                transcript: Object.freeze({
                  ...nextState.viewports.transcript,
                  [filterKey]: win.from,
                }),
                transcriptFollowing: Object.freeze({
                  ...nextState.viewports.transcriptFollowing,
                  [filterKey]: atBottom,
                }),
                transcriptSeenTurns: Object.freeze(nextSeen),
              }),
            });
          }
        }
      }
    }
  }
  const claim = focusClaim(view);
  if (nextState.restore === undefined) {
    return nextState;
  }
  if (claim === undefined || focused !== claim) {
    return nextState.restore.kind === "answered"
      ? nextState
      : Object.freeze({ ...nextState, restore: undefined });
  }
  // The reveal this frame presented, retained before the claim that caused it is
  // spent. Only a claim on a catalog row can have moved that window, and only
  // the window's own admitted start is kept — the offset this process holds
  // becomes the one a person is actually looking at, so the next frame asks the
  // same question and gets the same answer without a claim to ask it for.
  const revealed =
    claim.startsWith("entry:") || claim.startsWith("scope:")
      ? admission?.windows.get(ENTRIES_WINDOW)?.from
      : undefined;
  const entries =
    revealed === undefined || revealed === nextState.viewports.entries
      ? nextState.viewports
      : Object.freeze({ ...nextState.viewports, entries: revealed });
  const moved =
    slotOf(claim) === "bindings" ? admission?.windows.get(BINDINGS_WINDOW)?.from : undefined;
  const viewports =
    moved === undefined
      ? entries
      : Object.freeze({
          ...entries,
          readings: Object.freeze({
            ...entries.readings,
            [bindingsReadingKeyOf(nextState)]: moved,
          }),
        });
  if (nextState.restore.kind === "reveal" && admission !== undefined) {
    if (claim.startsWith("queue:")) {
      return Object.freeze({
        ...nextState,
        restore: undefined,
        viewports: {
          ...viewports,
          queue: admission.windows.get(QUEUE_WINDOW)?.from ?? viewports.queue,
        },
      });
    }
    if (claim.startsWith("sessions:")) {
      const from = admission.windows.get(SESSIONS_WINDOW)?.from;
      if (staged(view) !== undefined && conversationTabOf(nextState) === "transcript") {
        const filterKey = transcriptFilterKeyOf(nextState.route);
        return Object.freeze({
          ...nextState,
          restore: undefined,
          viewports: Object.freeze({
            ...nextState.viewports,
            transcript: Object.freeze({
              ...nextState.viewports.transcript,
              [filterKey]: from ?? nextState.viewports.transcript?.[filterKey] ?? 0,
            }),
          }),
        });
      }
      if (staged(view) !== undefined && conversationTabOf(nextState) === "sessions") {
        return Object.freeze({
          ...nextState,
          restore: undefined,
          viewports: Object.freeze({
            ...nextState.viewports,
            sessionsTab: from ?? nextState.viewports.sessionsTab ?? 0,
          }),
        });
      }
      return Object.freeze({
        ...nextState,
        restore: undefined,
        viewports: {
          ...viewports,
          sessions: from ?? viewports.sessions,
        },
      });
    }
    if (claim.startsWith("drawer:")) {
      const from = admission.windows.get(DRAWER_WINDOW)?.from;
      if (from !== undefined) {
        const open = nextState.route.drawers.at(-1);
        const key = open === undefined ? undefined : readingKeyOf(nextState, open);
        return Object.freeze({
          ...nextState,
          restore: undefined,
          inspection:
            open === undefined &&
            presentedInspection(view) !== undefined &&
            nextState.inspection !== undefined
              ? { ...nextState.inspection, offset: from }
              : nextState.inspection,
          viewports: {
            ...viewports,
            configure: presentedConfiguring(view) === undefined ? viewports.configure : from,
            permission: open?.kind === "live-permission" ? from : viewports.permission,
            readings:
              key === undefined ? viewports.readings : { ...viewports.readings, [key]: from },
          },
        });
      }
    }
  }
  return Object.freeze({ ...nextState, restore: undefined, viewports });
}

/** Every answer this history already holds, wherever in its entries it holds it. */
function retainedAnswers(model: ReplModel): readonly string[] {
  const markers: string[] = [];
  const walk = (scope: ReplScope): void => {
    for (const elicitation of scope.elicitations) {
      markers.push(elicitation.marker);
    }
    for (const child of scope.scopes) {
      walk(child);
    }
  };
  for (const entry of model.entries) {
    walk(entry.scope);
  }
  return Object.freeze(markers);
}

/** Whether two Json values are the same value, whatever order they were written in. */
function sameJson(left: Json, right: Json): boolean {
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return left === right;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((member, index) => sameJson(member, right[index] ?? null));
  }
  const names = Object.keys(left);
  if (names.length !== Object.keys(right).length) {
    return false;
  }
  return names.every((name) => {
    const mine = left[name];
    const theirs = right[name];
    return mine !== undefined && theirs !== undefined && sameJson(mine, theirs);
  });
}

/**
 * Two columns saying whether this row is the one being read.
 *
 * Its own channel, beside the focus highlight rather than sharing it: focus is where
 * the next keystroke goes and selection is what the screen is showing, and a
 * reader who has tabbed away from the entry they are reading still needs to know
 * which one that is. Driven by the resolved route, so it survives focus moving,
 * a background repaint and a resize.
 */
function selected(on: boolean): string {
  return on ? "* " : "  ";
}

/** How a tab is described: as wide as its name, with a line under the open one. */
const VIEW_TAB = Object.freeze({ inline: true, kind: "tab" } as const);

/** What follows a tab's label while the Sidekick asks something behind it. */
const QUESTION_MARK = " ?";

/** What follows the Sidekick's label while its newest failure has not been seen. */
const FAILURE_MARK = " ×";

/** That label with the failure mark in the failure colour. */
function failureRuns(label: string, token: ReplPresentationRole): readonly ReplTokenRun[] {
  return tokenRuns([
    { text: label, token },
    { text: FAILURE_MARK, token: "failed-outcome" },
  ]);
}

/** That tab's label with the mark in the waiting colour. */
function askingRuns(label: string, token: ReplPresentationRole): readonly ReplTokenRun[] {
  return tokenRuns([
    { text: label, token },
    { text: QUESTION_MARK, token: "waiting" },
  ]);
}

/**
 * The word beside Pause for a live entry, or none when Pause has no place.
 *
 * Playing expansion says nothing: the control alone is the whole offer, and a
 * word reporting that expansion is working is a word that is always there.
 */
function expansionState(expansion: ExpansionState): string | undefined {
  return expansion === "playing" ? "" : expansion;
}

/**
 * The word beside Pause for a submission still being prepared.
 *
 * `preparing` while nobody has asked it to stop, and `pausing` once somebody
 * has — the same word a live walk that has been asked and has not yet stopped
 * uses, because it is the same situation: the request stands and nothing is
 * held yet. What a person reads does not change under them when the entry they
 * asked to stop finally starts.
 */
function preparingState(preparing: ReplPreparing | undefined): string | undefined {
  if (preparing === undefined) {
    return undefined;
  }
  return preparing.requested ? "pausing" : "preparing";
}

/**
 * What the execution is doing, and what that means for submitting.
 *
 * One value, because the sentence a person reads and the decision about whether
 * a standing refusal still applies are the same judgement. Two functions each
 * deciding it separately is how a screen comes to say "Ready for Round 2" above
 * a refusal explaining that Entry 1 has not finished.
 */
export type ReplReadiness =
  /** Frozen at an earlier position: nothing here submits, whatever the head does. */
  | { readonly kind: "history" }
  /** No entry and nothing running. */
  | { readonly kind: "first" }
  | { readonly kind: "running"; readonly order: number }
  | { readonly kind: "answer"; readonly order: number }
  | { readonly kind: "permission"; readonly order: number }
  /** Admitted, no outcome, and nothing running it. Nothing may follow. */
  | { readonly kind: "unfinished"; readonly order: number }
  /** The close is recorded and the task that produced it is still unwinding. */
  | { readonly kind: "settling"; readonly order: number }
  | { readonly kind: "ready"; readonly next: number };

/**
 * Read it from both halves: the file, and this process.
 *
 * Derived on the way to a frame and nothing more. It is in no location and no
 * record — a screen that explained itself differently would still be the same
 * execution.
 */
export function readinessOf(view: ReplView): ReplReadiness {
  const { state, model, live } = view;
  if (state.route.at !== undefined) {
    // A frozen position first, before any live fact is read. What the head is
    // doing is not a fact about the prefix being inspected, and a reading that
    // borrowed it would describe an execution this view is not of.
    return { kind: "history" };
  }
  const entries = model.entries;
  const last = entries[entries.length - 1];
  if (last === undefined) {
    return { kind: "first" };
  }
  const order = last.order;
  if (!model.settled) {
    const wait = pendingWaits(live)[0];
    if (wait !== undefined) {
      return { kind: wait.kind, order };
    }
    // Admitted, no outcome, nothing running it: whatever was doing the work is
    // gone and the file still says the entry never finished. The Journal decides
    // that, so no successor can start however idle this looks.
    return live.running ? { kind: "running", order } : { kind: "unfinished", order };
  }
  // The outcome is recorded. Whether anything may follow it is still the live
  // half's to answer: the close is appended while the task that produced it is
  // unwinding, and a submission taken in that window has nowhere to go.
  return live.running ? { kind: "settling", order } : { kind: "ready", next: order + 1 };
}

/** What the running Round has asked a person for and not been given. */
type ReplRoundWait =
  | { readonly kind: "answer"; readonly started?: number }
  | {
      readonly kind: "permission";
      readonly started?: number;
      readonly request: ReplLivePermission;
    };

/**
 * The question and the permission request a Round is held by, the older first.
 *
 * The row that names the wait, the marks beside the Round and the button that
 * opens it all read this one order, so the button opens what the row names. A
 * start this process did not see cannot be compared, and then the question leads.
 */
function pendingWaits(live: ReplLive): readonly ReplRoundWait[] {
  const waits: ReplRoundWait[] = [];
  if (live.question !== undefined) {
    waits.push({ kind: "answer", started: live.question.started });
  }
  const request = live.agent.requests[0];
  if (request !== undefined) {
    waits.push({ kind: "permission", started: request.started, request });
  }
  const [first, second] = waits;
  return first?.started !== undefined &&
    second?.started !== undefined &&
    second.started < first.started
    ? [second, first]
    : waits;
}

/** What `entry` waits on as its marks say it, unless a pause already speaks for it. */
function roundWait(entry: ReplEntry, view: ReplView): ReplRoundWait | undefined {
  return view.live.running &&
    view.state.route.at === undefined &&
    entry.terminal === undefined &&
    entry.key === view.model.entries.at(-1)?.key &&
    !holding(entry, view)
    ? pendingWaits(view.live)[0]
    : undefined;
}

/**
 * What the timeline's Answer opens in this frame, or none.
 *
 * An open workspace modal offers its waiting permission. Otherwise, the
 * older request that is not already on the screen. While the Round's
 * question is open in the workspace, only a permission request waiting beside it.
 */
function answerable(view: ReplView): ReplRoundWait | undefined {
  if (view.state.route.at !== undefined) {
    return undefined;
  }
  const waits = pendingWaits(view.live);
  if (staged(view) !== undefined && modalOpen(view) && !drawerBeside(view)) {
    return permissionRequested(view) === undefined
      ? undefined
      : waits.find((wait) => wait.kind === "permission");
  }
  return waits.find((wait) =>
    wait.kind === "answer"
      ? staged(view) === undefined || !questionOpen(view)
      : permissionRequested(view) !== undefined &&
        (staged(view) !== undefined || !questionOpen(view)),
  );
}

/** Whether this readiness is one a submission would be admitted into. */
export function admitsSubmission(readiness: ReplReadiness): boolean {
  return readiness.kind === "first" || readiness.kind === "ready";
}

/**
 * The state, as one phrase.
 *
 * First in the row, and before any key guidance, because the row is as wide as
 * the terminal and the terminal decides where it stops: a sentence truncated
 * after "Round 1 running" still told somebody the thing they could not have
 * worked out, while one truncated after "Tab regions Alt↑↓" told them what the
 * keys do and left them pressing Enter at an entry that cannot accept it.
 */
function statePhrase(readiness: ReplReadiness, narrow: boolean): string {
  switch (readiness.kind) {
    case "history":
      return "History";
    case "first":
      return "Ready for Round 1";
    case "running":
      return `Round ${readiness.order} running`;
    case "answer":
      // `question` rather than `waiting for an answer` where the row is 72
      // columns: thirteen columns back, which is the difference between the
      // movement hint being on the screen and being off it.
      return narrow
        ? `Round ${readiness.order} question`
        : `Round ${readiness.order} waiting for an answer`;
    case "permission":
      return narrow
        ? `Round ${readiness.order} permission`
        : `Round ${readiness.order} waiting for permission`;
    case "unfinished":
      return `Round ${readiness.order} unfinished`;
    case "settling":
      return `Round ${readiness.order} settling`;
    case "ready":
      return `Ready for Round ${readiness.next}`;
  }
}

/**
 * What that state means for the keys, when it means anything.
 *
 * Only the facts a person acts on. A state whose keys work the ordinary way adds
 * nothing here, because a row explaining every state at every moment is one
 * nobody reads.
 */
function stateAdvice(
  readiness: ReplReadiness,
  narrow: boolean,
  /** Whether the list a request is answered from is drawn on this frame. */
  shown: boolean,
): string | undefined {
  switch (readiness.kind) {
    case "history":
      // Named without its brackets: a bracketed label in prose reads as a
      // control, and a person — or a pointer looking for one — would try to
      // activate a sentence.
      return narrow
        ? "Enter unavailable · activate live"
        : "Enter unavailable · activate live to return to the head";
    case "first":
    case "ready":
      return undefined;
    case "running":
      return narrow ? "Enter unavailable" : "Enter unavailable until it finishes";
    case "answer":
      return "activate answer";
    case "permission":
      // Named, not routed to: saying where a request is answered is not the
      // same as going there. Where this frame already draws that list — the
      // staged composition gives it a column of its own — the request is in
      // front of the person and the name of a surface to open would name a
      // control this screen does not have. What is left to say is that the row
      // is a thing to act on.
      return shown ? "activate the request" : "open Sessions";
    case "unfinished":
      return narrow ? "no successor" : "no successor can start";
    case "settling":
      return narrow ? "Enter unavailable" : "Enter unavailable until teardown finishes";
  }
}

/**
 * The state as a drawer says it.
 *
 * A drawer is already the thing that is waiting, so the sentence above it does
 * not have to describe the waiting — it has to name which entry, and leave the
 * row enough columns for the keys. `Round 1 question` instead of `Round 1
 * waiting for an answer` is thirteen columns back, which is the difference
 * between `Esc closes` being on a 72-column screen and being off it.
 */
function drawerState(view: ReplView, readiness: ReplReadiness): string {
  const open = view.selection.drawers[view.selection.drawers.length - 1];
  const order = "order" in readiness ? readiness.order : undefined;
  if (order !== undefined && open?.kind === "live-elicit") {
    return `Round ${order} question`;
  }
  if (order !== undefined && open?.kind === "live-permission") {
    return `Round ${order} permission`;
  }
  // The compact spelling at every size, because a drawer is already the thing
  // that is waiting: what the row still has to name is which entry.
  return statePhrase(readiness, true);
}

/**
 * What Enter does on the node that actually holds focus.
 *
 * Classified by the focused node first, and by the drawer it sits in only after
 * every node it could be has been ruled out. The order is the whole point: a
 * permission drawer reparents the footer's own way out into itself, so asking
 * the *drawer* what Enter does would tell somebody standing on
 * `[exit]` that Enter decides a permission — and the next thing they do is press
 * it. A drawer's ring is not all one kind of control, so neither is this answer.
 */
function primaryAction(view: ReplView, narrow: boolean): string {
  const focused = focusClaim(view) ?? view.focused;
  if (focused?.endsWith(":anchor")) {
    return "Enter does nothing";
  }
  if (focused === "footer:exit" || focused === DETAILS_EXIT) {
    return "Enter exits";
  }
  if (focused === DETAILS_BUTTON) {
    return "Enter opens details";
  }
  if (focused === "drawer:configure:agent" || focused === "drawer:configure:apply") {
    return "Enter applies";
  }
  if (
    focused === "drawer:close" ||
    focused === "drawer:configure:close" ||
    focused === ASKING_CLOSE
  ) {
    return "Enter closes";
  }
  if (focused !== undefined && focused.startsWith("drawer:permission:choice:")) {
    // An option the provider offered. Taking it settles the request, and only a
    // control that is one of those may say so.
    return "Enter decides";
  }
  if (focused?.startsWith("asking:choice:") || focused?.startsWith("drawer:choice:")) {
    // One offered value. Taking it fills the field rather than answering the
    // question, which still needs submitting.
    const place = focused.startsWith("asking:") ? "asking" : "drawer";
    const form = shownForm(view, place);
    if (form?.form.authored === true) {
      const box = form.form.fields.find(
        (one) => one.checkbox === true && focused === controlKey(one, form.held.values, place),
      );
      return box === undefined
        ? "Enter chooses"
        : form.held.values[box.name] === CHECKED
          ? "Space unchecks"
          : "Space checks";
    }
    return letsGo(view, focused) ? "Enter clears" : "Enter chooses";
  }
  if (
    (focused?.startsWith("drawer:value:") && shownForm(view, "drawer")?.form.authored) ||
    (focused?.startsWith("asking:value:") && shownForm(view, "asking")?.form.authored)
  ) {
    return "Enter goes on";
  }
  if (
    focused === FORM_SUBMIT ||
    focused === ASKING_SUBMIT ||
    (focused !== undefined && /^(?:drawer|asking):(?:field|value):/.test(focused))
  ) {
    // The field the answer is typed into, the row that names it, and the control
    // that sends it: all three are how this question gets answered.
    return "Enter answers";
  }
  // Nothing more specific is known about this node, so this says only what is
  // true of every control. Pointer equivalence is worth saying where there is
  // room for it, and the narrow row has other things to spend those columns on.
  return narrow ? "Enter activates" : "Enter or click activates";
}

/** Whether activating this option takes it back out of the field it is in. */
function letsGo(view: ReplView, focused: string): boolean {
  const place = focused.startsWith("asking:") ? "asking" : "drawer";
  const asking = place === "asking" ? askingShown(view) : undefined;
  const question = asking?.question ?? view.live.question;
  const held = asking?.held.form ?? view.state.form;
  return (
    question?.form.fields.some(
      (one) =>
        one.choices !== undefined &&
        // Saying so would say which option a protected field holds.
        one.secret !== true &&
        focused === formOptionKey(one.name, held.values[one.name] ?? "", place) &&
        !requiredNow(question.form, held.values, one),
    ) === true
  );
}

/** What joins the parts of the guidance row. */
const GUIDANCE_SEPARATOR = " · ";

/** One part of the guidance row, and whether the row may be drawn without it. */
interface GuidancePart {
  readonly text: string;
  /** A part the row must carry: it is dropped only if nothing else can go. */
  readonly required?: true;
}

/**
 * One row, assembled so that what it must say is what survives.
 *
 * The parts are given in the order they are read, and an optional one is kept
 * only while the row still fits with every required part that follows it. So a
 * row that cannot hold everything loses its least important fact by decision
 * here, in its proper place, rather than its last characters by accident in the
 * renderer — which would cut `Esc closes` in half and leave nothing to say it
 * had been there.
 *
 * It takes a width rather than a size class because the arithmetic has to be
 * total: the parts hold an entry number, so a composition that fits for `Entry 1`
 * is a column longer for `Entry 10`, and this has to keep its promise for an
 * execution of any length.
 */
function fitted(width: number, parts: readonly GuidancePart[]): string {
  const kept: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.required === true) {
      kept.push(part.text);
      continue;
    }
    const after = parts
      .slice(index + 1)
      .filter((one) => one.required === true)
      .map((one) => one.text);
    const candidate = [...kept, part.text, ...after].join(GUIDANCE_SEPARATOR);
    if (candidate.length <= width) {
      kept.push(part.text);
    }
  }
  const said = kept.join(GUIDANCE_SEPARATOR);
  // A floor, not a policy. Choosing the vocabulary by room is what keeps the
  // required parts whole, and the supported sizes never come here. What this
  // refuses is the one outcome that is worse than a shortened sentence: a row
  // longer than its own width, which this engine does not clip but writes over
  // the row beneath.
  return said.length <= width ? said : fitLine([{ text: said, elide: true }], width);
}

/** What the row cannot be drawn without, at the length it would be drawn at. */
function requiredLength(parts: readonly GuidancePart[]): number {
  return parts
    .filter((part) => part.required === true)
    .map((part) => part.text)
    .join(GUIDANCE_SEPARATOR).length;
}

export function drawerGuidance(view: ReplView): string {
  return [
    primaryAction(view, profileFor(view.size) === "narrow"),
    "Esc closes",
    "Tab regions Alt↑↓",
    (focusClaim(view) ?? view.focused)?.endsWith(":anchor")
      ? "Up/Down reads one row; PageUp/PageDown reads a page; Home/End reaches the bounds."
      : "In Content: PageUp/PageDown reads more content. Arrows and Home/End keep editing a field.",
    "Wheel scrolls the reading under your pointer, three displayed rows per tick. It stops before hiding the focused control.",
  ].join(GUIDANCE_SEPARATOR);
}

export function guidanceSentence(view: ReplView): string {
  const narrow = view.size.columns <= NARROW.columns;
  return guidanceParts(view, readinessOf(view), narrow)
    .map((part) => part.text)
    .join(GUIDANCE_SEPARATOR);
}

/**
 * The parts of the guidance row, in the order they are read.
 *
 * `compact` chooses the shorter of the two vocabularies this row already has.
 * It is a question about room rather than about the terminal: the same screen
 * can want the long phrases in one region and the short ones in another.
 *
 * What never moves is the order: the state, then what focus actually does, then
 * the way out, then movement.
 */
function guidanceParts(
  view: ReplView,
  readiness: ReplReadiness,
  compact: boolean,
): readonly GuidancePart[] {
  // Reconciliation honors this claim before drawing. Fitting the old owner's
  // help would move controls again when the focus refresh follows this frame.
  const focused = focusClaim(view) ?? view.focused;
  const modal = modalOpen(view);
  const editing = focused === undefined || focused === "footer:input";
  const narrow = view.size.columns <= NARROW.columns;
  const move: GuidancePart = { text: "Tab regions Alt↑↓" };
  const anchor = focused?.endsWith(":anchor") === true;
  const scrolling: GuidancePart[] = [];
  if (anchor) {
    scrolling.push({
      text: "Up/Down reads one row; PageUp/PageDown reads a page; Home/End reaches the bounds.",
    });
  }
  if (modal && !anchor) {
    scrolling.push({
      text: "In Content: PageUp/PageDown reads more content. Arrows and Home/End keep editing a field.",
    });
  }
  if (anchor || modal) {
    scrolling.push({
      text: "Wheel scrolls the reading under your pointer, three displayed rows per tick. It stops before hiding the focused control.",
    });
  }
  if (modal) {
    // A drawer holds focus, so `Esc closes` is required and movement is not: Tab
    // is discoverable by pressing it, and being shut inside a modal whose way out
    // was cut from the row is not. The state stays, because a question does not
    // stop an entry from running and a reader still needs to know that it is.
    return [
      { text: drawerState(view, readiness), required: true },
      { text: primaryAction(view, compact), required: true },
      { text: "Esc closes", required: true },
      move,
      ...scrolling,
    ];
  }
  const state: GuidancePart = { text: statePhrase(readiness, compact), required: true };
  if (!editing) {
    // No word here about submitting. Enter activates the control that has focus,
    // so a row explaining why Enter cannot submit would describe a key this node
    // does not use that way. The way back to the draft is required — it is the
    // one thing this screen used to say nothing about at all.
    return [
      state,
      { text: primaryAction(view, compact), required: true },
      move,
      { text: compact ? "Tab to draft" : "Tab to the draft to type", required: true },
      ...scrolling,
    ];
  }
  const advice = stateAdvice(readiness, compact, staged(view) !== undefined && !narrow);
  const said: GuidancePart[] =
    advice === undefined ? [state] : [state, { text: advice, required: true }];
  if (readiness.kind === "history") {
    // The draft survives a frozen position and stays editable, but the fact a
    // person needs here is the way back to the head rather than that typing
    // works. The draft row below is visibly holding their text either way.
    return [...said, move];
  }
  const enter: GuidancePart[] =
    staged(view) !== undefined
      ? [{ text: "Enter adds a line · Tab to Send", required: true }]
      : admitsSubmission(readiness)
        ? [{ text: "Enter submits", required: true }]
        : [];
  return [...said, ...enter, { text: "Type here" }, move];
}

/**
 * Describe the whole screen, for one measured frame.
 *
 * One flat set with keyed children for the drawer, because layout is not
 * nesting: where a row appears is the layout's decision, and the only nesting
 * that matters to the tree is what a modal must contain.
 *
 * The descriptions and the constraints that place them come from `presentationFor`
 * in one walk. This is the same walk asked only for the tree, which is what a
 * caller reconciling without drawing wants.
 */
export function describeApplication(
  view: ReplView,
  context: ReplPresentationContext,
): readonly ReplDescription<ReplAction>[] {
  return presentationFor(view, context).descriptions;
}

/**
 * One reading's rows, and what every one of them means.
 *
 * `rows` is every `Described` this screen built, nested drawer content included,
 * so the style a row was given is available wherever that row's box is made.
 * `items` is the top-level set, in order, which is what the tree reconciles.
 */
interface DescribedScreen {
  readonly items: readonly Described[];
  readonly rows: readonly Described[];
}

/** The key of the first body row of the Error details, which a press on that body selects from. */
export const ERROR_DETAILS_LINE = "refusal:details:line:";

/**
 * Whether focus is on none of this page's actions, so the first one takes it.
 *
 * Returning from the details lands there too, because the control that opened
 * them is gone while they are open.
 */
function claimsFirstAction(view: ReplView): boolean {
  return view.focused === undefined || !view.focused.startsWith("refusal:actions:");
}

/** The Error details: the top bar, the title with Close, and the body that scrolls. */
function errorDetailsRows(
  view: ReplView,
  details: ReplErrorDetails,
  context: ReplPresentationContext,
): readonly Described[] {
  const body = context.errorDetails ?? [];
  const page = errorDetailsPage(view.size);
  // A terminal that grew since the last scroll shows more of the end, not
  // blank rows below it.
  const offset = Math.min(details.offset, Math.max(0, body.length - page));
  const visible = body.slice(offset, offset + page);
  const holding =
    view.focused === "refusal:details:title" || view.focused === "refusal:details:close";
  return [
    line("refusal:restore-header", "  XMD REPL", styleOf("pane-heading")),
    line("refusal:details:above", "", styleOf("metadata")),
    {
      key: "refusal:details:title",
      style: styleOf("pane-heading"),
      description: describeNode<ReplAction>({
        key: "refusal:details:title",
        component: READING,
        input: { label: "Error details", reading: "drawer" },
        ...(holding ? {} : { focus: true }),
      }),
    },
    row(
      "refusal:details:close",
      "Close",
      { select: "close-error-details" },
      styleOf("button-title"),
      { button: true },
    ),
    line(
      "refusal:details:divider",
      "─".repeat(Math.max(0, view.size.columns)),
      styleOf("metadata"),
      [{ text: "─".repeat(Math.max(0, view.size.columns)), token: "divider" }],
    ),
    ...visible.map((one, index) =>
      line(
        `${ERROR_DETAILS_LINE}${offset + index}`,
        `${" ".repeat(ERROR_DETAILS_INDENT + one.indent)}${one.text}`,
        styleOf(one.heading ? "pane-heading" : "source"),
      ),
    ),
  ];
}

/** How many Error details body rows fit below its title. */
export function errorDetailsPage(size: ReplTerminalSize): number {
  return Math.max(1, size.rows - ERROR_DETAILS_TOP);
}

/** The session error page: its heading, the reason, what is still safe, and its actions. */
function sessionErrorRows(
  view: ReplView,
  error: ReplSessionError,
  reason: string,
  context: ReplPresentationContext,
): readonly Described[] {
  const earlier = !error.opening && view.state.route.at !== undefined;
  const heading = error.opening
    ? "Session could not be opened"
    : earlier
      ? "This point in history could not be read"
      : "Session history could not be read";
  const items: Described[] = [
    line("refusal:restore-header", "  XMD REPL", styleOf("pane-heading")),
    line("refusal:title", heading, styleOf("pane-heading")),
    line("refusal:above-failure", "", styleOf("metadata")),
  ];
  const facts: Described[] = [];
  if (!error.opening && error.running !== undefined) {
    const lead = [
      { text: "● ", token: "restore-active" },
      { text: `Round ${error.running.round} is still running`, token: "source" },
    ] satisfies readonly ReplTokenRun[];
    const started = error.running.started;
    const at = view.frameAt;
    const time =
      started === undefined || at === undefined ? "" : elapsedTime(at - started, "running");
    const text = runText(lead);
    const runs = [
      ...lead,
      {
        text: " ".repeat(Math.max(1, RESTORE_WIDTH - text.length - time.length)) + time,
        token: "metadata",
      },
    ] satisfies readonly ReplTokenRun[];
    facts.push(line("refusal:running", runText(runs), styleOf("source"), runs));
  }
  if (!error.opening && error.unsent) {
    const runs = [
      { text: "✓ ", token: "successful-outcome" },
      { text: "Your unsent message is kept", token: "source" },
    ] satisfies readonly ReplTokenRun[];
    facts.push(line("refusal:unsent", runText(runs), styleOf("source"), runs));
  }
  // The rows below the heading that are not the reason: the blank under the
  // heading, the facts and the blank above them, and the actions and the blank
  // above them. What is left is how many rows the reason may take before it
  // would push the actions off the screen.
  const fixed = 2 + (facts.length === 0 ? 0 : facts.length + 1) + 2;
  const room = Math.max(1, view.size.rows - restoreTop(view.size) - fixed);
  // One cell narrower than the block, so an ellipsis after the last row fits.
  const fitted = context.refusal ?? chunked(reason, RESTORE_WIDTH - 3);
  const shown = fitted.slice(0, room);
  for (const [index, text] of shown.entries()) {
    const clipped = index === room - 1 && fitted.length > room ? `${text.trimEnd()}…` : text;
    items.push(
      line(
        `refusal:failure:${index}`,
        `${index === 0 ? "× " : "  "}${clipped}`,
        styleOf("failed-outcome"),
      ),
    );
  }
  if (facts.length > 0) {
    items.push(line("refusal:above-facts", "", styleOf("metadata")), ...facts);
  }
  items.push(line("refusal:above-actions", "", styleOf("metadata")));
  const claim = claimsFirstAction(view);
  const first = error.retry || earlier;
  items.push(
    ...(earlier
      ? [
          row(
            "refusal:actions:latest",
            "Jump to latest",
            { select: "live" },
            styleOf("button-title"),
            {
              button: true,
              ...(claim ? { focus: true } : {}),
            },
          ),
        ]
      : error.retry
        ? [
            row(
              "refusal:actions:retry",
              "Retry",
              { select: "retry-restore" },
              styleOf("button-title"),
              {
                button: true,
                ...(claim ? { focus: true } : {}),
              },
            ),
          ]
        : []),
    row(
      "refusal:actions:show-error",
      "Show details",
      { select: "show-restore-error" },
      styleOf("button-title"),
      { button: true, ...(claim && !first ? { focus: true } : {}) },
    ),
    row(
      "refusal:actions:quit",
      error.opening ? "Quit" : view.detachable === true ? "Detach REPL" : "Exit REPL",
      { select: "exit" },
      styleOf("button-title"),
      { button: true },
    ),
  );
  return items;
}

function restoreRows(view: ReplView, restore: ReplRestoreView): readonly Described[] {
  const items: Described[] = [];
  const elapsed = (started: number, finished = restore.stopped ? restore.at : undefined): string =>
    finished === undefined
      ? elapsedTime(restore.at - started, "running")
      : elapsedTime(finished - started, "finished");
  function write(key: string, text: string, role: ReplPresentationRole = "metadata"): void {
    items.push(line(`refusal:${key}`, text, styleOf(role)));
  }
  function timed(key: string, lead: readonly ReplTokenRun[], time: string): void {
    const text = runText(lead);
    const runs = [
      ...lead,
      {
        text: " ".repeat(Math.max(0, RESTORE_WIDTH - text.length - time.length)) + time,
        token: "metadata",
      },
    ] satisfies readonly ReplTokenRun[];
    items.push(line(`refusal:${key}`, runText(runs), styleOf("metadata"), runs));
  }

  write("restore-header", "  XMD REPL", "pane-heading");
  timed(
    "title",
    [
      {
        text: restore.stopped ? "Session could not be opened" : "Opening session",
        token: "pane-heading",
      },
    ],
    elapsed(restore.started),
  );

  const entries = restore.entries;
  const opening = restore.phases.at(-1)?.phase === "repl";
  for (const { label, phases } of RESTORE_STEPS) {
    write(`above:${label}`, "");
    const readings = restore.phases.filter((one) => phases.some((phase) => phase === one.phase));
    const first = readings[0];
    const latest = readings.at(-1);
    const active = latest !== undefined && latest.finished === undefined;
    const failed = active && restore.stopped;
    const glyph = first === undefined ? "·" : failed ? "×" : active ? "●" : "✓";
    const tone =
      first === undefined
        ? "metadata"
        : failed
          ? "failed-outcome"
          : active
            ? "restore-active"
            : "successful-outcome";
    const value =
      label === "Rounds"
        ? entries?.stage === "counting"
          ? "counting"
          : entries?.stage === "rounds"
            ? active && entries.total !== undefined
              ? `${entries.restored} of ${entries.total}`
              : String(entries.restored)
            : ""
        : label === "Sidekick"
          ? active && !failed
            ? "reading messages"
            : opening && first === undefined
              ? "nothing saved"
              : ""
          : "";
    timed(
      `phase:${label}`,
      [
        { text: glyph + "  ", token: tone },
        { text: label.padEnd(10), token: active ? "pane-heading" : "metadata" },
        { text: value, token: active ? "source" : "metadata" },
      ],
      first === undefined ? "" : elapsed(first.started, latest?.finished),
    );
    if (label === "Rounds") {
      const room = RESTORE_WIDTH - 3;
      const filled =
        entries?.stage === "rounds" && entries.total && active
          ? Math.round((entries.restored / entries.total) * room)
          : 0;
      items.push(
        line(
          "refusal:rounds-bar",
          "   " + "━".repeat(filled) + "─".repeat(room - filled),
          styleOf("metadata"),
          [
            { text: "   " + "━".repeat(filled), token: tone },
            { text: "─".repeat(room - filled), token: "divider" },
          ],
        ),
      );
    }
  }

  if (restore.stopped) {
    write("above-failure", "");
    const failedRound =
      restore.phases.at(-1)?.phase === "rounds" &&
      entries?.stage === "rounds" &&
      entries.total !== undefined &&
      entries.restored < entries.total;
    if (failedRound) {
      write(
        "failure:summary",
        `× Round ${entries.restored + 1} could not be restored`,
        "failed-outcome",
      );
    }
    for (const [index, text] of restore.diagnostic.entries()) {
      const primary = !failedRound && index === 0;
      write(
        `failure:diagnostic:${index}`,
        (primary ? "× " : "  ") + text,
        primary ? "failed-outcome" : "source",
      );
    }
    write("above-actions", "");
    items.push(
      row("refusal:actions:retry", "Retry", { select: "retry-restore" }, styleOf("button-title"), {
        button: true,
        claim: claimsFirstAction(view) ? "refusal:actions:retry" : undefined,
      }),
      row(
        "refusal:actions:show-error",
        "Show details",
        { select: "show-restore-error" },
        styleOf("button-title"),
        {
          button: true,
        },
      ),
      row("refusal:actions:quit", "Quit", { select: "exit" }, styleOf("button-title"), {
        button: true,
      }),
    );
  }
  return items;
}

function described(view: ReplView, context: ReplPresentationContext): DescribedScreen {
  if (profileFor(view.size) === "too-small") {
    return { items: [], rows: [] };
  }
  if (view.errorDetails !== undefined) {
    const items = errorDetailsRows(view, view.errorDetails, context);
    return { items, rows: items };
  }
  if (view.restore !== undefined) {
    const items = restoreRows(view, view.restore);
    return { items, rows: items };
  }
  if (view.refusal !== undefined && view.sessionError !== undefined) {
    const items = sessionErrorRows(view, view.sessionError, view.refusal, context);
    return { items, rows: items };
  }
  const items: Described[] = [];
  const { model, selection, live, state } = view;
  const claim = focusClaim(view);
  // Narrow gives the whole screen to one routed surface, so the other one is not
  // described at all — not drawn small, not clipped, not placed in a region the
  // frame does not have. A node nothing can show is a focus stop that draws
  // nothing and a pointer target behind nothing.
  const narrow = profileFor(view.size) === "narrow";
  const routed = state.route.surface;
  /**
   * Which of the two right readings a wide or medium frame is showing.
   *
   * Sidekick unless Bindings was asked for.
   *
   * Narrow routes one outlet instead, and the Sidekick is one of the three it
   * routes: an explicit `view=sidekick` selects it, and nothing else does.
   */
  const showSidekick = narrow
    ? state.route.view === "sidekick"
    : (state.route.right ?? "sidekick") === "sidekick";
  const folded = sessionsFolded(view);
  const showSessions = narrow ? routed === "sessions" : !folded;
  const nested: Described[] = [];
  // The staged composition draws the Transcript of agent work on the left and
  // chooses a Round from the timeline, so the two surface headings and the
  // Entries rows have no region in it.
  const workspace = staged(view);

  const workCovered = drawerBeside(view);
  const roundPane = !narrow || (routed === "entries" && !showSidekick);
  const showEntry = !workCovered && roundPane;
  const documentShown = documentVisible(view);

  // Which surface to be on belongs to neither surface. A narrow frame mounts one
  // outlet, so a control that lives inside the outlet can only take somebody
  // where they already are — and the way back would be mounted on the screen
  // they cannot reach. Both controls are described at every size; the route
  // decides which outlet's rows follow them, never whether they exist.
  const inspected = state.route.at !== undefined;
  // The staged narrow frame draws these as the tabs of its top bar.
  const switching = narrow && workspace !== undefined;
  const sessionsOpen = routed === "sessions" && !(narrow && showSidekick);
  const roundsOpen = routed === "entries" && !(narrow && showSidekick);
  const viewStyle = (open: boolean): ReplRowStyle =>
    styleOf(switching && !open ? "metadata" : "pane-heading", { selected: open });
  const toSessions = row(
    "sessions:heading",
    switching ? "Sessions" : `${selected(sessionsOpen)}Sessions`,
    { select: "surface", surface: "sessions" },
    viewStyle(sessionsOpen),
    switching ? VIEW_TAB : {},
  );
  const toEntries = row(
    "entries:heading",
    switching ? "Rounds" : `${selected(roundsOpen)}Rounds`,
    { select: "surface", surface: "entries" },
    viewStyle(roundsOpen),
    switching ? VIEW_TAB : {},
  );
  // The way between surfaces belongs to neither of them. A narrow frame mounts
  // one outlet, so both controls are described there whichever composition is
  // drawing it; a wider staged frame shows every view at once.
  if (workspace === undefined || narrow) {
    items.push(toSessions);
  }
  // In a narrow frame the two share the top bar with Sidekick. In a sidebar each
  // heading stays with the list it names, which is where a reader looks for it.
  if (narrow) {
    const label = switching ? "Sidekick" : `${selected(showSidekick)}Sidekick`;
    const asks = workspace !== undefined && !showSidekick && askingOutOfSight(view);
    items.push(toEntries);
    items.push(
      row(
        "surface:sidekick",
        asks ? label + QUESTION_MARK : label,
        { select: "pane", pane: "sidekick" },
        viewStyle(showSidekick),
        {
          ...(switching ? VIEW_TAB : {}),
          ...(asks ? { runs: askingRuns(label, "metadata") } : {}),
        },
      ),
    );
  }
  if (workspace !== undefined) {
    // Each heading belongs to the surface it names, so a narrow frame describes
    // only the one its route is showing: a heading for an outlet this frame has
    // no region for would be a row mounted nowhere. Described ahead of the
    // reading under it, because the order controls are described in is the
    // order the arrows move through them.
    items.push(
      ...workspaceHeadings(view, {
        transcript: showSessions,
        folded,
        sessionRows: context.sessions,
        work: showEntry && !documentShown && !(narrow && roundEditorVisible(view)),
        width: context.widths && headerRoomOf("work", context.widths),
        transcriptWidth: context.widths && headerRoomOf("transcript", context.widths),
        selector: context.selector,
      }),
    );
  }
  if (!showSessions) {
    // Nothing: this frame is showing the other surface.
  } else if (live.sidekick === undefined && context.sessions?.rows.length === 0) {
    // Present and empty, with one owner. This REPL keeps one execution per
    // invocation, and a Sessions surface that vanished when it held nothing
    // would read as a feature that does not exist. With a Sidekick installed
    // there are two sections instead, and each of them says what it holds.
    items.push(line("sessions:empty", "  (none retained)", styleOf("metadata")));
  } else {
    const content = context.sessions?.rows ?? [];
    const window = context.admission.windows.get(SESSIONS_WINDOW);
    if (!context.measuring && window !== undefined) {
      const reveal = transcriptReveals(content, window.from, window.count);
      const materialize = context.sessionMaterialize ?? materializeSessionRow;
      items.push(
        ...content.slice(window.from, window.from + window.count).map((one) => {
          const described = materialize(one, claim);
          const target = reveal.get(one.key);
          return target === undefined ? described : revealing(described, target);
        }),
      );
    }
  }
  if (workspace === undefined && !narrow) {
    items.push(toEntries);
  }
  if (workspace !== undefined && showSessions) {
    items.push(...usageFooter(view, context.widths && headerRoomOf("transcript", context.widths)));
  }
  if (showEntry && workspace === undefined) {
    // One window over the whole catalog, for the same reason the Sessions
    // reading has one: a list that described every entry and every nested scope
    // beneath them would have its tail placed nowhere, and a row layout cannot
    // place is not one a person can see, focus or point at. The controls sit
    // outside the thing they move, and exist only where there is more catalog
    // than this frame can hold.
    const catalog = entryContent(model, selection.entry?.key, context.widths?.listBody, claim);
    if (catalog.length === 0) {
      // Present and empty, exactly as the Sessions reading says so: an
      // execution that has submitted nothing still has a catalog, and a column
      // that drew nothing would read as a feature that does not exist.
      //
      // Stated around the window rather than inside it, and in every pass, so
      // the pass that measures this column and the frame that draws it count
      // the same rows. A placeholder described only once the window had been
      // admitted would take a row the measurement had already given away.
      items.push(line("entry:none", "  1. (not submitted)", styleOf("metadata")));
    }

    items.push(...shown(catalog, context, ENTRIES_WINDOW));
  }

  // What each shared column is, said once at the top of it. A pane that named
  // itself only when it held something would be a pane a reader has to recognize
  // by what happens to be in it, and an empty one would read as a gap. They are
  // read rather than activated: nothing here is a control, and the frame places
  // them only where there is a pane to put them in.
  // Not in a narrow frame: it routes one outlet and has neither column, so a
  // title described there would be a mounted node with no box to draw it in.
  // The two surface controls are that frame's own headings.
  if (!narrow) {
    if (workspace === undefined) {
      items.push(line("transcript:heading", "Transcript", styleOf("pane-heading")));
    }
  }
  if (!narrow || (workspace !== undefined && showSidekick)) {
    const tabs = [
      {
        key: "tab:sidekick",
        pane: "sidekick",
        label: "Sidekick",
        active: showSidekick && view.tabBody === undefined,
      },
      ...(narrow
        ? []
        : [
            {
              key: "tab:bindings",
              pane: "bindings",
              label: "Bindings",
              active: !showSidekick,
            },
          ]),
    ];
    if (view.sidekickTabs !== undefined) {
      const entry =
        view.sidekickTabs.find((tab) => showSidekick && tab.id === state.sidekickTab) ??
        view.sidekickTabs[0];
      for (const tab of view.sidekickTabs) {
        const key = tabHeader(tab.id);
        const active = showSidekick && view.state.sidekickTab === tab.id;
        items.push(
          row(
            key,
            tabText(tab.label),
            {
              select: "sidekick-tab-header",
              tab: tab.id,
              entry: entry === tab,
            },
            styleOf(active ? "pane-heading" : "metadata", { selected: active }),
            { claim, ...VIEW_TAB },
          ),
        );
      }
    }
    for (const tab of workspace === undefined ? [...tabs].reverse() : tabs) {
      const waiting =
        tab.pane === "sidekick" && !tab.active && live.sidekick?.question !== undefined;
      // The narrow switcher carries the failure mark in its own cells.
      const failed = tab.pane === "sidekick" && !narrow && failureMarked(view, context);
      const role = tab.active ? "pane-heading" : "metadata";
      items.push(
        row(
          tab.key,
          waiting
            ? workspace === undefined
              ? `${tab.label} (question)`
              : tab.label + QUESTION_MARK
            : failed
              ? tab.label + FAILURE_MARK
              : tab.label,
          { select: "pane", pane: tab.pane },
          styleOf(role, { selected: tab.active }),
          {
            ...VIEW_TAB,
            ...(waiting && workspace !== undefined
              ? { runs: askingRuns(tab.label, role) }
              : failed
                ? { runs: failureRuns(tab.label, role) }
                : {}),
          },
        ),
      );
    }
  }
  // The Sidekick's own reading, where it is the one selected. Described for a
  // narrow frame too, because there the Sidekick is an outlet of its own rather
  // than a tab — and in both cases what is drawn is the acknowledged chat, the
  // one box its messages are typed into, and the two controls that act on it.
  if (showSidekick) {
    // One window over the chat, for the reason the Sessions reading has one: a
    // chat long enough to outgrow its pane has turns only scrolling can reach,
    // and a turn somebody selected from Sessions may be any of them. The
    // controls sit outside the thing they move, and the pane's own controls sit
    // below both.
    //
    // A frame without a Sidekick still keeps the reading anchor's identity.
    if (live.sidekick === undefined) {
      items.push(line("sidekick:absent", "  This screen has no Sidekick.", styleOf("metadata")));
    } else {
      if (view.tabBody === undefined) {
        const chat = chatWindow(view, context);
        items.push(...anchored(chat.rows, "sidekick:anchor", "chat", view.focused));
        if (chat.form !== undefined) {
          items.push(chat.form.node);
          nested.push(...chat.form.rows);
        }
      }
      items.push(
        ...(workspace === undefined
          ? sidekickControls(state, live.sidekick, view, claim, context)
          : workspaceControls(state, live.sidekick, view, claim, context, workspace)),
      );
    }
  }

  // The transcript of whatever is selected. Selecting an entry *is* selecting a
  // transcript locus, so the rows are that entry's own — not every entry's
  // concatenated, which would make the catalog a list of things that all show
  // the same reading. With nothing selected the whole execution is the locus,
  // which is what a one-entry execution has always shown.
  const inspectable = showEntry && !documentShown;
  // Not until a width has been measured. A reading row is bounded to the region
  // it lands in, and an unbounded one makes that region wider than its share —
  // which would corrupt the very measurement that is about to answer how wide
  // it is.
  const surface = context.widths?.surfaceBody;
  // The entry's own reading: what it produced, then the source that produced
  // it, as the rows the frame fitted to this pane. The controls that move it sit
  // outside the moving content, which is why they are described before the rows
  // rather than among them.
  const prepared = inspectable && surface !== undefined ? context.reading : undefined;
  // Only where there is a reading to move. An execution that has admitted
  // nothing has no output or source to admit.
  const receipt = selectedReceipt(view);
  if (inspectable && (model.entries.length > 0 || receipt !== undefined)) {
    const entry = workspaceEntry(view);
    if (sidesShown(view)) {
      if (context.sourceReading !== undefined) {
        items.push(
          ...anchored(
            readingRows(context.sourceReading, context, SOURCE_WINDOW, view),
            SOURCE_ANCHOR,
            "source",
            view.focused,
            true,
          ),
        );
      }
    } else if (roundTabsShown(view)) {
      for (const tab of ["source", "output"] as const) {
        const active = state.route.step === undefined && (state.route.tab ?? "output") === tab;
        items.push(
          row(
            `round-tab:${tab}`,
            tab === "source" ? "Source" : "Output",
            receipt !== undefined
              ? { select: "read-receipt", tab }
              : { select: "read-round", entry: entry!.key, tab },
            styleOf(active ? "pane-heading" : "metadata", { selected: active }),
            VIEW_TAB,
          ),
        );
      }
    }
    if (prepared !== undefined) {
      items.push(
        ...anchored(
          readingRows(prepared, context, READING_WINDOW, view),
          READING_ANCHOR,
          "selected",
          view.focused,
          sidesShown(view),
        ),
      );
    }
  }

  // The inspection controls, and only where there is an inspection region to put
  // them in. A narrow frame has one routed outlet, so a binding row or a recorded
  // answer row described there would be mounted, focusable and placed nowhere — a
  // Tab stop that draws no cell and a pointer target behind nothing. What is
  // selected and which route is showing are unchanged: this is what the frame
  // offers, not what the reader has chosen.
  //
  // Nor while the Sidekick is the reading selected. One pane shows one of its
  // two readings: a binding row described beside the chat would be a focus stop
  // and a pointer target inside a reading nobody asked for, in a column that is
  // showing something else.
  const pane = bindingsPane(view, context.widths?.inspection);
  if (pane !== undefined) {
    items.push(...pane.fixed, ...shownBindings(pane.body, context));
  }

  if (
    !narrow &&
    !showSidekick &&
    (pane === undefined || (pane.fixed.length === 0 && pane.body.length === 0))
  ) {
    items.push(
      ...anchored(
        [line("binding:empty", " ", styleOf("metadata"))],
        "binding:anchor",
        "empty",
        view.focused,
      ),
    );
  }

  const timeline = workspace === undefined ? undefined : (context.timeline ?? timelineOf(view));
  // The way out, on every screen and in every state: the button whose details
  // hold it, or the control itself where no identity row is drawn. It is one
  // node: while a drawer is mounted it is reparented into the modal branch, so
  // it stays reachable without reaching past the focus trap, and layout still
  // draws it where it always is.
  const wayOut =
    workspace === undefined
      ? row(
          "footer:exit",
          view.detachable === true ? "[detach]" : "[exit]",
          { select: "exit" },
          styleOf("action"),
          { inline: true },
        )
      : row(
          DETAILS_BUTTON,
          "XMD REPL",
          { select: "open-details" },
          styleOf("button-title", { selected: detailsOpen(view) }),
          { button: true },
        );
  // Whether the action row holds one control at all. A control the measured row
  // cannot hold whole is not described, so it mounts nothing: describing it and
  // leaving it out of the frame would be a focus stop that draws nothing and a
  // target behind nothing. The measuring pass offers every candidate, because
  // what each one costs is the question that pass is asking.
  const offering = (key: string): boolean =>
    context.measuring || context.admission.actions.has(key);
  // Not below the minimum size: that frame places no cell at all, so a control
  // described there is a focus stop that draws nothing and a target behind
  // nothing. The screen says Escape leaves instead, which is the one way out a
  // window too small to draw in can offer.
  const drawable = profileFor(view.size) !== "too-small";
  const modal = modalOpen(view);
  for (const item of timeline?.items ?? []) {
    items.push(historyControl(item, claim));
  }
  if (!modal && drawable && (workspace !== undefined || offering("footer:exit"))) {
    items.push(wayOut);
  }
  if (travelOffered(view)) {
    items.push(travelControl(view, "back"), travelControl(view, "forward"));
  }
  // Outside the staged composition, the footer holds what the Round pane's own
  // bar holds in it.
  //
  // One control for both, because a person reaching for Pause is asking for the
  // same thing whether the entry is expanding or still being prepared — and one
  // mounted identity across that transition is what keeps focus where they left
  // it. What the two differ in is what expansion is doing, and that is the state
  // beside the control rather than part of it.
  const pausing = live.pausable ? expansionState(live.expansion) : preparingState(live.preparing);
  if (workspace === undefined && pausing !== undefined) {
    if (offering("footer:pause")) {
      items.push(
        row("footer:pause", "[pause]", { select: "pause" }, styleOf("action"), { inline: true }),
      );
    }
    // The state is what expansion is doing, and it is plain text: not part of
    // the button's label, which would rename a control out from under whoever
    // was reaching for it, and not a focus stop, because there is nothing to
    // activate in a word that reports.
    if (pausing.length > 0 && offering("footer:pause-state")) {
      items.push(line("footer:pause-state", pausing, styleOf("status")));
    }
    // Continue releases a continuation, so it exists exactly while one is
    // held. Expansion that is *pausing* holds nothing yet — the walks it asked
    // to stop have not all stopped — and a Continue offered there would cancel
    // the pause somebody just asked for rather than resume anything. A
    // preparation holds nothing either: there is no entry yet, so there is no
    // continuation for Continue to release.
    if (live.pausable && live.expansion === "paused" && offering("footer:continue")) {
      items.push(
        row("footer:continue", "[continue]", { select: "continue" }, styleOf("action"), {
          inline: true,
        }),
      );
    }
  }
  const wait = answerable(view);
  const answer =
    wait !== undefined && (workspace !== undefined || offering("footer:asked"))
      ? row(
          "footer:asked",
          // One fixed spelling, not a headline. A question's message is as long as
          // its author made it, and the action row is as wide as the terminal: a
          // control whose width came from the message is one the narrowest
          // supported frame drops, and a control that has been dropped is a waiting
          // question nobody can reach. The whole message is in the drawer this
          // opens, which is where there is room for it.
          workspace === undefined ? "[answer]" : ANSWER_CONTROL,
          wait.kind === "answer"
            ? { select: "live-elicit" }
            : {
                select: "permission",
                request: wait.request.key,
                ...(roundEditorVisible(view) ? { draft: true } : {}),
              },
          // What it announces is something nobody has answered yet, which is why
          // it reads as waiting rather than as one more way out of the screen.
          styleOf(workspace === undefined ? "waiting" : "answer-title"),
          { claim, ...(workspace === undefined ? {} : { button: true }) },
        )
      : undefined;
  // In the workspace a waiting permission's Answer is reparented into an open
  // modal drawer the way the way out is, so pointer and Tab still reach it in
  // its timeline cell. Only where that drawer mounts as the modal: an inline one
  // leaves it on the screen like any other control.
  const answerInDrawer =
    workspace !== undefined &&
    modal &&
    drawable &&
    !drawerBeside(view) &&
    wait?.kind === "permission"
      ? answer
      : undefined;
  if (answer !== undefined && answerInDrawer === undefined) {
    items.push(answer);
  }

  // Bounded to the surface it lands in, like every other row above it. The
  // sentence is as long as the state it describes, and the medium profile's
  // transcript column is narrower than the longest of them — a row wider than
  // its column is one the column beside it loses space to.
  if (surface !== undefined && workspace === undefined) {
    // One inert block, in the rows this frame fitted its words into. Without a
    // fitted list — the pass still asking how wide the surface is — it is the
    // one row that pass describes, so its own geometry question stays askable.
    const said = context.guidance ?? [guidanceSentence(view)];
    for (const [at, own] of said.entries()) {
      items.push(
        line(at === 0 ? "guidance" : `guidance:row:${at}`, own, styleOf("status", { inspected })),
      );
    }
  }

  // Why the last thing asked for changed nothing. Shown rather than swallowed: a
  // refusal nobody can read is a keystroke that appeared to do nothing.
  const refusal = view.state.refusal;
  if (refusal !== undefined && workspace === undefined && offering("footer:refused")) {
    // One line: the footer is seven rows and the controls live in them, so a
    // refusal that wrapped would push the draft off the screen it is about.
    //
    // Cut to whatever the measured row had left, with an ellipsis, so a reader
    // can tell a shortened reason from a complete one. The controls come first:
    // a row too narrow for both keeps the way out and loses the sentence.
    const said = `! ${refusal.split("\n").join(" ")}`;
    const room =
      context.admission.shortened?.key === "footer:refused"
        ? context.admission.shortened.width
        : undefined;
    items.push(
      line(
        "footer:refused",
        room === undefined || said.length <= room
          ? said
          : `${said.slice(0, Math.max(1, room - 1))}…`,
        styleOf("failed-outcome"),
      ),
    );
  }

  // The draft, which is where typing goes. Always the next entry's text: an
  // admitted entry is immutable, so there is never one these keystrokes could
  // be editing, and a person may go on typing while an entry runs and while a
  // history position is being read.
  //
  // It claims focus only while nothing holds it. A claim is where focus *starts*,
  // not an assertion repeated every frame: the tree re-reads the claim at each
  // commit, and this screen commits on every frame, so a standing claim would
  // drag focus back here after every Tab and traversal would never move at all.
  // A restoration claim is somebody else's: exactly one description may claim
  // focus, and a drawer that just went says which one it is.
  const claiming =
    view.initialPresentation !== false &&
    !modalOpen(view) &&
    view.focused === undefined &&
    claim === undefined;
  if (workspace !== undefined) {
    // It belongs to the Round pane, so a frame that does not draw that pane does
    // not offer it. The editor it opens stands in for it.
    const editing = roundEditorVisible(view) && !workCovered;
    if (roundPane && !editing) {
      items.push(
        row("draft:new", "+ New Round", { select: "open-round-draft" }, styleOf("button-title"), {
          inline: true,
        }),
      );
      if (view.state.draft.length > 0) {
        items.push(line("draft:waiting", "Draft", styleOf("lifecycle-active")));
      }
    }
    if (showEntry || workCovered) {
      items.push(...workspaceDraft(view, context, editing));
    }
  } else {
    items.push(
      field(
        "footer:input",
        // Named, because the row below a reading has to say that it is where typing
        // goes rather than one more line of that reading.
        "> Draft: ",
        state.draft,
        "draft",
        styleOf("draft"),
        claiming
          ? { focus: true, here: view.focused, classify: sourceRuns, caret: state.draftCaret }
          : { here: view.focused, classify: sourceRuns, caret: state.draftCaret },
      ),
    );
  }

  // One panel, inside whatever contains focus: the modal drawer it is opened
  // over, or the screen itself, which an inline inspection is part of.
  const details = detailsOpen(view) ? detailsFor(view) : undefined;
  const inline = drawerBeside(view);
  const drawer = drawerFor(
    view,
    context,
    drawable ? wayOut : undefined,
    answerInDrawer,
    inline ? undefined : details,
  );
  if (drawer !== undefined) {
    items.push(drawer.drawer);
  }
  const beside = inline || drawer === undefined ? details : undefined;
  if (beside !== undefined) {
    items.push(beside.panel);
  }
  // The rows of a drawer, the details and a form are inside their descriptions
  // rather than beside them, so they are collected here: a box built for one of
  // them has to be able to ask what that row meant.
  return {
    items,
    rows: [...items, ...nested, ...(drawer?.rows ?? []), ...(beside?.rows ?? [])],
  };
}

const BINDINGS_VIEWS: readonly ReplBindingsView[] = ["input", "output"];

function bindingsViewName(view: ReplBindingsView): string {
  return view === "input" ? "Input" : "Output";
}

/** What an entry's Output says in place of rows, when it has none to show. */
function outputStatus(output: Exclude<ReplEntryOutput, { readonly state: "ok" }>): {
  readonly text: string;
  readonly role: ReplPresentationRole;
} {
  if (output.state === "running") {
    return { text: "Running", role: "waiting" };
  }
  if (output.state === "failed") {
    return {
      text: output.message === undefined ? "Failed" : `Failed: ${output.message}`,
      role: "failed-outcome",
    };
  }
  if (output.state === "cancelled") {
    return { text: "Stopped", role: "interrupted-outcome" };
  }
  return { text: "Output unavailable for this older entry", role: "metadata" };
}

/** The Bindings pane: the rows that stay above its window, and the rows the window moves over. */
interface ReplBindingsPane {
  readonly fixed: readonly Described[];
  readonly body: readonly Described[];
}

/**
 * Whether this frame draws the Bindings pane over a selected scope.
 *
 * Wide and medium only, and only while Bindings rather than the Sidekick is the
 * pane's reading: a narrow frame has no inspection region to place a row in.
 */
function bindingsShown(view: ReplView): boolean {
  return (
    profileFor(view.size) !== "too-small" &&
    profileFor(view.size) !== "narrow" &&
    view.refusal === undefined &&
    !showingSidekick(view) &&
    view.selection.scope !== undefined
  );
}

/**
 * What the Bindings pane holds for the selected scope, before any window.
 *
 * Built by the frame's description and by its admission alike, so the window a
 * frame measures counts exactly the rows it draws. The entry itself, rather than
 * a component inside it, reads as what it was started with and what its result
 * carried; a nested scope keeps the values it published, because that is all a
 * component has. Recorded answers follow either.
 */
function bindingsPane(view: ReplView, width: number | undefined): ReplBindingsPane | undefined {
  const scope = view.selection.scope;
  if (!bindingsShown(view) || scope === undefined) {
    return undefined;
  }
  const { model, state } = view;
  const inspected = state.route.at !== undefined;
  const boundary =
    scope === view.selection.entry ? model.entries.find((one) => one.key === scope.key) : undefined;
  const pane =
    boundary === undefined
      ? {
          fixed: [],
          body: scope.bindings.map((binding) =>
            row(
              `binding:${binding.name}`,
              fitControl(
                [{ text: `${binding.name} = ` }, { text: summarize(binding.value), elide: true }],
                width,
              ),
              {
                select: "binding",
                name: binding.name,
              },
              // A binding row is a name and the value bound to it, so it reads as
              // the value: the whole reason the column is there is to say what
              // the run produced.
              styleOf("field-value", { inspected }),
            ),
          ),
        }
      : entryBindingRows(
          boundary,
          entryInputBindings(model, boundary),
          state.bindingsView,
          width,
          inspected,
        );
  const claim = focusClaim(view);
  const answers = scope.elicitations.map((elicitation) =>
    row(
      `elicit:${elicitation.marker}`,
      fitControl([{ text: "answered " }, { text: elicitation.location, elide: true }], width),
      {
        select: "recorded-elicit",
        marker: elicitation.marker,
      },
      // Where the answer was given, not the answer itself: the value is in the
      // drawer this row opens.
      styleOf("field-hint", { inspected }),
      { claim },
    ),
  );
  return { fixed: pane.fixed, body: [...pane.body, ...answers] };
}

/**
 * The rows of the Bindings pane its measured window shows.
 *
 * Nothing while the frame is being measured, because the window is what that
 * pass is asking about. A row at the window's edge is told which neighbour lies
 * beyond it, so an arrow key brings that row into view instead of stopping.
 */
function shownBindings(
  body: readonly Described[],
  context: ReplPresentationContext,
): readonly Described[] {
  const held = context.measuring ? undefined : context.admission.windows.get(BINDINGS_WINDOW);
  if (held === undefined) {
    return [];
  }
  const beyond = flatReveals(body, held.from, held.count);
  return body.slice(held.from, held.from + held.count).map((one) => {
    const reveal = beyond.get(one.key);
    return reveal === undefined ? one : revealing(one, reveal);
  });
}

/**
 * The selected entry's Input or Output, as the Bindings pane draws it.
 *
 * Both choices and the heading stay above the values, so two entries holding the
 * same name never read as one value and the way between the views does not
 * scroll away. Output is drawn only from a successful result this prefix holds;
 * any other state says what it is instead of showing rows.
 */
function entryBindingRows(
  entry: ReplEntry,
  input: readonly ReplBinding[],
  chosen: ReplBindingsView,
  width: number | undefined,
  inspected: boolean,
): ReplBindingsPane {
  const fixed: Described[] = BINDINGS_VIEWS.map((one) =>
    row(
      `bindings-view:${one}`,
      bindingsViewName(one),
      { select: "bindings-view", view: one },
      styleOf(one === chosen ? "pane-heading" : "metadata", { selected: one === chosen }),
    ),
  );
  fixed.push(
    line(
      "bindings-view:heading",
      fitControl(
        [
          { text: `Round ${entry.order}`, elide: true },
          { text: ` ${bindingsViewName(chosen).toLowerCase()}`, keep: true },
        ],
        width,
      ),
      styleOf("field-label", { inspected }),
    ),
  );
  let bindings = input;
  if (chosen === "output") {
    const output = entryOutput(entry);
    if (output.state !== "ok") {
      const said = outputStatus(output);
      return {
        fixed,
        body: [
          line(
            "bindings-view:state",
            fitControl([{ text: said.text, elide: true }], width),
            styleOf(said.role, { inspected }),
          ),
        ],
      };
    }
    bindings = output.bindings;
  }
  const body: Described[] =
    bindings.length === 0
      ? [line("bindings-view:state", "(no bindings)", styleOf("metadata", { inspected }))]
      : [];
  for (const binding of bindings) {
    body.push(
      row(
        `${chosen}:${binding.name}`,
        fitControl(
          [{ text: `${binding.name} = ` }, { text: summarize(binding.value), elide: true }],
          width,
        ),
        { select: "entry-value", view: chosen, name: binding.name },
        styleOf("field-value", { inspected }),
      ),
    );
  }
  return { fixed, body };
}

function anchored(
  rows: readonly Described[],
  key: string,
  reading: "selected" | "source" | "chat" | "asking" | "drawer" | "empty",
  focused: string | undefined,
  /** Whether a press anywhere on the reading moves focus here. */
  pressed = false,
): readonly Described[] {
  // A blank row between a request's buttons would be a stop with nothing in it.
  const at = rows.findIndex(
    (one) =>
      readDescription(one.description).component === LINE && !one.key.startsWith(PERMISSION_SPACE),
  );
  if (at < 0) {
    if (focused !== key || rows.length === 0) {
      return rows;
    }
    // A control-only page retains the focused viewport owner without a painted row.
    return [
      {
        key,
        style: ORDINARY,
        description: describeNode<ReplAction>({
          key,
          component: READING,
          input: { label: "", reading, ...(pressed ? { pressed: key } : {}) },
        }),
      },
      ...rows,
    ];
  }
  return rows.map((one, index) => {
    if (index !== at) {
      return one;
    }
    return readingStop(one, key, reading, focused, undefined, pressed);
  });
}

/** One row of a reading as the stop its keys scroll from. */
function readingStop(
  one: Described,
  key: string,
  reading: "selected" | "source" | "chat" | "asking" | "drawer" | "empty",
  focused: string | undefined,
  /** The buttons it stands beside, and whether it asks for focus as it appears. */
  beside?: { readonly group: string; readonly claims: boolean },
  pressed = false,
): Described {
  const label = fields(readDescription(one.description).input)?.["label"];
  if (typeof label !== "string") {
    return one;
  }
  const end = boundaries(label)[1] ?? 0;
  return {
    ...one,
    key,
    runs:
      focused === key
        ? tokenRuns([
            { text: label.slice(0, end) || " ", token: "caret" },
            { text: label.slice(end), token: one.style.role },
          ])
        : one.runs,
    description: describeNode<ReplAction>({
      key,
      component: READING,
      input: {
        label: label || " ",
        reading,
        ...(pressed ? { pressed: key } : {}),
        ...(beside === undefined ? {} : { buttonGroup: beside.group }),
      },
      ...(beside?.claims === true ? { focus: true } : {}),
    }),
  };
}

/**
 * The rows one measured window shows, of a whole ordered reading.
 *
 * Nothing at all while the frame is being measured: a viewport's capacity is
 * what the flow around it left, so the pass that asks describes the region empty
 * and the rows follow once there is an answer. A reading with no measured window
 * shows nothing rather than everything — "show all" is how a list comes to
 * describe rows the frame cannot place.
 */
function shown(
  content: readonly Described[],
  context: ReplPresentationContext,
  window: string,
): readonly Described[] {
  if (context.measuring) {
    return [];
  }
  const held = context.admission.windows.get(window);
  if (held === undefined) {
    return [];
  }
  return content.slice(held.from, held.from + held.count);
}

/**
 * One prepared reading as the rows a description places.
 *
 * Each row's runs are the composed ones — rail, indent, text, and the badge
 * against the pane's right inner edge — so what a description says and what the
 * frame measured are one list rather than two that have to agree.
 */
function readingRows(
  prepared: ReplPreparedReading,
  context: ReplPresentationContext,
  name: typeof READING_WINDOW | typeof SOURCE_WINDOW,
  view: ReplView,
): readonly Described[] {
  const window = context.admission.windows.get(name);
  if (context.measuring || window === undefined) {
    return [];
  }
  return prepared.rows.slice(window.from, window.from + window.count).map((one) => {
    const whole = readingRuns(prepared, one);
    const runs = one.band === undefined ? whole : bandRuns(view, one.band, runText(whole).length);
    return line(`${name}:${one.key}`, runText(runs), one.style, runs);
  });
}

/**
 * A running step's band across `width` cells: its spinner, name and state,
 * and how long it has run at the right.
 *
 * The name is shortened before the state is given up, and the time last.
 */
function bandRuns(view: ReplView, band: ReplOutputBand, width: number): readonly ReplTokenRun[] {
  const at = view.frameAt;
  const seconds =
    band.started === undefined || at === undefined ? undefined : elapsedSeconds(band.started, at);
  const waiting = band.waiting !== undefined;
  const glyph = waiting ? WAIT_GLYPH : SIDEKICK_SPINNER[(seconds ?? 0) % SIDEKICK_SPINNER.length];
  const state = waiting
    ? band.waiting === "answer"
      ? "waiting for your answer"
      : "waiting for permission"
    : "running";
  const lead = ` ${glyph} `;
  const time = seconds === undefined ? "" : `${elapsedTime(seconds, "running")} `;
  // The name keeps a few cells of itself before the state goes.
  const named = (words: string, end: string) =>
    width - lead.length - (words === "" ? 0 : 2 + words.length) - end.length;
  const words = named(state, time) >= BAND_NAME_CELLS ? state : "";
  const end = named(words, time) >= 1 ? time : "";
  const name = elided(band.name, Math.max(0, named(words, end) - (end === "" ? 0 : 1)));
  const used = lead.length + name.length + (words === "" ? 0 : 2 + words.length) + end.length;
  const runs: ReplTokenRun[] = [
    { text: lead, token: waiting ? "waiting" : "lifecycle-active" },
    { text: name, token: waiting ? "waiting" : "lifecycle-active" },
  ];
  if (words !== "") {
    runs.push(
      { text: "  ", token: "running-band" },
      { text: words, token: waiting ? "waiting" : "metadata" },
    );
  }
  runs.push(
    { text: " ".repeat(Math.max(0, width - used)), token: "running-band" },
    { text: end, token: "metadata" },
  );
  // A pane too narrow for even the glyph shows what fits of it.
  return slicedRuns(tokenRuns(runs), 0, width);
}

/** The fewest cells of a step's name worth keeping its state beside. */
const BAND_NAME_CELLS = 4;

function selectedPrompt(view: ReplView) {
  const leaf = view.roundDocument?.leaf;
  return leaf?.name !== "Prompt"
    ? undefined
    : view.live.agent.turns.find(
        (turn) => turn.entry === view.live.lifecycle.entry && turn.occurrence === leaf.key,
      );
}

/**
 * One mounted body, following the same occurrence that supplied the breadcrumb.
 *
 * A running Round's Source is its admitted document with the running step
 * marked, and its Output is the same reading a settled Round's Output is.
 */
export function selectedWorkLines(
  view: ReplView,
  formatted?: ReplMarkdownStore,
  sourceInspections?: ReplSourceInspectionStore,
  /** How many rows the frame measured for the reading's window, where it measured one. */
  outputRows?: number,
) {
  const document = view.roundDocument;
  if (document !== undefined) {
    if (document.inspection !== undefined) {
      return readingLines(breadcrumbReading(document.inspection, document.source));
    }
    if (view.state.route.tab !== "output" || !sidesShown(view)) {
      // The Round's Source is the authored document: a running Prompt's reply
      // is not written there. Only a reading that follows the Prompt itself
      // shows the reply so far.
      const prompt = roundPanelsShown(view) ? undefined : selectedPrompt(view);
      return documentLines(document.passages, formatted, prompt && (prompt.preview ?? ""));
    }
  }
  return readingLines(readingOf(view, formatted, sourceInspections, undefined, outputRows));
}

function selectedStepOf(view: ReplView, entry: ReplEntry) {
  if (view.state.route.step === undefined) {
    return undefined;
  }
  const steps = roundSteps(entry);
  const index = steps.findIndex(
    (step) => step.scopes === undefined && step.marker === view.state.route.step,
  );
  return index >= 0 ? { index, step: steps[index] } : undefined;
}

function readingTabOf(view: ReplView, entry: ReplEntry): "source" | "output" | undefined {
  return (entry.terminal !== undefined || sidesShown(view)) && view.state.route.scopes.length <= 1
    ? (view.state.route.tab ?? (staged(view) === undefined ? undefined : "output"))
    : undefined;
}

/**
 * The columns the selected work reading keeps beside its text.
 *
 * Settled document tabs use the entire padded body, except a Round's Source,
 * which keeps its execution rail as a running one does; the footer says the
 * Round's status. A step opened from the breadcrumb keeps the rail alone.
 * Selected steps and the entry's own element tree keep their lifecycle columns.
 */
function liveInstructionReading(view: ReplView, entry: ReplEntry): boolean {
  return (
    view.live.running &&
    view.live.lifecycle.entry === entry.key &&
    entry.terminal === undefined &&
    view.state.route.at === undefined &&
    view.state.route.step === undefined &&
    view.state.route.scopes.length <= 1
  );
}

export function readingColumns(view: ReplView): ReplReadingColumns {
  if (view.state.route.receipt !== undefined) {
    return "none";
  }
  if (view.state.route.tab === "output" && sidesShown(view)) {
    return "none";
  }
  if (view.roundDocument !== undefined) {
    return "rail";
  }
  const entry = workspaceEntry(view);
  if (entry !== undefined && liveInstructionReading(view, entry)) {
    return "rail";
  }
  if (sidesShown(view)) {
    // A Round's Source keeps its rail once it settles, so what ran stays read.
    return view.state.route.tab === "source" && roundPanelsShown(view) ? "rail" : "none";
  }
  if (entry === undefined || entry.terminal === undefined) {
    return "status";
  }
  if (selectedStepOf(view, entry) !== undefined) {
    return "status";
  }
  return readingTabOf(view, entry) === undefined ? "status" : "none";
}

/**
 * The reading one view holds, before any width has fitted it.
 *
 * The selected entry's own, and nothing when a prefix admitted none. Live text
 * belongs to the entry producing it — the last one this prefix admitted, since
 * entries are serial — so a reader looking at an earlier entry is given that
 * entry's retained reading rather than text from the run that is still going.
 *
 * `formatted` is where the caller holds the Output it has already formatted.
 */
export function readingOf(
  view: ReplView,
  formatted?: ReplMarkdownStore,
  sourceInspections?: ReplSourceInspectionStore,
  liveTab?: "output",
  /** How many rows the frame measured for Output, which decides whether bands are set apart. */
  outputRows?: number,
): ReplReading {
  const packet = selectedReceipt(view);
  if (packet !== undefined) {
    const output =
      packet.pending === true
        ? NOT_YET_SENT
        : view.state.packetOpen === packet.key
          ? packet.text
          : (packet.fileOutput ?? packet.text);
    return receiptReading(
      packet.containingSource ?? "Response source unavailable.",
      output,
      view.state.route.tab ?? "output",
      formatted,
      sourceInspections,
      packet.fileOutput !== undefined,
    );
  }
  const entry = workspaceEntry(view);
  if (entry === undefined) {
    return NO_READING;
  }
  const selectedStep = selectedStepOf(view, entry);
  if (selectedStep !== undefined) {
    return stepReading(
      `Step ${selectedStep.index + 1} · ${selectedStep.step.label}`,
      selectedStep.step.text,
    );
  }
  const running = livesHere(view.model, view.selection);
  const commands = view.live.commandOutput?.find((one) => one.entry === entry.key);
  return entryReading({
    entry,
    lifecycle: view.live.lifecycle,
    liveInstructions: liveInstructionReading(view, entry),
    live: running ? view.live.output : "",
    livePassages: running ? view.live.passages : undefined,
    commandOutput: commandStreams(commands),
    closedSteps: commands?.lifecycle,
    inspected: view.state.route.at !== undefined,
    formatted,
    sourceInspections,
    tab: liveTab ?? readingTabOf(view, entry),
    bands: { gaps: outputRows !== undefined && outputRows >= SPACED_OUTPUT_ROWS },
  });
}

/**
 * The fewest rows an Output panel has for its bands to be set apart from the
 * text beside them: a band and its two blank rows take at most a third of
 * it. In a shorter panel the blank rows go first.
 */
const SPACED_OUTPUT_ROWS = 9;

/**
 * The band's five rows, or five empty ones where none was prepared.
 *
 * The measuring pass has no rail — it is the pass that answers how wide the
 * band is — and an unmeasured frame describes no band content, exactly as it
 * describes no windowed content.
 */
function bandRowsOf(
  rail: ReplPreparedRail | undefined,
  columns: number,
): readonly (readonly ReplTokenRun[])[] {
  return rail === undefined ? blankBand(columns) : rail.rows;
}

/**
 * The transcript rows the selected locus holds.
 *
 * An entry's own rows when one is selected, and the whole execution's when none
 * is. The model keeps both, so this chooses between two readings it already
 * holds rather than filtering one into the other.
 */
function transcriptOf(model: ReplModel, selection: ReplSelection): readonly ReplRow[] {
  const key = selection.entry?.key;
  if (key === undefined) {
    return model.transcript;
  }
  return model.entries.find((entry) => entry.key === key)?.transcript ?? model.transcript;
}

/**
 * Whether the entry producing live output is the one being read.
 *
 * Only the last entry a prefix admitted can still be running — entries are
 * serial, and an earlier one settled before this one was admitted. So output
 * this process has not retained belongs there, and nowhere else. Selecting
 * nothing is reading the execution, which includes whatever is running in it.
 */
function livesHere(model: ReplModel, selection: ReplSelection): boolean {
  const key = selection.entry?.key;
  return key === undefined || key === model.entries[model.entries.length - 1]?.key;
}

/**
 * The Sessions reading, as rows.
 *
 * One control per conversation and one per turn, with each turn's own facts
 * beneath it as lines. A turn's control is keyed by its slot, so a turn that
 * publishes keeps the node — and the focus — it already had.
 */
interface ReplSessionMessage {
  readonly prefix: number;
  readonly text: string;
}

interface ReplSessionRow {
  readonly key: string;
  readonly label: string;
  /**
   * One line of text that the fitted preparation cuts to this one row, behind
   * the agent's mark when `prompt` holds or the command's when `command` does,
   * and the status after it that the cut never takes.
   */
  readonly body?: {
    readonly text: string;
    readonly prompt: boolean;
    readonly keep: string;
    readonly command?: { readonly keepRole: ReplPresentationRole };
  };
  readonly participantPrefix?: string;
  readonly style: ReplRowStyle;
  readonly action?: Readonly<Record<string, Json>>;
  readonly claim?: boolean;
  readonly runs?: readonly ReplTokenRun[];
  readonly message?: ReplSessionMessage;
}

interface ReplSessionSequence {
  readonly rows: readonly ReplSessionRow[];
  readonly positions: ReadonlyMap<string, number>;
}

/** What a frame without that list's column prepares: no row, at no width. */
export const NO_SESSION_ROWS: ReplSessionSequence = Object.freeze({
  rows: Object.freeze([]),
  positions: new Map<string, number>(),
});

/** One value a prepared list was drawn from, compared to decide whether to draw it again. */
type ReplConversationFact =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReplUsage
  | readonly ReplToolCall[];

function sessionLine(
  key: string,
  label: string,
  style: ReplRowStyle,
  runs?: readonly ReplTokenRun[],
  message?: ReplSessionMessage,
): ReplSessionRow {
  return Object.freeze({
    key,
    label,
    style,
    runs,
    ...(message === undefined ? {} : { message }),
  });
}

/** Token usage on whole facts, broken between them where the width needs it. */
function usageSessionRows(
  key: string,
  text: string,
  width: number | undefined,
  room = CONTROL_ROOM,
): readonly ReplSessionRow[] {
  const cells = width === undefined ? Number.POSITIVE_INFINITY : width - room.length;
  const lines: string[] = [];
  let current = "";
  const place = (part: string, separator: string): void => {
    const next = current === "" ? part : `${current}${separator}${part}`;
    if (current !== "" && next.length > cells) {
      lines.push(current);
      current = part;
    } else {
      current = next;
    }
  };
  for (const fact of text.split(" · ")) {
    if (fact.length <= cells) {
      place(fact, " · ");
      continue;
    }
    // A fact wider than the pane breaks between its words, so none is cut off,
    // and never between an arrow and its count.
    for (const [index, word] of fact.split(/ (?![\d?])/).entries()) {
      place(word, index === 0 ? " · " : " ");
    }
  }
  lines.push(current);
  return lines.map((label, index) =>
    sessionLine(`${key}:${index}`, `${room}${label}`, styleOf("metadata")),
  );
}

function sessionControl(
  key: string,
  label: string,
  action: Readonly<Record<string, Json>>,
  style: ReplRowStyle,
  options: {
    readonly body?: ReplSessionRow["body"];
    readonly participantPrefix?: string;
    readonly claim?: boolean;
    readonly runs?: readonly ReplTokenRun[];
    readonly message?: ReplSessionMessage;
  } = {},
): ReplSessionRow {
  return Object.freeze({ key, label, action: Object.freeze({ ...action }), style, ...options });
}

function materializeSessionRow(one: ReplSessionRow, claimed: string | undefined): Described {
  return one.action === undefined
    ? line(one.key, one.label, one.style, one.runs)
    : row(one.key, one.label, one.action, one.style, {
        claim: one.claim ? claimed : undefined,
        runs: one.runs,
      });
}

interface ReplSessionPreparationStore {
  fit(
    view: ReplView,
    renderer: ReplRenderer,
    width: number,
  ): Operation<Result<ReplSessionSequence>>;
  prepare(view: ReplView, width: number): ReplSessionSequence;
  materialize: typeof materializeSessionRow;
}

/** One line and its status, which are measured as one, and in the room its mark leaves. */
function bodyKey(body: NonNullable<ReplSessionRow["body"]>): string {
  // A body is one line of spelled-out text, so a newline separates the parts.
  return `${body.command === undefined ? "" : "command"}\n${body.keep}\n${body.text}`;
}

function createSessionPreparationStore(): ReplSessionPreparationStore {
  let held:
    | {
        readonly facts: readonly ReplConversationFact[];
        readonly sequence: ReplSessionSequence;
      }
    | undefined;
  let fitted:
    | {
        logical: ReplSessionSequence;
        sequence: ReplSessionSequence;
        renderer: ReplRenderer;
        columns: number;
        rows: number;
      }
    | undefined;
  // Each message line and its status as one row shows them, for the renderer,
  // room and terminal they were measured with, so a refit measures only what it
  // has not seen.
  let shown:
    | {
        readonly renderer: ReplRenderer;
        readonly room: number;
        readonly columns: number;
        readonly rows: number;
        readonly lines: Map<string, ReplFittedCells>;
      }
    | undefined;
  return {
    materialize: materializeSessionRow,
    *fit(view, renderer, width) {
      const logical = this.prepare(view, width);
      if (
        fitted?.logical === logical &&
        fitted.renderer === renderer &&
        fitted.columns === view.size.columns &&
        fitted.rows === view.size.rows
      ) {
        return Ok(fitted.sequence);
      }
      const labels = new Map<string, string>();
      const fittedNames = new Map<string, ReplSessionRow>();
      for (const row of logical.rows) {
        const prefix = row.participantPrefix;
        if (prefix === undefined) {
          continue;
        }
        let label = labels.get(row.label);
        if (label === undefined) {
          const measured = yield* fitCells(
            renderer,
            view.size,
            row.label,
            "",
            Math.max(0, width - LABEL_ROOM),
          );
          if (!measured.ok) {
            return measured;
          }
          label = measured.value.text;
          labels.set(row.label, label);
        }
        fittedNames.set(row.key, {
          ...row,
          label,
          runs: tokenRuns([
            { text: label.slice(0, prefix.length), token: "metadata" },
            { text: label.slice(prefix.length), token: "output" },
          ]),
        });
      }
      const bodies = new Map<string, ReplCellLine & { readonly command: boolean }>();
      for (const row of logical.rows) {
        if (row.body !== undefined) {
          bodies.set(bodyKey(row.body), {
            text: row.body.text,
            keep: row.body.keep,
            command: row.body.command !== undefined,
          });
        }
      }
      if (bodies.size === 0 && fittedNames.size === 0) {
        return Ok(logical);
      }
      const room = Math.max(1, width - LABEL_ROOM - MARKER_ROOM.length);
      if (
        shown?.renderer !== renderer ||
        shown.room !== room ||
        shown.columns !== view.size.columns ||
        shown.rows !== view.size.rows
      ) {
        shown = {
          renderer,
          room,
          columns: view.size.columns,
          rows: view.size.rows,
          lines: new Map(),
        };
      }
      const known = shown.lines;
      const missing = [...bodies].filter(([key]) => !known.has(key));
      for (const command of [false, true]) {
        const wanted = missing.filter(([, one]) => one.command === command);
        const lineCuts = yield* fitCellsTogether(
          renderer,
          view.size,
          wanted.map(([, one]) => one),
          command ? room + MARKER_ROOM.length - COMMAND_MARK.length : room,
        );
        if (!lineCuts.ok) {
          return lineCuts;
        }
        for (const [at, [key]] of wanted.entries()) {
          known.set(key, lineCuts.value[at]);
        }
      }
      for (const key of known.keys()) {
        if (!bodies.has(key)) {
          known.delete(key);
        }
      }
      const rows = logical.rows.map((row): ReplSessionRow => {
        const name = fittedNames.get(row.key);
        if (name !== undefined) {
          return name;
        }
        const body = row.body === undefined ? undefined : known.get(bodyKey(row.body));
        if (row.body === undefined || body === undefined) {
          return row;
        }
        const marked = row.body.prompt;
        const prefix =
          (row.action === undefined ? CONTROL_ROOM : "") +
          (marked ? AGENT_MARK.text : row.body.command === undefined ? MARKER_ROOM : COMMAND_MARK);
        const label = prefix + body.text;
        const visible = body.visible.trimEnd();
        return {
          ...row,
          label,
          runs: marked
            ? markedRuns(AGENT_MARK, label, row.style.role)
            : row.body.command === undefined
              ? undefined
              : tokenRuns([
                  {
                    text: label.slice(0, label.length - row.body.keep.length),
                    token: row.style.role,
                  },
                  { text: row.body.keep, token: row.body.command.keepRole },
                ]),
          message:
            visible.length === 0
              ? undefined
              : {
                  prefix: (row.action === undefined ? 0 : CONTROL_ROOM.length) + prefix.length,
                  text: visible,
                },
        };
      });
      const sequence = {
        rows,
        positions: new Map(rows.map((row, index) => [row.key, index])),
      };
      fitted = { logical, renderer, sequence, columns: view.size.columns, rows: view.size.rows };
      return Ok(sequence);
    },
    prepare(view, width) {
      const turns = chronology(view.model, view.live);
      const decisions = view.live.agent.decisions;
      const sidekick = view.live.sidekick;
      const compact = staged(view) !== undefined;
      const facts: ReplConversationFact[] = [
        width,
        view.size.columns,
        view.size.rows,
        compact,
        conversationTabOf(view.state),
        view.state.conversationSelected?.sessions,
        view.state.conversationSelected?.transcript,
        view.state.showUsage === true,
        view.state.inspection?.kind,
        view.state.inspection?.key,
        view.state.route.session,
        view.state.route.surface,
        view.state.filtering,
        turns.length,
        view.model.entries.length,
        ...(compact
          ? [
              view.live.running,
              view.live.lifecycle?.entry,
              ...view.model.entries.slice(-1).map((entry) => roundWait(entry, view)?.kind),
            ]
          : []),
      ];
      for (const item of view.model.entries) {
        facts.push(item.key, item.order, item.terminal?.status);
      }
      for (const decision of decisions) {
        facts.push(decision.entry, decision.request, decision.title, decision.choice, decision.by);
      }
      for (const slot of view.live.agent.slots) {
        facts.push(slot.calls);
      }
      if (compact) {
        for (const item of view.workspace?.feedback ?? []) {
          facts.push(item.key, item.source, item.label, item.entries.length, item.usageLine);
          for (const one of item.entries) {
            facts.push(one.key, one.round);
          }
        }
      }
      for (const turn of turns) {
        facts.push(
          turn.key,
          turn.entry,
          turn.prompt,
          turn.state,
          turn.text,
          turn.contextCompactions,
          turn.agent,
          turn.sessionKey,
          turn.sessionName,
          turn.status,
          turn.stopReason,
          turn.failure,
          turn.usage,
          turn.marker,
          turn.request?.key,
          turn.request?.title,
          turn.request?.toolCallId,
          turn.audits.length,
        );
        for (const audit of turn.audits) {
          facts.push(audit.title, audit.toolCallId, outcomeOf(audit));
        }
        facts.push(turn.inputResults?.length);
        for (const event of turn.inputResults ?? []) {
          const result = event.result;
          facts.push(
            event.type,
            event.type === "question_answer_result" ? event.questionId : event.permissionId,
            event.inputId,
            result.status,
          );
          if (result.status === "invalid") {
            facts.push(result.reason);
            if (result.reason === "schema") {
              facts.push(result.issues.length);
              for (const issue of result.issues) {
                facts.push(issue.instancePath, issue.message);
              }
            }
          }
        }
      }
      if (!compact) {
        facts.push(
          sidekick !== undefined,
          sidekick?.refusal,
          view.state.showUsage === true ? sidekick?.usageTotal : undefined,
          sidekick?.availability.sessions.length,
        );
        facts.push(...(sidekick?.availability.sessions ?? []));
        facts.push(sidekick?.turns.length);
        for (const turn of sidekick?.turns ?? []) {
          facts.push(
            turn.key,
            turn.conversation,
            turn.agent,
            turn.turn,
            turn.answer,
            turn.title,
            turn.state,
            turn.running,
            turn.failed,
            view.state.showUsage === true ? turn.usageLine : undefined,
            turn.sessionKey,
            turn.text,
            turn.contextCompactions,
            turn.failure,
          );
        }
      }
      if (
        held !== undefined &&
        facts.length === held.facts.length &&
        facts.every((one, at) => one === held?.facts[at])
      ) {
        return held.sequence;
      }
      const rows = compact
        ? stagedConversationRows(view, turns, width)
        : sessionRows(view.state, turns, width, sidekick);
      const sequence = { rows, positions: new Map(rows.map((one, at) => [one.key, at])) };
      held = { facts, sequence };
      return sequence;
    },
  };
}

/**
 * A Round divider fitted to its row. The divider itself is muted, and the
 * outcome it names keeps that outcome's own ink, as it does everywhere else.
 */
function roundDivider(
  entry: ReplEntry,
  view: ReplView,
  width: number | undefined,
  style: ReplRowStyle,
): { readonly label: string; readonly runs: readonly ReplTokenRun[] } {
  const head = `${entry.order}`;
  const outcome = workState(entry, view.model, view.live);
  const waiting = roundWait(entry, view) !== undefined;
  const word = waiting
    ? "? Waiting"
    : entry.terminal?.status === "err"
      ? "× failed"
      : entry.terminal?.status === "cancelled"
        ? "■ interrupted"
        : entry.terminal === undefined && outcome.style.role === "lifecycle-active"
          ? "● running"
          : undefined;
  const lead = word === undefined ? head : `${head} · `;
  const label = fitControl([{ text: word === undefined ? head : lead + word, elide: true }], width);
  const end = lead.length + (word?.length ?? 0);
  return {
    label,
    runs: tokenRuns([
      { text: label.slice(0, lead.length), token: style.role },
      { text: label.slice(lead.length, end), token: waiting ? "waiting" : outcome.style.role },
      { text: label.slice(end), token: style.role },
    ]),
  };
}

function stagedConversationRows(
  view: ReplView,
  turns: readonly ReplSessionTurn[],
  width: number | undefined,
): readonly ReplSessionRow[] {
  const tab = conversationTabOf(view.state);
  const filter = view.state.route.session;
  const turnsByEntry = new Map<string, ReplSessionTurn[]>();
  for (const turn of turns) {
    const group = turnsByEntry.get(turn.entry);
    if (group === undefined) {
      turnsByEntry.set(turn.entry, [turn]);
    } else {
      group.push(turn);
    }
  }
  const commands = transcriptCommands(view);
  // What the unfiltered Transcript records under each Round besides its
  // messages: delivered feedback, and settled permission requests whose turn is
  // no longer shown. A Round with only these still has its divider there.
  const receiptsByEntry = new Map<string, ReplRecordedFeedback[]>();
  const decisionsByEntry = new Map<string, ReplAgentReading["decisions"][number][]>();
  if (tab === "transcript" && filter === undefined) {
    for (const packet of view.workspace?.feedback ?? []) {
      for (const one of packet.entries) {
        const list = receiptsByEntry.get(one.key);
        if (list === undefined) {
          receiptsByEntry.set(one.key, [packet]);
        } else {
          list.push(packet);
        }
      }
    }
    const shown = new Set(turns.map((turn) => turn.key));
    for (const decision of view.live.agent.decisions) {
      if (shown.has(decision.turn)) {
        continue;
      }
      const list = decisionsByEntry.get(decision.entry);
      if (list === undefined) {
        decisionsByEntry.set(decision.entry, [decision]);
      } else {
        list.push(decision);
      }
    }
  }
  const rounds = view.model.entries.filter(
    (entry) =>
      turnsByEntry.has(entry.key) ||
      receiptsByEntry.has(entry.key) ||
      decisionsByEntry.has(entry.key),
  );
  const items: ReplSessionRow[] = [];
  if (rounds.length === 0) {
    items.push(sessionLine("sessions:none", `${CONTROL_ROOM}(none retained)`, styleOf("metadata")));
    return items;
  }
  if (tab === "sessions") {
    for (const [roundIndex, entry] of rounds.entries()) {
      if (roundIndex > 0) {
        items.push(sessionLine(`sessions:gap:${entry.key}`, "", styleOf("metadata")));
      }
      const dividerKey = `sessions:round:${entry.key}`;
      const dividerStyle = styleOf("metadata", {
        selected: view.state.conversationSelected?.sessions === dividerKey,
      });
      const divider = roundDivider(entry, view, width, dividerStyle);
      items.push(
        sessionControl(
          dividerKey,
          divider.label,
          { select: "round-output", entry: entry.key, fromKey: dividerKey },
          dividerStyle,
          { claim: true, runs: divider.runs },
        ),
      );
      const seen = new Set<string>();
      for (const turn of turnsByEntry.get(entry.key) ?? []) {
        const key = turn.sessionKey;
        if (key === undefined || key.length === 0 || seen.has(key)) {
          continue;
        }
        seen.add(key);
        const display = sessionDisplayParts(turn.agent, turn.sessionName);
        const prefix = `${display.agent} · `;
        const full = fitControl([{ text: prefix }, { text: display.name, elide: true }], width);
        const prefixText = full.slice(0, Math.min(prefix.length, full.length));
        const nameText = full.slice(prefixText.length);
        const rowKey = `sessions:participant:${entry.key}:${key}`;
        const runs = tokenRuns([
          { text: prefixText, token: "metadata" },
          ...(nameText.length > 0 ? [{ text: nameText, token: "output" as const }] : []),
        ]);
        items.push(
          sessionControl(
            rowKey,
            full,
            { select: "session", session: key, fromKey: rowKey },
            styleOf("output", {
              selected: view.state.conversationSelected?.sessions === rowKey || filter === key,
            }),
            { claim: true, runs },
          ),
        );
      }
    }
    return items;
  }
  // Transcript tab: group strictly by each turn's recorded originating Round.
  // Keep every participating Round divider in order even when filtered to zero matches.
  let previousWasDivider = true;
  for (const [roundIndex, entry] of rounds.entries()) {
    if (roundIndex > 0 && !previousWasDivider) {
      items.push(sessionLine(`sessions:gap:round:${entry.key}`, "", styleOf("metadata")));
    }
    const dividerKey = `sessions:round:${entry.key}`;
    const dividerStyle = styleOf("metadata", {
      selected: view.state.conversationSelected?.transcript === dividerKey,
    });
    const divider = roundDivider(entry, view, width, dividerStyle);
    items.push(
      sessionControl(
        dividerKey,
        divider.label,
        { select: "round-output", entry: entry.key, fromKey: dividerKey },
        dividerStyle,
        { claim: true, runs: divider.runs },
      ),
    );
    previousWasDivider = true;
    const groupTurns = (turnsByEntry.get(entry.key) ?? []).filter(
      (turn) => filter === undefined || turn.sessionKey === filter,
    );
    for (const [turnIndex, turn] of groupTurns.entries()) {
      if (turnIndex > 0) {
        items.push(sessionLine(`sessions:gap:turn:${turn.key}`, "", styleOf("metadata")));
      }
      const rows = compactTurn(
        turn,
        width,
        view.state.conversationSelected?.transcript,
        commands.get(turn.key),
      );
      items.push(...rows);
      if (view.state.showUsage === true && turn.state === "retained") {
        items.push(
          ...usageSessionRows(
            `sessions:turn:${turn.key}:usage`,
            turnUsageSummary(turn.usage),
            width,
            CONTROL_ROOM + MARKER_ROOM,
          ),
        );
      }
      if (rows.length > 0) {
        previousWasDivider = false;
      }
    }
    for (const packet of receiptsByEntry.get(entry.key) ?? []) {
      const label = fitControl(
        [{ text: FEEDBACK_MARK.text }, { text: packet.label, elide: true }],
        width,
      );
      items.push(
        sessionControl(
          `sessions:feedback:${entry.key}:${packet.key}`,
          label,
          inspectionAction("feedback", packet.key),
          styleOf("output"),
          { runs: markedRuns(FEEDBACK_MARK, label, "output") },
        ),
      );
      if (view.state.showUsage === true && packet.usageLine !== undefined) {
        items.push(
          ...usageSessionRows(
            `sessions:feedback:${entry.key}:${packet.key}:usage`,
            packet.usageLine,
            width,
            CONTROL_ROOM + MARKER_ROOM,
          ),
        );
      }
      previousWasDivider = false;
    }
    const orphaned = decisionsByEntry.get(entry.key) ?? [];
    const shorten = withoutSharedDirectory(orphaned.map((decision) => decidedCommand(decision)));
    for (const decision of orphaned) {
      items.push(commandRow(entry.key, shorten(decidedCommand(decision)), decision));
      previousWasDivider = false;
    }
  }
  return items;
}

function sessionRows(
  state: ReplState,
  turns: readonly ReplSessionTurn[],
  /**
   * How wide the frame measured the region these rows land in.
   */
  width: number | undefined,
  /**
   * What this execution's Sidekick says, where the screen has one.
   *
   * Absent is no Sidekick installation at all, and the surface then draws
   * exactly the one entry reading it always did — no section headings, and the
   * same empty placeholder. Present is both owners' work in two labelled
   * sections. They are not interleaved — the entry turns keep their order and
   * the chat's follow in theirs, because an interleaving would have to assert an
   * order these two files do not share.
   */
  sidekick: ReplSidekickReading | undefined,
): readonly ReplSessionRow[] {
  const items: ReplSessionRow[] = [];
  const filter = state.route.session;
  // Entry keys in their own order, then the Sidekick's in its own, each
  // earliest-observed first and a duplicate offered once. Which section a key
  // came from is not a fact about the key, so one list of choices filters both.
  const offered = [...conversations(turns)];
  for (const key of sidekick?.availability.sessions ?? []) {
    if (!offered.includes(key)) {
      offered.push(key);
    }
  }
  // The original Sessions surface places conversation choices above its list.
  if (offered.length > 0) {
    // All is a control rather than the absence of one: clearing a filter is
    // something a person does, and a list that could only be narrowed would
    // leave them holding a view they cannot get out of.
    items.push(
      sessionControl(
        "sessions:all",
        filter === undefined ? "  All conversations" : "  All conversations (filtered)",
        { select: "all-sessions" },
        styleOf("action", { selected: filter === undefined }),
        {},
      ),
    );
    for (const key of offered) {
      items.push(
        sessionControl(
          `sessions:conversation:${key}`,
          fitControl(
            [{ text: `  ${filter === key ? "> " : ""}` }, { text: headline(key), elide: true }],
            width,
          ),
          { select: "session", session: key },
          styleOf("pane-heading", { selected: filter === key }),
          {},
        ),
      );
    }
  }
  // Which owner's work this is, said once above each list. Without a Sidekick
  // there is one owner and the surface says so by having no sections at all;
  // with one the Sessions surface names two, in a fixed order, each keeping its
  // own history's order rather than being merged into an order neither file
  // establishes.
  if (sidekick !== undefined) {
    items.push(sessionLine("sessions:section:entries", "  Entry agents", styleOf("pane-heading")));
  }
  const entries: ReplSessionRow[] = [];
  for (const turn of turns) {
    if (filter !== undefined && turn.sessionKey !== filter) {
      continue;
    }
    const entryPrompt = fittedMessage(
      [{ text: "  " }],
      turn.prompt,
      [{ text: " · " }, { text: stateOf(turn), keep: true }],
      width,
      LABEL_ROOM,
    );
    entries.push(
      sessionControl(
        `sessions:turn:${turn.key}`,
        // The state comes last and stays: it is why this row is on the screen,
        // and a prompt nobody bounded must not be what takes it off.
        entryPrompt.label,
        // A turn is read at the position its record holds; a live one has none
        // to go to yet, so it selects the surface it is already on.
        turn.marker === undefined
          ? { select: "surface", surface: "sessions" }
          : { select: "marker", marker: turn.marker },
        // What was asked and how far it got, which is what this row exists to
        // say. The provider's session key, the path and the stop reason are the
        // subordinate rows below it.
        turnStyle(turn),
        // A settled permission sends focus back to the turn that was waiting, so
        // this is the row that may be claimed.
        { claim: true, message: entryPrompt.message },
      ),
    );
    if (turn.agent !== undefined || turn.sessionKey !== undefined) {
      const said = [turn.agent, turn.sessionKey].filter((fact) => fact !== undefined);
      entries.push(
        sessionLine(
          `sessions:turn:${turn.key}:whose`,
          fitLine([{ text: "    " }, { text: said.join(" · "), elide: true }], width),
          styleOf("metadata"),
        ),
      );
    }
    entries.push(...inputResultRows(turn, width));
    for (let index = 0; index < (turn.contextCompactions ?? 0); index++) {
      entries.push(
        sessionLine(
          `sessions:turn:${turn.key}:compacted:${index}`,
          "Context compacted",
          styleOf("metadata"),
        ),
      );
    }
    if (turn.text.length > 0) {
      const entryText = fittedMessage([{ text: "    " }], turn.text, [], width, 0);
      entries.push(
        sessionLine(
          `sessions:turn:${turn.key}:text`,
          entryText.label,
          styleOf("output"),
          undefined,
          entryText.message,
        ),
      );
    }
    if (turn.stopReason !== undefined) {
      entries.push(
        sessionLine(
          `sessions:turn:${turn.key}:stop`,
          fitLine([{ text: "    stopped: " }, { text: turn.stopReason, elide: true }], width),
          styleOf("metadata"),
        ),
      );
    }
    if (turn.failure !== undefined) {
      entries.push(
        sessionLine(
          `sessions:turn:${turn.key}:failed`,
          fitLine([{ text: "    " }, { text: headline(turn.failure), elide: true }], width),
          styleOf("failed-outcome"),
        ),
      );
    }
    const request = turn.request;
    if (request !== undefined) {
      // Inline, on the turn that is waiting. Focusable where it can be answered
      // and a plain fact where it cannot: the grammar answers a request on the
      // Sessions surface, and a control that refused when activated would be a
      // target that does nothing. Either way, arriving here opens nothing —
      // somebody activates it.
      const asks: readonly ReplLabelPart[] = [
        { text: "    asks: " },
        {
          text: headline(request.command ?? permissionMessage(request)),
          elide: true,
        },
      ];
      entries.push(
        state.route.surface === "sessions"
          ? sessionControl(
              `sessions:request:${request.key}`,
              fitControl(asks, width),
              { select: "permission", request: request.key },
              styleOf("waiting"),
              {},
            )
          : sessionLine(
              `sessions:request:${request.key}`,
              fitLine(asks, width),
              styleOf("waiting"),
            ),
      );
    }
    for (const [at, audit] of turn.audits.entries()) {
      // Read, never answered: a record is what a turn was granted, and offering
      // a control here would invite somebody to answer a question nobody asked.
      entries.push(
        sessionLine(
          `sessions:audit:${turn.key}:${at}`,
          // The outcome comes last and stays, for the same reason a turn's state
          // does: it is the whole of what a retained audit says.
          fitLine(
            [
              { text: "    granted: " },
              { text: headline(audit.title ?? audit.toolCallId), elide: true },
              { text: " — " },
              { text: outcomeOf(audit), keep: true },
            ],
            width,
          ),
          styleOf("metadata"),
        ),
      );
    }
  }
  items.push(...entries);
  if (sidekick === undefined) {
    // One owner, one list, and exactly the surface this has always been.
    return items;
  }
  if (entries.length === 0) {
    // Said rather than left blank: a section that drew nothing would read as a
    // gap, and a reader cannot tell a gap from a list that failed to appear.
    // One list has no section to report empty, so it says so once at the end.
    items.push(sessionLine("sessions:entries:none", "    No entry turns.", styleOf("metadata")));
  }
  items.push(sessionLine("sessions:section:sidekick", "  Sidekick", styleOf("pane-heading")));
  if (sidekick.refusal !== undefined) {
    // A chat history this version cannot read. Its own reason stands here, and
    // it does not masquerade as a Sidekick that has done no work: showing
    // somebody an empty section for a file that holds their conversations is
    // the one answer that cannot be corrected later.
    items.push(
      sessionLine(
        "sessions:sidekick:refusal",
        `    ${sidekick.refusal}`,
        styleOf("failed-outcome"),
      ),
    );
    return items;
  }
  if (state.showUsage === true && sidekick.usageTotal !== undefined) {
    items.push(...usageSessionRows("sessions:sidekick:usage-total", sidekick.usageTotal, width));
  }
  const chat = sidekick.turns.filter((turn) => filter === undefined || turn.sessionKey === filter);
  if (chat.length === 0) {
    items.push(
      sessionLine("sessions:sidekick:none", "    No Sidekick turns.", styleOf("metadata")),
    );
    return items;
  }
  for (const turn of chat) {
    const sidekickTitle = fittedMessage(
      [{ text: "    " }],
      turn.title,
      [{ text: " \u00b7 " }, { text: turn.state, keep: true }],
      width,
      LABEL_ROOM,
    );
    items.push(
      sessionControl(
        `sessions:${turn.key}`,
        sidekickTitle.label,
        // Activating it opens the chat that contains it and brings it into
        // view. Never a History marker: a Sidekick turn is in no entry
        // position, and navigating to a guessed one would freeze the entry
        // reading at a place this turn says nothing about.
        {
          select: "sidekick-turn",
          conversation: turn.conversation,
          // Its own ordinal where a record holds one, and nothing where none
          // does: work still in flight is opened in its chat without a saved
          // row to reveal, rather than against a number this screen made up.
          ...(turn.turn === null ? {} : { turn: turn.turn }),
        },
        turn.running
          ? styleOf("waiting")
          : turn.failed
            ? styleOf("failed-outcome")
            : styleOf("output"),
        { message: sidekickTitle.message },
      ),
    );
    if (state.showUsage === true && turn.usageLine !== undefined) {
      items.push(...usageSessionRows(`sessions:${turn.key}:usage`, turn.usageLine, width));
    }
    // Whose work this was: this section's own owner, then the chat's agent and
    // the chat itself, then the provider conversation where one is known. Never
    // whichever agent happens to be active now — a conversation does not change
    // agent in place, so its turns say what actually answered in them.
    const whose = ["Sidekick", turn.agent, turn.conversation];
    if (turn.sessionKey !== undefined) {
      whose.push(turn.sessionKey);
    }
    items.push(
      sessionLine(
        `sessions:${turn.key}:whose`,
        fitLine([{ text: "      " }, { text: whose.join(" \u00b7 "), elide: true }], width),
        styleOf("metadata"),
      ),
    );
    for (let index = 0; index < (turn.contextCompactions ?? 0); index++) {
      items.push(
        sessionLine(
          `sessions:${turn.key}:compacted:${index}`,
          "Context compacted",
          styleOf("metadata"),
        ),
      );
    }
    if (turn.text.length > 0) {
      const sidekickText = fittedMessage([{ text: "      " }], turn.text, [], width, 0);
      items.push(
        sessionLine(
          `sessions:${turn.key}:text`,
          sidekickText.label,
          styleOf("output"),
          undefined,
          sidekickText.message,
        ),
      );
    }
    if (turn.failure !== undefined) {
      items.push(
        sessionLine(
          `sessions:${turn.key}:failed`,
          fitLine([{ text: "      " }, { text: headline(turn.failure), elide: true }], width),
          styleOf("failed-outcome"),
        ),
      );
    }
  }
  return items;
}

/**
 * The Entries catalog, as rows, in immutable admission order.
 *
 * Admission order and nothing else: not completion, not terminal outcome, not
 * publication and not latest activity. An entry's place in this list is a fact
 * about when it was admitted, so a row cannot move out from under somebody
 * because a later entry finished first.
 *
 * Each row is keyed by its entry's own stable key rather than by where it sits
 * in whatever window is showing, so scrolling moves the window and changes the
 * identity of nothing in it. Its nested scopes follow it, keyed by the path
 * that selects them — which begins with that entry, so two entries holding the
 * same component cannot collide.
 *
 * The outcome comes before the name, because the name is unbounded and the
 * column is not. A sidebar is 28 columns at its narrowest, and this row is the
 * one place a reader is promised an entry's outcome — put it after an
 * arbitrarily long root name and a long enough name takes the promise away.
 */
function entryContent(
  model: ReplModel,
  reading: string | undefined,
  /** How wide the frame measured the region these rows land in, if it has. */
  width: number | undefined,
  /**
   * The key this frame restores focus to, for the entry row that turns out to be
   * it.
   *
   * A narrow frame draws no inspection region, so an answer given there is
   * restored to the entry that owns the record rather than to the record's own
   * row — which is the control a reader can actually see.
   */
  claim?: string | undefined,
): readonly Described[] {
  const items: Described[] = [];
  for (const entry of model.entries) {
    items.push(
      row(
        `entry:${entry.key}`,
        // The outcome still comes before the name, and the marker takes the two
        // columns the indent already had — so a row that is not being read is
        // exactly as wide as it was.
        fitControl(
          [
            {
              text: `${selected(reading === entry.key)}${entry.order}. [${outcomeOfEntry(entry)}] `,
            },
            { text: entry.scope.name, elide: true },
          ],
          width,
        ),
        { select: "scope", scopes: [entry.key] },
        entryStyle(entry, reading === entry.key),
        { claim },
      ),
    );
    for (const scope of nested(entry.scope, [entry.key])) {
      items.push(
        row(
          `scope:${scope.path.join("/")}`,
          fitControl([{ text: "    " }, { text: scope.label, elide: true }], width),
          { select: "scope", scopes: scope.path },
          styleOf("metadata"),
          { claim },
        ),
      );
    }
  }
  return items;
}

/**
 * What one catalog row says this entry came to.
 *
 * Four readings, because those are the four a reader has to tell apart: an
 * entry whose root has not closed is unfinished — running here, or interrupted
 * before it settled — and the three outcomes a root close carries are three
 * different answers rather than one "done".
 */
function outcomeOfEntry(entry: ReplEntry): string {
  return entry.terminal === undefined ? "unfinished" : entry.terminal.status;
}

/**
 * What one catalog row means, read from the outcome its root recorded.
 *
 * The same four readings the row spells out, so the colour and the word cannot
 * disagree. An entry still being read keeps its outcome: being selected says
 * which transcript is on screen, not that the entry came to something else.
 */
function entryStyle(entry: ReplEntry, selected: boolean): ReplRowStyle {
  const terminal = entry.terminal;
  if (terminal === undefined) {
    return styleOf("waiting", { selected });
  }
  if (terminal.status === "ok") {
    return styleOf("successful-outcome", { selected });
  }
  return styleOf(terminal.status === "err" ? "failed-outcome" : "waiting", { selected });
}

/**
 * How far one turn has got, in words a reader can act on.
 *
 * How it ended and whether the history holds it are separate facts, and a turn
 * that has finished is not the same as one that has been recorded: a person
 * looking at the second may go to its position, and a person looking at the
 * first is watching this process.
 */
/**
 * What one turn's row means, read from how far the turn itself has got.
 *
 * The same four readings the row spells out. A turn nobody has answered yet is
 * waiting whatever it will become; one that failed is a failure however it was
 * phrased; and a turn that finished is the result a reader came for.
 */
function turnStyle(turn: ReplSessionTurn): ReplRowStyle {
  if (turn.state === "queued" || turn.state === "active") {
    return styleOf("waiting");
  }
  if (turn.status === "failed" || turn.failure !== undefined) {
    return styleOf("failed-outcome");
  }
  return styleOf("output");
}

function stateOf(turn: ReplSessionTurn): string {
  if (turn.state === "queued") {
    return "queued";
  }
  if (turn.state === "active") {
    return "streaming";
  }
  const ended = turn.status ?? "finished";
  return turn.state === "terminal" ? `${ended}, not recorded yet` : `${ended}, recorded`;
}

/** What a retained audit says happened, without repeating the whole record. */
function outcomeOf(audit: ReplAgentPermission): string {
  if (audit.outcome === "cancelled") {
    return "cancelled";
  }
  const chosen = audit.options.find((option) => option.optionId === audit.selected);
  return chosen === undefined ? "answered" : chosen.name;
}

/**
 * The message the presented drawer is fitting, or none because none is.
 *
 * A held question or permission behind another drawer contributes no text
 * to that drawer's fitted preview.
 */
export function previewedMessage(view: ReplView): string | undefined {
  const open = view.selection.drawers.at(-1);
  if (open?.kind === "live-permission") {
    const request = view.live.agent.requests.find((one) => one.key === view.state.permission);
    return request === undefined ? undefined : permissionMessage(request);
  }
  if (open !== undefined) {
    return open.kind === "live-elicit" ? view.live.question?.message : undefined;
  }
  return undefined;
}

/**
 * The Sidekick's question where the chat this view draws ends with it, or none.
 *
 * A pending question belongs to the current conversation, so reading an older
 * chat shows neither it nor its form. Both are as they were when the reader
 * comes back.
 */
export function askingShown(
  view: ReplView,
): { readonly held: ReplAsking; readonly question: ReplSidekickQuestion } | undefined {
  const reading = view.live.sidekick;
  const question = reading?.question;
  if (
    reading === undefined ||
    question === undefined ||
    reading.refusal !== undefined ||
    !reading.current ||
    !conversationShown(view)
  ) {
    return undefined;
  }
  const held = view.state.asking;
  return {
    question,
    held: held?.key === question.key ? held : { key: question.key, open: true, form: EMPTY_FORM },
  };
}

/** Whether this frame's focus is, or is about to be, in the Sidekick's form. */
function insideAsking(view: ReplView): boolean {
  return (focusClaim(view) ?? view.focused)?.startsWith("asking:") === true;
}

/**
 * Whether the Round's question stands beside a Sidekick question, not over it.
 *
 * Where the screen has columns for both, each form keeps its own fields and
 * only the one with focus takes keys.
 */
function questionBeside(view: ReplView): boolean {
  return (
    view.state.beside === true &&
    entryQuestionOpen(view) &&
    staged(view) !== undefined &&
    profileFor(view.size) !== "narrow"
  );
}

/** Whether the open drawer leaves the rest of the screen to the keyboard and the pointer. */
function drawerBeside(view: ReplView): boolean {
  return inlineInspectionOpen(view) || questionBeside(view);
}

/**
 * Whether the chat this view is reading is the one this Sidekick is continuing.
 *
 * True where there is no Sidekick at all, because the question is about the
 * reading rather than about the Sidekick: a frame with none draws none of its
 * controls either way, and answering `false` here would hide things that are
 * not about a chat.
 */
function currentChat(view: ReplView): boolean {
  return view.live.sidekick?.current !== false;
}

/**
 * Which editable drawer this committed view is presenting.
 *
 * One fact rather than two, because what it decides is one thing: where a
 * keystroke goes. A form held open in state while the screen shows something
 * else owns nothing — what owns typing is what is drawn.
 */
export type ReplPresented =
  | { readonly kind: "entry-question"; readonly question: ReplQuestion }
  | { readonly kind: "configure" };

export function presentedDrawer(view: ReplView): ReplPresented | undefined {
  if (view.selection.drawers.at(-1)?.kind === "live-elicit" && view.live.question !== undefined) {
    return { kind: "entry-question", question: view.live.question };
  }
  return presentedConfiguring(view) === undefined ? undefined : { kind: "configure" };
}

/**
 * Whether the Configure drawer is the thing presented in the Sidekick's pane.
 *
 * No route drawer on top, the drawer actually open, and this pane the one
 * being drawn. The Sidekick's own question stays in the chat behind it.
 */
function presentedConfiguring(view: ReplView): ReplConfiguring | undefined {
  if (view.selection.drawers.length > 0) {
    return undefined;
  }
  const held = view.state.configuring;
  // Configure belongs to the current conversation, so reading an older chat
  // hides it for the same reason it hides the Sidekick's question: a drawer that
  // configured the conversation somebody is *not* reading would apply a
  // decision to work they are not looking at.
  return held.open && showingSidekick(view) && currentChat(view) ? held : undefined;
}

/** Whether the innermost open drawer is a permission request's. */
function permissionOpen(view: ReplView): boolean {
  return view.selection.drawers.at(-1)?.kind === "live-permission";
}

/**
 * Whether the open permission drawer stands beside the right-hand pane.
 *
 * One answer for measurement, painting and hit testing. The form has no edge of
 * its own, so it fills the panes it covers whichever tab is open beside it, and
 * the chat that submitted a Round stays readable while its request is answered.
 */
export function permissionBesidePane(view: ReplView): boolean {
  return permissionOpen(view) && staged(view) !== undefined && profileFor(view.size) !== "narrow";
}

/** Whether this view's Sidekick pane is the one being drawn. */
function showingSidekick(view: ReplView): boolean {
  return profileFor(view.size) === "narrow"
    ? view.state.route.view === "sidekick"
    : (view.state.route.right ?? "sidekick") === "sidekick";
}

/**
 * Whether this frame leaves out the Sessions and Transcript column.
 *
 * Only a frame with columns can. A narrow one shows a view at a time and keeps
 * the choice for the next frame wide enough to have the column.
 */
export function sessionsFolded(view: ReplView): boolean {
  return (
    view.state.sessionsFolded === true &&
    staged(view) !== undefined &&
    profileFor(view.size) !== "narrow"
  );
}

function presentedInspection(view: ReplView): ReplInspection | undefined {
  return staged(view) === undefined ||
    view.selection.drawers.length > 0 ||
    presentedConfiguring(view) !== undefined
    ? undefined
    : view.state.inspection;
}

/** The Round's answer form where its drawer is open, and what it holds. */
function presentedForm(
  view: ReplView,
): { readonly form: ReplQuestionForm; readonly held: ReplFormState } | undefined {
  const question = view.live.question;
  return entryQuestionOpen(view) && question !== undefined
    ? { form: question.form, held: view.state.form }
    : undefined;
}

/** The form a question is answered in at one of its two places, and what it holds. */
function shownForm(
  view: ReplView,
  place: ReplFormPlace,
): { readonly form: ReplQuestionForm; readonly held: ReplFormState } | undefined {
  if (place === "drawer") {
    return presentedForm(view);
  }
  const asking = askingShown(view);
  return asking === undefined ? undefined : { form: asking.question.form, held: asking.held.form };
}

/** Who is asking the Round's question, as its heading and its button name them. */
function askerOf(view: ReplView): string | undefined {
  const round = view.model.entries.at(-1);
  return round === undefined ? undefined : `Round ${round.order}`;
}

/** Whether the running Round's own question is what this view has open. */
function entryQuestionOpen(view: ReplView): boolean {
  return view.selection.drawers.at(-1)?.kind === "live-elicit";
}

/** Whether the Round's question is open, including behind a permission request. */
function questionOpen(view: ReplView): boolean {
  const held = view.state.permissionReturn?.route.drawers ?? [];
  return [...view.selection.drawers, ...held].some((drawer) => drawer.kind === "live-elicit");
}

/** Whether the pane is showing the conversation its Sidekick question belongs to. */
function conversationShown(view: ReplView): boolean {
  return showingSidekick(view) && view.tabBody === undefined;
}

/** Whether the Sidekick is asking something in a conversation this frame does not show. */
function askingOutOfSight(view: ReplView): boolean {
  return view.live.sidekick?.question !== undefined && !conversationShown(view);
}

/** The failed turn the notice names, until a frame has drawn its row. */
function unseenFailure(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
): ReplSidekickChatRow | undefined {
  const notice = state.sidekickNotice;
  if (notice === undefined || notice.seen === true) {
    return undefined;
  }
  return live.sidekick?.chat.findLast(
    (item) =>
      item.conversation === notice.conversation &&
      item.turn === notice.turn &&
      (item.kind === "incomplete" || (item.kind === "reply" && item.failure !== undefined)),
  );
}

/** Whether this frame draws the failed turn's own row, uncovered and inside the chat window. */
function failureShown(
  view: ReplView,
  context: ReplPresentationContext,
  failure: ReplSidekickChatRow,
): boolean {
  const window = context.admission.windows.get(SIDEKICK_WINDOW);
  const at = context.chatSequence?.positions.get(`sidekick:${failure.key}`);
  return (
    window !== undefined &&
    at !== undefined &&
    at >= window.from &&
    at < window.from + window.count &&
    conversationShown(view) &&
    !modalOpen(view) &&
    view.live.sidekick?.reading === failure.conversation
  );
}

/**
 * The unseen failure the control that shows Sidekick may mark.
 *
 * Not while Sidekick works on another turn, and not while it asks something:
 * the question's own mark takes those cells, and activating the control then
 * goes to the question rather than to this failure.
 */
function markableFailure(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
): ReplSidekickChatRow | undefined {
  const reading = live.sidekick;
  return reading?.busy === true || reading?.question !== undefined
    ? undefined
    : unseenFailure(state, live);
}

/** Whether the control that shows Sidekick carries the failure mark. */
function failureMarked(view: ReplView, context: ReplPresentationContext): boolean {
  const failure = markableFailure(view.state, view.live);
  return (
    staged(view) !== undefined && failure !== undefined && !failureShown(view, context, failure)
  );
}

/**
 * Whether the Sidekick tab's label carries a mark in the two cells after it.
 *
 * Those cells are the gap before the next tab, so no tab moves when a mark
 * comes or goes. The narrow switcher keeps its own reserved cells instead.
 */
function sidekickTabMarked(view: ReplView, context: ReplPresentationContext): boolean {
  return (
    askingOutOfSight(view) || (profileFor(view.size) !== "narrow" && failureMarked(view, context))
  );
}

/**
 * The state once a committed frame has drawn the marked failure's row, or has
 * placed the failure activation asked to see.
 *
 * A placed failure keeps its window where that frame put it, and counts as
 * seen even where its reason is longer than the window holds.
 */
export function failureSettled(
  state: ReplState,
  view: ReplView,
  context: ReplPresentationContext,
): ReplState {
  const notice = state.sidekickNotice;
  const failure = unseenFailure(state, view.live);
  if (notice === undefined || failure === undefined) {
    return state;
  }
  const seen = Object.freeze({ ...notice, seen: true as const, reveal: undefined });
  const window = context.admission.windows.get(SIDEKICK_WINDOW);
  if (
    notice.reveal === true &&
    window !== undefined &&
    context.chatSequence?.positions.has(`sidekick:${failure.key}`) === true &&
    conversationShown(view) &&
    !modalOpen(view) &&
    view.live.sidekick?.reading === failure.conversation
  ) {
    const chat = failure.conversation;
    return Object.freeze({
      ...state,
      sidekickNotice: seen,
      viewports: Object.freeze({
        ...state.viewports,
        sidekick: Object.freeze({ ...state.viewports.sidekick, [chat]: window.from }),
        sidekickFollowing: Object.freeze({
          ...state.viewports.sidekickFollowing,
          [chat]: window.from >= endOf(window),
        }),
      }),
    });
  }
  return failureShown(view, context, failure)
    ? Object.freeze({ ...state, sidekickNotice: seen })
    : state;
}

/**
 * Where activating Sidekick puts focus while its failure is marked: the
 * failure's first button, or none where it offers no button.
 */
function failureFocus(
  state: ReplState,
  live: Pick<ReplLive, "sidekick">,
  failure: ReplSidekickChatRow,
): string | undefined {
  const retry = live.sidekick?.current === true ? failure.retry : undefined;
  return retry !== undefined ? `${RETRY_PREFIX}${retry.message}` : recoveryChoices(state, live)[0];
}

/**
 * The staged Round question's rectangle: the Round pane, in the editor's place.
 *
 * Beside other panes it leaves the Round's status and actions below it in view.
 * A narrow frame has one pane and few rows, so the question takes all of them
 * between the top bar and the timeline.
 */
function questionRect(view: ReplView): ReplBounds {
  const { size } = view;
  return profileFor(size) === "narrow"
    ? { x: 0, y: workspaceTopRows(size), width: size.columns, height: workspaceBodyRows(size) }
    : inspectionRect(view);
}

export function inlineInspectionOpen(view: ReplView): boolean {
  const inspection = presentedInspection(view);
  return (
    inspection !== undefined && (profileFor(view.size) !== "narrow" || inspection.kind === "event")
  );
}

function inspectionRect(view: ReplView, kind?: ReplInspection["kind"]): ReplBounds {
  const { size } = view;
  const folded = sessionsFolded(view);
  const x = workspaceTranscriptWidth(size, folded);
  const width = workspaceWorkWidth(size, folded);
  // An inspection stands over the reading and leaves the Round's status and
  // actions below it in view.
  const below = 1 + (roundStatusShown(view) ? 1 + workspaceActivitySpacing(size) : 0);
  if (x !== undefined && width !== undefined) {
    return { x, y: workspaceTopRows(size), width, height: workspaceBodyRows(size) - below };
  }
  if (kind === "event") {
    return {
      x: 0,
      y: workspaceTopRows(size),
      width: size.columns,
      height: Math.max(4, workspaceBodyRows(size) - below),
    };
  }
  const height = Math.floor(size.rows * 0.6);
  return {
    x: 0,
    y: size.rows - height - WORKSPACE_HISTORY_ROWS,
    width: size.columns,
    height,
  };
}

/**
 * Whether a modal is holding focus.
 *
 * A route drawer's own explicit close is what a person reaches before anything
 * under it, so an open permission request is never answered or dismissed by
 * something underneath. The Round's question is the one drawer that can leave
 * the rest of the screen to the keys: see {@link questionBeside}.
 */
export function modalOpen(view: ReplView): boolean {
  const inspection = presentedInspection(view);
  return (
    (view.selection.drawers.length > 0 && !questionBeside(view)) ||
    presentedConfiguring(view) !== undefined ||
    (profileFor(view.size) === "narrow" && inspection !== undefined && inspection.kind !== "event")
  );
}

/** The button whose details name this execution and hold the way out of it. */
export const DETAILS_BUTTON = "identity:repl";
const BACK_BUTTON = "identity:back";
const FORWARD_BUTTON = "identity:forward";

/** Whether Back and Forward stand beside XMD REPL: the staged screen at every size it draws. */
function travelOffered(view: ReplView): boolean {
  return staged(view) !== undefined && profileFor(view.size) !== "too-small";
}

/**
 * Whether going this way can act now.
 *
 * Only with a step that way and none waiting on the editor's question, and
 * never under something holding the keys: a drawer, the details, or a
 * question the document on screen is asking, each of which owns its input
 * until it is answered.
 */
export function travelAvailable(view: ReplView, direction: "back" | "forward"): boolean {
  const history = view.state.backForward;
  return (
    travelOffered(view) &&
    !inputHeld(view) &&
    view.state.confirmingDiscard !== true &&
    !(documentVisible(view) && view.live.document?.prompting === true) &&
    history?.pending === undefined &&
    stepTo(history, direction === "back" ? -1 : 1) !== undefined
  );
}

/** Back or Forward, as a button where it can act and as inactive text where it cannot. */
function travelControl(view: ReplView, direction: "back" | "forward"): Described {
  const key = direction === "back" ? BACK_BUTTON : FORWARD_BUTTON;
  const label = direction === "back" ? "←" : "→";
  return travelAvailable(view, direction)
    ? row(key, label, { select: "travel", direction }, styleOf("button-title"), { button: true })
    : line(key, ` ${label} `, styleOf("inactive"));
}

/** The cells Back or Forward takes: its arrow and one cell on each side, active or not. */
const TRAVEL_CELLS = 3;
const DETAILS_PANEL = "details:open";
const DETAILS_SESSION = "details:session";
const DETAILS_UNSAVED = "details:unsaved";
const DETAILS_UNSAVED_NOTE = "details:unsaved-note";
const DETAILS_EXIT = "details:exit";
export const DETAILS_LAYER = "box:details:layer";

/**
 * Whether the details under the XMD REPL button are open.
 *
 * Apart from {@link modalOpen}, which is what decides the frame a drawer stands
 * in: these stand over a frame that goes on being drawn exactly as it was.
 */
export function detailsOpen(view: ReplView): boolean {
  return view.state.details === true && staged(view) !== undefined;
}

/** Whether something in front of the screen holds the keys and the pointer. */
export function inputHeld(view: ReplView): boolean {
  return detailsOpen(view) || modalOpen(view);
}

/** The details: which execution this is, and the way out of it. */
function detailsFor(view: ReplView): {
  readonly panel: Described;
  readonly rows: readonly Described[];
} {
  const maxInside = Math.max(1, view.size.columns - TAB_INSET - 2);
  const unsaved =
    view.live.document?.edited === true ? documentTitle(view.live.document) : undefined;
  const rows = [
    line(DETAILS_SESSION, ` Session ID · ${view.state.route.execution}`, styleOf("metadata")),
    ...(unsaved === undefined
      ? []
      : [
          line(
            DETAILS_UNSAVED,
            ` ${fitLine(
              [{ text: unsaved, elide: true }, { text: " isn't saved to the file." }],
              maxInside - 2,
            )}`,
            styleOf("waiting"),
          ),
          line(
            DETAILS_UNSAVED_NOTE,
            ` ${fitLine([{ text: "Your edits will be here when you reopen.", elide: true }], maxInside - 2)}`,
            styleOf("metadata"),
          ),
        ]),
    row(
      DETAILS_EXIT,
      view.detachable === true ? "Detach REPL" : "Exit REPL",
      { select: "exit" },
      styleOf("button-title"),
      { button: true },
    ),
  ];
  return {
    panel: {
      key: DETAILS_PANEL,
      style: ORDINARY,
      description: describeNode<ReplAction>({
        key: DETAILS_PANEL,
        component: DETAILS,
        input: {},
        children: rows.map((one) => one.description),
        modal: true,
      }),
    },
    rows,
  };
}

/** The active drawer's rectangle, shared by placement and hit testing. */
function presentedRect(view: ReplView, context: ReplPresentationContext): ReplBounds | undefined {
  const workspace = staged(view) !== undefined;
  const configuring = presentedConfiguring(view) !== undefined;
  const folded = sessionsFolded(view);
  const sidekick = sidekickDrawerRect(view.size, workspace, folded);
  const rect =
    workspace &&
    (entryQuestionOpen(view) || (permissionOpen(view) && profileFor(view.size) === "narrow"))
      ? questionRect(view)
      : view.selection.drawers.length > 0
        ? (context.drawer ??
          routeDrawerRect(view.size, undefined, workspace, permissionBesidePane(view), folded))
        : configuring && workspace && sidekick !== undefined
          ? (context.configureDrawer ?? {
              ...sidekick,
              width:
                workspaceInsideWidth(sidekick.width, profileFor(view.size) !== "narrow") ??
                sidekick.width,
            })
          : configuring
            ? sidekick
            : presentedInspection(view) === undefined
              ? undefined
              : inspectionRect(view, presentedInspection(view)?.kind);
  if (rect === undefined || !workspace) {
    return rect;
  }
  const top = Math.max(rect.y, workspaceTopRows(view.size));
  return { ...rect, y: top, height: Math.max(0, rect.y + rect.height - top) };
}

/**
 * The innermost open drawer, as a modal branch holding its own controls.
 *
 * Every reading it can show — a binding's value, a recorded answer, History's
 * positions, a pending permission, the waiting question's form — is built as one
 * ordered list and shown through one measured window. Only what that window
 * holds is described, so a row outside it contributes no mounted node, no drawn
 * cell, no keyboard stop and no pointer target. The title, both window controls
 * and `[close]` stay outside the thing they move, because a control inside a
 * window scrolls away from whoever was reaching for it.
 *
 * Its detail is one child per line rather than one multi-line label, because a
 * cell is a row: a label holding three lines would show one of them, and a reader
 * would have no way to know the other two existed.
 */
function drawerFor(
  view: ReplView,
  context: ReplPresentationContext,
  wayOut: Described | undefined,
  answer: Described | undefined,
  details: ReturnType<typeof detailsFor> | undefined,
): { readonly drawer: Described; readonly rows: readonly Described[] } | undefined {
  const held = drawerContent(
    view,
    context.widths?.drawer ?? 0,
    context.preview,
    context.notices,
    context.details,
  );
  if (held === undefined) {
    return undefined;
  }
  const { title, titleStyle, dismissing, entering, content } = held;
  const inline = drawerBeside(view);
  const width = context.widths?.drawer ?? 0;
  const configuring = presentedConfiguring(view) !== undefined;
  const answering = entryQuestionOpen(view);
  // Whether the title shares its row with a filled Close: every drawer in the
  // workspace, and the older layout's forms.
  const form = answering || permissionOpen(view) || staged(view) !== undefined;
  const rows: Described[] = [];
  const reveals = (from: number, count: number) =>
    flatReveals(
      content.flatMap((one, at) =>
        drawerParts(one).map((part) => ({
          ...part,
          key: drawerFocusKey(part),
          at,
          until: lastErrorRow(content, at),
        })),
      ),
      from,
      count,
    );
  const admitted = windowed(content, context, entering && !inline, reveals);
  const readings =
    configuring &&
    view.focused !== "drawer:reading:anchor" &&
    admitted.some((one) => {
      const read = readDescription(one.description);
      return isControl(read.component, read.input);
    })
      ? admitted
      : anchored(admitted, "drawer:reading:anchor", "drawer", view.focused);
  for (const placed of readings) {
    rows.push(placed);
  }
  if (configuring) {
    const held = view.state.configuring;
    const changed = replacingAgent(held, view.live.sidekick);
    rows.push(
      row(
        "drawer:configure:apply",
        changed ? "Start new chat" : "Apply",
        { select: "configure-apply" },
        styleOf(held.agent === "" ? "inactive" : "submit-title"),
        { button: true },
      ),
      row(
        "drawer:configure:close",
        "Close",
        { select: "configure-close" },
        styleOf("button-title"),
        { button: true },
      ),
      row(
        "drawer:configure:refresh",
        "Refresh",
        { select: "configure-refresh" },
        styleOf(canRefresh(held, view.live.sidekick) ? "button-title" : "inactive"),
        { button: true },
      ),
    );
    // Keep the tray Stop inside the modal focus root, in its usual tray cell.
    if (view.live.sidekick?.busy) {
      rows.push(sidekickStop());
    }
  }
  const requested = staged(view) === undefined ? permissionRequested(view) : undefined;
  if (requested !== undefined) {
    // Opening the live request answers nothing, and the modal it covers keeps
    // its input until the request is over.
    rows.push(
      row(
        "drawer:permission:requested",
        "[Permission requested]",
        { select: "permission", request: requested.key },
        styleOf("waiting"),
        { inline: true },
      ),
    );
  }
  // Inside the modal focus root. A modal contains focus, so a way out mounted
  // beside it would be one Tab could not reach — and a drawer a person cannot
  // leave the command from is a drawer that has taken their terminal.
  //
  // Reparented, but still admitted where the action row is what draws it: a
  // control that row cannot hold whole is not described here either.
  if (!inline && answer !== undefined) {
    rows.push(answer);
  }
  if (
    !inline &&
    wayOut !== undefined &&
    (wayOut.key !== "footer:exit" || context.measuring || context.admission.actions.has(wayOut.key))
  ) {
    rows.push(wayOut);
  }
  // At the start of the buttons' row, so it is described before all of them.
  const answered = answering ? presentedForm(view) : undefined;
  const problems = answered === undefined ? 0 : formProblems(answered.form, answered.held);
  if (problems > 0) {
    rows.push(line("drawer:form:count", `× ${problems} to fix`, styleOf("failed-outcome")));
  }
  const closing = !configuring && presentedInspection(view)?.kind !== "event";
  if (closing) {
    rows.push(
      row(
        "drawer:close",
        form ? "Close" : "[close]",
        dismissing !== undefined
          ? { select: "permission-dismiss", request: dismissing }
          : { select: "close" },
        styleOf(form ? "button-title" : "action"),
        form ? { button: true } : { inline: true },
      ),
    );
  }
  if (answering) {
    const asker = askerOf(view);
    rows.push(
      row(
        FORM_SUBMIT,
        asker === undefined ? "Submit" : `Submit to ${asker}`,
        { select: "form-submit" },
        styleOf("submit-title"),
        { button: true },
      ),
    );
  }
  const contentKeys = new Set(readings.map((one) => one.key));
  const viewportRows = rows.filter((one) => contentKeys.has(one.key));
  const fixedRows = rows.filter((one) => !contentKeys.has(one.key));
  const viewport = describeNode<ReplAction>({
    key: "viewport:drawer",
    component: VIEWPORT,
    input: { window: DRAWER_WINDOW },
    children: viewportRows.map((one) => one.description),
  });
  const viewportChildren = [
    viewport,
    ...fixedRows.map((one) => one.description),
    // The innermost modal, so it takes focus from the drawer it is opened over
    // and gives it back.
    ...(details === undefined ? [] : [details.panel.description]),
  ];
  const drawer: Described = {
    key: "drawer:open",
    style: titleStyle,
    description: describeNode<ReplAction>({
      key: "drawer:open",
      component: DRAWER,
      // A title that shares its row with Close is as wide as it is.
      input: { label: width < 1 || (form && closing) ? title : title.padEnd(width, " ") },
      children: viewportChildren,
      ...(inline ? {} : { modal: true }),
    }),
  };
  return { drawer, rows: [...rows, ...(details?.rows ?? [])] };
}

function inspectionAction(
  target: "feedback" | ReplInspection["kind"],
  key: string,
  receipt: { readonly tab?: "source"; readonly entry?: string } = {},
) {
  return { select: "inspect-sidekick", target, key, ...receipt };
}

function exchangeOf(reading: ReplSidekickReading | undefined, key: string) {
  const turn = reading?.turns.find((candidate) => candidate.key === key);
  return turn?.answer === undefined
    ? []
    : (reading?.turns ?? []).filter(
        (candidate) =>
          candidate.conversation === turn.conversation &&
          candidate.answer === turn.answer &&
          !candidate.running,
      );
}

function inspectionEntries(view: ReplView, turns: readonly ReplSidekickTurnRow[]) {
  const replies = new Set(
    turns.flatMap((turn) =>
      turn.response === undefined ? [] : [`chat:${turn.conversation}:${turn.response}`],
    ),
  );
  const admitted = new Set(
    view.workspace?.work
      .filter((work) => work.settled && replies.has(work.message))
      .map((work) => work.entry),
  );
  return view.model.entries.filter((entry) => admitted.has(entry.key));
}

interface ReplInspectionRow {
  readonly key: string;
  readonly text: string;
  readonly style: ReplRowStyle;
  readonly action?: Readonly<Record<string, Json>>;
  readonly wrap?: boolean;
}

function inspectionReading(
  view: ReplView,
  inspection: ReplInspection,
): { readonly title: string; readonly rows: readonly ReplInspectionRow[] } | undefined {
  const rows: ReplInspectionRow[] = [];
  const say = (key: string, text: string, style = styleOf("metadata"), wrap = false) => {
    rows.push({ key: `drawer:inspection:${key}`, text, style, wrap });
  };
  const choose = (
    key: string,
    text: string,
    action: Readonly<Record<string, Json>>,
    wrap = false,
  ) => {
    rows.push({ key: `drawer:inspection:${key}`, text, style: styleOf("action"), action, wrap });
  };
  const link = (key: string, round: number) => {
    choose(`entry:${key}`, `linked entry Round ${round} ›`, { select: "scope", scopes: [key] });
  };
  const block = (key: string, text: string) => {
    if (text !== "") {
      for (const [offset, line] of inertCommandText(text).split("\n").entries()) {
        say(`${key}:${offset}`, line, styleOf("field-value"), true);
      }
    }
  };
  const sidekick = view.live.sidekick;
  let title: string;
  if (inspection.kind === "prompt" || inspection.kind === "reply") {
    const turn = view.model.turns.find((record) => record.marker === inspection.key);
    const entry = view.model.entries.find((record) => record.key === turn?.entry);
    if (turn === undefined || entry === undefined) {
      return undefined;
    }
    title = `Round ${entry.order} · ${inspection.kind === "prompt" ? "Component-generated Prompt" : "Agent reply"}`;
    choose("back", "Back", { select: "return-conversation" });
    block("message", inspection.kind === "prompt" ? turn.input : turn.text);
    say("agent", turn.agent + " · " + (turn.sessionName ?? "Unnamed session"));
    block("identity", "Session identity · " + turn.sessionKey);
    block("event", turn.marker);
  } else if (inspection.kind === "person") {
    const person = sidekick?.chat.find(
      (item) => item.kind === "person" && item.key === inspection.key,
    );
    if (person === undefined) {
      return undefined;
    }
    title = person.origin?.kind === "acp" ? "Attached client · Message" : "You · Message";
    block("person", person.text);
  } else if (inspection.kind === "event") {
    const turns = chronology(view.model, view.live);
    const turn = turns.find((candidate) => candidate.key === inspection.key);
    if (turn === undefined) {
      return undefined;
    }
    const entry = view.model.entries.find((candidate) => candidate.key === turn.entry);
    const roundNumber = entry?.order;
    // A turn with no outcome yet names only what has been observed of it.
    const statusWord =
      turn.status === "cancelled"
        ? "■ interrupted"
        : turn.status === "failed" || turn.failure !== undefined
          ? "× failed"
          : turn.status === undefined
            ? `● ${stateOf(turn)}`
            : "✓ completed";
    title =
      roundNumber === undefined
        ? `Recorded event · ${statusWord}`
        : `Round ${roundNumber} · ${statusWord}`;
    choose("back", "‹ Back", { select: "return-from-conversation" });
    const roleLabel =
      turn.status === "cancelled"
        ? "Interruption · Component-generated Prompt"
        : turn.status === "failed" || turn.failure !== undefined
          ? "Failure · Component-generated Prompt"
          : "Component-generated Prompt";
    say("role", roleLabel, styleOf("field-label"));
    const display = sessionDisplayParts(turn.agent, turn.sessionName);
    say("session-label", `${display.agent} · ${display.name}`, styleOf("output"));
    if (turn.sessionKey !== undefined) {
      say("session-key", `Session identity  ${turn.sessionKey}`, styleOf("metadata"), true);
    }
    if (roundNumber !== undefined) {
      say("origin-round", `Originating Round  Round ${roundNumber}`, styleOf("metadata"));
      choose("open-round", `Open Round ${roundNumber} Output ›`, {
        select: "round-output",
        entry: turn.entry,
      });
    }
    if (view.state.showUsage === true && turn.state === "retained") {
      say("usage", turnUsageInDetails(turn.usage), styleOf("metadata"), true);
    }
    say("prompt-heading", "Prompt", styleOf("field-label"));
    block("prompt", turn.prompt);
    if (turn.text.length > 0) {
      say("reply-heading", "Reply", styleOf("field-label"));
      block("reply", turn.text);
    }
    if (turn.failure !== undefined) {
      say(
        "failure",
        `${turn.status === "cancelled" ? "■ " : "× "}${headline(turn.failure)}`,
        styleOf(turn.status === "cancelled" ? "waiting" : "failed-outcome"),
        true,
      );
    } else if (turn.status === "cancelled") {
      say("cancelled", "■ interrupted", styleOf("waiting"));
    }
  } else {
    const turns = exchangeOf(sidekick, inspection.key);
    if (turns.length === 0) {
      return undefined;
    }
    const selected = turns.find((turn) => turn.turn === inspection.turn);
    const visible = selected === undefined ? turns : [selected];
    title =
      selected === undefined
        ? `Sidekick · ${turns.length} saved ${turns.length === 1 ? "turn" : "turns"}`
        : `Sidekick · saved turn ${turns.indexOf(selected) + 1} of ${turns.length}`;
    for (const entry of inspectionEntries(view, visible)) {
      link(entry.key, entry.order);
    }
    if (selected?.controls !== undefined && selected.controls.length > 0) {
      say("controls", selected.controls.join(" · "), styleOf("metadata"), true);
    }
    const outputs = visible.filter((turn) => turn.text.length > 0);
    if (outputs.length > 0) {
      say("output", "Output", styleOf("field-label"));
      for (const turn of outputs) {
        block(`output:${turn.turn}`, turn.text);
      }
    }
    say("saved", "SAVED TURNS", styleOf("field-label"));
    if (selected !== undefined) {
      choose("exchange", "‹ whole exchange", { select: "inspect-saved-turn", turn: null });
    }
    const incoming = new Map<number, ReplRecordedFeedback>();
    for (const packet of view.workspace?.feedback ?? []) {
      if (packet.conversation === turns[0]?.conversation && !incoming.has(packet.turn)) {
        incoming.set(packet.turn, packet);
      }
    }
    for (const [index, turn] of turns.entries()) {
      if (turn.turn === null) {
        continue;
      }
      const packet = incoming.get(turn.turn);
      const round = packet?.entries[0]?.round;
      const controls = packet?.controls.join(", ");
      const result =
        round === undefined ? `${controls || "control"} result` : `Round ${round} result`;
      const origin =
        index === 0
          ? "prompted by your message"
          : packet === undefined
            ? undefined
            : `prompted by [X] ${result}`;
      const label = [
        `Turn ${index + 1}`,
        selected === turn ? "this turn" : undefined,
        origin,
        turn.failed ? turn.state : undefined,
      ]
        .filter((one) => one !== undefined)
        .join(" · ");
      if (selected === turn) {
        say(`turn:${turn.turn}`, label, styleOf("action", { selected: true }), true);
      } else {
        choose(`turn:${turn.turn}`, label, { select: "inspect-saved-turn", turn: turn.turn }, true);
      }
      if (view.state.showUsage === true && turn.usageLine !== undefined) {
        say(`turn:${turn.turn}:usage`, turnUsageInDetails(turn.usage), styleOf("metadata"), true);
      }
    }
  }
  return { title, rows };
}

function inspectionContent(
  view: ReplView,
  inspection: ReplInspection,
  width: number,
  details: readonly ReplFittedLine[] | undefined,
): DrawerContent | undefined {
  const reading = inspectionReading(view, inspection);
  if (reading === undefined) {
    return undefined;
  }
  const fitted = new Map<string, ReplFittedLine[]>();
  for (const piece of details ?? []) {
    const held = fitted.get(piece.line);
    if (held === undefined) {
      fitted.set(piece.line, [piece]);
    } else {
      held.push(piece);
    }
  }
  const content: DrawerRow[] = [];
  for (const item of reading.rows) {
    const pieces = fitted.get(item.key);
    const label = [{ text: item.text, elide: true }] satisfies readonly ReplLabelPart[];
    const action = item.action;
    if (action !== undefined) {
      // A wrapped label is one control. The fitted continuations take rows
      // without adding extra focus stops for the same saved turn.
      const first = pieces?.[0];
      const text =
        first === undefined
          ? fitControl(label, width)
          : (" ".repeat(first.indent) + first.text).slice(LABEL_ROOM);
      content.push({
        described: row(item.key, padControl(text, width), action, item.style, {
          claim: focusClaim(view),
        }),
      });
    }
    if (pieces === undefined && action === undefined) {
      content.push({ described: drawerLine(item.key, fitLine(label, width), width, item.style) });
    }
    for (const piece of pieces?.slice(action === undefined ? 0 : 1) ?? []) {
      content.push({
        described: drawerLine(piece.key, " ".repeat(piece.indent) + piece.text, width, item.style),
      });
    }
  }
  return {
    title: reading.title,
    titleStyle: styleOf("drawer-title"),
    content,
    entering: false,
    dismissing: undefined,
  };
}

/** What one drawer reading holds, before any window decides what is shown. */
interface DrawerContent {
  readonly title: string;
  /**
   * What the title is, which is not the same for every drawer.
   *
   * A drawer holding something nobody has answered yet is named in the accent
   * this screen already uses for waiting, so the one drawer a reader has to act
   * on is the one that says so before they have read a word of it.
   */
  readonly titleStyle: ReplRowStyle;
  readonly dismissing: string | undefined;
  readonly entering: boolean;
  readonly content: readonly DrawerRow[];
}

/**
 * Everything the innermost open drawer holds, in order, or none if it has gone.
 *
 * One builder, asked twice: once for the rows a window shows and once for how
 * many rows there are to window. A second counter is how a clamp comes to
 * disagree with the list it is clamping.
 */
function drawerContent(
  view: ReplView,
  width: number,
  preview?: readonly ReplFittedLine[] | undefined,
  notices?: ReplPreparedNotices,
  details?: readonly ReplFittedLine[],
): DrawerContent | undefined {
  const open = view.selection.drawers[view.selection.drawers.length - 1];
  if (open === undefined) {
    // No route drawer, so this is the Sidekick's own Configure or an inspection.
    const settings = presentedConfiguring(view);
    if (settings !== undefined) {
      return configureContent(view, settings, width, notices);
    }
    const inspection = presentedInspection(view);
    return inspection === undefined
      ? undefined
      : inspectionContent(view, inspection, width, details);
  }
  // Every row of this drawer reaches its own right edge. A modal that wrote only
  // its own text would let what it is in front of show through from where that
  // text stopped, because a renderer writes what changed and nothing else.
  const content: DrawerRow[] = [];
  let title: string;
  /** What the title reads as. Ordinary unless this drawer is a question. */
  let titleStyle: ReplRowStyle = styleOf("drawer-title");
  /** The pending request the permission drawer's Close control hides. */
  let dismissing: string | undefined;
  /** Whether a field may take the focus request this drawer opens with. */
  let entering = false;

  if (open.kind === "binding") {
    title = drawerTitle("Binding", open.name, width);
    content.push(
      ...detailRows("drawer:value", open.binding.value, width, styleOf("field-value"), details),
    );
  } else if (open.kind === "entry-value") {
    // The title every binding drawer has had: which entry and view the value
    // came from is the pane's heading behind it and the drawer's own identity.
    title = drawerTitle("Binding", open.name, width);
    content.push(
      ...detailRows("drawer:value", open.binding.value, width, styleOf("field-value"), details),
    );
  } else if (open.kind === "recorded-elicit") {
    title = drawerTitle("Recorded answer", open.elicitation.location, width);
    // The whole of what was asked and the whole of what was answered. A drawer is
    // where the retained value is, so a summary here would leave a reader with no
    // way to see what the record actually holds.
    content.push({
      described: drawerLine("drawer:schema", "schema", width, styleOf("field-label")),
    });
    content.push(
      ...detailRows(
        "drawer:schema",
        open.elicitation.schema,
        width,
        styleOf("field-hint"),
        details,
      ),
    );
    content.push({
      described: drawerLine("drawer:answered", "answer", width, styleOf("field-label")),
    });
    content.push(
      ...detailRows(
        "drawer:answer",
        open.elicitation.answer,
        width,
        styleOf("field-value"),
        details,
      ),
    );
  } else if (open.kind === "live-permission") {
    // The request this screen selected, read again here: a drawer draws what is
    // pending now, and the one it was opened over may have been answered or torn
    // down since.
    const request =
      view.state.permission === undefined
        ? undefined
        : view.live.agent.requests.find((candidate) => candidate.key === view.state.permission);
    if (request === undefined) {
      return undefined;
    }
    title = "Permission requested";
    titleStyle = styleOf("form-label");
    // One window over the whole of it. `options` is the provider's, and nothing
    // bounds how many it offers: a drawer that described every choice would have
    // layout clip the last ones, which are exactly the ones a person scrolled
    // down to find.
    content.push(
      ...permissionContent(view.model, view.live, request, width, view.focused, preview, notices),
    );
    dismissing = request.key;
  } else {
    const question = view.live.question;
    if (question === undefined) {
      return undefined;
    }
    const built = formContent(
      question,
      view.state.form,
      width,
      preview,
      view.focused,
      askerOf(view),
      notices,
    );
    title = built.title;
    titleStyle = built.titleStyle;
    entering = built.entering;
    content.push(...built.content);
  }

  if (content.length === 0) {
    content.push({ described: drawerLine("drawer:empty", " ", width, styleOf("metadata")) });
  }
  return { title, titleStyle, dismissing, entering, content };
}

/**
 * The rows of the authored field whose control is at `at`, from its name to its
 * last error, or none where the row there is no such control.
 */
function authoredFieldRows(
  view: ReplView,
  rows: readonly (DrawerRow | ReplSessionRow)[],
  at: number,
): { readonly from: number; readonly to: number } | undefined {
  const row = rows[at];
  if (presentedForm(view)?.form.authored !== true || row === undefined || !("field" in row)) {
    return undefined;
  }
  return fieldRowsAt(
    rows.map((one) => ("described" in one ? one.described.key : "")),
    at,
    row.field?.name,
  );
}

/** The last of the error rows right under this row, or the row itself. */
function lastErrorRow(rows: readonly (DrawerRow | ReplSessionRow)[], at: number): number {
  const below = rows
    .slice(at + 1)
    .findIndex((one) => !("described" in one && /^\w+:invalid:/.test(one.described.key)));
  return below < 0 ? rows.length - 1 : at + below;
}

/** The Round's question as the content of its drawer. */
function formContent(
  question: { readonly message: string; readonly form: ReplQuestionForm },
  held: ReplFormState,
  width: number,
  preview: readonly ReplFittedLine[] | undefined,
  focused: string | undefined,
  /** The Round that asks, by its number. */
  asker: string | undefined,
  /** The form's sentences, fitted, where this frame fitted them. */
  notices?: ReplPreparedNotices,
): {
  readonly title: string;
  readonly titleStyle: ReplRowStyle;
  readonly entering: boolean;
  readonly content: readonly DrawerRow[];
} {
  return {
    title: asker === undefined ? "Round asks" : `${asker} asks`,
    titleStyle: styleOf("form-label"),
    // The same rule inside the modal: the first control claims focus when the
    // drawer opens, and afterwards traversal inside the drawer owns it.
    entering:
      focused === undefined ||
      (!focused.startsWith("drawer:") &&
        focused !== "footer:exit" &&
        focused !== DETAILS_BUTTON &&
        focused !== DETAILS_EXIT),
    content: formRows(question, held, width, preview, focused, undefined, notices),
  };
}

/** One setting, said as a reader reads it: a model and an effort, or neither. */
function configurationSummary(settings: SessionConfiguration | undefined): string | undefined {
  const parts = [settings?.model, settings?.effort].filter((value) => value !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/**
 * Configure, as the drawer that is presenting it.
 *
 * What it says, in order: which agent this conversation is with and the field
 * that would change it, what has been *asked for* and what an agent was last
 * *verified* on, the models it offers, the effort levels of the model selected
 * here, and the three things a person can do — read again, apply, close.
 *
 * Requested and verified are two lines rather than one, because they answer
 * different questions. A preference says what somebody asked for; Core's saved
 * account of a turn that started says what an agent was actually running under.
 * Where there is no saved verification this says so rather than borrowing the
 * request to stand in for it.
 */
/**
 * The provider labels and notices to fit in the open drawer.
 *
 * One answer for two readers: the preparation that fits them to the interior
 * the frame measured, and the builder that draws the rows that fitting
 * produced. A builder deciding for itself how wide a row may be would be a
 * second opinion about the same text — and the opinion a pure builder can form
 * counts code units rather than cells, which is how a seventy-character token
 * came to be drawn as nothing at all.
 */
export function drawerNoticesOf(view: ReplView): readonly ReplDrawerNotice[] {
  if (view.selection.drawers.at(-1)?.kind === "live-permission") {
    const request = view.live.agent.requests.find((one) => one.key === view.state.permission);
    if (request === undefined) {
      return [];
    }
    const labels = request.choices.map((choice) => ({
      key: `drawer:permission:choice:${choice.optionId}`,
      text: permissionLabel(choice),
    }));
    labels.push({ key: DELEGATE_BUTTON, text: DELEGATE_LABEL });
    return labels;
  }
  const answered = presentedForm(view);
  if (answered !== undefined) {
    return formNotices(answered.form, answered.held);
  }
  const held = presentedConfiguring(view);
  return held === undefined ? [] : noticesOf(view, held);
}

function replacingAgent(held: ReplConfiguring, reading: ReplSidekickReading | undefined): boolean {
  return held.agent !== "" && reading?.agent !== undefined && held.agent !== reading.agent;
}

function canRefresh(held: ReplConfiguring, reading: ReplSidekickReading | undefined): boolean {
  return (
    !held.reading &&
    !reading?.busy &&
    !reading?.inspectionBlocked &&
    held.agent !== "" &&
    held.agent === reading?.agent
  );
}

function configureModelLabel(choice: ReplOfferedChoice): string {
  return choice.group === undefined ? choice.name : `${choice.group} · ${choice.name}`;
}

function noticesOf(view: ReplView, held: ReplConfiguring): readonly ReplDrawerNotice[] {
  const reading = view.live.sidekick;
  const found: ReplDrawerNotice[] = [];
  if (held.refusal !== undefined) {
    found.push({ key: "drawer:configure:refusal", text: held.refusal });
  }
  const replacing = replacingAgent(held, reading);
  const offered = replacing || !held.agent ? undefined : held.offered;
  if (reading?.requested !== undefined && !replacing && held.agent !== "") {
    const { requested, verified, configurationRefusal } = reading;
    if (configurationRefusal !== undefined) {
      const last = configurationSummary(verified);
      found.push({
        key: "drawer:configure:provider-refusal",
        text:
          last === undefined
            ? configurationRefusal
            : `${configurationRefusal} Last confirmed: ${last}.`,
      });
    } else if (
      (requested.model !== undefined && requested.model !== verified?.model) ||
      (requested.effort !== undefined && requested.effort !== verified?.effort)
    ) {
      found.push({
        key: "drawer:configure:pending",
        text: `Pending: ${configurationSummary(requested)}`,
      });
    }
  }
  if (held.reading) {
    found.push({
      key: "drawer:configure:asking",
      text: "Reading what this agent offers...",
    });
  }
  if (replacing && reading?.busy) {
    found.push({
      key: "drawer:configure:replacing",
      text: "This stops what Sidekick is doing now.",
    });
  }
  for (const choice of offered?.models ?? []) {
    found.push({ key: `drawer:configure:model:${choice.id}`, text: configureModelLabel(choice) });
  }
  for (const level of offered?.effort?.levels ?? []) {
    found.push({ key: `drawer:configure:effort:${level.id}`, text: level.name });
  }
  return Object.freeze(found);
}

export const CONFIGURE_LABEL_WIDTH = 8;
const CONFIGURE_AGENT_PROMPT = "Agent ".padEnd(CONFIGURE_LABEL_WIDTH);

function drawerRowPart(part: Described, group: string, width?: number): Described {
  const read = readDescription(part.description);
  return {
    ...part,
    description: describeNode<ReplAction>({
      key: read.key,
      component: read.component,
      input: { ...fields(read.input), drawerGroup: group, partWidth: width ?? null },
      ...(read.focus ? { focus: true } : {}),
    }),
  };
}

function configureLine(
  key: string,
  label: string,
  choices: readonly Described[],
  choiceWidth?: number,
): DrawerRow {
  return {
    described: drawerRowPart(
      line(key, ` ${label}`, styleOf(choices.length ? "form-label" : "configure-dim")),
      key,
      CONFIGURE_LABEL_WIDTH - 1,
    ),
    companions: choices.map((choice) => drawerRowPart(choice, key, choiceWidth)),
  };
}

function configureContent(
  view: ReplView,
  held: ReplConfiguring,
  width: number,
  notices?: ReplPreparedNotices,
): DrawerContent {
  const focused = view.focused;
  const reading = view.live.sidekick;
  const content: DrawerRow[] = [
    {
      described: field(
        "drawer:configure:agent",
        CONFIGURE_AGENT_PROMPT,
        held.agent,
        "configure-agent",
        styleOf("configure-agent"),
        {
          here: focused,
          caret: held.caret,
          ...(focusClaim(view) === "drawer:configure:agent" ? { focus: true } : {}),
        },
      ),
    },
  ];
  for (const notice of noticesOf(view, held)) {
    if (
      notice.key.startsWith("drawer:configure:model:") ||
      notice.key.startsWith("drawer:configure:effort:")
    ) {
      continue;
    }
    const role = notice.key.endsWith("refusal")
      ? "failed-outcome"
      : notice.key.endsWith("pending") ||
          notice.key.endsWith("asking") ||
          notice.key.endsWith("replacing")
        ? "waiting"
        : "metadata";
    content.push(...noticeRows(notice.key, notice.text, width, styleOf(role), notices));
  }
  const replacing = replacingAgent(held, reading);
  const offered = replacing || !held.agent ? undefined : held.offered;
  const room = Math.max(1, width - CONFIGURE_LABEL_WIDTH);
  const models = offered?.models ?? [];
  const gap = (name: string) =>
    content.push({ described: line("drawer:configure:gap:" + name, " ", styleOf("metadata")) });
  // At compact height a queued message and the replacement warning leave
  // room for both empty headings if the field gives up its blank row.
  if (models.length || !view.workspace?.queued.length || profileFor(view.size) !== "narrow") {
    gap("agent");
  }
  if (!models.length) {
    content.push(configureLine("drawer:configure:model-empty", "Model", []));
  }
  for (const [at, choice] of models.entries()) {
    const key = `drawer:configure:model:${choice.id}`;
    const fitted = notices?.get(key)?.lines;
    const name = fitted?.[0] ?? configureModelLabel(choice);
    const id = fitted?.[1] ?? "";
    const selected = held.model === choice.id;
    const mark = selected ? "◉ " : "○ ";
    content.push(
      configureLine(
        `drawer:configure:model-label:${choice.id}`,
        at === 0 ? "Model" : "",
        [
          row(
            key,
            mark + name + id,
            { select: "configure-model", model: choice.id },
            styleOf("configure-model"),
            {
              button: true,
              kind: "row",
              runs: [
                { text: mark, token: selected ? "option-chosen" : "metadata" },
                { text: name, token: selected ? "form-label" : "output" },
                { text: id, token: "metadata" },
              ],
            },
          ),
        ],
        room + 1,
      ),
    );
  }
  if (models.length) {
    gap("models");
  }
  const levels = offered?.effort;
  if (!models.length || !levels || levels.model !== held.model || !levels.levels.length) {
    content.push(configureLine("drawer:configure:effort-empty", "Effort", []));
  } else {
    let used = 0;
    let groups = 0;
    let choices: Described[] = [];
    for (const level of levels.levels) {
      const key = `drawer:configure:effort:${level.id}`;
      const option = notices?.get(key);
      const label = option?.lines[0] ?? level.name;
      const cells = (option?.cells ?? room) + 4;
      if (choices.length > 0 && used + cells > room) {
        content.push(
          configureLine(
            `drawer:configure:efforts:${groups}`,
            groups === 0 ? "Effort" : "",
            choices,
          ),
        );
        groups++;
        choices = [];
        used = 0;
      }
      const selected = held.effort === level.id;
      const mark = selected ? "◉ " : "○ ";
      choices.push(
        row(
          key,
          mark + label + " ",
          { select: "configure-effort", effort: level.id },
          styleOf("configure-model"),
          {
            button: true,
            kind: "row",
            runs: [
              { text: mark, token: selected ? "option-chosen" : "metadata" },
              { text: label + " ", token: selected ? "form-label" : "output" },
            ],
          },
        ),
      );
      used += cells;
    }
    content.push(
      configureLine(`drawer:configure:efforts:${groups}`, groups === 0 ? "Effort" : "", choices),
    );
  }
  return {
    title: "Configure",
    titleStyle: styleOf("drawer-title"),
    dismissing: undefined,
    entering: focused === undefined || !focused.startsWith("drawer:"),
    content,
  };
}

export function configurePanelHeight(
  view: ReplView,
  width: number,
  notices: ReplPreparedNotices | undefined,
): number {
  const held = presentedConfiguring(view);
  return held === undefined ? 0 : configureContent(view, held, width, notices).content.length + 3;
}

/**
 * The rows one drawer's measured window shows.
 *
 * Nothing while the frame is being measured, because the window is what that
 * pass is asking about. The drawer's opening focus request goes to the first field
 * line the window actually holds.
 */
function drawerParts(row: DrawerRow): readonly Described[] {
  return row.companions === undefined ? [row.described] : [row.described, ...row.companions];
}

function drawerFocusKey(one: Described): string {
  const child = readDescription(one.description).children[0];
  return child === undefined ? one.key : readDescription(child).key;
}

function windowed(
  content: readonly DrawerRow[],
  context: ReplPresentationContext,
  entering: boolean,
  /** Which admitted rows have logical neighbours the window is not showing. */
  reveals?: (from: number, count: number) => ReadonlyMap<string, Readonly<Record<string, string>>>,
): readonly Described[] {
  if (context.measuring) {
    return [];
  }
  const held = context.admission.windows.get(DRAWER_WINDOW);
  if (held === undefined) {
    return [];
  }
  const rows = content.slice(held.from, held.from + held.count);
  const index = entering ? rows.findIndex((candidate) => candidate.field !== undefined) : -1;
  const beyond = reveals?.(held.from, held.count);
  return rows.flatMap((candidate, at) => {
    const named = candidate.field;
    if (at !== index || named === undefined) {
      return drawerParts(candidate).map((part) => {
        const reveal = beyond?.get(drawerFocusKey(part));
        return reveal === undefined ? part : revealing(part, reveal);
      });
    }
    const read = readDescription(candidate.described.description);
    return {
      ...candidate.described,
      description: describeNode<ReplAction>({
        key: read.key,
        component: read.component,
        input: {
          ...fields(read.input),
          ...(beyond?.get(drawerFocusKey(candidate.described)) === undefined
            ? {}
            : { reveal: beyond.get(candidate.described.key) }),
        },
        focus: true,
      }),
    };
  });
}

/** The same row, told which keys reach a neighbour outside its window. */
function revealing(described: Described, reveal: Readonly<Record<string, string>>): Described {
  const read = readDescription(described.description);
  return {
    ...described,
    description: describeNode<ReplAction>({
      key: read.key,
      component: read.component,
      input: { ...fields(read.input), reveal },
      children: read.children.map((child) => {
        const nested = readDescription(child);
        return describeNode<ReplAction>({
          key: nested.key,
          component: nested.component,
          input: {
            ...fields(nested.input),
            reveal: { ...fields(fields(nested.input)?.["reveal"] ?? null), ...reveal },
          },
        });
      }),
      layout: read.layout,
      ...(read.focus ? { focus: true } : {}),
    }),
  };
}

function flatReveals(
  rows: readonly (Described & {
    readonly at?: number;
    /** The last row that is read with this one, where that is a later row. */
    readonly until?: number;
  })[],
  from: number,
  count: number,
): ReadonlyMap<string, Readonly<Record<string, string>>> {
  const controls = rows
    .map((one, at) => ({ one, at: one.at ?? at, until: one.until ?? one.at ?? at }))
    .filter(({ one }) => {
      const read = readDescription(one.description);
      return isControl(read.component, read.input) && fields(read.input)?.["pointerOnly"] !== true;
    });
  const found = new Map<string, Readonly<Record<string, string>>>();
  for (const [index, row] of controls.entries()) {
    if (row.at < from || row.at >= from + count) {
      continue;
    }
    const targets: Record<string, string> = {};
    for (const [step, arrow, alt] of [
      [-1, "ArrowUp", "Alt+ArrowUp"],
      [1, "ArrowDown", "Alt+ArrowDown"],
    ] satisfies readonly (readonly [number, string, string])[]) {
      const other = controls[index + step];
      if (other !== undefined && permissionButton(row.one.key) && permissionButton(other.one.key)) {
        targets[step < 0 ? "ArrowLeft" : "ArrowRight"] = other.one.key;
      }
      if (other !== undefined && (other.at < from || other.until >= from + count)) {
        targets[arrow] = other.one.key;
        targets[alt] = other.one.key;
      }
    }
    found.set(row.one.key, targets);
  }
  return found;
}

/**
 * Which admitted Sessions or Transcript rows have a neighbour outside the window.
 *
 * Up and Down reach the adjacent focusable row in reading order, so a staged
 * Transcript message reaches its Round dividers and a pointer-only wrapped
 * reply line is never a target. A permission request is nested beneath its
 * turn: Up and Down pass over it, the turn's Right reaches it and its Left
 * reaches the turn. On the Sessions surface a turn's Up and Down reach the
 * neighbouring turn, passing over its nested rows.
 */
function transcriptReveals(rows: readonly ReplSessionRow[], from: number, count: number) {
  const shown = (at: number): boolean => at >= from && at < from + count;
  const controls = rows
    .map((one, at) => ({ one, at }))
    .filter(
      ({ one }) =>
        one.action !== undefined &&
        one.action["pointerOnly"] !== true &&
        !one.key.startsWith("sessions:request:"),
    );
  const found = new Map<string, Readonly<Record<string, string>>>();
  for (const [index, row] of controls.entries()) {
    if (!shown(row.at)) {
      continue;
    }
    const targets: Record<string, string> = {};
    for (const [step, arrow, alt] of [
      [-1, "ArrowUp", "Alt+ArrowUp"],
      [1, "ArrowDown", "Alt+ArrowDown"],
    ] satisfies readonly (readonly [number, string, string])[]) {
      const other = controls[index + step];
      if (other !== undefined && !shown(other.at)) {
        targets[arrow] = other.one.key;
        targets[alt] = other.one.key;
      }
    }
    found.set(row.one.key, targets);
  }
  const turns = controls.filter(
    ({ one }) => one.key.startsWith("sessions:turn:") || one.action?.["select"] === "sidekick-turn",
  );
  for (const [index, row] of turns.entries()) {
    if (!shown(row.at)) {
      continue;
    }
    const targets = { ...found.get(row.one.key) };
    if (row.one.action?.["select"] !== "inspect-transcript-event") {
      delete targets["ArrowUp"];
      delete targets["ArrowDown"];
      for (const [step, key] of [
        [-1, "ArrowUp"],
        [1, "ArrowDown"],
      ] satisfies readonly (readonly [number, string])[]) {
        const other = turns[index + step];
        if (other !== undefined && !shown(other.at)) {
          targets[key] = other.one.key;
        }
      }
    }
    const end = turns[index + 1]?.at ?? rows.length;
    let childAt = row.at + 1;
    while (childAt < end && !rows[childAt]?.key.startsWith("sessions:request:")) {
      childAt += 1;
    }
    const child = childAt < end ? rows[childAt] : undefined;
    if (child !== undefined && !shown(childAt)) {
      targets["ArrowRight"] = child.key;
    }
    found.set(row.one.key, targets);
  }
  for (const [at, row] of rows.entries()) {
    if (!row.key.startsWith("sessions:request:") || !shown(at)) {
      continue;
    }
    const targets = { ...found.get(row.key) };
    delete targets["ArrowUp"];
    delete targets["ArrowDown"];
    const parent = turns.findLast((one) => one.at < at);
    if (parent !== undefined && !shown(parent.at)) {
      targets["ArrowLeft"] = parent.one.key;
    }
    found.set(row.key, targets);
  }
  return found;
}

function permissionMessage(request: ReplLivePermission): string {
  const details = [request.title, request.description].filter(
    (text): text is string =>
      !!text?.trim() && text !== request.command && text !== request.toolCallId,
  );
  return (
    [...new Set(details)].join("\n") ||
    (request.command ? "Run this command?" : "Allow this tool request?")
  );
}

/**
 * Everything a permission drawer holds inside its window, in order.
 *
 * The requested action, the waiting turn, every choice the provider offered
 * and what closing does — one ordered whole rather than a fixed head and a
 * scrolling tail, because a reader who has scrolled to the choices no longer
 * needs the line saying which call they are for taking up a row.
 */
function permissionContent(
  model: ReplModel,
  live: ReplLive,
  request: ReplLivePermission,
  width: number,
  focused: string | undefined,
  preview?: readonly ReplFittedLine[],
  notices?: ReplPreparedNotices,
): readonly DrawerRow[] {
  const rows: DrawerRow[] = [];
  const add = (described: Described) => rows.push({ described });
  const space = () => rows.push(blankRow(`${PERMISSION_SPACE}${rows.length}`, width));
  for (const [offset, part] of messageRows(
    { message: permissionMessage(request) },
    preview,
  ).entries()) {
    add(
      drawerLine(
        `drawer:permission:message:${offset}`,
        part.text,
        width,
        styleOf("source"),
        part.runs,
      ),
    );
  }
  // The command itself, whole and wrapped, because the title may name the tool
  // generically while the command is what the decision is about.
  if (request.command !== undefined) {
    space();
    const room = Math.max(1, width - COMMAND_EDGE.length);
    for (const [offset, part] of wrappedCommand(request.command, room).entries()) {
      add(
        drawerLine(
          `${COMMAND_ROW}${offset}`,
          `${COMMAND_EDGE}${part}`,
          width,
          styleOf("source"),
          tokenRuns([
            { text: COMMAND_EDGE, token: "form-edge" },
            { text: part, token: "source" },
          ]),
        ),
      );
    }
  }
  // Whose turn is waiting, so a decision is not made about an anonymous one.
  const waiting = chronology(model, live).find((candidate) => candidate.key === request.turn);
  if (request.kind !== undefined || waiting !== undefined) {
    space();
  }
  if (request.kind !== undefined) {
    add(drawerLine("drawer:permission:kind", request.kind, width, styleOf("metadata")));
  }
  if (waiting !== undefined) {
    const whose =
      waiting.sessionKey === undefined
        ? headline(waiting.prompt)
        : `${headline(waiting.prompt)} · ${waiting.sessionKey}`;
    const shown = width < 1 ? whose : fitLine([{ text: whose, elide: true }], width);
    add(drawerLine("drawer:permission:turn", shown, width, styleOf("metadata")));
  }
  // Arrival lands here so Enter cannot answer the request.
  const first = request.choices[0];
  space();
  add({
    key: PERMISSION_ANCHOR,
    style: styleOf("form-label"),
    description: describeNode<ReplAction>({
      key: PERMISSION_ANCHOR,
      component: READING,
      input: {
        label: pad("Your decision", width),
        reading: "drawer",
        reveal: { ArrowDown: first ? `drawer:permission:choice:${first.optionId}` : DENY_BUTTON },
      },
    }),
  });
  let used = 0;
  let buttons: Described[] = [];
  function finishButtons() {
    const [described, ...companions] = buttons;
    if (described !== undefined) {
      space();
      rows.push({ described, companions });
    }
    buttons = [];
    used = 0;
  }
  function addButton(
    key: string,
    label: string,
    selection: Readonly<Record<string, ReplViewData>>,
  ) {
    const fitted = notices?.get(key);
    const cells = (fitted?.cells ?? label.length) + 2;
    if (buttons.length && used + cells > width) {
      finishButtons();
    }
    const group = `drawer:permission:buttons:${rows.length}`;
    buttons.push(
      drawerRowPart(
        row(key, fitted?.lines[0] ?? label, selection, styleOf("button-title"), {
          button: true,
        }),
        group,
      ),
    );
    used += cells + 1;
    if (fitted && fitted.lines.length > 1) {
      finishButtons();
      for (const [index, part] of fitted.lines.slice(1).entries()) {
        rows.push({
          described: drawerRowPart(
            row(
              `drawer:permission:continued:${index}:${key}`,
              part,
              { ...selection, pointerOnly: true },
              styleOf("button-title", { selected: focused === key }),
              { button: true },
            ),
            `drawer:permission:buttons:${rows.length}`,
          ),
        });
      }
    }
  }
  for (const choice of request.choices) {
    addButton(`drawer:permission:choice:${choice.optionId}`, permissionLabel(choice), {
      select: "permission-choice",
      request: request.key,
      option: choice.optionId,
    });
  }
  if (!hasPermissionRejection(request)) {
    addButton(DENY_BUTTON, "Deny", { select: "permission-deny", request: request.key });
  }
  const origin = delegationOrigin(model, live, request);
  if (origin !== undefined && request.delegation?.state !== "asking") {
    addButton(DELEGATE_BUTTON, DELEGATE_LABEL, {
      select: "permission-delegate",
      request: request.key,
      ...origin,
    });
  }
  finishButtons();
  if (
    request.delegation !== undefined &&
    (origin !== undefined || request.delegation.state === "failed")
  ) {
    const status = request.delegation;
    space();
    rows.push({
      described: drawerLine(
        `${DELEGATE_BUTTON}:status`,
        status.state === "asking" ? "Sidekick is deciding…" : status.reason,
        width,
        styleOf(status.state === "asking" ? "waiting" : "failed-outcome"),
      ),
    });
  }
  return rows;
}

/** The line down the left of a requested command, and the cell after it. */
const COMMAND_EDGE = "│ ";
const COMMAND_ROW = "drawer:permission:command:";

/** How many cells of a permission form's row are its edge rather than its text. */
export function permissionEdgeOf(key: string, text: string): number {
  // The first row in view holds the reading's own key, whichever row it is.
  const command =
    key.startsWith(COMMAND_ROW) ||
    (key === "drawer:reading:anchor" && text.startsWith(COMMAND_EDGE));
  return command ? COMMAND_EDGE.length : 0;
}

/** A command split into rows of at most `room` characters. */
function wrappedCommand(command: string, room: number): readonly string[] {
  const rows: string[] = [];
  for (const line of command.split("\n")) {
    const points = [...line];
    if (points.length === 0) {
      rows.push("");
    }
    for (let at = 0; at < points.length; at += room) {
      rows.push(points.slice(at, at + room).join(""));
    }
  }
  return rows;
}

/**
 * The pending request no drawer has open, or none.
 *
 * The timeline offers it as Answer, over an open modal too. The older layout's
 * modal offers it as `[Permission requested]`. A frozen position offers none.
 */
function permissionRequested(view: ReplView): ReplLivePermission | undefined {
  if (
    view.state.route.at !== undefined ||
    view.selection.drawers.at(-1)?.kind === "live-permission"
  ) {
    return undefined;
  }
  return view.live.agent.requests[0];
}

function permissionLabel(choice: ReplLiveChoice): string {
  return `${choice.name}${lasting(choice.kind)}`;
}

/**
 * What a lasting choice lasts for.
 *
 * This Agent session, and said so: a person reading "always" in a terminal has
 * every reason to think it means their machine, and nothing here can make a rule
 * that outlives the conversation asking.
 */
function lasting(kind: ReplLiveChoice["kind"]): string {
  return kind === "allow_always" || kind === "reject_always" ? " for this Agent session" : "";
}

/** The first line of a message, for a control that is one row tall. */
/**
 * One drawer's title: what kind of reading it is, and which one.
 *
 * The kind first, because it is the fixed part and the part a reader is looking
 * for — a drawer called `plan` says nothing about whether it holds a binding or
 * an answer. The name is whatever the record carries, so it is elided before the
 * word it belongs to is: losing the end of a long name costs a reader less than
 * losing what they are looking at.
 */
function drawerTitle(kind: string, name: string | undefined, width: number): string {
  if (name === undefined || name.length === 0) {
    return kind;
  }
  return fitLine(
    [{ text: `${kind} · ` }, { text: name, elide: true }],
    width < 1 ? undefined : width,
  );
}

function headline(message: string): string {
  const [first = ""] = message.split("\n");
  return first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

function pad(label: string, width: number): string {
  return width < 1 ? label : label.padEnd(width, " ");
}

/** One piece of a row's label, and whether a long one gives up its columns. */
interface ReplLabelPart {
  readonly text: string;
  /**
   * This part is a name nothing in this product bounds.
   *
   * How long a root name, a prompt, a tool call or a provider session key is
   * belongs to whoever wrote it, so these are the parts that shorten when a row
   * cannot hold the whole label. The rest is the row's own vocabulary and stays.
   */
  readonly elide?: true;
  /**
   * This part is the fact the row exists to carry.
   *
   * A row too narrow for its own vocabulary keeps this and loses the rest,
   * never the other way round: a sidebar is thirty-two columns and a turn's
   * state can be twenty-seven of them, so there are rows where the name and the
   * state cannot both be there. Which one a reader can act on is the state.
   */
  readonly keep?: true;
}

/**
 * One row's label, fitted to the room the frame measured for its row.
 *
 * A row's rectangle bounds its box and not its characters: the engine draws the
 * text it is given and clips none of it, so a label wider than its row paints
 * into the column beside it — or onto the row below — while the target map still
 * publishes the row's own bounds. A reader then sees a turn's state somewhere it
 * cannot be pointed at, over a cell belonging to something else.
 *
 * Fitted by part rather than cut at the end, because the end is where a row says
 * what it is *about*: the state a turn is in, the outcome an audit recorded.
 * Cutting there takes the one fact the row exists to carry and keeps the name
 * that pushed it off.
 */
function fitLabel(
  parts: readonly ReplLabelPart[],
  width: number | undefined,
  reserved: number,
): string {
  const whole = parts.map((part) => part.text).join("");
  // Unmeasured. The passes that answer what the widths are describe no windowed
  // row, so a row that reaches a person always has a width; a caller counting
  // rows has none and needs none, because fitting changes no count.
  if (width === undefined || width < 1) {
    return whole;
  }
  const room = width - reserved;
  if (whole.length <= room) {
    return whole;
  }
  const elidable = parts.filter((part) => part.elide === true);
  const bounded = parts.reduce(
    (total, part) => total + (part.elide === true ? 0 : part.text.length),
    0,
  );
  if (elidable.length === 0 || bounded >= room) {
    const kept = parts
      .filter((part) => part.keep === true)
      .map((part) => part.text)
      .join("");
    if (kept === "" || kept.length >= room) {
      // Nothing here is a name, or nothing was named as the fact to keep, or
      // keeping it would take the whole row. The row keeps what it can.
      return whole.slice(0, Math.max(0, room));
    }
    // The row's own vocabulary does not fit. What it named survives whole — a
    // state cut in half is a row saying something untrue — and the names keep
    // what is left in front of it, because two rows that are only their state
    // are two rows a reader cannot tell apart.
    const names = elidable.map((part) => part.text).join(" ");
    return `${elided(names, room - kept.length - 1)} ${kept}`;
  }
  const share = Math.floor((room - bounded) / elidable.length);
  let spare = room - bounded - share * elidable.length;
  const given = new Map<ReplLabelPart, number>();
  for (const part of elidable) {
    const extra = spare > 0 ? 1 : 0;
    spare -= extra;
    given.set(part, share + extra);
  }
  return parts
    .map((part) => (part.elide === true ? elided(part.text, given.get(part) ?? 0) : part.text))
    .join("");
}

/** One name in the columns it was given, with a mark where it was cut. */
function elided(text: string, room: number): string {
  if (text.length <= room) {
    return text;
  }
  return room < 1 ? "" : `${text.slice(0, room - 1)}\u2026`;
}

/**
 * Fit one Transcript or Sessions message row and record the exact visible
 * message substring (excluding origin/indent chrome, any synthetic `…` cut
 * mark, and any trailing ` · <state>` status suffix).
 */
function fittedMessage(
  prefixParts: readonly ReplLabelPart[],
  rawMessage: string,
  suffixParts: readonly ReplLabelPart[],
  width: number | undefined,
  reserved: number,
): { readonly label: string; readonly message: ReplSessionMessage | undefined } {
  const fullFirstLine = rawMessage.split("\n")[0] ?? "";
  const displayMessage = headline(rawMessage);
  const parts: readonly ReplLabelPart[] = [
    ...prefixParts,
    { text: displayMessage, elide: true },
    ...suffixParts,
  ];
  const label = fitLabel(parts, width, reserved);
  const stripCut = (shown: string): string =>
    shown.endsWith("\u2026") && !fullFirstLine.startsWith(shown) ? shown.slice(0, -1) : shown;
  const prefixText = prefixParts.map((part) => part.text).join("");
  const suffixText = suffixParts.map((part) => part.text).join("");
  const room = width === undefined || width < 1 ? Infinity : width - reserved;
  const bounded = prefixText.length + suffixText.length;
  if (bounded < room) {
    const end = suffixText.length === 0 ? label.length : label.length - suffixText.length;
    const text = stripCut(label.slice(prefixText.length, Math.max(prefixText.length, end)));
    return {
      label,
      message: text.length === 0 ? undefined : { prefix: reserved + prefixText.length, text },
    };
  }
  const kept = suffixParts
    .filter((part) => part.keep === true)
    .map((part) => part.text)
    .join("");
  if (kept !== "" && kept.length < room && label.endsWith(` ${kept}`)) {
    const text = stripCut(label.slice(0, label.length - kept.length - 1));
    return { label, message: text.length === 0 ? undefined : { prefix: reserved, text } };
  }
  const text = stripCut(
    label.slice(
      prefixText.length,
      Math.min(label.length, prefixText.length + displayMessage.length),
    ),
  );
  return {
    label,
    message: text.length === 0 ? undefined : { prefix: reserved + prefixText.length, text },
  };
}

/** A selectable row's label, fitted to its measured row behind the marker. */
function fitControl(parts: readonly ReplLabelPart[], width: number | undefined): string {
  return fitLabel(parts, width, LABEL_ROOM);
}

/** A plain line's label, fitted to its measured row. */
function fitLine(parts: readonly ReplLabelPart[], width: number | undefined): string {
  return fitLabel(parts, width, 0);
}

/**
 * Pad one *control's* label so the row it draws is exactly as wide as its box.
 *
 * A control is marked when it holds focus, and the marker is two columns wide, so
 * a label padded to the full width draws two columns past the box it is in. The
 * overflow is clipped, which means the last two columns of the box are never
 * written — and what was behind the drawer there stays on the screen.
 */
function padControl(label: string, width: number): string {
  return pad(label, width - LABEL_ROOM);
}

/** The two cells `controlText()` puts in front of a control's label. */
export const LABEL_ROOM = 2;

function detailLines(key: string, value: Json, style: ReplRowStyle) {
  return (JSON.stringify(value, undefined, 2) ?? "null").split("\n").map((text, offset) => ({
    key: `${key}:${offset}`,
    text,
    runs: style.role === "field-value" ? jsonRuns(text) : tokenRuns([{ text, token: style.role }]),
  }));
}

export function retainedDetailsOf(view: ReplView) {
  const open = view.selection.drawers.at(-1);
  const inspection = presentedInspection(view);
  if (inspection !== undefined) {
    return (inspectionReading(view, inspection)?.rows ?? []).flatMap((item) =>
      item.wrap === true
        ? [{ key: item.key, text: (item.action === undefined ? "" : CONTROL_ROOM) + item.text }]
        : [],
    );
  }
  if (open?.kind === "binding" || open?.kind === "entry-value") {
    return detailLines("drawer:value", open.binding.value, styleOf("field-value"));
  }
  if (open?.kind === "recorded-elicit") {
    return [
      ...detailLines("drawer:schema", open.elicitation.schema, styleOf("field-hint")),
      ...detailLines("drawer:answer", open.elicitation.answer, styleOf("field-value")),
    ];
  }
  return [];
}

function detailRows(
  key: string,
  value: Json,
  width: number,
  style: ReplRowStyle,
  prepared: readonly ReplFittedLine[] | undefined,
): readonly DrawerRow[] {
  const rows =
    prepared === undefined
      ? detailLines(key, value, style).map((one) => ({ ...one, indent: 0 }))
      : prepared.filter((one) => one.line.startsWith(`${key}:`));
  return rows.map((one) => ({
    described: drawerLine(
      one.key,
      " ".repeat(one.indent) + one.text,
      width,
      style,
      tokenRuns([{ text: " ".repeat(one.indent), token: style.role }, ...one.runs]),
    ),
  }));
}

/**
 * Say one notice in a drawer, on the rows the frame fitted it onto.
 *
 * A drawer row is one row, so a notice longer than the drawer's interior has
 * to be broken somewhere. It is broken by the engine, at this frame's measured
 * width and on the original graphemes — measured, a 30-cell drawer was given a
 * 72-cell `configuration refused:` notice and drew none of its token, and a
 * row of twelve spaced CJK words measured 48 cells inside 30.
 *
 * Unprepared is the unmeasured pass, which describes no width-dependent text
 * and bounds nothing: the notice stands as the one line it is, exactly as
 * every other row of this module stands when no width has been answered yet.
 */
function noticeRows(
  key: string,
  text: string,
  width: number,
  style: ReplRowStyle,
  notices?: ReplPreparedNotices,
): readonly DrawerRow[] {
  const prepared = notices?.get(key)?.lines;
  const rows = prepared === undefined ? [`${NOTICE_INDENT}${text}`] : prepared;
  return rows.map((row, offset) => ({
    described: drawerLine(offset === 0 ? key : `${key}:${offset}`, row, width, style),
  }));
}

/** Every nested scope beneath one, with the key path that selects it. */
/** One selectable nested scope: what to call it, and the path that selects it. */
interface NestedScope {
  readonly label: string;
  readonly path: string[];
}

function nested(scope: ReplScope, path: readonly string[]): readonly NestedScope[] {
  const found: NestedScope[] = [];
  for (const child of scope.scopes) {
    const here = [...path, child.key];
    found.push({ label: `${child.kind} ${child.name}`, path: here });
    found.push(...nested(child, here));
  }
  return found;
}

/** One line of a transcript record, and what that line is. */
interface TranscriptLine {
  readonly text: string;
  readonly style: ReplRowStyle;
}

/**
 * One transcript record, as the lines it is drawn in and what each of them is.
 *
 * Decided together, because a root close draws two different things. A root that
 * recorded a result shows that result — the rendered document, which is what a
 * reader came for — and a root that recorded none shows the outcome it closed
 * with instead. One role chosen from the record's kind alone paints a whole
 * rendered document in the accent that belongs to the word `ok`.
 *
 * Read from the typed fields as each line is built, never from the string that
 * came out: a document whose own output contains the word `failed` is still
 * output, and a root that closed `err` is a failure whatever it rendered.
 */
function transcriptLines(entry: ReplRow, width: number): readonly TranscriptLine[] {
  if (entry.kind !== "terminal") {
    return lined(
      describeRow(entry, width),
      entry.kind === "output" ? styleOf("output") : styleOf("metadata"),
    );
  }
  // Three outcomes rather than one "done", and a cancellation is not a failure:
  // it is a reading that stopped.
  const outcome =
    entry.status === "ok"
      ? styleOf("successful-outcome")
      : styleOf(entry.status === "err" ? "failed-outcome" : "waiting");
  const shown =
    entry.output.length > 0
      ? lined(entry.output, styleOf("output"))
      : lined(`closed ${entry.status}`, outcome);
  // Only a failure that recorded a reason, and only for a failure: an `ok`, a
  // cancellation and an entry that never settled have no reason to show, and
  // inventing text for them would describe a failure that did not happen.
  if (entry.status !== "err" || entry.message === undefined) {
    return shown;
  }
  // Its own line, so the outcome and the reason are two rows a window can scroll
  // rather than one row a region has to clip in the middle.
  return [...shown, { text: failedLine(entry.message, width), style: styleOf("failed-outcome") }];
}

/**
 * One string as the rows it is drawn in, each under one role.
 *
 * A cell is a row, so a record holding several lines of text becomes several
 * cells. A cell given more than one line would show only the first, which is the
 * whole of what a reader would then believe was there.
 */
function lined(text: string, style: ReplRowStyle): readonly TranscriptLine[] {
  return text.split("\n").map((one) => ({ text: one, style }));
}

/**
 * One ordinary transcript row, as a line that fits where it will be drawn.
 *
 * A root close is not one of these: what it draws depends on whether it recorded
 * a result, so the two cannot share a single string.
 *
 * The rows naming *where something came from* are bounded here. A path, a
 * component's name and a generated fragment's source are as long as somebody
 * else made them, and this engine clips no text — so a row longer than its pane
 * is drawn over the row beneath it, and the reader loses a line they were given
 * to keep one nobody bounded. The fixed part of each row is kept and the
 * unbounded part gives up its columns first, with the mark that says it was
 * shortened; the whole of it stays in the Journal, which is where something
 * unbounded belongs.
 *
 * What a document and a provider *said* is not bounded here. That text is the
 * thing a reader came for, and shortening it would be this screen editing the
 * content it exists to show.
 */
function describeRow(
  entry: Exclude<ReplRow, { readonly kind: "terminal" }>,
  width: number,
): string {
  const room = width < 1 ? undefined : width;
  switch (entry.kind) {
    case "entry":
      return fitLine([{ text: "entry " }, { text: entry.path, elide: true }], room);
    case "scope":
      return fitLine([{ text: `${entry.scope} ` }, { text: entry.name, elide: true }], room);
    case "binding":
      return `${entry.scope} bound ${entry.names.join(", ")}`;
    case "output":
      return entry.text;
    case "generated":
      // A fragment's source is read as the document it is: the Agent journey
      // reads the branch a program did *not* take off this screen, which only
      // whole source can show. Bounding it to one row is a decision about what
      // this screen owes a reader, not a formatting choice.
      return `generated ${entry.decision}${entry.source === undefined ? "" : `: ${entry.source}`}`;
    case "elicit":
      return `answered ${entry.location} ${summarize(entry.answer)}`;
    case "agent":
      // The status stays whatever the name costs: a row that said which agent
      // and not how it ended would have kept the part nobody bounded and lost
      // the part this row exists to carry.
      return fitLine(
        [
          { text: "agent " },
          { text: entry.turn.agent, elide: true },
          { text: ` ${entry.turn.status}`, keep: true },
        ],
        room,
      );
    case "effect":
      return `${entry.type} ${entry.status}`;
  }
}

/** What a failure row is introduced by, counted because it is part of the row. */
const FAILED_PREFIX = "failed: ";

/**
 * One recorded failure, as a single line that fits where it will be drawn.
 *
 * A message is whatever the thing that failed said, and what failed may be a
 * compiler: the measured ones run to hundreds of characters and embed a whole
 * `data:` URI of the generated module. Two things follow. It is flattened,
 * because every newline in a transcript row becomes another cell and a reason
 * that paid itself out over forty of them would push the footer and every
 * control below the screen. And it is cut to the region, *including* its own
 * introduction — bounding only the message would hand a 76-column row to a
 * 64-column column, where the renderer cuts it again and takes the ellipsis with
 * it, so the row would end mid-word with nothing saying it had been shortened.
 *
 * The whole of it stays in the Journal, which is where something unbounded
 * belongs.
 */
function failedLine(message: string, width: number): string {
  const flattened = message.replace(/\s+/g, " ").trim();
  // A reason that is only whitespace says nothing a reader can act on, and
  // `failed:` with nothing after it reads like the text went missing.
  const said = flattened.length === 0 ? "(no reason recorded)" : flattened;
  const line = `${FAILED_PREFIX}${said}`;
  if (width < 1 || line.length <= width) {
    return line;
  }
  // One column for the mark that says there is more.
  return `${line.slice(0, Math.max(FAILED_PREFIX.length, width - 1))}…`;
}

/** The Sessions reading's window. */
export const SESSIONS_WINDOW = "sessions";

/**
 * The Sidekick chat's own window.
 *
 * Its own, because the panes are open at once: a wide frame carries the
 * Sessions reading in its sidebar and a chat in its inspection pane, and one
 * offset meaning either would move whichever the reducer guessed.
 */
export const SIDEKICK_WINDOW = "sidekick";

/** The line between the chat and everything of the Sidekick's below it. */
export function trayDivider(region: ReplRegion): string {
  return `box:${region}:sidekick:divider`;
}
export const DRAFT_WINDOW = "draft";

export const DOCUMENT_WINDOW = "document";
/** The Entries catalog's window. */
export const ENTRIES_WINDOW = "entries";
/** The open drawer's content window, whichever reading it is showing. */
export const DRAWER_WINDOW = "drawer";
/** The fields of the Sidekick's form, where its chat is too short for all of it. */
export const ASKING_WINDOW = "asking";
/** The node that holds the Sidekick's form, for its wheel, its paging keys and Escape. */
const ASKING_FORM = "asking:open";
const ASKING_ANCHOR = "asking:reading:anchor";
const ASKING_MORE = "asking:form:more";
const ASKING_COUNT = "asking:form:count";
const ASKING_CLOSE = "asking:form:close";
const ASKING_ACTIONS: ReadonlySet<string> = new Set([
  ASKING_MORE,
  ASKING_COUNT,
  ASKING_CLOSE,
  ASKING_SUBMIT,
]);
const ASKING_VIEWPORT = "box:asking:viewport";
/** What stands in front of every row of the Sidekick's form, its message included. */
const ASKING_EDGE = "    ┃";

/**
 * The staged tray's own window, over the messages waiting behind the exchange.
 *
 * Its own, because the conversation above it is a separate reading with a
 * separate offset: one window meaning either would move whichever the frame
 * measured last.
 */
export const QUEUE_WINDOW = "queue";
/** The entry reading's window: output and source together, in the transcript. */
export const READING_WINDOW = "reading";

/**
 * A Round's Source, while it is drawn beside its Output.
 *
 * Output keeps the reading window, so the pane's one reading and its Output are
 * the same window whichever way the pane is drawn.
 */
export const SOURCE_WINDOW = "source";

/** The stop a Round's one reading, or its Output, is scrolled from. */
export const READING_ANCHOR = "reading:anchor";

/** The stop a Round's Source is scrolled from while it is beside the Output. */
export const SOURCE_ANCHOR = "source:anchor";

/** The Bindings pane's window, over the selected scope's values and answers. */
const BINDINGS_WINDOW = "bindings";

/** The action row's own structural id, which admission measures against. */
export const ACTION_ROW = "box:footer:actions";
/** The right pane's tab row, which is also that column's header. */
export const TAB_ROW = "box:inspection:tabs";

/**
 * The Sidekick's inset body, by the id the frame measures it under.
 *
 * Named here because two things read it: the box that publishes the inset, and
 * the pass that asks the engine how wide what is inside it came out.
 */
export const SIDEKICK_BODY = "box:inspection:body";

/**
 * The Transcript's inset body, by the id the frame measures it under.
 *
 * Named for the same reason the Sidekick's is: the box that publishes the inset
 * and the pass that asks how wide what is inside it came out are two readers of
 * one id.
 */
export const TRANSCRIPT_BODY = "box:transcript:body";

/** The inset body of a Round's Source, while it is drawn beside its Output. */
export const SOURCE_BODY = "box:source:body";

/** Source and Output, one above the other, measured whole to share its rows. */
export const ROUND_STACK = "box:round-stack";

/** The Round's own controls, the row the stacked readings end above. */
export const ROUND_BAR = "box:round-bar";

/** The two sides of a Round, by the ids a press is placed against. */
export const SIDE_COLUMNS: readonly { readonly id: string; readonly anchor: string }[] =
  Object.freeze([
    Object.freeze({ id: "box:round-side:source", anchor: SOURCE_ANCHOR }),
    Object.freeze({ id: "box:round-side:output", anchor: READING_ANCHOR }),
  ]);

/** The sidebar's inset body, which its two groups share the width of. */
export const SIDEBAR_BODY = "box:sidebar:body";

/**
 * How wide each region that text must fit is, as the engine measured it.
 *
 * Asked by whoever has to *write* something that must land in one: a row longer
 * than its region is reflowed into rows the layout never allocated, and a
 * sentence shorter than its region leaves the text it covers showing through
 * from where it stops. Measured rather than recomputed, because a second width
 * calculator is a second answer to a question with one.
 */
export interface ReplMeasuredWidths {
  /**
   * The surface carrying content: the transcript column, or the narrow outlet.
   *
   * The pane itself, which is what its heading band spans. The rows beneath that
   * heading are inset from it and use {@link ReplMeasuredWidths.surfaceBody}.
   */
  readonly surface: number;
  /** The column the Sessions reading and the Entries catalog share. */
  readonly list: number;
  /** The bindings and recorded-answer column. */
  readonly inspection: number;
  /**
   * The Transcript's own body, inside its pane's gutter.
   *
   * What the guidance, a refusal's explanation, the retained reading and the
   * controls around it are built to. Narrower than the pane, because a heading
   * says what a column is across its whole width and what a person reads is
   * inset from it. Falls back to the pane where a frame draws no inset body,
   * which is the narrow outlet.
   */
  readonly surfaceBody: number;
  /** The Source body's width while Source and Output are beside each other. */
  readonly sourceBody?: number | undefined;
  /**
   * The sidebar's own body, inside the same gutter.
   *
   * What the Sessions rows, the Entries catalog and both windows' controls are
   * built to. The two groups are inset identically, so this is one answer for
   * the column rather than one per reading.
   */
  readonly listBody: number;
  /**
   * The Sidekick's own body, inside its pane's gutter.
   *
   * Narrower than the pane it is in, which is why it is measured separately:
   * the header rows span the column while the chat, the composer and the
   * controls below them are inset from it. One answer for all of those, so a
   * fitted row, the count a window admits and a pointer target cannot
   * disagree about how wide the body is.
   */
  readonly body: number;
  /** The drawer's own interior. */
  readonly drawer: number;
  /**
   * The staged queue's text column, between a message's origin and its remove
   * control. Zero where the frame draws no queue.
   */
  readonly queue?: number;
}

/**
 * What one paint has measured and admitted.
 *
 * The same value reaches the description builder and the reducer, so what a
 * scroll clamps against is what the screen is showing.
 */
export interface ReplPresentationContext {
  readonly configureDrawer?: ReplBounds;
  readonly selector?: ReplFittedLabel;
  /** This view's timeline, built once for every pass that measures or draws it. */
  readonly timeline?: ReplTimeline;
  readonly editors?: ReadonlyMap<string, ReplEditor>;
  readonly draftFrom?: number;
  /** The document's displayed rows. Its editor holds these rows alone. */
  readonly document?: readonly string[];
  /** Measured width of the document body in cells, used to align inline passage rows. */
  readonly documentWidth?: number;
  /** Fitted visible window of the literal conflict replacement, when in conflict. */
  readonly documentProposal?: ReplFittedProposal;
  /**
   * The region widths this frame measured, or none before it has measured any.
   *
   * The first measurement's whole job is to answer this, and text is what makes
   * that answer unreliable: a column that grows into what is left still takes
   * its minimum from its content, so one unbounded row makes the column wider
   * than its share and squeezes the column beside it. Measured: an unwrapped
   * canonical location made a 92-column transcript report 128 and paint over the
   * inspection column. So the pass that asks describes no width-dependent text
   * at all, and every pass after it has a width to bound that text to.
   */
  readonly widths: ReplMeasuredWidths | undefined;
  readonly admission: ReplAdmission;
  /**
   * Whether this is the pass that asks the engine for geometry.
   *
   * It describes every scrolling viewport empty and offers every candidate
   * action control, so the answer it gets back describes the region rather than
   * whatever is currently overflowing it. Its descriptions are never reconciled.
   */
  readonly measuring: boolean;
  /** Whether the Entries catalog reserves its two window controls. */
  readonly entriesWindowed: boolean;
  /**
   * The catalog's own height when it fits, or none when it is windowed.
   *
   * Carried rather than counted from the rows this pass describes, because the
   * measuring pass describes none: a viewport sized by what the skeleton holds
   * would be a viewport of nothing.
   */
  readonly entriesRows: number | undefined;
  /**
   * Whether the drawer layer takes the engine's pointer off what it covers.
   *
   * Narrowing the engine's own hit test, and nothing more: a pointer is resolved
   * against this frame's detached bounds and containment is the reconciler's, so
   * turning this off must not make a control behind the modal reachable.
   */
  readonly capture: "capture" | "passthrough";
  /**
   * The entry reading this frame prepared, or none before it has prepared one.
   *
   * One immutable list of fitted rows, built once per frame from engine answers
   * and shared by everything downstream: the row count, the window's capacity,
   * the descriptions and the boxes all read it, so a prepared row and a drawn
   * row cannot disagree about what was prepared. The measuring pass has none,
   * which is why it describes none.
   */
  readonly reading: ReplPreparedReading | undefined;
  /** The Round's Source, prepared the same way while it is beside or above the Output. */
  readonly sourceReading?: ReplPreparedReading | undefined;
  /**
   * The rows Source keeps while Output is below it: under half of what the
   * measured pair holds, with Output's heading taking the row between them.
   * Unmeasured, both grow.
   */
  readonly sourceRows?: number;
  /**
   * The open question's message, fitted to the drawer's own width.
   *
   * Prepared beside the reading and for the same reason: a drawer row is one
   * row, so a long line of somebody's preview can only be shown whole if it
   * was cut into rows before the window counted them. Scrolling reveals
   * prepared rows; it cannot recover the rest of an unprepared one.
   */
  readonly preview: readonly ReplFittedLine[] | undefined;
  /**
   * The Sidekick's chat, fitted to the width of the pane it is drawn in.
   *
   * Prepared for the same reason the reading and the drawer's preview are: a
   * chat row is one row, so a message with its own line breaks — or one simply
   * wider than the pane — is only readable whole if it was cut into rows before
   * anything counted them. Everything downstream shares this one list, so the
   * rows drawn, the number the window clamps against and the row a Sessions
   * reveal lands on are all the same rows.
   */
  readonly chat: readonly ReplFittedLine[] | undefined;
  readonly chatSequence?: ReplChatSequence;
  readonly sessions?: ReplSessionSequence;
  readonly sessionMaterialize?: ReplSessionPreparationStore["materialize"];
  readonly chatMaterialize?: typeof materializeChatRow;
  /**
   * The rows this frame is drawing of the message's own value, or none.
   *
   * Already cut to the pane's measured width and already windowed to what this
   * screen allows, so the list is exactly the rows to draw and its length is
   * the height they take. A measuring pass carries as many blank rows as it is
   * asking the geometry of: their count is the question, and their text would
   * be text fitted to a width nobody has answered yet.
   *
   * The value itself is untouched. These are display rows: soft wrapping puts
   * no newline into the string Send carries.
   */
  readonly message: readonly string[] | undefined;
  /**
   * The rows this frame is drawing the contextual guidance in, or none.
   *
   * Fitted to the surface it is drawn on, because it is one block of
   * directions rather than one row: the words are the same at every width and
   * the number of rows they need is not. A measuring pass carries one blank
   * row, which is the geometry question it is asking.
   */
  readonly guidance: readonly string[] | undefined;
  readonly actionRefusal?: string | undefined;
  /** The rows the open document's question is drawn in, fitted to its pane. */
  readonly documentQuestion?: readonly string[];
  /** Whether that question is one row at the start of its answers' row, rather than above it. */
  readonly documentQuestionBeside?: boolean;
  /** The rows of why the document cannot be formatted, fitted so where it fails always shows. */
  readonly documentNotice?: readonly string[];
  /** Whether the loop's button is its icon alone, because its whole row does not fit. */
  readonly loopBrief?: boolean;
  /** The collapsed document row's path and edited state, fitted in the cells the engine measured. */
  readonly documentLabel?: string;
  /** What stands under the document's passage about its request, fitted to its text. */
  readonly documentPassage?: ReplPassageWords;
  readonly drawerHelp?: readonly string[];
  /**
   * The rows this frame is drawing a refusal's own explanation in, or none.
   *
   * Word-aware and engine-measured, like every other block of text here. A
   * reason cut at a code unit breaks a word in half for no reason a reader can
   * see, and the reason is the whole of what a refusal has to give.
   */
  readonly refusal: readonly string[] | undefined;
  /**
   * The History band this frame measured, or none before it has measured one.
   *
   * Prepared beside the reading: where a mark lands is a proportion of the
   * rail's measured columns, so the pass that asks how wide the band is
   * cannot already have placed anything on it.
   */
  readonly rail: ReplPreparedRail | undefined;
  /**
   * Where a route drawer goes once the guidance it must clear has been measured.
   *
   * One rectangle, settled by the preparation that measured the fitted guidance
   * block and then read back by everything: the layer's own box, the window its
   * rows are admitted against, the cells it paints and the targets it publishes.
   * Absent in the passes that run before the block has been fitted, which fall
   * back to the rectangle the size alone states — those passes answer widths and
   * counts, and nothing is admitted into a drawer from them.
   */
  readonly drawer: ReplBounds | undefined;
  /**
   * The rows the staged Draft draws of the draft's own value, or none.
   *
   * Fitted to the Round pane's measured width and windowed to the newest
   * rows the Draft has room for. The value itself is untouched.
   */
  readonly draft?: readonly string[] | undefined;
  /**
   * The staged queue's messages, fitted to the width their rows measured.
   *
   * A measuring pass carries none, and each message is then one blank row: the
   * count is the geometry question and the text would be fitted to nothing.
   */
  readonly tabList?: FittedTabList;
  readonly tabTextWidth?: number;
  readonly tabControls?: ReadonlyMap<string, number>;
  readonly queue?: readonly ReplFittedLine[] | undefined;
  readonly recovery?: readonly ReplChatListedRow[];
  readonly queueStatus?: readonly ReplFittedLine[] | undefined;
  /**
   * How wide the Draft's field is, once its row and its control are measured.
   *
   * Derived from the engine's answers for this exact frame — the heading row's
   * width, the control's own fitted width and the row's declared gap — never
   * from a label's characters. Absent before that measurement, where the field
   * grows and the pass is only answering widths.
   */
  /**
   * How wide a queued message's text is, once its control has been measured.
   *
   * Derived the way the Draft's field is, and for the same reason: the row
   * holds the text and the control beside it, and a grown remainder is not
   * always whole.
   */
  readonly queueText?: number | undefined;
  /**
   * The staged headers whose two groups do not fit one row, by their own key.
   *
   * Measured by the preparation against the width the engine gave each header,
   * so a header that wraps does so because a row of this frame could not hold
   * it — not because a count of characters said so. Absent before that
   * measurement, which is the pass that has no widths to ask about yet.
   */
  readonly headers?: ReadonlySet<string> | undefined;
  /**
   * Whether this pass exists only to have a queued row measured.
   *
   * One pass asks how wide that row's text and control are, and a different
   * pass asks how many rows the tray can hold. They cannot be the same pass: a
   * scrolling viewport is measured empty, and an empty viewport holds no row
   * to measure. So a probe draws the sequence's first row and admits nothing,
   * and every other pass leaves the overflowing viewport empty until a window
   * says which rows go in it.
   *
   * Two passes set this, and neither admits anything: the one that answers
   * what the widths are, before the queue has been fitted to any of them, and
   * the one that has the engine size the control beside a fitted row.
   */
  readonly queueProbe?: boolean | undefined;
  readonly configure?: ReplFittedLabel | undefined;
  /**
   * The drawer's notices, each fitted onto the rows this frame's measured
   * interior has room for. None before the frame has measured one.
   */
  readonly notices?: ReplPreparedNotices | undefined;
  readonly details?: readonly ReplFittedLine[] | undefined;
  /** The Error details body, fitted to the page's width. None before a frame fits it. */
  readonly errorDetails?: readonly ReplErrorDetailsRow[] | undefined;
}

/** One reading's descriptions, paired with where the engine places them. */
export interface ReplPresentation {
  readonly descriptions: readonly ReplDescription<ReplAction>[];
  readonly manifest: ReplLayoutManifest;
  readonly inlineFields?:
    | readonly {
        readonly id: string;
        readonly field: ReplDescribedView<ReplAction>;
      }[]
    | undefined;
}

/**
 * Which reading one retained drawer is showing, as its own identity.
 *
 * Not the title and not the position in the stack: two bindings called `name` in
 * different scopes are different readings and must not share a window position,
 * and a drawer reopened over the same reading must find the position it was left
 * at. The live question and a pending permission have their own offsets already,
 * so they have no key here.
 */
/**
 * The key the entry reading's own offset is stored under.
 *
 * The execution, the prefix being read and which entry's reading it is — so
 * selecting an earlier entry finds that entry's own position again rather than
 * wherever the last one was left, and the same entry read at two history
 * positions is two readings of two different files.
 *
 * Process-local, like every other window: nothing durable holds one, so a
 * location opened in another process starts each reading at its first row.
 */
function entryReadingKeyOf(state: ReplState, model: ReplModel): string {
  const entry = state.route.scopes[0] ?? model.entries.at(-1)?.key ?? "execution";
  if (state.route.receipt !== undefined) {
    return `receipt:${state.route.execution}:${state.route.receipt}:${state.route.tab}`;
  }
  const latest = model.entries.at(-1);
  const pinned = state.pinnedDocument;
  const live =
    latest?.key === entry && latest.terminal === undefined && state.route.at === undefined;
  const selected =
    pinned?.crumbs[0]?.key === entry && state.route.at === undefined
      ? `occurrence:${pinned.crumbs.at(-1)?.key}`
      : undefined;
  return `reading:${state.route.execution}:${state.route.at ?? "head"}:${entry}:${state.route.step ?? selected ?? state.route.tab ?? (live ? "live" : "output")}`;
}

/** The window a running Round's document is drawn in. */
function documentWindowOf(view: ReplView): string {
  return sidesShown(view) ? SOURCE_WINDOW : READING_WINDOW;
}

/** The key the running document's own position is held under. */
function documentReadingKeyOf(view: ReplView): string {
  return entryReadingKeyOf(
    sidesShown(view) ? onSide(view.state, "source") : view.state,
    view.model,
  );
}

/** The key a Round's Output position is held under. */
function outputReadingKeyOf(view: ReplView): string {
  return entryReadingKeyOf(onSide(view.state, "output"), view.model);
}

/**
 * Whether the Round's Output keeps its newest line in view.
 *
 * A running Round's Output follows until the reader scrolls away from its
 * end. One opened after it settled starts at its first line. A receipt's
 * Output is not the Round's, so it never follows, even while a Round runs.
 */
function outputFollowing(view: ReplView): boolean {
  const entry = outputPanelEntry(view);
  return (
    entry !== undefined &&
    (view.state.viewports.outputFollowing?.[outputReadingKeyOf(view)] ??
      entry.terminal === undefined)
  );
}

/** The entry whose Output is read in the Round's panels at the head, if one is. */
function outputPanelEntry(view: ReplView): ReplEntry | undefined {
  const entry = workspaceEntry(view);
  return entry === undefined ||
    view.state.route.at !== undefined ||
    !sidesShown(view) ||
    !roundPanelsShown(view)
    ? undefined
    : entry;
}

/**
 * Where a Round's Output window starts.
 *
 * Following one running step keeps its latest line in view; with none running
 * that is the newest line. With several running, once the reader has scrolled,
 * and once the Round settles, the row that was at the top stays at the top,
 * wherever rows arrive.
 */
function outputOffset(
  view: ReplView,
  entry: ReplEntry,
  rows: readonly ReplPreparedRow[],
  capacity: number,
): number {
  const key = outputReadingKeyOf(view);
  const anchor = view.state.viewports.outputAnchors?.[key];
  const find = (row: string) =>
    rows.findIndex((one) => steadyRowKey(one.key) === steadyRowKey(row));
  const at = anchor === undefined ? -1 : find(anchor.row);
  // A band read at the top has gone with its step: the Output's own row beside
  // it stays where it was read.
  const near = at >= 0 || anchor?.near === undefined ? -1 : find(anchor.near.row);
  const standing =
    at >= 0
      ? at
      : near >= 0 && anchor?.near !== undefined
        ? Math.max(0, near - anchor.near.delta)
        : offsetOf(view, READING_WINDOW);
  if (!outputFollowing(view)) {
    return standing;
  }
  const running = outputRunning(view, entry);
  if (running.length > 1) {
    return standing;
  }
  // Settling keeps the place of a step it followed, or of parallel work it
  // held for. Output that followed no step still reads its end.
  if (entry.terminal !== undefined) {
    return anchor?.step !== undefined ? standing : Math.max(0, rows.length - capacity);
  }
  // A step's band stands below its last line, so following it keeps the band
  // and the blank row under it in view as well.
  const latestOf = (step: string) =>
    rows.findLastIndex(
      (row) =>
        row.line.startsWith(commandLinesOf(step)) ||
        row.line === `band:${step}` ||
        row.line === `band-gap:band:${step}:below`,
    );
  // The step it followed has finished — even one whose only row was its band,
  // or one whose container is still returning — and the reading stays where
  // that step was. Only Output that never followed a step reads its newest line.
  const latest = running.length === 1 ? latestOf(running[0]) : -1;
  if (latest < 0) {
    return anchor?.step !== undefined ? standing : Math.max(0, rows.length - capacity);
  }
  return Math.max(0, latest - capacity + 1);
}

/** A band's row, or a blank row setting one apart: gone once its step ends. */
function bandRow(key: string): boolean {
  return key.startsWith("band:") || key.startsWith("band-gap:");
}

/**
 * The anchor for Output read from row `from`: that row, and where the top is a
 * band's, the nearest row of the Output's own — below it, or above it where
 * there is none below.
 */
function outputAnchorAt(rows: readonly { readonly key: string }[], from: number): OutputAnchor {
  const row = rows[from]?.key ?? "";
  if (!bandRow(row)) {
    return { row };
  }
  for (let at = from + 1; at < rows.length; at++) {
    if (!bandRow(rows[at].key)) {
      return { row, near: { row: rows[at].key, delta: at - from } };
    }
  }
  for (let at = from - 1; at >= 0; at--) {
    if (!bandRow(rows[at].key)) {
      return { row, near: { row: rows[at].key, delta: at - from } };
    }
  }
  return { row };
}

/** The bands of the running Round's innermost steps, while this process watches it. */
function liveBands(view: ReplView): readonly ReplOutputBand[] {
  const lifecycle = view.live.lifecycle;
  const newest = view.model.entries.at(-1);
  return view.live.running &&
    newest !== undefined &&
    newest.terminal === undefined &&
    lifecycle.entry === newest.key
    ? [...runningBands(lifecycle).values()]
    : [];
}

/** The innermost steps of a Round's Output still running in this process. */
function outputRunning(view: ReplView, entry: ReplEntry): readonly string[] {
  const lifecycle = view.live.lifecycle;
  return entry.terminal === undefined && lifecycle.entry === entry.key
    ? runningSteps(lifecycle)
    : [];
}

/** A row's identity through settlement, when live text becomes the recorded text. */
function steadyRowKey(key: string): string {
  return key.replace("output:live", "output");
}

/**
 * The key the Bindings pane's own offset is stored under.
 *
 * The execution, the prefix, the selected scope and — for an entry — which of
 * its two views is shown, so each reading keeps its own position and a reading
 * not yet visited starts at its first value.
 */
function bindingsReadingKeyOf(state: ReplState): string {
  const scopes = state.route.scopes;
  const view = scopes.length === 1 ? `:${state.bindingsView}` : "";
  return `bindings:${state.route.execution}:${state.route.at ?? "head"}:${scopes.join("/")}${view}`;
}

export function readingKeyOf(state: ReplState, open: ReplDrawerRef): string | undefined {
  // The prefix being read is part of the identity: the same binding at two
  // history positions is two readings of two different files.
  const at = state.route.at ?? "head";
  const execution = state.route.execution;
  if (open.kind === "binding") {
    return `binding:${execution}:${at}:${state.route.scopes.join("/")}:${open.name}`;
  }
  if (open.kind === "entry-value") {
    return `${open.view}:${execution}:${at}:${state.route.scopes[0] ?? ""}:${open.name}`;
  }
  if (open.kind === "recorded-elicit") {
    return `elicit:${execution}:${at}:${open.marker}`;
  }
  return undefined;
}

/**
 * How far the open drawer's window is scrolled.
 *
 * A new reading starts at its first row; a reading being revisited uses its own
 * stored position, which admission then clamps against what this size and this
 * content actually allow.
 */
export function drawerOffsetOf(state: ReplState, open: ReplDrawerRef | undefined): number {
  if (open === undefined) {
    return state.configuring.open ? state.viewports.configure : 0;
  }
  if (open.kind === "live-elicit") {
    return state.form.offset;
  }
  if (open.kind === "live-permission") {
    return state.viewports.permission;
  }
  const reading = readingKeyOf(state, open);
  return reading === undefined ? 0 : (state.viewports.readings[reading] ?? 0);
}

/**
 * The most rows the message's own value may take, before a screen reduces it.
 *
 * Six, and the edge around them is not one of them.
 */
export const MESSAGE_VALUE_ROWS = 6;

/**
 * The message's value, as the rows this frame is drawing of it.
 *
 * The newest rows rather than the first, because the end is where somebody is
 * typing: a box that showed the beginning of a long message would scroll the
 * cursor off itself. What is not drawn is still in the value — this is a
 * window on it, not a shortening of it.
 *
 * One blank row where there is nothing yet, so the box a person types into is
 * a place on the screen before it holds anything.
 */
function messageValueRows(context: ReplPresentationContext): readonly string[] {
  const held = context.message;
  if (held === undefined || held.length === 0) {
    return [""];
  }
  return held;
}

/**
 * Which part of the frame one description belongs to.
 *
 * Read from the key the description was built with, which is the one place the
 * region a row belongs to is decided. A row's slot says whether it moves inside
 * a window or stays put around one — the distinction a measured capacity depends
 * on, because the rows that stay put are exactly what the viewport does not get.
 */
type ReplSlot =
  | "plugin-list"
  | "queue"
  | "located"
  | "navigation"
  | "pane-heading"
  | "sessions-fixed"
  | "sessions"
  /** The Transcript feed's jump-to-latest cue, which stays below its window. */
  | "sessions-below"
  | "entries-fixed"
  | "entries"
  | "history-items"
  | "round-tabs"
  | "reading-fixed"
  | "reading"
  /** A Round's Source while it is drawn beside its Output. */
  | "source"
  | "transcript"
  | "inspection"
  /** The Bindings pane's view controls and heading, which stay above its window. */
  | "bindings-fixed"
  /** The Bindings pane's values and answers, which its window moves over. */
  | "bindings"
  | "drawer-actions"
  | "drawer"
  | "drawer-title"
  | "action"
  | "status"
  | "draft"
  | "document"
  /** The right pane's two tabs, which stay above whatever it is showing. */
  | "inspection-above"
  /** The Sidekick's own input row and its controls, below its chat. */
  | "inspection-below"
  /** The chat window's own two controls, which surround it. */
  /** The staged composition's own rows, placed by key. */
  | "workspace";
/** The tray window's two controls, which surround it rather than move in it. */

function slotOf(key: string): ReplSlot | undefined {
  if (
    key === DETAILS_BUTTON ||
    key === BACK_BUTTON ||
    key === FORWARD_BUTTON ||
    key === DETAILS_SESSION ||
    key === DETAILS_UNSAVED ||
    key === DETAILS_UNSAVED_NOTE ||
    key === DETAILS_EXIT
  ) {
    return "workspace";
  }
  if (key.startsWith("queue:")) {
    return "queue";
  }
  if (key === "drawer:open") {
    return "drawer-title";
  }
  if (
    key === "drawer:close" ||
    key === "drawer:configure:apply" ||
    key === "drawer:configure:close" ||
    key === "drawer:configure:refresh" ||
    key === "drawer:form:submit" ||
    key === "drawer:form:count" ||
    key === "drawer:permission:requested"
  ) {
    return "drawer-actions";
  }
  if (key.startsWith("drawer:")) {
    return "drawer";
  }
  if (key.startsWith("asking:")) {
    return key === ASKING_FORM ? undefined : "inspection";
  }
  if (key === "footer:input") {
    return "draft";
  }
  if (key === DOCUMENT_INPUT) {
    return "document";
  }
  if (key.startsWith("document:")) {
    return "workspace";
  }
  // Status, so it follows every control: a row too narrow for both keeps the way
  // out and loses the sentence, never the other way round. `footer:asked` is a
  // control as well as a status, which is why it is here rather than ahead of
  // them — the drawer it opens is also reachable by Tab.
  if (key === "footer:refused" || key === "footer:asked") {
    return "status";
  }
  if (key.startsWith("footer:")) {
    return "action";
  }
  if (key === "sessions:heading" || key === "entries:heading" || key === "surface:sidekick") {
    return "navigation";
  }
  if (key === "transcript:heading") {
    return "pane-heading";
  }
  // The empty placeholder stays put beside the window rather than inside it, so
  // a measured viewport is the moving part alone.
  if (key === "sessions:empty") {
    return "sessions-fixed";
  }
  if (key.startsWith("sessions:")) {
    return "sessions";
  }
  if (key === "entry:none") {
    return "entries-fixed";
  }
  if (key.startsWith("entries:") || key.startsWith("entry:") || key.startsWith("scope:")) {
    return "entries";
  }
  if (key.startsWith("rail:")) {
    return "history-items";
  }
  if (key.startsWith("round-tab:")) {
    return "round-tabs";
  }
  if (key.startsWith("reading:")) {
    return "reading";
  }
  if (key.startsWith("source:")) {
    return "source";
  }
  if (key.startsWith("line:")) {
    return "transcript";
  }
  if (key.startsWith("tab:")) {
    return "inspection-above";
  }
  if (
    key === "sidekick:message" ||
    key === "sidekick:message:placeholder" ||
    key.startsWith("sidekick:message:value:") ||
    key === "sidekick:send" ||
    key === "sidekick:latest" ||
    key === "sidekick:stop" ||
    key === "sidekick:start" ||
    key === "sidekick:back" ||
    key.startsWith("sidekick:recovery:") ||
    key === "sidekick:working" ||
    key === "sidekick:configure" ||
    key === "sidekick:asking" ||
    key === "sidekick:answer"
  ) {
    return "inspection-below";
  }
  if (
    key === "bindings-view:input" ||
    key === "bindings-view:output" ||
    key === "bindings-view:heading"
  ) {
    return "bindings-fixed";
  }
  if (
    key !== "binding:anchor" &&
    (key.startsWith("binding:") ||
      key.startsWith("bindings-view:") ||
      key.startsWith("input:") ||
      key.startsWith("output:") ||
      key.startsWith("elicit:"))
  ) {
    return "bindings";
  }
  if (key.startsWith("binding:") || key.startsWith("sidekick:")) {
    return "inspection";
  }
  if (key === "guidance" || key.startsWith("guidance:row:")) {
    return "located";
  }

  if (
    key.startsWith(SIDEKICK_TAB_ITEM) ||
    key.startsWith(SIDEKICK_TAB_TRAILING) ||
    key.startsWith(SIDEKICK_TAB_CONTINUATION)
  ) {
    return "plugin-list";
  }
  if (key.startsWith(SIDEKICK_TAB_PART) || key.startsWith(SIDEKICK_TAB_HEADER)) {
    return "workspace";
  }

  if (
    key === "transcript:sessions" ||
    key === "transcript:transcript" ||
    key === "conversation:tab:sessions" ||
    key === "conversation:tab:transcript" ||
    key === FOLD_BUTTON ||
    key === "transcript:filter:label" ||
    key === "transcript:filter:clear" ||
    key === USAGE_CONTROL ||
    key.startsWith("transcript:usage-total:") ||
    key === "transcript:jump" ||
    key === "transcript:title" ||
    key === "transcript:selector" ||
    key === "work:crumbs" ||
    key.startsWith("work:crumb:") ||
    key === "work:state" ||
    key === "work:follow" ||
    key === "work:back" ||
    key.startsWith("work:receipt:") ||
    key.startsWith("draft:") ||
    key === LOOP_BUTTON ||
    key === "queue-overflow" ||
    key.startsWith("queue:") ||
    key.startsWith("queue-status:")
  ) {
    return "workspace";
  }
  // Above the surface, where there is a row's full width for a sentence. On the
  // action row it would be one truncated line beside the control.
  if (key === "refusal" || key.startsWith("refusal:")) {
    return "located";
  }
  return undefined;
}

/** One classified candidate: what it is, and what measurement would draw. */
interface ReplCandidate {
  readonly drawerGroup?: string;
  readonly buttonGroup?: string;
  readonly partWidth?: number;
  readonly field?: ReplDescribedView<ReplAction>;
  readonly key: string;
  readonly slot: ReplSlot;
  readonly text: string;
  readonly control: boolean;
  readonly button?: true;
  readonly style: ReplRowStyle;
  readonly runs: readonly ReplTokenRun[] | undefined;
}

/**
 * Every described row, classified, in the order it was described.
 *
 * Walked rather than read off the committed frame, because measurement happens
 * before anything is mounted: the pass that asks how many rows a region holds
 * cannot consult a tree that does not yet have them.
 */
function candidatesOf(
  descriptions: readonly ReplDescription<ReplAction>[],
  /**
   * What each described row meant, by the key it was described under.
   *
   * The walk below reads the finished descriptions, which no longer carry the
   * facts a role comes from — so the style is carried alongside rather than
   * recovered. A key the screen did not describe has no entry and reads as
   * ordinary prose.
   */
  styles: ReadonlyMap<string, ReplRowStyle>,
  /**
   * What each described row's characters are, by the key it was described under.
   *
   * Carried for the same reason the style is: the finished descriptions no
   * longer hold the pieces a row was built from, and a pass that recovered them
   * from the string would be classifying text it had already lost the facts for.
   */
  runs: ReadonlyMap<string, readonly ReplTokenRun[]>,
): readonly ReplCandidate[] {
  const found: ReplCandidate[] = [];
  const walk = (description: ReplDescription<ReplAction>): void => {
    const read = readDescription(description);
    const slot =
      fields(read.input)?.["covered"] === true ||
      (read.component === READING && fields(read.input)?.["label"] === "")
        ? undefined
        : slotOf(read.key);
    if (slot !== undefined) {
      const input = fields(read.input);
      const group = input?.["drawerGroup"];
      const width = input?.["partWidth"];
      const buttonGroup = input?.["buttonGroup"];
      found.push({
        key: read.key,
        ...(typeof group === "string" ? { drawerGroup: group } : {}),
        ...(typeof buttonGroup === "string" ? { buttonGroup } : {}),
        ...(typeof width === "number" ? { partWidth: width } : {}),
        ...(read.component === FIELD ? { field: read } : {}),
        slot,
        text: measurementTextOf(read.component, read.input),
        control: isControl(read.component, read.input),
        ...(fields(read.input)?.["button"] === true ? { button: true } : {}),
        style: styles.get(read.key) ?? ORDINARY,
        runs: runs.get(read.key),
      });
    }
    for (const child of read.children) {
      walk(child);
    }
  };
  for (const description of descriptions) {
    walk(description);
  }
  return found;
}

/**
 * What one row would draw, for the pass that has no mounted node to ask.
 *
 * The same pure formatting the mounted component uses, so a control measured
 * without the cells in front of its label cannot come out narrower than the one
 * drawn in its place.
 */
function measurementTextOf(component: ReplComponent<ReplAction>, input: ReplViewData): string {
  const named = fields(input);
  if (component === FIELD) {
    const shown = named?.["shown"];
    if (typeof shown === "string") {
      return shown;
    }
    const prompt = typeof named?.["prompt"] === "string" ? named["prompt"] : "";
    const text = typeof named?.["text"] === "string" ? named["text"] : "";
    return fieldText(prompt, text);
  }
  const label = typeof named?.["label"] === "string" ? named["label"] : "";
  if (component === SELECT_ROW) {
    return controlText(label, controlRoomOf(named));
  }
  return label;
}

/**
 * The heading, the rule under it and everything below, for whichever drawer is open.
 *
 * An answer form names who asks beside the way out and closes that row with a
 * rule in the panes' own edge colour. Every other drawer keeps its title under
 * the rule its layer draws and its way out among its actions.
 */
function drawerFrame(
  title: ReplCandidate | undefined,
  actions: readonly ReplCandidate[],
  body: readonly ReplBox[],
  width: number | undefined,
  /** Whether the pane has rows to spare around the form. */
  spaced: boolean,
): readonly ReplBox[] {
  if (title === undefined) {
    return [...body, ...drawerActions(actions)];
  }
  if (!closesInHeading(actions)) {
    return [rowBox(title, "drawer", width), ...body, ...drawerActions(actions)];
  }
  const below = actions.filter((one) => one.key !== "drawer:close");
  const gap = (at: string) =>
    box({ id: `box:drawer:form:${at}`, region: "drawer", props: rowProps(undefined) });
  return [
    box({
      id: "box:drawer:heading",
      region: "drawer",
      props: formHeadingProps(),
      children: [
        actionBox(title),
        box({ id: "box:drawer:heading:space", region: "drawer", props: SPACER_PROPS }),
        ...actions.filter((one) => one.key === "drawer:close").map(actionBox),
      ],
    }),
    box({ id: "box:drawer:rule", region: "drawer", props: dividerRowProps() }),
    box({
      id: "box:drawer:body",
      region: "drawer",
      props: formBodyProps(),
      children: [
        ...(spaced ? [gap("above")] : []),
        ...body,
        ...(below.length === 0
          ? []
          : [
              gap("below"),
              ...drawerActions(below).map((one) =>
                box({
                  id: `${one.id}:row`,
                  region: "drawer",
                  props: formRowProps(undefined),
                  children: [one],
                }),
              ),
            ]),
      ],
    }),
  ];
}

/** Whether the open drawer is a form, whose filled Close shares its title's row. */
function closesInHeading(actions: readonly ReplCandidate[]): boolean {
  return actions.some((one) => one.key === "drawer:close" && one.button === true);
}

/** Which of its three surfaces and edges the open drawer is drawn on. */
function drawerKind(
  actions: readonly ReplCandidate[],
  configuring = false,
): "drawer" | "configure" | "form" {
  if (configuring) {
    return "configure";
  }
  return closesInHeading(actions) ? "form" : "drawer";
}

/**
 * One stacked row box, keyed by the description whose node draws it.
 *
 * As wide as the region it lands in, which the frame measured. A row that left
 * its width to the flow would take it from its own text instead, and a row
 * wider than its column both widens that column and publishes a hit box
 * reaching into the next one.
 *
 * `surface` is for the rows that are a pane's header chrome rather than part of
 * its reading. It paints the measured width and changes no geometry of its own:
 * the fill is the row's own background rather than a box around it. What the
 * header does cost is one row for its edge, which belongs to the band these rows
 * sit in and is measured there.
 */
function drawerActions(candidates: readonly ReplCandidate[]): ReplBox[] {
  const requested = candidates.find((one) => one.key === "drawer:permission:requested");
  // A narrow pane holds a form's count and buttons or the waiting request on one
  // row, not both.
  const above =
    requested !== undefined && candidates.some((one) => one.key === "drawer:form:submit");
  return above
    ? [
        actionRow("box:drawer:actions:requested", [requested]),
        actionRow(
          "box:drawer:actions",
          candidates.filter((one) => one !== requested),
        ),
      ]
    : [actionRow("box:drawer:actions", candidates)];
}

function actionRow(id: string, candidates: readonly ReplCandidate[]): ReplBox {
  const refresh = candidates.find((one) => one.key === "drawer:configure:refresh");
  if (refresh !== undefined) {
    const apply = candidates.find((one) => one.key === "drawer:configure:apply");
    return box({
      id,
      region: "drawer",
      props: inlineActionRowProps(),
      children: [
        actionBox(refresh),
        box({ id: "box:configure:space", props: SPACER_PROPS }),
        ...candidates.filter((one) => one !== refresh && one !== apply).map(actionBox),
        ...(apply ? [actionBox(apply)] : []),
      ],
    });
  }
  return box({
    id,
    region: "drawer",
    props: inlineActionRowProps(),
    children: candidates.flatMap((candidate) => [
      ...(candidate.key === FORM_SUBMIT
        ? [box({ id: "box:drawer:actions:space", region: "drawer", props: SPACER_PROPS })]
        : []),
      actionBox(candidate),
    ]),
  });
}

/** One part of a row that is as wide as its own label. */
function actionBox(candidate: ReplCandidate): ReplBox {
  return box({
    id: `box:drawer:${candidate.key}`,
    key: candidate.key,
    region: "drawer",
    props:
      candidate.button === true ||
      candidate.key === "drawer:configure:apply" ||
      candidate.key === "drawer:configure:close"
        ? BUTTON_PROPS
        : CONTROL_PROPS,
    text: candidate.text,
    control: candidate.control,
    style: candidate.style,
    runs: candidate.runs,
  });
}

function drawerBoxes(
  candidates: readonly ReplCandidate[],
  width: number | undefined,
  editors: ReplPresentationContext["editors"],
  /** Whether these are the rows of an answer form, which keep a cell in front of them. */
  form: boolean,
): ReplBox[] {
  const boxes: ReplBox[] = [];
  const drawerGroups = new Map<string, ReplCandidate[]>();
  for (const candidate of candidates) {
    if (candidate.drawerGroup !== undefined) {
      const id = `box:${candidate.drawerGroup}`;
      const group = drawerGroups.get(id);
      if (group === undefined) {
        drawerGroups.set(id, [candidate]);
        boxes.push(
          box({
            id,
            region: "drawer",
            props: form
              ? {
                  layout: { ...formRowProps(width).layout, gap: candidate.button === true ? 1 : 0 },
                }
              : partsRowProps(1, candidate.button === true ? 1 : 0, width),
          }),
        );
      } else {
        group.push(candidate);
      }
    } else {
      const filled = candidate.style.role === "form-value";
      const one = rowBox(
        candidate,
        "drawer",
        filled ? fieldWidth(candidate.key, width, editors) : width,
      );
      boxes.push(form ? formRowBox(one, width) : one);
    }
  }
  return boxes.map((one) => {
    const groupParts = drawerGroups.get(one.id);
    if (groupParts !== undefined) {
      return box({
        ...one,
        children: groupParts.map((part) =>
          box({
            id: `box:drawer:${part.key}`,
            key: part.key,
            region: "drawer",
            props:
              groupParts[0]?.button === true
                ? BUTTON_PROPS
                : part.partWidth === undefined
                  ? CONTROL_PROPS
                  : rowProps(part.partWidth),
            text: part.text,
            control: part.control,
            style: part.style,
            runs: part.runs,
          }),
        ),
      });
    }
    return one;
  });
}

/** One row of filled buttons whose first fill starts `inset` cells into the row. */
function buttonRow(
  first: ReplCandidate,
  region: ReplRegion,
  width: number | undefined,
  inset: number,
  companions: readonly ReplCandidate[] = [],
): ReplBox {
  const item = rowBox(first, region, width);
  return box({
    id: `${item.id}:inset`,
    region,
    props: partsRowProps(1, BUTTON_GAP, width),
    children: [
      box({ id: `${item.id}:gutter`, region, props: statedPartProps(inset - BUTTON_GAP) }),
      item,
      ...companions.map((one) => rowBox(one, region, width)),
    ],
  });
}

/**
 * Recovery's rows below the conversation: its text a row each, and its buttons
 * side by side from the text's column where they share a group.
 */
function recoveryBoxes(
  candidates: readonly ReplCandidate[],
  region: ReplRegion,
  width: number | undefined,
): readonly ReplBox[] {
  const boxes: ReplBox[] = [];
  for (let at = 0; at < candidates.length; at++) {
    const candidate = candidates[at];
    if (candidate.button !== true) {
      boxes.push(rowBox(candidate, region, width));
      continue;
    }
    const companion = candidates[at + 1];
    const paired =
      companion?.buttonGroup !== undefined && companion.buttonGroup === candidate.buttonGroup;
    boxes.push(
      buttonRow(
        candidate,
        region,
        width,
        CONTROL_ROOM.length + MARKER_ROOM.length,
        paired ? [companion] : [],
      ),
    );
    if (paired) {
      at++;
    }
  }
  return boxes;
}

function rowBox(
  candidate: ReplCandidate,
  region: ReplRegion,
  width: number | undefined,
  surface?: number,
): ReplBox {
  return box({
    id: `box:${region}:${candidate.key}`,
    key: candidate.key,
    region,
    props:
      candidate.button === true
        ? BUTTON_PROPS
        : surface === undefined
          ? rowProps(width)
          : headerRowProps(width, surface),
    text: candidate.text,
    control: candidate.control,
    style: candidate.style,
    runs: candidate.runs,
  });
}

function editorDescription(
  description: ReplDescription<ReplAction>,
  context: ReplPresentationContext,
): ReplDescription<ReplAction> {
  if (context.editors === undefined) {
    return description;
  }
  const read = readDescription(description);
  const editor = context.editors.get(read.key);
  const input = fields(read.input);
  return describeNode<ReplAction>({
    key: read.key,
    component: read.component,
    input:
      editor === undefined || read.key === DOCUMENT_INPUT
        ? read.input
        : {
            ...fields(fittedField(read.input, editor)),
            // draftFrom is set by the horizontal Round fit. Its source stops
            // are intact even when the active row or its neighbors are clipped.
            ...(read.key === "footer:input" &&
            input?.["block"] === true &&
            context.draftFrom !== undefined &&
            input["text"] === editor.caret.value
              ? { roundCaretRows: true }
              : {}),
          },
    layout: read.layout,
    children: read.children.map((child) => editorDescription(child, context)),
    ...(read.modal ? { modal: true } : {}),
    ...(read.focus ? { focus: true } : {}),
  });
}

function editorRuns(
  description: ReplDescription<ReplAction>,
  context: ReplPresentationContext,
): readonly ReplTokenRun[] | undefined {
  const read = readDescription(description);
  const editor = context.editors?.get(read.key);
  const own = editor === undefined ? undefined : fittedFieldRuns(read.input, editor);
  if (own !== undefined) {
    return own;
  }
  for (const [prefix, key, count] of [
    ["draft:value:", "footer:input", context.draft?.length ?? 0],
    ["document:value:", DOCUMENT_INPUT, context.document?.length ?? 0],
    ["sidekick:message:value:", "sidekick:message", context.message?.length ?? 0],
  ] satisfies readonly (readonly [string, string, number])[]) {
    if (!read.key.startsWith(prefix)) {
      continue;
    }
    const editor = context.editors?.get(key);
    if (editor === undefined) {
      return undefined;
    }
    const at = Number(read.key.slice(prefix.length));
    const from =
      key === "footer:input" && context.draftFrom !== undefined
        ? context.draftFrom
        : key === DOCUMENT_INPUT
          ? 0
          : Math.max(0, Math.min(editor.active, editor.display.length - count));
    const own = editor.display[from + at];
    return own?.runs;
  }
  return undefined;
}

/**
 * One reading's descriptions and the constraints that place them.
 *
 * Built from one walk, so a drawn element and a mounted node cannot drift apart.
 * The measuring pass and the committed pass call this with the same view and
 * differ only in what they were told was admitted — which is what makes the
 * measured region and the region drawn into it the same region.
 */
export function presentationFor(
  view: ReplView,
  context: ReplPresentationContext,
): ReplPresentation {
  const screen = described(view, context);
  const chat =
    profileFor(view.size) !== "too-small" &&
    view.refusal === undefined &&
    showingSidekick(view) &&
    view.live.sidekick !== undefined;
  const active = profileFor(view.size) !== "too-small" && view.refusal === undefined;
  const narrow = profileFor(view.size) === "narrow";
  const work =
    active && (!narrow || (view.state.route.surface === "entries" && !showingSidekick(view)));
  const composed: ReplDescription<ReplAction>[] = [];
  const sides = work && sidesShown(view);
  const owners = [
    ...(sides ? [{ slot: "source", window: SOURCE_WINDOW }] : []),
    ...(work ? [{ slot: "reading", window: READING_WINDOW }] : []),
    ...(active &&
    (narrow
      ? view.state.route.surface === "sessions" && !showingSidekick(view)
      : !sessionsFolded(view))
      ? [{ slot: "sessions", window: SESSIONS_WINDOW }]
      : []),
    ...(work && staged(view) === undefined ? [{ slot: "entries", window: ENTRIES_WINDOW }] : []),
    ...(chat ? [{ slot: "inspection", window: SIDEKICK_WINDOW }] : []),
  ];
  const grouped = new Set(owners.map((one) => one.slot));
  const tabList = view.tabBody?.list;
  const tabChildren: ReplDescription<ReplAction>[] = [];
  const tabOwner = () =>
    describeNode<ReplAction>({
      key: `viewport:${SIDEKICK_TAB_WINDOW}`,
      component: VIEWPORT,
      input: { window: SIDEKICK_TAB_WINDOW },
      children: tabChildren,
    });
  let tabAt: number | undefined;
  let queueMounted = false;
  for (const item of screen.items) {
    if (item.key === "footer:input" || item.key === DOCUMENT_INPUT) {
      const window = item.key === DOCUMENT_INPUT ? DOCUMENT_WINDOW : DRAFT_WINDOW;
      composed.push(
        describeNode<ReplAction>({
          key: `viewport:${window}`,
          component: VIEWPORT,
          input: { window },
          children: [editorDescription(item.description, context)],
        }),
      );
      continue;
    }

    if (tabList !== undefined && slotOf(item.key) === "plugin-list") {
      tabAt ??= composed.length;
      tabChildren.push(item.description);
      continue;
    }
    if (chat && staged(view) !== undefined && slotOf(item.key) === "queue") {
      if (!queueMounted) {
        queueMounted = true;
        composed.push(
          describeNode<ReplAction>({
            key: `viewport:${QUEUE_WINDOW}`,
            component: VIEWPORT,
            input: { window: QUEUE_WINDOW },
            children: screen.items
              .filter((one) => slotOf(one.key) === "queue")
              .map((one) => editorDescription(one.description, context)),
          }),
        );
      }
      continue;
    }
    if (item.key !== USAGE_CONTROL && !grouped.has(slotOf(item.key) ?? "")) {
      composed.push(editorDescription(item.description, context));
    }
  }
  if (tabList !== undefined) {
    composed.splice(tabAt ?? composed.length, 0, tabOwner());
  }
  for (const owner of owners) {
    composed.push(
      describeNode<ReplAction>({
        key: `viewport:${owner.window}`,
        component: VIEWPORT,
        input: { window: owner.window },
        children: screen.items
          .filter((one) => slotOf(one.key) === owner.slot)
          .map((one) => editorDescription(one.description, context)),
      }),
    );
  }
  // Lists mount after the fixed controls, and the arrows follow mounted order.
  // The usage toggle is drawn under the Sessions list, so it mounts after it.
  composed.push(
    ...screen.items.filter((one) => one.key === USAGE_CONTROL).map((one) => one.description),
  );
  // The Bindings window's owner takes the wheel and nothing else. Its rows stay
  // where the pane has always described them, at the top level, so a reader of
  // the description finds them where it always did; the layout places them in
  // the window by slot, not by parent.
  if (bindingsShown(view)) {
    composed.push(
      describeNode<ReplAction>({
        key: `viewport:${BINDINGS_WINDOW}`,
        component: VIEWPORT,
        input: { window: BINDINGS_WINDOW },
        children: [],
      }),
    );
  }
  // Placed only where the tree will hold them: a measuring pass mounts nothing.
  const placedDescriptions = context.measuring
    ? composed
    : placeScreen(
        composed,
        // The History region exists only around its numbers, so the History
        // shortcut never lands on `[exit]` or token usage in its place.
        {
          narrow: profileFor(view.size) === "narrow",
          history: screen.rows.some((one) => one.key.startsWith("rail:round:")),
          sides: sides
            ? {
                heading: screen.items.some((one) => {
                  const read = readDescription(one.description);
                  return one.key.startsWith("work:") && isControl(read.component, read.input);
                }),
              }
            : undefined,
        },
        (one) => {
          const read = readDescription(one);
          return read.component === READING || isControl(read.component, read.input);
        },
      );
  const requested =
    view.state.restore?.kind === "reveal" || view.state.restore?.kind === "focus"
      ? answering(view, sideFocusKey(view, view.state.restore.key))
      : returnsToDraft(view)
        ? answering(view, "footer:input")
        : undefined;
  const containsRequest = (items: readonly ReplDescription<ReplAction>[]): boolean =>
    items.some((one) => {
      const read = readDescription(one);
      return read.key === requested || containsRequest(read.children);
    });
  // The details take focus as they open, and hand it back to whatever held it
  // as they close, so nothing under them asks for it meanwhile.
  const descriptions = detailsOpen(view)
    ? placedDescriptions.map((one) => requesting(one, undefined))
    : requested !== undefined && containsRequest(placedDescriptions)
      ? placedDescriptions.map((one) => requesting(one, requested))
      : placedDescriptions;
  const styles = new Map<string, ReplRowStyle>();
  const runs = new Map<string, readonly ReplTokenRun[]>();
  for (const one of screen.rows) {
    styles.set(one.key, one.style);
    const edited = editorRuns(one.description, context);
    if (edited !== undefined || one.runs !== undefined) {
      runs.set(one.key, edited ?? one.runs ?? []);
    }
  }
  const size = view.size;
  const profile = profileFor(size);
  // The band the frame measured. The pass that asks how wide it is has none,
  // and describes none: a rail placed against a width still being asked for
  // would be a rail placed on nothing.
  const rail = context.rail;
  if (profile === "too-small") {
    // No cell beyond the sentence, so nothing this frame hides can be pointed
    // at: a control that is not in the frame is not in its target map either.
    return {
      descriptions,
      manifest: Object.freeze({
        profile,
        size: Object.freeze({ ...size }),
        root: box({
          id: "box:root",
          props: rootProps(size),
          children: [
            box({
              id: "box:refusal",
              // No key, because there is no row: below the minimum this is a
              // *layout* refusal, and the sentence is the frame's own rather
              // than something a described node contributed. A view-level
              // refusal at a drawable size is an ordinary row and goes with the
              // rest of them, above the surface.
              region: "refusal",
              props: refusalProps(),
              text: refusalText(size),
            }),
          ],
        }),
        viewports: Object.freeze([]),
        actions: undefined,
        regions: Object.freeze([Object.freeze({ region: "refusal", id: "box:refusal" })]),
        contents: Object.freeze([]),
        history: rail ?? EMPTY_BAND,
      }),
    };
  }

  const details = view.errorDetails !== undefined;
  if (
    details ||
    view.restore !== undefined ||
    (view.refusal !== undefined && view.sessionError !== undefined)
  ) {
    const rows: ReplBox[] = [];
    const block: ReplBox[] = [];
    const actions: ReplBox[] = [];
    // The Error details title and Close share one row, placed where the title was.
    const title: ReplBox[] = [];
    let titleAt: number | undefined;
    for (const candidate of candidatesOf(descriptions, styles, runs)) {
      if (candidate.key.startsWith("refusal:actions:")) {
        if (candidate.key === "refusal:actions:quit") {
          actions.push(box({ id: "box:restore:space", region: "refusal", props: SPACER_PROPS }));
        }
        actions.push(rowBox(candidate, "refusal", undefined));
      } else if (candidate.key === "refusal:restore-header") {
        rows.push(rowBox(candidate, "refusal", size.columns, REPL_PALETTE.chromeSurface));
      } else if (candidate.key === "refusal:details:title") {
        titleAt = rows.length;
        title.push(
          box({ id: "box:details:indent", region: "refusal", props: statedPartProps(2) }),
          rowBox(candidate, "refusal", candidate.text.length),
          box({ id: "box:details:space", region: "refusal", props: SPACER_PROPS }),
        );
      } else if (candidate.key === "refusal:details:close") {
        title.push(rowBox(candidate, "refusal", undefined));
      } else if (details) {
        rows.push(rowBox(candidate, "refusal", size.columns));
      } else {
        block.push(rowBox(candidate, "refusal", RESTORE_WIDTH));
      }
    }
    if (titleAt !== undefined) {
      rows.splice(
        titleAt,
        0,
        box({
          id: "box:details:title",
          region: "refusal",
          props: partsRowProps(1, 0, size.columns - 2),
          children: title,
        }),
      );
    }
    if (!details) {
      if (actions.length > 0) {
        block.push(
          box({
            id: "box:restore:actions",
            region: "refusal",
            props: partsRowProps(1, 2, RESTORE_WIDTH),
            children: actions,
          }),
        );
      }
      const left = Math.floor((size.columns - RESTORE_WIDTH) / 2);
      const stack = stackProps("fit");
      rows.push(
        box({
          id: "box:restore:block",
          region: "refusal",
          props: {
            ...stack,
            layout: { ...stack.layout, padding: { top: restoreTop(size) - 1, left } },
          },
          children: block,
        }),
      );
    }
    return {
      descriptions,
      manifest: {
        profile,
        size,
        root: box({
          id: "box:root",
          props: rootProps(size),
          children: rows,
        }),
        viewports: [],
        actions: undefined,
        regions: [],
        contents: [],
        history: EMPTY_BAND,
      },
    };
  }

  const candidates = candidatesOf(descriptions, styles, runs);
  const viewports: ReplViewportSlot[] = [];
  const regions: { region: ReplRegion; id: string }[] = [];
  /** The border-free inside of each pane that has edges. */
  const contents: { region: ReplRegion; id: string; kind: "pane" | "body" }[] = [];
  /**
   * How wide one region is, as this frame measured it.
   *
   * The footer is the exception and needs no measurement: it is a growing child
   * of a root fixed at the terminal's own size, so it is the terminal wide.
   */
  const widthOfRegion = (region: ReplRegion): number | undefined => {
    if (region === "footer") {
      return size.columns;
    }
    if (region === "drawer") {
      return context.widths?.drawer;
    }
    if (region === "inspection") {
      return context.widths?.inspection;
    }
    if (region === "transcript") {
      return context.widths?.surface;
    }
    // The sidebar and the narrow outlet both carry the two list readings.
    return context.widths?.list;
  };
  /**
   * How wide a row *under* a heading may be, which is the inset body.
   *
   * Two answers per column and not one: a heading band says what the column is
   * across its whole width, and everything a person reads in it is inset two
   * cells on each side. A row built to the pane would be four cells too wide
   * and would publish a hit box reaching into the gutter it is meant to leave
   * blank. The narrow outlet draws no inset body and answers with its own
   * width, which is what leaves its rows where they have always been.
   */
  const bodyWidthOfRegion = (region: ReplRegion): number | undefined => {
    if (region === "transcript") {
      return context.widths?.surfaceBody;
    }
    if (region === "sidebar") {
      return context.widths?.listBody;
    }
    return widthOfRegion(region);
  };
  const of = (slot: ReplSlot): readonly ReplCandidate[] =>
    candidates.filter((candidate) => candidate.slot === slot);

  /** One list region: the rows that stay put, and the window they surround. */
  const listColumn = (
    region: ReplRegion,
    fixedSlot: ReplSlot,
    rowSlot: ReplSlot,
    window: string,
    rows?: number,
    /**
     * How wide a row in this window may be, where the region alone cannot say.
     *
     * The staged narrow outlet is one region for all three readings, and each
     * of them publishes its own inset body — so the room is that body's, not
     * the outlet's. Absent everywhere else, which keeps every other column
     * reading exactly the width it always did.
     */
    room?: number,
    /**
     * A slot whose rows stay put below the window, as the fixed slot's stay
     * above it. The Transcript's jump-to-latest cue lives here, so it is a
     * control beside the feed rather than a row the feed scrolls away.
     */
    belowSlot?: ReplSlot,
  ): readonly ReplBox[] => {
    const fixed = of(fixedSlot);
    const below = belowSlot === undefined ? [] : of(belowSlot);
    const id = `box:${window}:viewport`;
    const inside = room ?? bodyWidthOfRegion(region);
    viewports.push(Object.freeze({ id, region, window, owner: `viewport:${window}` }));
    return [
      ...fixed.map((candidate) => rowBox(candidate, region, inside)),
      box({
        id,
        region,
        props: viewportProps(rows),
        children: of(rowSlot).map((candidate) => rowBox(candidate, region, inside)),
      }),
      ...below.map((candidate) => rowBox(candidate, region, inside)),
    ];
  };

  /**
   * The Sidekick's chat, as a window with its controls around it.
   *
   * Registered only while the Sidekick is the pane being drawn, because the
   * slot it windows is the pane's body and the other reading in it — Bindings —
   * has a window and an offset of its own.
   */
  /**
   * How wide the Sidekick's own body is, which is its pane less the gutter.
   *
   * Every row inside the inset reads this instead of the pane's width: the
   * fitted text, the window's own count and a published hit box all have to
   * agree about the room, and the engine measured it once.
   */
  const bodyWidth = (): number | undefined => context.widths?.body;
  /** The Sidekick's form, each row behind the edge that joins it to its heading. */
  const askingBoxes = (region: ReplRegion): readonly ReplBox[] => {
    const parts = of("inspection").filter((one) => one.key.startsWith("asking:"));
    if (parts.length === 0) {
      return [];
    }
    const width = askingWidth(bodyWidth() ?? 0);
    const edged = (id: string, own: ReplBox): ReplBox =>
      box({
        id: `${id}:edged`,
        region,
        props: partsRowProps(1, 0, bodyWidth()),
        children: [
          box({
            id: `${id}:edge`,
            region,
            props: statedPartProps(ASKING_EDGE.length),
            text: ASKING_EDGE,
            style: styleOf("waiting"),
          }),
          own,
        ],
      });
    const buttons = parts.filter((one) => ASKING_ACTIONS.has(one.key));
    const fieldRows = parts
      .filter((one) => !ASKING_ACTIONS.has(one.key))
      .map((one) => {
        const filled = one.style.role === "form-value";
        const own = rowBox(
          one,
          region,
          filled ? fieldWidth(one.key, width, context.editors) : width,
        );
        return { key: one.key, row: edged(own.id, formRowBox(own, width)) };
      });
    const scrolls = context.admission.windows.has(ASKING_WINDOW);
    const gap = fieldRows.filter((one) => one.key === "asking:form:gap").map((one) => one.row);
    const content = fieldRows.filter((one) => one.key !== "asking:form:gap").map((one) => one.row);
    if (scrolls && content.length > 0) {
      viewports.push(
        Object.freeze({
          id: ASKING_VIEWPORT,
          region,
          window: ASKING_WINDOW,
          owner: ASKING_FORM,
        }),
      );
    }
    return [
      ...(scrolls && content.length > 0
        ? [
            box({
              id: ASKING_VIEWPORT,
              region,
              props: stackProps(content.length),
              children: content,
            }),
          ]
        : content),
      ...gap,
      ...(buttons.length === 0
        ? []
        : [
            edged(
              "box:asking:actions",
              box({
                id: "box:asking:actions",
                region,
                props: {
                  layout: { ...formRowProps(width).layout, gap: BUTTON_GAP },
                },
                children: [
                  ...buttons
                    .filter((one) => one.button !== true)
                    .map((one) => box({ ...rowBox(one, region, undefined), props: CONTROL_PROPS })),
                  box({ id: "box:asking:actions:space", region, props: SPACER_PROPS }),
                  ...buttons
                    .filter((one) => one.button === true)
                    .map((one) => rowBox(one, region, undefined)),
                ],
              }),
            ),
          ]),
    ];
  };
  const chatColumn = (region: ReplRegion): readonly ReplBox[] => {
    const candidates = of("inspection").filter((one) => !one.key.startsWith("asking:"));
    const rows: ReplBox[] = [];
    for (let at = 0; at < candidates.length; at++) {
      const candidate = candidates[at];
      const item = rowBox(candidate, region, bodyWidth());
      if (candidate.button !== true) {
        rows.push(item);
        continue;
      }
      const companion = candidates[at + 1];
      // A request's buttons start at the same column as the text above them.
      const start = CONTROL_ROOM.length + MARKER_ROOM.length;
      const inset = candidate.buttonGroup === undefined ? start - 1 : start;
      const paired =
        candidate.buttonGroup !== undefined && companion?.buttonGroup === candidate.buttonGroup;
      rows.push(buttonRow(candidate, region, bodyWidth(), inset, paired ? [companion] : []));
      if (paired) {
        at++;
      }
    }
    const id = "box:inspection:viewport";
    const windowed =
      showingSidekick(view) && view.refusal === undefined && view.live.sidekick !== undefined;
    if (!windowed && bindingsShown(view)) {
      // Bindings: its view controls and heading above, and its values in the
      // window, so a value the pane has no row for is scrolled to rather than
      // placed below the column.
      viewports.push(
        Object.freeze({
          id,
          region,
          window: BINDINGS_WINDOW,
          owner: `viewport:${BINDINGS_WINDOW}`,
        }),
      );
      return [
        ...of("bindings-fixed").map((candidate) => rowBox(candidate, region, bodyWidth())),
        box({
          id,
          region,
          props: viewportProps(),
          children: [
            ...of("bindings").map((candidate) => rowBox(candidate, region, bodyWidth())),
            ...rows,
          ],
        }),
      ];
    }
    if (!windowed) {
      return [box({ id, region, props: viewportProps(), children: rows })];
    }
    viewports.push(
      Object.freeze({ id, region, window: SIDEKICK_WINDOW, owner: "viewport:sidekick" }),
    );
    return [
      box({ id, region, props: viewportProps(), children: [...rows, ...askingBoxes(region)] }),
    ];
  };

  const located = of("located").map((candidate) => {
    const region = profile === "narrow" ? "content" : "transcript";
    return rowBox(candidate, region, bodyWidthOfRegion(region));
  });
  const heading = (key: string, region: ReplRegion): readonly ReplBox[] => {
    const found = of("navigation").filter((candidate) => candidate.key === key);
    return found.map((candidate) => rowBox(candidate, region, widthOfRegion(region)));
  };
  /**
   * One pane's own title, where there is a pane to put it in.
   *
   * Inset by the same gutter the body under it has, so the column's name lines
   * up with what it names. The band around it keeps the whole inner width: it
   * draws the header surface and the rule that closes it, and only the row
   * holding the text moves. The row is built to the inset width because that is
   * the box it is in — a row built to the pane would overflow the gutter it was
   * just given.
   */
  const paneTitle = (key: string, region: ReplRegion, surface: number): readonly ReplBox[] => {
    const found = of("pane-heading").filter((candidate) => candidate.key === key);
    if (found.length === 0) {
      return [];
    }
    return [
      box({
        id: `box:${region}:title`,
        region,
        props: headerTitleProps(surface),
        children: found.map((candidate) =>
          rowBox(candidate, region, bodyWidthOfRegion(region), surface),
        ),
      }),
    ];
  };
  /**
   * The right pane's two tabs, in the one row that is also its heading.
   *
   * Side by side rather than stacked, each as wide as its own name, so the
   * column says what it holds in one row and a pointer aimed at a name lands on
   * the tab that bears it. They keep the ids and keys they had when they were
   * rows of their own: the arrangement changed and the controls did not.
   *
   * Nothing where there are no tabs to put in it — a narrow frame describes
   * none, and an empty row would buy that frame a header band it has no heading
   * for.
   */
  const tabRow = (region: ReplRegion, surface: number): readonly ReplBox[] => {
    const tabs = of("inspection-above");
    if (tabs.length === 0) {
      return [];
    }
    return [
      box({
        id: TAB_ROW,
        region,
        props: tabRowProps(surface),
        children: tabs.map((candidate) =>
          box({
            id: `box:${region}:${candidate.key}`,
            key: candidate.key,
            region,
            props: tabProps(surface),
            text: candidate.text,
            control: candidate.control,
            style: candidate.style,
            runs: candidate.runs,
          }),
        ),
      }),
    ];
  };
  /**
   * One column's body, in the gutter that insets it from the pane.
   *
   * Everything under a column's heading: the Sidekick's chat and composer, the
   * Transcript's directions and retained reading, the sidebar's two lists and
   * every window control around them. Published as a content box of its own, so
   * the pass that asks how wide a row in it may be asks the engine about this
   * box rather than about the pane the heading spans.
   *
   * The gutter outside and the room inside, as two boxes — the same division a
   * bordered pane already makes. A measured bound is the only honest answer to
   * how much room the padding left, and reading the padded box's own bounds
   * would answer with the padding still in it.
   */
  const insetBody = (region: ReplRegion, id: string, children: readonly ReplBox[]): ReplBox => {
    contents.push({ region, id, kind: "body" });
    return box({
      id: `${id}:gutter`,
      region,
      props: insetBodyProps(),
      children: [box({ id, region, props: paneContentProps(), children })],
    });
  };
  /**
   * The Sidekick's body, where the Sidekick is the reading being shown.
   *
   * The inset belongs to that reading alone. A binding is a line of source, and
   * indenting it to match a conversation would narrow the thing it quotes by
   * four cells without saying so — so Bindings shares the pane and keeps the
   * body it has always had. That frame publishes no inset body for this column
   * at all, which is what makes the measured body width fall back to the pane
   * the rows actually have.
   */
  const sidekickBody = (region: ReplRegion, children: readonly ReplBox[]): ReplBox => {
    if (!showingSidekick(view)) {
      return box({ id: "box:inspection:reading", region, props: paneContentProps(), children });
    }
    return insetBody(region, SIDEKICK_BODY, children);
  };

  /**
   * One pane's header rows, in the band whose edge closes them.
   *
   * The band is what draws the accepted edge, and it draws nothing when there
   * are no header rows to close — a narrow frame names no pane, so it has no
   * header and buys no rule.
   */
  const headerBand = (
    region: ReplRegion,
    surface: number,
    rows: readonly ReplBox[],
  ): readonly ReplBox[] => {
    if (rows.length === 0) {
      return [];
    }
    return [
      box({
        id: `box:${region}:header`,
        region,
        // The asked-for space above this column's heading, owned by the band so
        // it is painted with the header's own surface: the gap is the top of
        // the band rather than a strip of the reading pushed down. Every row
        // below it keeps the position it had — the band grew by the row the
        // column's content gave up.
        props: headerBandProps(rows.length, surface, COLUMN_TOP_GAP),
        children: rows,
      }),
    ];
  };
  /**
   * One pane with edges, and the border-free box its rows are measured in.
   *
   * The column keeps the width the product gives it; the inside is whatever the
   * engine leaves after the edges, and that inside is what `widthsOf` reads.
   */
  const edgedColumn = (
    region: ReplRegion,
    width: number | undefined,
    surface: number,
    children: readonly ReplBox[],
  ): ReplBox => {
    const id = `box:${region}:content`;
    contents.push({ region, id, kind: "pane" });
    return box({
      id: `box:${region}`,
      region,
      props: paneColumnProps(width, surface),
      // No gap here: a column with a header band has that band own it, so the
      // blank row is painted with the header's surface rather than the body's.
      children: [box({ id, region, props: paneContentProps(), children })],
    });
  };

  const workspace = staged(view);
  if (workspace !== undefined) {
    return workspacePresentation({
      view,
      context,
      descriptions,
      candidates,
      rail,
      listColumn,
      chatColumn,
      viewports,
      regions,
      contents,
    });
  }

  const columns: ReplBox[] = [];
  if (profile === "narrow") {
    // Exactly the routed surface, and nothing else. A narrow screen that stacked
    // every region would be a wide screen with the columns removed: the reader
    // would scroll past three lists to reach the one they asked for, and every
    // row of the other two would still be a target.
    //
    // The Entries surface is the catalog *and* the reading of whichever entry
    // it has selected — the same two things the sidebar and the transcript are
    // at a wider size, stacked because there is one column to put them in. A
    // narrow frame that showed the catalog alone would route a reader to the
    // surface their entry is on and then show them nothing of it.
    //
    // The catalog takes its own height while it fits and its share when it does
    // not, exactly as it does in the sidebar; the reading takes what is left.
    const routed =
      view.state.route.view === "sidekick"
        ? [
            // One outlet, holding the chat and the row its messages are typed
            // into. The reading grows and the input keeps its row, the same
            // division the wide pane makes.
            sidekickBody("content", [
              box({
                id: "box:content:sidekick",
                region: "content",
                props: stackProps("grow"),
                children: chatColumn("content"),
              }),
              ...of("inspection-below").map((candidate) =>
                rowBox(candidate, "content", bodyWidth()),
              ),
            ]),
          ]
        : view.state.route.surface === "sessions"
          ? listColumn(
              "content",
              "sessions-fixed",
              "sessions",
              SESSIONS_WINDOW,
              undefined,
              undefined,
              "sessions-below",
            )
          : [
              box({
                id: "box:content:entries",
                region: "content",
                props: stackProps(
                  context.entriesRows === undefined ? sharedColumnRows(size) : "fit",
                ),
                children: listColumn(
                  "content",
                  "entries-fixed",
                  "entries",
                  ENTRIES_WINDOW,
                  context.entriesRows,
                ),
              }),
              box({
                id: "box:content:reading",
                region: "content",
                props: stackProps("grow"),
                children: listColumn("content", "reading-fixed", "reading", READING_WINDOW),
              }),
            ];
    regions.push({ region: "content", id: "box:content" });
    columns.push(
      box({
        id: "box:content",
        region: "content",
        props: columnProps(undefined),
        children: [
          ...located,
          // Which surface to be on belongs to neither surface, so the way out of
          // an outlet cannot be inside it.
          ...heading("sessions:heading", "content"),
          ...heading("entries:heading", "content"),
          ...heading("surface:sidekick", "content"),
          ...routed,
        ],
      }),
    );
  } else {
    regions.push(
      { region: "sidebar", id: "box:sidebar" },
      { region: "transcript", id: "box:transcript" },
      { region: "inspection", id: "box:inspection" },
    );
    columns.push(
      box({
        id: "box:sidebar",
        region: "sidebar",
        // The asked-for space above this column's first heading. The Entries
        // group below is the column's second reading rather than the top of
        // another column, so it takes no second gap.
        props: paneProps(sidebarWidth(size), REPL_PALETTE.sideSurface, COLUMN_TOP_GAP),
        children: [
          // Two groups, and only one of them grows: the Sessions reading takes
          // whatever the column has left, and the catalog states its own height.
          // Two growing siblings would split the remainder in the engine's
          // arithmetic, which is not whole.
          //
          // A sidebar keeps each heading with the list it names, which is where
          // a reader looks for it.
          box({
            id: "box:sidebar:sessions",
            region: "sidebar",
            props: stackProps("grow"),
            children: [
              ...heading("sessions:heading", "sidebar"),
              // The heading spans the column and the list under it is inset,
              // which is the division every other column already makes. This is
              // the box the sidebar's body width is measured from; the Entries
              // group below is inset identically, so one answer serves both.
              insetBody("sidebar", SIDEBAR_BODY, [
                ...listColumn(
                  "sidebar",
                  "sessions-fixed",
                  "sessions",
                  SESSIONS_WINDOW,
                  undefined,
                  undefined,
                  "sessions-below",
                ),
              ]),
            ],
          }),
          box({
            id: "box:sidebar:entries",
            region: "sidebar",
            // A catalog that fits takes exactly its own length, so a one-entry
            // execution draws one row instead of claiming half a column it does
            // not need. One that does not takes its share and no more, which is
            // what keeps the two readings in this column independent.
            props: stackProps(context.entriesRows === undefined ? sharedColumnRows(size) : "fit"),
            children: [
              ...heading("entries:heading", "sidebar"),
              box({
                id: "box:sidebar:entries:gutter",
                region: "sidebar",
                props: insetBodyProps(),
                children: [
                  box({
                    id: "box:sidebar:entries:body",
                    region: "sidebar",
                    props: paneContentProps(),
                    children: listColumn(
                      "sidebar",
                      "entries-fixed",
                      "entries",
                      ENTRIES_WINDOW,
                      context.entriesRows,
                    ),
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      edgedColumn("transcript", undefined, REPL_PALETTE.centreSurface, [
        ...headerBand(
          "transcript",
          REPL_PALETTE.transcriptHeaderSurface,
          paneTitle("transcript:heading", "transcript", REPL_PALETTE.transcriptHeaderSurface),
        ),
        // Everything under that heading, inset: the directions, the retained
        // reading and the two controls that move it. The band above spans the
        // column, because a column says what it is across its full width.
        insetBody("transcript", TRANSCRIPT_BODY, [
          ...located,
          ...listColumn("transcript", "reading-fixed", "reading", READING_WINDOW),
        ]),
      ]),
      edgedColumn("inspection", inspectionWidth(size), REPL_PALETTE.rightSurface, [
        // The tabs are the header band, closed by the same one edge. They stay
        // above whatever the pane is showing and the Sidekick's own input stays
        // below it, so the moving part is the reading alone: the way between the
        // two readings does not scroll away with one of them, and the box a
        // person types into does not either.
        //
        // This column's header chrome is that one row, so it carries the header
        // surface across the measured width: the two names say both what is here
        // and what can be reached, which is why there is no title above them.
        ...headerBand(
          "inspection",
          REPL_PALETTE.inspectionHeaderSurface,
          tabRow("inspection", REPL_PALETTE.inspectionHeaderSurface),
        ),
        sidekickBody("inspection", [
          ...chatColumn("inspection"),
          ...of("inspection-below").map((candidate) =>
            rowBox(candidate, "inspection", bodyWidth()),
          ),
        ]),
      ]),
    );
  }

  // Whichever drawer is presented, through the one calculation both use: the
  // entry's covers the body and the Sidekick's covers the pane that owns its
  // question. Measurement, admission, description, drawing and hit testing all
  // read it from here, so a cell and a target cannot disagree about where it is.
  const rect = presentedRect(view, context);
  const [title] = of("drawer-title");
  if (rect !== undefined && title !== undefined) {
    const id = `box:${DRAWER_WINDOW}:viewport`;
    const kind = drawerKind(of("drawer-actions"));
    const form = kind === "form";
    viewports.push(
      Object.freeze({
        id,
        region: "drawer",
        window: DRAWER_WINDOW,
        owner: "viewport:drawer",
        ...(form ? { gutter: DRAWER_INSET } : {}),
      }),
    );
    regions.push({ region: "drawer", id: "box:drawer:layer" });
    columns.push(
      box({
        id: "box:drawer:layer",
        region: "drawer",
        props: drawerLayerProps(rect, context.capture, kind),
        children: drawerFrame(
          title,
          of("drawer-actions"),
          [
            box({
              id,
              region: "drawer",
              props: viewportProps(),
              children: drawerBoxes(of("drawer"), context.widths?.drawer, context.editors, form),
            }),
          ],
          context.widths?.drawer,
          profileFor(view.size) !== "narrow" || permissionOpen(view),
        ),
      }),
    );
  }

  const offered = [...of("action"), ...of("status")];
  // Every candidate while measuring, so each one's own width is an answer the
  // engine has given; only the admitted prefix once there is one.
  const placed = offered.filter(
    (candidate) => context.measuring || context.admission.actions.has(candidate.key),
  );
  const [draft] = of("draft");
  regions.push({ region: "footer", id: "box:footer" });

  return {
    descriptions,
    manifest: Object.freeze({
      profile,
      size: Object.freeze({ ...size }),
      root: box({
        id: "box:root",
        props: rootProps(size),
        children: [
          box({
            id: "box:body",
            props: bodyProps(profile !== "narrow"),
            children: columns,
          }),
          box({
            id: "box:footer",
            region: "footer",
            props: footerProps(),
            children: [
              box({
                id: ACTION_ROW,
                region: "footer",
                props: actionRowProps(),
                children: placed.map((candidate) =>
                  box({
                    id: `box:action:${candidate.key}`,
                    key: candidate.key,
                    region: "footer",
                    props: CONTROL_PROPS,
                    text: candidate.text,
                    control: candidate.control,
                    style: candidate.style,
                    runs: candidate.runs,
                  }),
                ),
              }),
              box({
                id: "box:footer:band",
                region: "footer",
                props: bandProps(),
                children: bandRowsOf(rail, size.columns).map((row, at) =>
                  box({
                    id: `box:band:${at}`,
                    region: "footer",
                    props: rowProps(size.columns),
                    text: runText(row),
                    runs: row,
                    // The one part of this screen that is not a mounted row, so
                    // its style comes from the band rather than from a candidate.
                    // Each cell carries its own role; this is the row's base.
                    style: styleOf("history", {
                      inspected: view.state.route.at !== undefined,
                    }),
                  }),
                ),
              }),
              ...(draft === undefined ? [] : [rowBox(draft, "footer", size.columns)]),
            ],
          }),
        ],
      }),
      viewports: Object.freeze(viewports),
      actions: Object.freeze({
        id: ACTION_ROW,
        controls: Object.freeze(
          offered.map((candidate) => ({
            key: candidate.key,
            id: `box:action:${candidate.key}`,
            control: candidate.control,
          })),
        ),
      }),
      regions: Object.freeze(regions.map((region) => Object.freeze(region))),
      contents: Object.freeze(contents.map((content) => Object.freeze(content))),
      history: rail ?? EMPTY_BAND,
    }),
  };
}

/**
 * What this frame admits, from what the engine measured.
 *
 * Capacity is the measured viewport, floored and bounded at zero; the row count
 * is the reading's own, counted by the builder that produces those rows. Nothing
 * here subtracts a heading, a control or a footer: that is the arithmetic the
 * measurement replaced.
 */
export function admissionFor(input: {
  readonly tabList?: FittedTabList;
  readonly view: ReplView;
  readonly manifest: ReplLayoutManifest;
  readonly widths: ReplMeasuredWidths;
  /** The reading this frame fitted, which is what its window admits rows of. */
  readonly reading?: ReplPreparedReading | undefined;
  /** The Round's Source, where this frame draws it beside the Output. */
  readonly sourceReading?: ReplPreparedReading | undefined;
  /** The presented question or permission text, fitted before admission. */
  readonly preview?: readonly ReplFittedLine[] | undefined;
  /** The prepared chat, or none where this frame has no chat window. */
  readonly chatSequence: ReplChatSequence | undefined;
  readonly sessions: ReplSessionSequence;
  /** The tray's messages, fitted, which its own window admits rows of. */
  readonly queue?: readonly ReplFittedLine[] | undefined;
  /** The drawer's notices, fitted, which its own window admits rows of. */
  readonly notices?: ReplPreparedNotices | undefined;
  readonly details?: readonly ReplFittedLine[] | undefined;
  readonly boundsOf: (id: string) => ReplBounds | undefined;
}): ReplAdmission {
  const { view, manifest, widths, reading, preview, queue, notices, details, boundsOf, sessions } =
    input;
  const sequence = input.chatSequence ?? {
    rows: [],
    positions: new Map<string, number>(),
    fitted: undefined,
  };
  const windows = new Map<string, ReplWindow>();
  const documentReading = documentWindowOf(view) === SOURCE_WINDOW ? input.sourceReading : reading;
  if (sequence.asking?.window !== undefined) {
    windows.set(ASKING_WINDOW, sequence.asking.window);
  }
  for (const slot of manifest.viewports) {
    const bounds = boundsOf(slot.id);
    const capacity = capacityOf(bounds);
    if (slot.window === SIDEKICK_TAB_WINDOW) {
      const id = view.tabBody?.id;
      const list = input.tabList;
      const total = list?.rows.length ?? 0;
      const itemAt = (key: string | undefined) => {
        const owner = key === undefined ? undefined : list?.owners.get(key);
        return owner === undefined ? undefined : list?.items.get(owner);
      };
      const focused = itemAt(view.focused);
      const requested =
        view.state.restore?.kind === "reveal" ? itemAt(view.state.restore.key) : focused;
      let offset = id === undefined ? 0 : (view.state.tabOffsets?.get(id) ?? 0);
      if (requested !== undefined && capacity > 0) {
        offset = Math.min(Math.max(offset, requested.to - capacity), requested.from);
      }
      const window = admitRows({ offset, total, capacity });
      windows.set(
        slot.window,
        focused === undefined
          ? window
          : {
              ...window,
              focus: { from: focused.from, to: Math.min(focused.from + capacity, focused.to) },
            },
      );
      continue;
    }
    const documentRows = slot.window === documentWindowOf(view) ? documentReading : undefined;
    if (
      documentRows !== undefined &&
      view.roundDocument !== undefined &&
      view.roundDocument.inspection === undefined &&
      bounds !== undefined
    ) {
      const held = offsetOf(view, slot.window);
      const anchor = view.state.viewports.roundAnchor;
      const manual = anchor !== undefined && anchor.reading === documentReadingKeyOf(view);
      const at = manual
        ? documentRows.rows.findIndex((row) => row.key === anchor.row)
        : documentRows.rows.findIndex((row) => row.instruction);
      const offset =
        at < 0 || capacity < 1
          ? held
          : manual
            ? at + bounds.y - anchor.top
            : Math.min(Math.max(held, at - capacity + 1), at);
      windows.set(slot.window, {
        ...admitRows({ offset, total: documentRows.rows.length, capacity }),
        round: { top: bounds.y, rows: documentRows.rows },
      });
      continue;
    }
    const panelEntry = slot.window === READING_WINDOW ? outputPanelEntry(view) : undefined;
    if (panelEntry !== undefined && reading !== undefined) {
      windows.set(slot.window, {
        ...admitRows({
          offset: outputOffset(view, panelEntry, reading.rows, capacity),
          total: reading.rows.length,
          capacity,
        }),
        round: { top: bounds?.y ?? 0, rows: reading.rows },
      });
      continue;
    }
    if (slot.window === BINDINGS_WINDOW) {
      windows.set(slot.window, bindingsWindow(view, widths, capacity));
      continue;
    }
    // The count first, because a window that follows its newest rows needs to
    // know where they end before it can say where it is.
    const total =
      slot.window === SOURCE_WINDOW
        ? (input.sourceReading?.rows.length ?? 0)
        : totalOf(
            view,
            widths,
            reading,
            preview,
            queue,
            notices,
            details,
            slot.window,
            sequence,
            sessions,
          );
    const rows =
      slot.window === DRAWER_WINDOW
        ? drawerContent(view, widths.drawer, preview, notices, details)?.content
        : slot.window === QUEUE_WINDOW
          ? queueSequence(staged(view) ?? workspaceOf(), queue).map((one) => ({
              key: one.first
                ? `queue:${one.message.key}:remove`
                : `queue:${one.message.key}:row:${one.offset}`,
            }))
          : slot.window === SIDEKICK_WINDOW
            ? sequence.rows
            : slot.window === SESSIONS_WINDOW
              ? sessions.rows
              : slot.window === ENTRIES_WINDOW
                ? entryContent(view.model, view.selection.entry?.key, widths.listBody)
                : undefined;
    const focused =
      slot.window === SIDEKICK_WINDOW
        ? view.focused === undefined
          ? -1
          : (sequence.positions.get(view.focused) ?? -1)
        : slot.window === SESSIONS_WINDOW
          ? view.focused === undefined
            ? -1
            : (sessions.positions.get(view.focused) ?? -1)
          : (rows?.findIndex((one) =>
              "described" in one
                ? drawerParts(one).some((part) => part.key === view.focused)
                : one.key === view.focused,
            ) ?? -1);
    windows.set(slot.window, {
      ...admitRows({
        offset: offsetFor(
          view,
          slot.window,
          capacity,
          total,
          queue,
          widths,
          preview,
          notices,
          details,
          sequence,
          sessions,
        ),
        total,
        capacity,
      }),
      ...(focused < 0 ? {} : { focus: { from: focused, to: focused + 1 } }),
    });
  }
  const actions = manifest.actions;
  if (actions === undefined) {
    return Object.freeze({ windows, actions: new Set<string>(), shortened: undefined });
  }
  const row = admitActions({ row: boundsOf(actions.id), controls: actions.controls, boundsOf });
  return Object.freeze({ windows, actions: row.admitted, shortened: row.shortened });
}

/**
 * The Bindings pane's window over the rows this frame describes.
 *
 * The stored offset, moved only as far as it takes to show a row this frame
 * requests focus for, and holding the focused row so the wheel cannot scroll it
 * away.
 */
function bindingsWindow(view: ReplView, widths: ReplMeasuredWidths, capacity: number): ReplWindow {
  const body = bindingsPane(view, widths.inspection)?.body ?? [];
  const held = offsetOf(view, BINDINGS_WINDOW);
  const target = view.state.restore?.kind === "reveal" ? view.state.restore.key : focusClaim(view);
  const at = target === undefined ? -1 : body.findIndex((one) => one.key === target);
  const focused = body.findIndex((one) => one.key === view.focused);
  return {
    ...admitRows({
      offset: at >= 0 && capacity > 0 ? Math.min(Math.max(held, at - capacity + 1), at) : held,
      total: body.length,
      capacity,
    }),
    ...(focused < 0 ? {} : { focus: { from: focused, to: focused + 1 } }),
  };
}

/**
 * How many rows the Entries catalog holds, whatever a window shows.
 *
 * Asked by the preparation that decides whether the catalog needs its window
 * controls at all: a catalog shorter than the room it has keeps its natural
 * footprint and takes no row for a control nothing would scroll.
 *
 * An execution that has submitted nothing holds no catalog rows. Its
 * placeholder is a row this column states around the window, like both window
 * controls, so counting it here would size the window for a row that is not
 * inside it — and the measuring pass and the frame would then disagree about
 * the column by exactly one row.
 */
export function entriesRowCount(model: ReplModel): number {
  return model.entries.reduce((count, entry) => count + scopeRowCount(entry.scope), 0);
}

function scopeRowCount(scope: ReplScope): number {
  return scope.scopes.reduce((count, child) => count + scopeRowCount(child), 1);
}

/**
 * How far one window is scrolled, with a row this frame requests focus for shown.
 *
 * The offset this process is holding, moved only as far as it takes to put a
 * requested row inside the window: a request naming a row the window does not hold
 * would be focus asked for on behalf of nothing, and an answer given at a narrow
 * size is restored to the entry that owns it — which may be above or below what
 * the catalog is showing. The window itself is the existing one and the offset is
 * the existing process-local one; nothing new scrolls and nothing is added to the
 * frame.
 */
function offsetFor(
  view: ReplView,
  window: string,
  capacity: number,
  total: number,
  queue: readonly ReplFittedLine[] | undefined,
  widths: ReplMeasuredWidths,
  preview: readonly ReplFittedLine[] | undefined,
  notices: ReplPreparedNotices | undefined,
  details: readonly ReplFittedLine[] | undefined,
  sequence: ReplChatSequence,
  sessions: ReplSessionSequence,
): number {
  const held = offsetOf(view, window);
  if (window === READING_WINDOW && outputFollowing(view)) {
    return Math.max(0, total - capacity);
  }
  if (window === QUEUE_WINDOW && capacity > 0 && view.state.restore?.kind === "reveal") {
    const requested = view.state.restore.key;
    const at = queueSequence(staged(view) ?? workspaceOf(), queue).findIndex(
      (one) => one.first && `queue:${one.message.key}:remove` === requested,
    );
    if (at >= 0) {
      return Math.min(Math.max(held, at - capacity + 1), at);
    }
  }
  if (window === SIDEKICK_WINDOW) {
    // The turn a Sessions selection asked to be shown, placed against the chat
    // window *this* frame measured. The frame that answered the selection may
    // have had no chat window at all, so this is where the request becomes an
    // offset; a frame that still cannot place it leaves the window alone.
    //
    // It takes precedence over following: somebody who asked to see one turn
    // asked for that turn and not for whatever arrived since.
    const reveal = view.state.revealing;
    if (reveal !== undefined) {
      const at = revealedAt(reveal, view.live.sidekick, capacity, sequence);
      if (at !== undefined) {
        return at;
      }
      return held;
    }
    // The newest end of the list, recomputed from the rows this frame fitted.
    // A chat that is following is asking for wherever the bottom is *now*,
    // which is why no number for it is stored: appending rows would leave a
    // stored one describing the bottom the list had before they arrived.
    const following = view.state.viewports.sidekickFollowing[chatRead(view)] ?? true;
    const inside = following
      ? undefined
      : view.focused?.startsWith("asking:")
        ? sequence.positions.get(view.focused)
        : undefined;
    const standing = following
      ? Math.max(0, total - capacity)
      : inside === undefined || capacity < 1
        ? held
        : Math.min(Math.max(held, inside - capacity + 1), inside);
    // The failure activating Sidekick asked to see: from its first row, unless
    // the window holds all of it at the newest rows, and always with the button
    // that takes focus.
    const failure =
      view.state.sidekickNotice?.reveal === true ? unseenFailure(view.state, view.live) : undefined;
    const title =
      failure === undefined ? undefined : sequence.positions.get(`sidekick:${failure.key}`);
    if (title === undefined || capacity < 1) {
      return standing;
    }
    const restore = view.state.restore;
    const action = restore?.kind === "reveal" ? sequence.positions.get(restore.key) : undefined;
    const first = Math.min(Math.max(0, total - capacity), title);
    return action === undefined ? first : Math.max(action - capacity + 1, Math.min(first, action));
  }
  // A Round chosen in inline History, or the newest Round on returning Live,
  // placed in whichever tab is visible against the window this frame measured,
  // from where that window stands now: a group already in view moves nothing.
  const chosenRound = view.state.roundReveal;
  if (window === SESSIONS_WINDOW && staged(view) !== undefined && chosenRound !== undefined) {
    return roundGroupStart(
      sessions,
      "entry" in chosenRound ? chosenRound.entry : view.model.entries.at(-1)?.key,
      standingSessionsOffset(view, total, capacity),
      capacity,
      total,
    );
  }
  // Only Back's pinned row holds a following reading at its stored offset.
  // Clear and a tab change restore focus to a heading or a remembered row, and
  // a following reading is at its latest Round from the first frame they draw,
  // however it grew or the terminal resized meanwhile. A reveal of some other
  // control — a History level, a drawer — is not a reason to leave the newest
  // rows, so only a reveal of a row this window holds stops following.
  if (
    window === SESSIONS_WINDOW &&
    staged(view) !== undefined &&
    conversationTabOf(view.state) === "transcript" &&
    !(view.state.restore?.kind === "reveal" && sessions.positions.has(view.state.restore.key)) &&
    !(
      view.state.restore?.kind === "focus" &&
      view.state.restore.pinned === true &&
      sessions.positions.has(view.state.restore.key)
    ) &&
    transcriptFollowingOf(view.state)
  ) {
    return Math.max(0, total - capacity);
  }
  const requested = view.state.restore;
  if (
    requested?.kind === "reveal" &&
    capacity > 0 &&
    (window === SESSIONS_WINDOW || window === DRAWER_WINDOW)
  ) {
    const rows =
      window === SESSIONS_WINDOW
        ? sessions.rows
        : (drawerContent(view, widths.drawer, preview, notices, details)?.content ?? []);
    const at =
      window === SESSIONS_WINDOW
        ? (sessions.positions.get(requested.key) ?? -1)
        : rows.findIndex(
            (one) =>
              "described" in one &&
              drawerParts(one).some(
                (part) =>
                  part.key === requested.key ||
                  readDescription(part.description).children.some(
                    (child) => readDescription(child).key === requested.key,
                  ),
              ),
          );
    if (at >= 0) {
      // A form's control brings the error under it into the window as well, and
      // the label over a request's choices brings the first row of them.
      const last =
        requested.key === PERMISSION_ANCHOR
          ? Math.min(at + 2, rows.length - 1)
          : lastErrorRow(rows, at);
      // An authored field comes into view whole, from its name, where it fits.
      const own = authoredFieldRows(view, rows, at);
      const { from, to } =
        own !== undefined && own.to - own.from < capacity ? own : { from: at, to: last };
      return Math.min(Math.max(held, to - capacity + 1), from);
    }
  }
  if (window === DRAWER_WINDOW && capacity > 0) {
    const content = drawerContent(view, widths.drawer, preview, notices, details);
    if (content?.entering === true) {
      const at = content.content.findIndex((one) => one.field !== undefined);
      if (at >= 0) {
        return Math.min(Math.max(held, at - capacity + 1), at);
      }
    }
  }
  if (window !== ENTRIES_WINDOW || capacity < 1) {
    return held;
  }
  const claimed = focusClaim(view);
  if (claimed === undefined || !(claimed.startsWith("entry:") || claimed.startsWith("scope:"))) {
    return held;
  }
  const at = entryContent(view.model, undefined, undefined).findIndex(
    (item) => item.key === claimed,
  );
  if (at < 0) {
    return held;
  }
  // As little as it takes: a claimed row above the window brings it up to that
  // row, one below brings it down until that row is the last one shown, and a row
  // the window already holds moves nothing.
  return Math.min(Math.max(held, at - capacity + 1), at);
}

/**
 * Which chat this frame is reading, as the key its own position is held under.
 *
 * The reading itself rather than the route's selector: the current chat is the
 * absence of a selector, and an absence is not a key. A frame with no Sidekick
 * reads no chat and has no window to position either.
 */
function chatRead(view: ReplView): string {
  return view.live.sidekick?.reading ?? "";
}

/**
 * Where the visible Sessions or Transcript window stands before a Round reveal
 * places it: at the newest rows for a Transcript that follows them, and at the
 * held offset otherwise, clamped as the window clamps it.
 */
function standingSessionsOffset(view: ReplView, total: number, capacity: number): number {
  const furthest = Math.max(0, Math.floor(total) - Math.max(0, Math.floor(capacity)));
  if (conversationTabOf(view.state) === "transcript" && transcriptFollowingOf(view.state)) {
    return furthest;
  }
  return Math.min(Math.max(0, offsetOf(view, SESSIONS_WINDOW)), furthest);
}

/**
 * The window start that shows one Round's group, from where the window stands.
 *
 * A group is its divider and every displayed row after it up to the next
 * Round's divider, without the blank row that separates the two. A group with
 * no matching messages is its divider alone. One wholly in view keeps the
 * window where it stands. One that fits and is cut off at either edge moves
 * the window only as far as it takes to show it whole. One taller than the
 * window puts its divider on the first row. A Round with no group here leaves
 * the window where it stands.
 */
function roundGroupStart(
  sessions: ReplSessionSequence,
  entry: string | undefined,
  standing: number,
  capacity: number,
  total: number,
): number {
  const start = entry === undefined ? undefined : sessions.positions.get(`sessions:round:${entry}`);
  if (start === undefined || capacity < 1) {
    return standing;
  }
  let end = start + 1;
  while (end < sessions.rows.length && !sessions.rows[end].key.startsWith("sessions:round:")) {
    end += 1;
  }
  while (end > start + 1 && sessions.rows[end - 1].key.startsWith("sessions:gap:")) {
    end -= 1;
  }
  if (start >= standing && end <= standing + capacity) {
    return standing;
  }
  const first = end - start > capacity || start < standing ? start : end - capacity;
  return Math.min(Math.max(0, first), Math.max(0, total - capacity));
}

/** How far one window is scrolled, as this process is holding it. */
function offsetOf(view: ReplView, window: string): number {
  if (window === QUEUE_WINDOW) {
    return view.state.viewports.queue ?? staged(view)?.queueOffset ?? 0;
  }
  if (window === SESSIONS_WINDOW) {
    if (staged(view) !== undefined) {
      return conversationTabOf(view.state) === "sessions"
        ? (view.state.viewports.sessionsTab ?? 0)
        : transcriptOffsetOf(view.state);
    }
    return view.state.viewports.sessions;
  }
  if (window === SIDEKICK_WINDOW) {
    return view.state.viewports.sidekick[chatRead(view)] ?? 0;
  }
  if (window === READING_WINDOW || window === SOURCE_WINDOW) {
    const { state } = sidesShown(view)
      ? sideView(view, window === SOURCE_WINDOW ? "source" : "output")
      : view;
    return view.state.viewports.readings[entryReadingKeyOf(state, view.model)] ?? 0;
  }
  if (window === BINDINGS_WINDOW) {
    return view.state.viewports.readings[bindingsReadingKeyOf(view.state)] ?? 0;
  }
  if (window === ENTRIES_WINDOW) {
    return view.state.viewports.entries;
  }
  return (
    presentedInspection(view)?.offset ??
    drawerOffsetOf(view.state, view.state.route.drawers[view.state.route.drawers.length - 1])
  );
}

/**
 * How many rows one reading holds, counted by whatever builds those rows.
 *
 * The view's own live overlay, which is the one the descriptions were built
 * from: a frozen prefix shows nothing of the present, so counting against the
 * live head would clamp a historical reading against rows it does not have.
 */
function totalOf(
  view: ReplView,
  widths: ReplMeasuredWidths,
  reading: ReplPreparedReading | undefined,
  preview: readonly ReplFittedLine[] | undefined,
  queue: readonly ReplFittedLine[] | undefined,
  notices: ReplPreparedNotices | undefined,
  details: readonly ReplFittedLine[] | undefined,
  window: string,
  sequence: ReplChatSequence,
  sessions: ReplSessionSequence,
): number {
  if (window === QUEUE_WINDOW) {
    return queue?.length ?? 0;
  }
  if (window === SESSIONS_WINDOW) {
    return sessions.rows.length;
  }
  if (window === SIDEKICK_WINDOW) {
    // Counted by the builder that produces those rows, so what a scroll clamps
    // against cannot disagree with the list it is clamping — fitted rows
    // included, because a message that occupies three rows is three rows to
    // scroll past.
    return sequence.rows.length;
  }
  if (window === ENTRIES_WINDOW) {
    return entriesRowCount(view.model);
  }
  // The rows the frame actually fitted, not a count of logical lines: a line
  // that wrapped is several rows, and a window admitting the smaller number
  // would stop short of text it is showing the top of.
  if (window === READING_WINDOW) {
    return reading?.rows.length ?? 0;
  }
  // The same prepared rows the drawing pass consumes, so what this window
  // admits and what it draws cannot disagree about how tall a notice is.
  return drawerContent(view, widths?.drawer ?? 0, preview, notices, details)?.content.length ?? 0;
}

/**
 * The four cells a marked row's origin takes.
 *
 * A marked row is composed behind four blanks and the marker is drawn over
 * them, so the text is measured and wrapped at exactly the width it is drawn
 * at, and its continuation rows are set in to the same column as its first.
 */
export const MARKER_ROOM = "    ";

/** What starts a command's row, narrower than a message's mark so the command keeps the cells. */
const COMMAND_MARK = "↳ ";

/** The blank cells in front of a control's label, which are part of the control. */
export const CONTROL_ROOM = "  ";

/** Who one marked row came from: the marker it shows and the colour it takes. */
interface ReplOriginMark {
  readonly text: string;
  readonly role: ReplPresentationRole;
}

const PERSON_MARK = messageOrigin();
const SIDEKICK_MARK: ReplOriginMark = Object.freeze({ text: "[S] ", role: "origin-sidekick" });
const AGENT_MARK: ReplOriginMark = Object.freeze({ text: "[A] ", role: "origin-agent" });
const FEEDBACK_MARK: ReplOriginMark = { text: "[X] ", role: "metadata" };
const WORK_MARK: ReplOriginMark = Object.freeze({ text: "[R] ", role: "origin-repl" });

/** A label whose first four cells are its origin mark, as the runs that draw it. */
function markedRuns(
  mark: ReplOriginMark,
  label: string,
  role: ReplPresentationRole,
): readonly ReplTokenRun[] {
  const glyphs = mark.text;
  return tokenRuns([
    { text: glyphs, token: mark.role },
    { text: label.slice(glyphs.length), token: role },
  ]);
}

function chatActivity(view: ReplView, workspace: ReplWorkspace) {
  const reading = view.live.sidekick;
  if (view.state.route.at !== undefined || reading === undefined) {
    return [];
  }
  const messages = new Set(
    reading.chat.filter((item) => item.conversation === reading.reading).map((item) => item.key),
  );
  const entries = new Set(
    workspace.work.filter((work) => messages.has(work.message)).map((work) => work.entry),
  );
  return view.live.agent.slots.flatMap((slot) =>
    slot.activity !== undefined && entries.has(slot.entry)
      ? [{ slot, activity: slot.activity }]
      : [],
  );
}

function chatComponentActivity(view: ReplView, workspace: ReplWorkspace): ReplActivity | undefined {
  const activity = view.live.componentActivity;
  const reading = view.live.sidekick;
  if (activity === undefined || reading === undefined || view.state.route.at !== undefined) {
    return undefined;
  }
  return workspace.work.some(
    (work) =>
      work.entry === activity.entry &&
      reading.chat.some(
        (item) => item.key === work.message && item.conversation === reading.reading,
      ),
  )
    ? activity
    : undefined;
}

function chatResponseActivity(view: ReplView, workspace: ReplWorkspace) {
  const reading = view.live.sidekick;
  const detail = reading?.responseActivity;
  if (view.state.route.at !== undefined || detail === undefined) {
    return undefined;
  }
  const activeEntry = view.model.entries.at(-1);
  if (
    view.live.running &&
    activeEntry !== undefined &&
    activeEntry.terminal === undefined &&
    workspace.work.some((work) => work.entry === activeEntry.key && work.message === detail.reply)
  ) {
    return undefined;
  }
  return reading?.chat.some(
    (item) => item.key === detail.reply && item.conversation === reading.reading,
  )
    ? detail
    : undefined;
}

function elapsedSeconds(start: number, at: number): number {
  return Math.max(0, Math.floor(at - start));
}

/**
 * Which bands the measured Output window draws, where the frame measured the
 * live Round's Output; none where it measured no live Output at all.
 */
function bandsShown(admission: ReplAdmission): ((step: string) => boolean) | undefined {
  const window = admission.windows.get(READING_WINDOW);
  if (window === undefined) {
    return () => false;
  }
  const rows = window.round?.rows;
  if (rows === undefined) {
    return undefined;
  }
  const shown = new Set(rows.slice(window.from, window.from + window.count).map((row) => row.key));
  return (step) => shown.has(`band:${step}`);
}

/** When the seconds this frame shows for work in progress next change, if it shows any. */
export function nextActivitySecond(view: ReplView, admission: ReplAdmission): number | undefined {
  const at = view.frameAt;
  const running = view.sessionError?.running?.started;
  if (view.refusal !== undefined && running !== undefined && at !== undefined) {
    return running + elapsedSeconds(running, at) + 1;
  }
  const workspace = staged(view);
  if (workspace === undefined || at === undefined) {
    return undefined;
  }
  const started: number[] = [];
  const round = roundStatusShown(view) ? roundStatus(view) : undefined;
  if (round?.roundStarted !== undefined) {
    started.push(round.roundStarted);
  }
  if (round?.started !== undefined) {
    // Nothing is drawn for this part until it has lasted long enough to show.
    started.push(
      round.started + (elapsedSeconds(round.started, at) < PART_SECONDS ? PART_SECONDS - 1 : 0),
    );
  }
  // A band's time, running or waiting, changes only where its row is drawn.
  const shownBands = bandsShown(admission);
  for (const band of liveBands(view)) {
    if (band.started !== undefined && shownBands?.(band.step) !== false) {
      started.push(band.started);
    }
  }
  const passage = documentVisible(view) ? view.live.document?.passage : undefined;
  if (passage?.kind === "running" && passage.started !== undefined) {
    started.push(passage.started);
  }
  const window = admission.windows.get(SIDEKICK_WINDOW);
  if (window !== undefined && window.count > 0) {
    const component =
      chatComponentActivity(view, workspace) ?? chatResponseActivity(view, workspace)?.activity;
    if (component !== undefined) {
      started.push(component.started);
    }
    const reading = view.live.sidekick;
    const pending = reading?.current ? reading.pending : undefined;
    if (pending !== undefined && reading?.question === undefined && !window.more) {
      started.push(pending.started);
    }
    const running = chatRoundStarted(view, workspace);
    if (running !== undefined) {
      started.push(running);
    }
    for (const { activity } of chatActivity(view, workspace)) {
      if (activity.finished === undefined) {
        started.push(activity.started);
      }
    }
  }
  return started.length === 0
    ? undefined
    : Math.min(...started.map((one) => one + elapsedSeconds(one, at) + 1));
}

/** What the staged chat adds to a reading: the work its messages submitted. */
interface ReplChatStaging {
  readonly loopStopped?: string;
  readonly loopFailed?: string;
  readonly pendingStatus?: SidekickStatus;
  /** Whether the pane has few rows, so a request's command and buttons stand together. */
  readonly compact: boolean;
  /** How long each Round here has taken, by its key, where this process saw it start. */
  readonly roundTotals: ReadonlyMap<string, string>;
  /** The Round that waits for a person, and what it waits for. */
  readonly waiting?: { readonly entry: string; readonly kind: ReplRoundWait["kind"] };
  readonly componentActivity?: ReplChatComponentActivity;
  readonly activity: readonly {
    key: string;
    entry: string;
    identity: string;
    label: string;
    time: string;
  }[];
  readonly model: ReplModel;
  readonly live: ReplLive;
  readonly work: readonly ReplAssociatedWork[];
  readonly receipt?: string;
  /** The open receipt's tab, which tells the row that opens Source from the one that opens Output. */
  readonly receiptTab?: ReplRoundTab;
  /** The linked Round the open receipt is on. */
  readonly linkedEntry?: string;
  readonly feedback: readonly ReplRecordedFeedback[];
  readonly started: readonly ReplReceiptReading[];
  readonly inspection?: ReplInspection;
  readonly showUsage: boolean;
  /** The failed turn whose Retry stands with recovery's buttons rather than under its reason. */
  readonly recoveryRetry?: string;
}

interface ReplChatComponentActivity {
  readonly entry: string;
  readonly reply?: string;
  readonly label: string;
  readonly time: string;
}

/**
 * When the Round this conversation started and this process still runs began.
 *
 * A Round whose outcome is recorded still counts here until its work has come
 * down, as it does in the running row.
 */
function chatRoundStarted(view: ReplView, workspace: ReplWorkspace): number | undefined {
  const last = view.model.entries.at(-1);
  return view.live.running &&
    view.state.route.at === undefined &&
    last !== undefined &&
    last.terminal?.status !== "cancelled" &&
    workspace.work.some((one) => one.entry === last.key)
    ? view.live.roundStarted
    : undefined;
}

/** The whole time of every Round this conversation started, where this process knows it. */
function chatRoundTotals(view: ReplView, workspace: ReplWorkspace): ReadonlyMap<string, string> {
  const totals = new Map<string, string>();
  const seconds = view.live.roundSeconds;
  if (seconds !== undefined && seconds.size > 0) {
    const started = new Set(workspace.work.map((one) => one.entry));
    for (const { key, terminal } of view.model.entries) {
      const took = seconds.get(key);
      if (
        took !== undefined &&
        started.has(key) &&
        (terminal?.status === "ok" || terminal?.status === "err")
      ) {
        totals.set(key, elapsedTime(took, "finished"));
      }
    }
  }
  const running = chatRoundStarted(view, workspace);
  const last = view.model.entries.at(-1);
  if (running !== undefined && last !== undefined && view.frameAt !== undefined) {
    totals.set(last.key, elapsedTime(elapsedSeconds(running, view.frameAt), "running"));
  }
  return totals;
}

/** What the Sidekick's own turn is doing, and how long the whole turn has taken. */
interface SidekickStatus {
  readonly text: string;
  readonly short?: string;
  readonly total?: string;
}

const AUTOMATIC = "Automatic feedback · ";

function pendingSidekickStatus(
  view: ReplView,
  workspace: ReplWorkspace,
): SidekickStatus | undefined {
  const reading = view.live.sidekick;
  // A question says that itself, at the end of the chat.
  if (!reading?.current || !reading.busy || reading.question !== undefined) {
    return undefined;
  }
  const pending = reading.pending;
  // The reply is on the screen, so a last row here would only move it.
  if (pending?.answered === true) {
    return undefined;
  }
  const response = pending?.response;
  const waiting =
    response === undefined
      ? undefined
      : workspace.work.find(
          (one) => !one.settled && one.message === `chat:${reading.conversation}:${response}`,
        );
  const entry =
    waiting === undefined
      ? undefined
      : view.model.entries.find((one) => one.key === waiting.entry && one.terminal === undefined);
  const phase =
    entry !== undefined
      ? `waiting for Round ${entry.order}`
      : pending?.asked === "automatic"
        ? pending.phase === "pending"
          ? `${AUTOMATIC}asking`
          : pending.phase === "generating"
            ? `${AUTOMATIC}generating`
            : `${AUTOMATIC}evaluating reply`
        : pending?.evaluating === true
          ? "evaluating reply"
          : "working";
  const started = pending?.started;
  const elapsed = started === undefined ? 0 : elapsedSeconds(started, view.frameAt ?? started);
  const lead = `${SIDEKICK_SPINNER[elapsed % SIDEKICK_SPINNER.length]} Sidekick · `;
  return {
    text: lead + phase,
    ...(phase.startsWith(AUTOMATIC) ? { short: lead + phase.slice(AUTOMATIC.length) } : {}),
    ...(started === undefined ? {} : { total: elapsedTime(elapsed, "running") }),
  };
}

function chatStagingOf(view: ReplView): ReplChatStaging | undefined {
  const workspace = staged(view);
  if (workspace === undefined) {
    return undefined;
  }
  const round = chatComponentActivity(view, workspace);
  const response = round === undefined ? chatResponseActivity(view, workspace) : undefined;
  const detail = round ?? response?.activity;
  const newest = view.model.entries.at(-1);
  const wait = newest === undefined ? undefined : roundWait(newest, view);
  return {
    recoveryRetry: recoveryRetryOf(view.state, view.live)?.key,
    roundTotals: chatRoundTotals(view, workspace),
    waiting:
      newest === undefined || wait === undefined
        ? undefined
        : { entry: newest.key, kind: wait.kind },
    componentActivity:
      detail === undefined
        ? undefined
        : {
            entry: detail.entry,
            reply: response?.reply,
            label: inertCommandText(detail.labels.join(" › ")).replaceAll("\n", " "),
            time: elapsedTime(
              elapsedSeconds(detail.started, view.frameAt ?? detail.started),
              "running",
            ),
          },
    ...(view.live.sidekick?.current === true && view.live.sidekick.loopStopped !== undefined
      ? { loopStopped: view.live.sidekick.loopStopped }
      : {}),
    ...(view.live.sidekick?.current === true && view.live.sidekick.loopFailed !== undefined
      ? { loopFailed: view.live.sidekick.loopFailed }
      : {}),
    pendingStatus: pendingSidekickStatus(view, workspace),
    compact: profileFor(view.size) === "narrow",
    activity: chatActivity(view, workspace).map(({ slot, activity }) => ({
      key: slot.key,
      entry: slot.entry,
      identity: [
        headline(inertCommandText(activity.agent ?? "Agent")) || "Agent",
        headline(inertCommandText(activity.sessionName ?? "")),
      ]
        .filter(Boolean)
        .join(" · "),
      label: activity.label,
      time:
        activity.finished === undefined
          ? elapsedTime((view.frameAt ?? activity.started) - activity.started, "running")
          : elapsedTime(activity.finished - activity.started, "finished"),
    })),
    model: view.model,
    live: view.live,
    work: workspace.work,
    feedback: workspace.feedback ?? [],
    started: workspace.started ?? [],
    inspection: presentedInspection(view),
    receipt: view.state.route.receipt,
    receiptTab: view.state.route.tab,
    linkedEntry: view.state.linkedEntry,
    // A live chat's usage is in the Transcript. A saved chat being read is where
    // its token sources and limitations are inspected.
    showUsage: view.state.showUsage === true && view.live.sidekick?.inspectUsage === true,
  };
}

/**
 * What one entry is doing, in one word and the role that colours it.
 *
 * Read from the entry's own retained outcome, and from this process only for the
 * final entry it is running. An entry with no outcome and nothing running it is
 * unfinished, never assumed to be either.
 */
function workState(
  entry: ReplEntry,
  model: ReplModel,
  live: ReplLive,
): { readonly word: string; readonly style: ReplRowStyle } {
  const terminal = entry.terminal;
  if (terminal !== undefined) {
    if (terminal.status === "ok") {
      return { word: "✓ COMPLETED", style: styleOf("successful-outcome") };
    }
    // An interruption reads as its own outcome rather than as a failure: what
    // the entry completed stands and what it printed is partial, which is not
    // what a run going wrong says.
    return terminal.status === "err"
      ? { word: "× FAILED", style: styleOf("failed-outcome") }
      : { word: "- INTERRUPTED", style: styleOf("interrupted-outcome") };
  }
  const last = model.entries[model.entries.length - 1];
  if (live.running && last?.key === entry.key) {
    return { word: "● ACTIVE", style: styleOf("lifecycle-active") };
  }
  return { word: "UNFINISHED", style: styleOf("metadata") };
}

function roundStateWord(state: ReturnType<typeof workState>): string {
  return state.style.role === "lifecycle-active" ? "● running" : state.word.toLowerCase();
}

/** The rows of work one Sidekick message submitted, after that message. */
function workComposed(
  staging: ReplChatStaging,
  key: string,
  delivery: { readonly entry: string; readonly packet?: ReplRecordedFeedback } | undefined,
  /** The submitting response's own receipt, or its saved response where none is delivered yet. */
  opener: { readonly packet?: ReplRecordedFeedback; readonly started?: ReplReceiptReading },
): { readonly rows: readonly ReplChatComposed[]; readonly admitted?: string } {
  const found: ReplChatComposed[] = [];
  let admitted: string | undefined;
  for (const one of staging.work) {
    if (`sidekick:${one.message}` !== key) {
      continue;
    }
    const entry = staging.model.entries.find((candidate) => candidate.key === one.entry);
    if (entry === undefined) {
      // An entry this prefix does not hold is not work this reading can show.
      continue;
    }
    admitted = entry.key;
    const state = workState(entry, staging.model, staging.live);
    const running = state.style.role === "lifecycle-active";
    const waiting = staging.waiting?.entry === entry.key ? staging.waiting.kind : undefined;
    const style = waiting === undefined ? state.style : styleOf("waiting");
    const word =
      waiting === undefined
        ? roundStateWord(state)
        : waiting === "answer"
          ? "? waiting for your answer"
          : "? waiting for permission";
    const delivered = delivery?.entry === entry.key;
    const label = `${CONTROL_ROOM}${MARKER_ROOM}Round ${entry.order} · ${word}${running ? "" : " ›"}`;
    const total = staging.roundTotals.get(entry.key);
    found.push(
      Object.freeze({
        kind: "text" as const,
        key: `sidekick:work:${entry.key}`,
        text: label,
        total,
        style,
        mark: WORK_MARK,
        action: { select: "scope", scopes: [entry.key], revealEntries: true },
      }),
    );
    for (const status of staging.activity) {
      if (status.entry === entry.key) {
        found.push({
          kind: "text",
          key: `sidekick:work:${entry.key}:activity:${status.key}`,
          text: `${CONTROL_ROOM}${MARKER_ROOM}${status.identity} · ${status.label}`,
          tail: ` · ${status.time}`,
          style: styleOf("metadata"),
        });
      }
    }
    const detail = staging.componentActivity;
    if (running && detail?.reply === undefined && detail?.entry === entry.key) {
      found.push(componentActivityRow(`sidekick:work:${entry.key}`, detail));
    }
    found.push(
      ...roundPermissions(
        staging.live,
        entry.key,
        one.settled === true ? undefined : one.message,
        staging.compact,
      ),
    );
    if (staging.showUsage && one.usageLine !== undefined) {
      found.push(
        Object.freeze({
          kind: "text" as const,
          key: `sidekick:work:${entry.key}:usage`,
          text: `${CONTROL_ROOM}${MARKER_ROOM}${one.usageLine}`,
          style: styleOf("metadata"),
        }),
      );
    }
    const output = chatBlockBody(withoutStrayLinkEnds(entry.terminal?.output ?? ""));
    if (output !== "") {
      // The first line in the colours the ordinary Output rules give it.
      const end = output.indexOf("\n");
      const first = styledOutputText(end < 0 ? output : output.slice(0, end));
      const lead = `${CONTROL_ROOM}${MARKER_ROOM}`;
      const more = end < 0 ? "" : "…";
      const text = `${lead}${first.text}${more}`;
      found.push({
        kind: "text",
        key: `sidekick:work:${entry.key}:output`,
        text,
        tail: "",
        lines: [
          {
            text,
            runs: tokenRuns([
              { text: lead, token: "output" },
              ...styledParts(first, 0, first.text.length, "output"),
              { text: more, token: "output" },
            ]),
          },
        ],
        style: styleOf("output"),
      });
    }
    found.push(...roundStartRows(staging, entry.key, delivered ? delivery : undefined, opener));
  }
  return { rows: found, admitted };
}

const STEP = `${CONTROL_ROOM}${MARKER_ROOM}↳ `;

/**
 * The rows a Round's own rows end with: what started it and the receipt that
 * delivered its result.
 *
 * Both open the submitting response's receipt, whose Source is what the
 * Sidekick wrote to start the Round and whose Output is what it received.
 */
function roundStartRows(
  staging: ReplChatStaging,
  entry: string,
  delivery: { readonly entry: string; readonly packet?: ReplRecordedFeedback } | undefined,
  opener: { readonly packet?: ReplRecordedFeedback; readonly started?: ReplReceiptReading },
): readonly ReplChatComposed[] {
  const packet = delivery?.packet ?? opener.packet;
  // Before its result is delivered, the saved response that started it.
  const starting = packet ?? opener.started;
  // Whether the response started several Rounds, delivered or not.
  const several = starting !== undefined && starting.entries.length > 1;
  const on = several ? { entry } : {};
  const open = packet !== undefined && staging.receipt === packet.key;
  const linked = staging.linkedEntry ?? starting?.entries[0]?.key;
  // Opened before its result was delivered, the receipt is named by its
  // response alone, and stays open under that name once the result arrives.
  const started =
    starting !== undefined &&
    (staging.receipt === starting.key ||
      (packet !== undefined && staging.receipt === `${packet.conversation}:${packet.response}`));
  const rows: ReplChatComposed[] = [
    {
      kind: "text",
      key: `sidekick:work:${entry}:started`,
      text: `${STEP}Started by Sidekick`,
      style: styleOf("feedback-receipt", {
        selected: started && staging.receiptTab === "source" && (!several || linked === entry),
      }),
      ...(starting === undefined
        ? {}
        : { action: inspectionAction("feedback", starting.key, { tab: "source", ...on }) }),
    },
  ];
  const result = delivery !== undefined || packet?.entries.some((one) => one.key === entry);
  if (result) {
    rows.push({
      kind: "text",
      key:
        delivery !== undefined
          ? `sidekick:round-delivery:${entry}`
          : several
            ? `sidekick:feedback:${packet!.key}:${entry}`
            : `sidekick:feedback:${packet!.key}`,
      text: `${STEP}Result sent to Sidekick${delivery === undefined ? "" : " with 1 waiting message"}`,
      style: styleOf("feedback-receipt", {
        selected: open && staging.receiptTab !== "source" && (!several || linked === entry),
      }),
      ...(packet === undefined ? {} : { action: inspectionAction("feedback", packet.key, on) }),
    });
  }
  return rows;
}

/**
 * Why the loop ended, after everything the chat already says.
 *
 * One that stopped before it sent the message waits for **Retry**. One that failed later
 * goes on with the next message, so it has nothing to retry.
 */
function loopEndedRows(reason: string, stopped: boolean): readonly ReplChatComposed[] {
  const key = "sidekick:loop";
  const open = {
    kind: "control",
    key: `${key}:open`,
    label: "Open loop",
    action: { select: "open-loop", buttonGroup: key },
    style: styleOf("button-title"),
    button: true,
  } as const;
  return [
    {
      kind: "text",
      key: `${key}:stopped`,
      text: insetChatText(stopped ? "× Loop stopped" : "× Loop step failed"),
      style: styleOf("failed-outcome"),
      mark: SIDEKICK_MARK,
    },
    {
      kind: "text",
      key: `${key}:reason`,
      text: insetChatText(inertCommandText(reason)),
      style: styleOf("output"),
    },
    chatSpace(`${key}:actions`),
    stopped
      ? {
          kind: "control",
          key: `${key}:retry`,
          label: "Retry",
          action: { select: "retry-loop", buttonGroup: key },
          style: styleOf("button-title"),
          button: true,
          companion: open,
        }
      : open,
  ];
}

/** The blank row that ends a Round's pending requests, where another row follows. */
const PERMISSIONS_END = ":permissions:end";

function chatSpace(key: string): ReplChatComposed {
  return { kind: "text", key, text: "", style: ORDINARY };
}

/**
 * What the submitting chat says about its Round's native permissions.
 *
 * A pending request names what the agent wants to do and opens the live request
 * for a direct answer. A settled one says what was chosen and who decided it.
 * Both are this process's own readings and nothing is retained.
 */
function roundPermissions(
  live: ReplLive,
  entry: string,
  /** The submitting reply, while its Submit is still waiting on this Round. */
  waiting: string | undefined,
  /** Whether the pane has no row to spare between a command and its buttons. */
  compact: boolean,
): readonly ReplChatComposed[] {
  if (live.agent.requests.length === 0 && live.agent.decisions.length === 0) {
    return [];
  }
  const rows: ReplChatComposed[] = [];
  const turns = new Set(
    live.agent.turns.filter((turn) => turn.entry === entry).map((turn) => turn.key),
  );
  for (const request of live.agent.requests) {
    if (!turns.has(request.turn)) {
      continue;
    }
    const wants = request.command ?? headline(permissionMessage(request));
    const key = `sidekick:work:${entry}:permission:${request.key}`;
    const indent = " ".repeat(CONTROL_ROOM.length + MARKER_ROOM.length + COMMAND_EDGE.length);
    rows.push(chatSpace(`${key}:above`), {
      kind: "text",
      key,
      text: wants
        .split("\n")
        .map((own) => indent + own)
        .join("\n"),
      edge: true,
      style: styleOf("output"),
    });
    const delegation = request.delegation;
    if (waiting !== undefined && delegation?.state === "failed") {
      rows.push({
        kind: "text",
        key: `${key}:delegate:status`,
        text: `${CONTROL_ROOM}${MARKER_ROOM}${delegation.reason}`,
        style: styleOf("failed-outcome"),
      });
    }
    if (!compact) {
      rows.push(chatSpace(`${key}:between`));
    }
    rows.push({
      kind: "control",
      key: `${key}:answer`,
      label: "Answer permission",
      button: true,
      shownWith: key,
      style: styleOf("button-title"),
      action: { select: "permission", request: request.key, buttonGroup: key },
      ...(waiting !== undefined && delegation?.state !== "asking"
        ? {
            companion: {
              kind: "control",
              key: `${key}:delegate`,
              label: DELEGATE_LABEL,
              style: styleOf("button-title"),
              button: true,
              action: {
                select: "permission-delegate",
                request: request.key,
                entry,
                message: waiting,
                buttonGroup: key,
              },
            },
          }
        : {}),
    });
    if (waiting !== undefined && delegation?.state === "asking") {
      rows.push({
        kind: "text",
        key: `${key}:delegate:status`,
        text: `${CONTROL_ROOM}${MARKER_ROOM}Sidekick is deciding…`,
        style: styleOf("waiting"),
      });
    }
  }
  if (rows.length > 0) {
    rows.push(chatSpace(`sidekick:work:${entry}${PERMISSIONS_END}`));
  }
  for (const decision of live.agent.decisions) {
    if (decision.entry !== entry) {
      continue;
    }
    rows.push({
      kind: "text",
      key: `sidekick:work:${entry}:decision:${decision.request}`,
      text: MARKER_ROOM + permissionReceipt(decision),
      style: styleOf("metadata"),
    });
  }
  return rows;
}

function permissionReceipt(decision: ReplPermissionDecision): string {
  const what = decision.title === undefined ? "" : ` for ${decision.title}`;
  const chose = decision.choice === undefined ? "Permission denied" : `${decision.choice} chosen`;
  return fitLine(
    [
      { text: `${CONTROL_ROOM}↳ ${chose}${what}`, elide: true },
      { text: ` · decided by ${decision.by === "sidekick" ? "Sidekick" : "you"}`, keep: true },
    ],
    undefined,
  );
}

/**
 * The reply whose results the Sidekick is working on now, where every command
 * it ran was exploring.
 *
 * An attempt still being written is passed over: it answers for the results it
 * was sent, and has none of its own yet.
 */
function exploringTurn(
  reading: ReplSidekickReading,
  pendingStatus: SidekickStatus | undefined,
): ReplSidekickChatRow | undefined {
  if (
    pendingStatus === undefined ||
    reading.pending?.asked !== "automatic" ||
    reading.conversation !== reading.reading
  ) {
    return undefined;
  }
  const last = reading.chat.findLast(
    (item) => item.conversation === reading.reading && item.kind !== "preview",
  );
  return last?.kind === "reply" &&
    last.failure === undefined &&
    explores(
      reading.turns.find(
        (turn) => turn.conversation === last.conversation && turn.turn === last.turn,
      )?.operations,
    )
    ? last
    : undefined;
}

function componentActivityRow(key: string, detail: ReplChatComponentActivity): ReplChatComposed {
  return {
    kind: "text",
    key: `${key}:component-activity`,
    text: `${CONTROL_ROOM}${MARKER_ROOM}${detail.label}`,
    tail: ` · ${detail.time}`,
    style: styleOf("metadata"),
  };
}

function chatBlockBody(text: string): string {
  const body = trimLeadingBlankLines(text);
  const end = body.trimEnd().length;
  if (end === 0) {
    return "";
  }
  const newline = body.indexOf("\n", end);
  return newline < 0 ? body : body.slice(0, newline);
}

/** Every line of a text at the column a marked row's text starts from. */
function insetChatText(text: string): string {
  return text
    .split("\n")
    .map((own) => `${CONTROL_ROOM}${MARKER_ROOM}${own}`)
    .join("\n");
}

/** What a retained answer holds in place of a password. */
const HIDDEN_ANSWER = "[redacted]";

/** One answer on one line, each value after the name of its field. */
function answerSummary(answer: unknown): string {
  return Object.entries(typeof answer === "object" && answer !== null ? answer : {})
    .map(([name, value]) => {
      if (value === HIDDEN_ANSWER) {
        return `${name}: provided, hidden`;
      }
      if (typeof value === "boolean") {
        return `${name}: ${value ? "yes" : "no"}`;
      }
      return `${name} ${typeof value === "string" ? value : JSON.stringify(value)}`;
    })
    .map((one) => inertCommandText(one).replaceAll("\n", " "))
    .join(" · ");
}

/**
 * The staged chat: each message marked with who it came from, and the work a
 * message submitted shown after it as work rather than as something said.
 *
 * Only explicit evaluated Output is the Sidekick's own row. An entry's state is
 * read from the model, never from a reply's wording.
 */
function workspaceChatComposed(
  reading: ReplSidekickReading,
  staging: ReplChatStaging,
  formatted: ChatMarkdown | undefined,
): readonly ReplChatComposed[] {
  const items: ReplChatComposed[] = [];
  const text = (
    key: string,
    said: string,
    style: ReplRowStyle,
    mark: ReplOriginMark,
    action?: { readonly [name: string]: Json },
  ): ReplChatComposed =>
    Object.freeze({
      kind: "text" as const,
      key,
      text: insetChatText(said),
      style,
      mark,
      action,
    });
  const feedback = new Map<string, ReplRecordedFeedback[]>();
  const deliveries = new Map<string, { entry: string; packet?: ReplRecordedFeedback }>();
  const messageRounds = new Map<string, number>();
  const live = reading.liveRoundDelivery;
  function addDelivery(
    source: string,
    delivery: SidekickRoundDelivery,
    packet?: ReplRecordedFeedback,
  ): boolean {
    const work = staging.work.find(
      (one) => one.settled && one.message === source && one.entry === delivery.entry,
    );
    const entry = staging.model.entries.find((one) => one.key === work?.entry);
    if (entry?.terminal === undefined) {
      return false;
    }
    deliveries.set(source, { entry: entry.key, packet });
    messageRounds.set(`chat:${reading.reading}:message:${delivery.message}`, entry.order);
    return true;
  }
  if (live !== undefined && live.conversation === reading.reading) {
    addDelivery(`chat:${live.conversation}:${live.response}`, live);
  }
  for (const packet of staging.feedback) {
    if (packet.conversation !== reading.reading) {
      continue;
    }
    const key = `chat:${packet.conversation}:${packet.response}`;
    if (packet.roundDelivery !== undefined && addDelivery(key, packet.roundDelivery, packet)) {
      continue;
    }
    const listed = feedback.get(key);
    if (listed === undefined) {
      feedback.set(key, [packet]);
    } else {
      listed.push(packet);
    }
  }
  const savedTurns = new Map(
    reading.turns.map((turn) => [`${turn.conversation}:${turn.turn}`, turn]),
  );
  const pending = new Map<string, ReplReceiptReading>();
  for (const one of staging.started) {
    if (one.pending === true) {
      pending.set(`chat:${one.key}`, one);
    }
  }
  const shownChat = reading.chat.filter((item) => item.conversation === reading.reading);
  if (shownChat.length === 0) {
    items.push(text("sidekick:empty", "No messages yet.", styleOf("metadata"), SIDEKICK_MARK));
  }
  const uncertain = new Set(
    reading.uncertainFeedback?.map((response) => `chat:${reading.reading}:${response}`),
  );
  const exploring = exploringTurn(reading, staging.pendingStatus);
  const answersOf = (key: string): readonly ReplChatComposed[] =>
    (reading.answered ?? [])
      .filter((one) => `chat:${one.conversation}:${one.response}` === key)
      .flatMap((one) => {
        const said = answerSummary(one.answer);
        return [
          text(
            `sidekick:answered:${one.key}`,
            "✓ You answered Sidekick",
            styleOf("successful-strong"),
            SIDEKICK_MARK,
          ),
          {
            kind: "text" as const,
            key: `sidekick:answered:${one.key}:message`,
            text: insetChatText(chatBlockBody(inertCommandText(one.message))),
            style: styleOf("output"),
          },
          ...(said === ""
            ? []
            : [
                {
                  kind: "text" as const,
                  key: `sidekick:answered:${one.key}:summary`,
                  text: insetChatText(said),
                  style: styleOf("metadata"),
                },
              ]),
        ];
      });
  // Where the open group's heading is. Only a row a person reads between two
  // results closes a group, so a turn that said nothing leaves it open.
  let group: number | undefined;
  const explored = (item: ReplSidekickChatRow, packets: readonly ReplRecordedFeedback[]): void => {
    if (group === undefined && (packets.length > 0 || item === exploring)) {
      group = items.length;
      items.push(
        text(`sidekick:explored:${item.key}`, "Explored", styleOf("metadata"), SIDEKICK_MARK),
      );
    }
    for (const packet of packets) {
      const said = packet.exploration;
      const lead = `${CONTROL_ROOM}${MARKER_ROOM}↳ `;
      items.push({
        kind: "text",
        key: `sidekick:feedback:${packet.key}`,
        text: `${lead}${said?.text ?? packet.label}`,
        ...(said?.short === undefined ? {} : { short: `${lead}${said.short}` }),
        action: inspectionAction("feedback", packet.key),
        style: styleOf("feedback-receipt", { selected: staging.receipt === packet.key }),
      });
    }
  };
  // The Round whose rows end the chat so far, and where they end. Work that
  // answers it is listed there only while nothing else has been drawn since.
  let under: { entry: string; end: number; first?: number } | undefined;
  // The first exploration row under that Round, while the Sidekick is still exploring.
  let exploringStep: number | undefined;
  /** The one Round the records say this turn's own work answers. */
  const answering = (item: ReplSidekickChatRow): string | undefined => {
    const rounds = new Set(
      staging.feedback
        .filter((one) => one.conversation === item.conversation && one.turn === item.turn)
        .map((one) => one.answers?.key),
    );
    const [round] = rounds;
    return rounds.size === 1 ? round : undefined;
  };
  const stepsUnder = (
    item: ReplSidekickChatRow,
    packets: readonly ReplRecordedFeedback[],
    round: NonNullable<typeof under>,
  ): void => {
    for (const packet of packets) {
      const reason = packet.startFailure;
      if (reason !== undefined) {
        items.push(...failedStartRows(packet, reason, staging.receipt === packet.key));
        continue;
      }
      const said = packet.exploration;
      const label = round.first === undefined ? "Explored · " : "";
      round.first ??= items.length;
      items.push({
        kind: "text",
        key: `sidekick:feedback:${packet.key}`,
        text: `${STEP}${label}${said?.text ?? packet.label}`,
        ...(said?.short === undefined ? {} : { short: `${STEP}${label}${said.short}` }),
        action: inspectionAction("feedback", packet.key),
        style: styleOf("feedback-receipt", { selected: staging.receipt === packet.key }),
      });
    }
    if (item === exploring && round.first === undefined) {
      round.first = items.length;
      items.push({
        kind: "text",
        key: `sidekick:explored:${item.key}`,
        text: `${STEP}Explored`,
        style: styleOf("metadata"),
      });
    }
    if (item === exploring) {
      exploringStep = round.first;
    }
  };
  for (const item of shownChat) {
    for (let index = 0; index < (item.contextCompactions ?? 0); index++) {
      items.push({
        kind: "text",
        key: `sidekick:${item.key}:compacted:${index}`,
        text: "Context compacted",
        style: styleOf("metadata"),
      });
    }
    const key = `sidekick:${item.key}`;
    const packets = feedback.get(item.key) ?? [];
    const composed = workComposed(staging, key, deliveries.get(item.key), {
      packet: feedback.get(item.key)?.[0],
      started: pending.get(item.key),
    });
    const work = composed.rows;
    const answered = item.kind === "reply" && item.failure === undefined && work.length === 0;
    const operations = savedTurns.get(`${item.conversation}:${item.turn}`)?.operations;
    const reads =
      answered &&
      explores(operations) &&
      packets.every((packet) => packet.exploration !== undefined);
    const silent =
      answered && !item.hasOutput && packets.length === 0 && (operations ?? []).length === 0;
    const attempt = item.kind === "preview" && !item.hasOutput && work.length === 0;
    // Listed under the Round whose result it answers: a silent step that only
    // read, or one whose draft or Submit failed, where the records name that
    // Round and nothing has been drawn since its rows.
    const round = under !== undefined && items.length === under.end ? under : undefined;
    const owned =
      round !== undefined &&
      answered &&
      !item.hasOutput &&
      (reads || (packets.length > 0 && packets.every((one) => one.startFailure !== undefined))) &&
      (packets.length > 0
        ? packets.every((one) => one.round?.key === round.entry)
        : item === exploring && answering(item) === round.entry);
    // A silent turn that only drafted and submitted is read through the
    // Started by Sidekick row of the Round it admitted.
    const starts =
      item.kind === "reply" &&
      item.automatic === true &&
      item.failure === undefined &&
      !item.hasOutput &&
      work.length > 0 &&
      operations !== undefined &&
      operations.length > 0 &&
      operations.every(
        (one) =>
          (one.component === "REPL.EntryInput" && one.status === "ok") ||
          (one.component === "REPL.Submit" && one.status !== "failed"),
      ) &&
      packets.every((one) => one.entries.length > 0) &&
      !(staging.showUsage && item.usageLine !== undefined) &&
      staging.componentActivity?.reply !== item.key;
    if (owned) {
      group = undefined;
      stepsUnder(item, packets, round);
    } else {
      if (!attempt && !silent && (!reads || item.hasOutput)) {
        group = undefined;
      }
      if (reads && !item.hasOutput) {
        explored(item, packets);
      }
    }
    if (item.kind === "person") {
      const round = messageRounds.get(item.key);
      const origin = messageOrigin(item.origin);
      const mark = origin;
      items.push(
        chatBody(
          formatted,
          key,
          "",
          chatBlockBody(item.text),
          styleOf(mark === PERSON_MARK ? "output" : "source", {
            selected: staging.inspection?.kind === "person" && staging.inspection.key === item.key,
          }),
          `${CONTROL_ROOM}${MARKER_ROOM}`,
          {
            mark,
            action: inspectionAction("person", item.key),
            suffix: round === undefined ? undefined : ` · sent with Round ${round} result`,
          },
        ),
      );
    } else if (item.kind === "preview" && item.hasOutput) {
      // Said as the attempt it is. Nothing has been evaluated, no control has
      // run and no turn is acknowledged, so this is not a reply yet — and a
      // row that differed from one only by its colour would tell a reader
      // nothing they could read. `(unfinished)` below is the other ending.
      items.push(
        chatBody(
          formatted,
          key,
          item.incomplete === true
            ? `${reading.agent} (unfinished): `
            : `${reading.agent} (preview): `,
          chatBlockBody(item.text),
          item.incomplete === true ? styleOf("failed-outcome") : styleOf("waiting"),
          `${CONTROL_ROOM}${MARKER_ROOM}`,
          {
            mark: SIDEKICK_MARK,
            streamKey: item.incomplete === true ? undefined : item.key,
            terminalStyles: true,
          },
        ),
      );
    } else if (item.kind === "saved") {
      items.push(
        text(
          key,
          item.automatic === true ? `Automatic feedback · ${item.text}` : item.text,
          styleOf("metadata"),
          SIDEKICK_MARK,
        ),
      );
    } else if (item.kind === "incomplete" || item.failure !== undefined) {
      items.push(...failureRows(item, key, reading, shownChat, staging, formatted));
    } else if (item.hasOutput) {
      const saved = savedTurns.get(`${item.conversation}:${item.turn}`);
      items.push(
        chatBody(
          formatted,
          key,
          "",
          chatBlockBody(item.text),
          styleOf("output", {
            selected:
              staging.inspection?.kind === "exchange" && staging.inspection.key === saved?.key,
          }),
          `${CONTROL_ROOM}${MARKER_ROOM}`,
          {
            mark: SIDEKICK_MARK,
            showDestinations: true,
            terminalStyles: true,
            action:
              item.request !== undefined && saved !== undefined
                ? inspectionAction("exchange", saved.key)
                : undefined,
          },
        ),
      );
    } else if (
      item.kind === "reply" &&
      item.automatic === true &&
      !item.hasOutput &&
      group === undefined &&
      !owned &&
      !starts &&
      // A failed start is its own row, wherever it is listed.
      !(packets.length > 0 && packets.every((one) => one.startFailure !== undefined))
    ) {
      items.push(text(key, "Automatic feedback", styleOf("metadata"), SIDEKICK_MARK));
    }
    if (staging.showUsage && item.usageLine !== undefined) {
      items.push({
        kind: "text",
        key: `${key}:usage`,
        text: `${CONTROL_ROOM}${MARKER_ROOM}${item.usageLine}`,
        style: styleOf("metadata"),
      });
    }
    if (staging.showUsage && reading.inspectUsage) {
      for (const [index, detail] of (item.usageDetails ?? []).entries()) {
        items.push({
          kind: "text",
          key: `${key}:usage:${index}`,
          text: `${CONTROL_ROOM}${MARKER_ROOM}${detail}`,
          style: styleOf("metadata"),
        });
      }
    }
    const activity = staging.componentActivity;
    if (activity?.reply === item.key) {
      items.push(componentActivityRow(key, activity));
    }
    if (owned) {
      round.end = items.length;
    }
    items.push(...work);
    if (composed.admitted !== undefined) {
      under = { entry: composed.admitted, end: items.length };
    }
    const told = answersOf(item.key);
    if (told.length > 0) {
      group = undefined;
      items.push(...told);
    }
    if (reads && item.hasOutput) {
      explored(item, packets);
    }
    // A Round's own result is listed under each Round it covers.
    for (const packet of reads || owned ? [] : packets) {
      if (packet.entries.length > 0) {
        continue;
      }
      if (packet.startFailure !== undefined) {
        items.push(...failedStartRows(packet, packet.startFailure, staging.receipt === packet.key));
        continue;
      }
      items.push({
        kind: "text",
        key: `sidekick:feedback:${packet.key}`,
        text: `${CONTROL_ROOM}${MARKER_ROOM}↳ [X] ${packet.label}`,
        action: inspectionAction("feedback", packet.key),
        style: styleOf("feedback-receipt", {
          selected: staging.receipt === packet.key,
        }),
      });
    }

    if (item.kind === "reply" && uncertain.has(item.key)) {
      items.push({
        kind: "text",
        key: `${key}:uncertain-feedback`,
        text: `${CONTROL_ROOM}${MARKER_ROOM}Feedback receipt unknown.`,
        style: styleOf("waiting"),
      });
    }
  }
  // The response that asked can have no row of its own until it ends.
  const speaking = `chat:${reading.conversation}:${reading.pending?.response}`;
  if (
    reading.conversation === reading.reading &&
    !shownChat.some((item) => item.key === speaking)
  ) {
    items.push(...answersOf(speaking));
  }
  const heading = group === undefined || exploring === undefined ? undefined : items[group];
  if (group !== undefined && heading !== undefined) {
    items[group] = text(heading.key, "Exploring", styleOf("lifecycle-active"), SIDEKICK_MARK);
  }
  const step = exploringStep === undefined ? undefined : items[exploringStep];
  if (exploringStep !== undefined && step?.kind === "text") {
    items[exploringStep] = exploringRow(step);
  }
  if (reading.savedRecovery !== undefined) {
    const saved = reading.savedRecovery;
    items.push(
      text(
        `sidekick:recovery-reading:${saved.id}`,
        `Saved instruction:\n${saved.text}`,
        styleOf("source"),
        SIDEKICK_MARK,
      ),
    );
  }
  if (staging.loopStopped !== undefined) {
    items.push(...loopEndedRows(staging.loopStopped, true));
  } else if (staging.loopFailed !== undefined) {
    items.push(...loopEndedRows(staging.loopFailed, false));
  }
  if (staging.pendingStatus !== undefined) {
    const response = reading.pending?.response;
    const preview = shownChat.some(
      (item) =>
        response !== undefined &&
        item.key === `chat:${reading.conversation}:${response}` &&
        item.kind === "preview" &&
        item.hasOutput,
    );
    const grouped =
      preview ||
      heading !== undefined ||
      step !== undefined ||
      staging.work.some(
        (one) => one.message === `chat:${reading.conversation}:${response}` && !one.settled,
      );
    const { text: said, short, total } = staging.pendingStatus;
    const lead = `${CONTROL_ROOM}${MARKER_ROOM}`;
    items.push({
      kind: "text",
      key: "sidekick:status",
      text: lead + said,
      ...(short === undefined ? {} : { short: lead + short }),
      total,
      style: styleOf("waiting"),
      ...(grouped ? {} : { mark: SIDEKICK_MARK }),
    });
  }
  const spaced: ReplChatComposed[] = [];
  for (const one of items) {
    // A receipt opened from a row returns to that row.
    const row =
      one.kind === "text" &&
      one.action?.["select"] === "inspect-sidekick" &&
      one.action["target"] === "feedback"
        ? { ...one, action: { ...one.action, origin: one.key } }
        : one;
    if (row.kind === "text" && row.mark !== undefined && spaced.length > 0) {
      // A marked row brings its own blank row, so the requests above it need none.
      if (spaced.at(-1)?.key.endsWith(PERMISSIONS_END)) {
        spaced.pop();
      }
      spaced.push(chatSpace(`${row.key}:gap`));
    }
    spaced.push(row);
  }
  if (spaced.at(-1)?.key.endsWith(PERMISSIONS_END)) {
    spaced.pop();
  }
  return spaced;
}

/** The first exploration row under a Round, said while the Sidekick is still at it. */
function exploringRow(row: Extract<ReplChatComposed, { kind: "text" }>): ReplChatComposed {
  const exploring = (said: string): readonly ReplMarkdownLine[] => [
    {
      text: `${STEP}Exploring${said}`,
      runs: tokenRuns([
        { text: STEP, token: row.style.role },
        { text: "Exploring", token: "lifecycle-active" },
        { text: said, token: row.style.role },
      ]),
    },
  ];
  const said = row.text.slice(`${STEP}Explored`.length);
  const short = row.short?.slice(`${STEP}Explored`.length);
  return Object.freeze({
    ...row,
    text: `${STEP}Exploring${said}`,
    lines: exploring(said),
    ...(short === undefined
      ? {}
      : { short: `${STEP}Exploring${short}`, shortLines: exploring(short) }),
  });
}

/** A draft or Submit that failed before any Round existed, and the reason recorded for it. */
function failedStartRows(
  packet: ReplRecordedFeedback,
  reason: string,
  selected: boolean,
): readonly ReplChatComposed[] {
  return [
    {
      kind: "text",
      key: `sidekick:feedback:${packet.key}`,
      text: `${STEP}× Couldn’t start the next Round`,
      action: inspectionAction("feedback", packet.key),
      style: styleOf("failed-outcome", { selected }),
    },
    {
      kind: "text",
      key: `sidekick:feedback:${packet.key}:reason`,
      text: `${CONTROL_ROOM}${MARKER_ROOM}  ${reason.replaceAll("\n", " ")}`,
      style: styleOf("output"),
    },
  ];
}

/**
 * A failed Sidekick turn: what failed, its whole reason, what it had said, and
 * the Retry its own request still allows.
 *
 * A turn that answered a person's message is that message's failed reply. One
 * that carried results, with no message of its own, is a step under them.
 */
function failureRows(
  item: ReplSidekickChatRow,
  key: string,
  reading: ReplSidekickReading,
  shownChat: readonly ReplSidekickChatRow[],
  staging: ReplChatStaging,
  formatted: ChatMarkdown | undefined,
): readonly ReplChatComposed[] {
  const asked = shownChat.some(
    (one) =>
      one.kind === "person" && one.conversation === item.conversation && one.turn === item.turn,
  );
  const reason = inertCommandText(
    item.kind === "reply" && item.failure !== undefined && item.refused !== undefined
      ? replyFailureText(reading.agent, item.failure, item.refused)
      : (item.failure ?? "this turn did not complete"),
  );
  const rows: ReplChatComposed[] = asked
    ? [
        {
          kind: "text",
          key,
          text: insetChatText("× Reply failed"),
          style: styleOf("failed-outcome"),
          mark: SIDEKICK_MARK,
        },
        {
          kind: "text",
          key: `${key}:reason`,
          text: insetChatText(reason),
          style: styleOf("output"),
        },
      ]
    : [
        {
          kind: "text",
          key,
          text: `${STEP}× Sidekick reply failed`,
          style: styleOf("failed-outcome"),
        },
        {
          kind: "text",
          key: `${key}:reason`,
          text: reason
            .split("\n")
            .map((own) => `${CONTROL_ROOM}${MARKER_ROOM}  ${own}`)
            .join("\n"),
          style: styleOf("output"),
        },
      ];
  if (item.text !== "" && (item.kind === "incomplete" || item.hasOutput)) {
    rows.push(
      chatBody(
        formatted,
        `${key}:said`,
        "",
        chatBlockBody(item.text),
        styleOf(item.kind === "incomplete" ? "source" : "output"),
        `${CONTROL_ROOM}${MARKER_ROOM}`,
        { terminalStyles: true },
      ),
    );
  }
  // Beside recovery's own buttons instead, where it offers any.
  if (item.retry !== undefined && reading.current && staging.recoveryRetry !== item.key) {
    rows.push(chatSpace(`${key}:actions`), chatRetry(item.retry));
  }
  return rows;
}

function selectedReceipt(view: ReplView): ReplReceiptReading | undefined {
  const key = view.state.route.receipt;
  return key === undefined
    ? undefined
    : (view.workspace?.feedback?.find((packet) => packet.key === key) ??
        view.workspace?.started?.find((one) => one.key === key));
}

function workspaceEntry(view: ReplView): ReplEntry | undefined {
  return view.selection.entry === undefined
    ? view.model.entries.at(-1)
    : view.model.entries.find((one) => one.key === view.selection.entry?.key);
}

const USAGE_TOGGLE = "Show token usage";
const USAGE_CONTROL = "transcript:usage";

/** What ends the Sessions and Transcript pane: the total, then the usage toggle. */
function usageFooter(view: ReplView, width: number | undefined): readonly Described[] {
  const shown = view.state.showUsage === true;
  return [
    ...(shown
      ? usageSessionRows(
          "transcript:usage-total",
          usageSummary(
            [
              ...(view.live.sidekick?.turns ?? []).filter((turn) => !turn.running),
              ...view.model.turns,
            ],
            "Total",
          ),
          width,
        ).map((one) => line(one.key, one.label, one.style))
      : []),
    row(
      USAGE_CONTROL,
      `${shown ? "☑" : "☐"} ${USAGE_TOGGLE}`,
      { select: "toggle-usage" },
      styleOf("button-title", { selected: shown }),
      { button: true, claim: focusClaim(view) },
    ),
  ];
}

/** The button that folds the Sessions and Transcript column away. */
const FOLD_BUTTON = "conversation:fold";

/** Peer conversation tabs and breadcrumbs for the selected Round. */
function workspaceHeadings(
  view: ReplView,
  /** Which of the two headings this frame has a region for. */
  shown: {
    readonly transcript: boolean;
    /** Whether the top bar holds the button that reopens the folded column on its tab. */
    readonly folded: boolean;
    readonly sessionRows?: ReplSessionSequence;
    readonly work: boolean;
    readonly width?: number;
    readonly transcriptWidth?: number;
    readonly selector?: ReplFittedLabel;
  },
): readonly Described[] {
  const items: Described[] = [];
  if (shown.folded) {
    // One button, named for the tab the column was folded on, under that tab's
    // own key so the focus folding restores lands on it.
    const tab = conversationTabOf(view.state);
    items.push(
      row(
        `conversation:tab:${tab}`,
        tab === "sessions" ? "Sessions" : "Transcript",
        { select: "open-sessions", tab },
        styleOf("button-title"),
        { button: true, claim: focusClaim(view) },
      ),
    );
  }
  if (shown.transcript) {
    const activeTab = conversationTabOf(view.state);
    const claim = focusClaim(view);
    const turns = chronology(view.model, view.live);
    items.push(
      row(
        "conversation:tab:sessions",
        "Sessions",
        { select: "conversation-tab", tab: "sessions" },
        styleOf(activeTab === "sessions" ? "pane-heading" : "metadata", {
          selected: activeTab === "sessions",
        }),
        { ...VIEW_TAB, claim },
      ),
    );
    items.push(
      row(
        "conversation:tab:transcript",
        "Transcript",
        { select: "conversation-tab", tab: "transcript" },
        styleOf(activeTab === "transcript" ? "pane-heading" : "metadata", {
          selected: activeTab === "transcript",
        }),
        { ...VIEW_TAB, claim },
      ),
    );
    if (profileFor(view.size) !== "narrow") {
      items.push(
        row(FOLD_BUTTON, "‹", { select: "fold-sessions" }, styleOf("metadata"), {
          button: true,
          claim,
        }),
      );
    }
    if (activeTab === "transcript" && view.state.route.session !== undefined) {
      const display = sessionDisplayForFilter(turns, view.state.route.session, true);
      const prefix = `${display.agent} · `;
      const room =
        shown.transcriptWidth === undefined
          ? undefined
          : Math.max(8, shown.transcriptWidth - "Clear".length - LABEL_ROOM - TAB_GAP);
      const fitted =
        shown.selector?.text ??
        fitLine([{ text: prefix }, { text: display.name, elide: true }], room);
      const prefixText = fitted.slice(0, Math.min(prefix.length, fitted.length));
      const nameText = fitted.slice(prefixText.length);
      const runs = tokenRuns([
        { text: prefixText, token: "metadata" },
        ...(nameText.length > 0 ? [{ text: nameText, token: "output" as const }] : []),
      ]);
      items.push(line("transcript:filter:label", fitted, styleOf("output"), runs));
      items.push(
        row("transcript:filter:clear", "Clear", { select: "all-sessions" }, styleOf("action"), {
          inline: true,
          claim,
        }),
      );
    }
    if (transcriptHasUnseen(view, turns)) {
      items.push(
        row(
          "transcript:jump",
          "jump to latest",
          { select: "jump-transcript-latest" },
          styleOf("pane-heading", { selected: true }),
          { inline: true, claim },
        ),
      );
    }
  }
  if (!shown.work) {
    return items;
  }
  const receipt = selectedReceipt(view);
  if (receipt !== undefined) {
    items.push(receiptHeading(view, receipt, shown.width));
    if (
      receipt.fileOutput !== undefined &&
      (view.state.route.tab !== "source" || sidesShown(view))
    ) {
      items.push(
        row(
          "work:receipt:packet",
          view.state.packetOpen === receipt.key ? "File result" : "Recorded packet",
          { select: "receipt-packet" },
          styleOf("action"),
          { inline: true },
        ),
      );
    }
    const index = Math.max(
      0,
      receipt.entries.findIndex((entry) => entry.key === view.state.linkedEntry),
    );
    const linked = receipt.entries[index];
    if (linked !== undefined) {
      items.push(
        row(
          `work:receipt:${linked.key}`,
          `Round ${linked.round} ›`,
          { select: "scope", scopes: [linked.key], fromReceipt: true },
          styleOf("action"),
          { inline: true },
        ),
      );
    }
    if (receipt.entries.length > 1) {
      const next = receipt.entries[(index + 1) % receipt.entries.length]!;
      items.push(
        row(
          "work:receipt:next",
          `Next link (${index + 1}/${receipt.entries.length})`,
          { select: "next-receipt-link", entry: next.key },
          styleOf("action"),
          { inline: true },
        ),
      );
    }
    return items;
  }
  // The cells the ways back take: a label's blank cells and the gap after it count
  // with its characters.
  let returns = 0;
  if (
    view.state.receiptReturn !== undefined &&
    view.state.receiptReturn.entry === view.state.route.scopes[0]
  ) {
    returns += "‹ Back to receipt".length + 3;
    items.push(
      row("work:receipt:back", "‹ Back to receipt", { select: "receipt-back" }, styleOf("action"), {
        inline: true,
      }),
    );
  }
  if (view.state.conversationReturn !== undefined && view.state.inspection?.kind !== "event") {
    returns += "‹ Back".length + 3;
    items.push(
      row("work:back", "‹ Back", { select: "return-from-conversation" }, styleOf("action"), {
        inline: true,
        claim: focusClaim(view),
      }),
    );
  }
  const entry = workspaceEntry(view);
  if (entry === undefined) {
    items.push(
      row(
        "work:crumbs",
        "No Round yet",
        { select: "reveal", key: "work:crumbs" },
        styleOf("metadata"),
        { inline: true },
      ),
    );
    return items;
  }
  const state = workState(entry, view.model, view.live);
  const running =
    entry.key === view.state.humanRound &&
    view.live.output.length === 0 &&
    view.live.question === undefined &&
    state.style.role === "lifecycle-active" &&
    view.selection.ancestry.length <= 1;
  const sides = sidesShown(view);
  const panels = roundPanelsShown(view);
  const head = view.state.route.at === undefined && entry.key === view.model.entries.at(-1)?.key;
  const readingRound =
    (!sides || panels) &&
    (view.state.route.tab !== undefined ||
      view.state.route.step !== undefined ||
      (panels && !head)) &&
    view.state.route.at === undefined &&
    view.selection.ancestry.length <= 1;
  const following = view.state.pinnedDocument !== undefined || view.selection.ancestry.length <= 1;
  const trail = following ? view.roundDocument?.crumbs : undefined;
  const names = trail?.map((crumb) => crumb.name) ?? [
    running || (readingRound && entry.terminal?.status !== "ok")
      ? `Round ${entry.order} · ${running ? "running" : state.word.toLowerCase()}`
      : `Round ${entry.order}`,
    ...view.selection.ancestry.slice(1).map((one) => one.name),
  ];
  if (trail && running && view.roundDocument?.inspection === undefined) {
    names[0] = `Round ${entry.order} · running`;
  }
  const separator = " › ";
  // Source and Output share this row, so the title says as much of the Round's
  // outcome as they leave room for. The timeline says all of it.
  const beside = roundTabsShown(view) && !sides ? shown.width : undefined;
  // The first part has just its two outside cells.
  const fits = (name: string, state = ""): boolean =>
    beside === undefined ||
    returns + name.length + 2 + (state === "" ? 0 : state.length + 2) + ROUND_TABS_CELLS <= beside;
  if (trail && shown.width !== undefined) {
    for (let at = 0; at < names.length; at++) {
      const room = Math.max(1, shown.width - LABEL_ROOM - (at === 0 ? 0 : separator.length));
      names[at] = elided(names[at], room);
    }
  }
  // The footer says the Round is running. The header offers Follow only to a
  // reader who has stopped following: one inspecting a definition or holding
  // an older line by scrolling.
  const runningControl = head && state.style.role === "lifecycle-active" && !followingLive(view);
  const completed =
    head &&
    entry.terminal?.status === "ok" &&
    (view.roundDocument?.inspection !== undefined || entry.key === view.state.humanRound);
  let position = readingRound
    ? `${entry.order}/${view.model.entries.length}`
    : entry.terminal?.status === "ok"
      ? ""
      : roundStateWord(state);
  if (!fits(names[0], position)) {
    if (!readingRound || !fits(names[0])) {
      const outcome = state.word.toLowerCase();
      const title = `Round ${entry.order}`;
      const said = `${title} ${outcome}`;
      names[0] = fits(said) ? said : `${title} ${outcome.slice(0, 1)}`;
    }
    position = "";
  }
  // Each name with the separator that leads to it. The separator is stated once,
  // on the part it leads to, and the single space after it is the one this row
  // already puts between its parts — so the names drawn in order are the one
  // string this row has always said, and nothing of it is spelled twice.
  const spelled = (at: number): { text: string; runs: readonly ReplTokenRun[] } => {
    const last = at === names.length - 1;
    const leading = at === 0 ? "" : separator.trimStart();
    const status = at === 0 ? names[at].indexOf(" · ") : -1;
    const title = status < 0 ? names[at] : names[at].slice(0, status);
    return {
      text: `${leading}${names[at]}`,
      runs: tokenRuns([
        { text: leading, token: "punctuation" },
        { text: title, token: at === 0 || last ? "pane-heading" : "metadata" },
        ...(status < 0 ? [] : [{ text: names[at].slice(status), token: state.style.role }]),
      ]),
    };
  };
  // Each ancestor selects the prefix that ends at its occurrence.
  for (let at = 0; at < names.length - 1; at += 1) {
    const part = spelled(at);
    items.push(
      row(
        `work:crumb:${at}`,
        part.text,
        {
          select: "scope",
          scopes: trail?.[at].scopes ?? view.state.route.scopes.slice(0, at + 1),
          ...(trail ? { occurrence: trail[at].key } : {}),
        },
        styleOf("metadata"),
        { inline: true, runs: part.runs },
      ),
    );
  }
  const innermost = spelled(names.length - 1);
  const last = trail?.at(-1);
  items.push(
    row(
      "work:crumbs",
      innermost.text,
      last && trail && trail.length > 1 && view.roundDocument?.inspection === undefined
        ? { select: "scope", scopes: last.scopes, occurrence: last.key }
        : // A step reading keeps the full pane, and the Round's title is the way
          // back to its two readings. At a frozen position it stays inert.
          view.state.route.step !== undefined &&
            view.state.route.at === undefined &&
            view.selection.ancestry.length <= 1
          ? { select: "read-round", entry: entry.key, tab: "source" }
          : { select: "reveal", key: "work:crumbs" },
      styleOf("metadata"),
      { inline: true, claim: focusClaim(view), runs: innermost.runs },
    ),
  );
  if (runningControl || (completed && view.roundDocument?.inspection !== undefined)) {
    items.push(
      row(
        "work:follow",
        completed ? "Completed" : "● running",
        completed
          ? { select: "read-round", entry: entry.key, tab: "output" }
          : { select: "live", name: FOLLOW_RUNNING_COMPONENT },
        state.style,
        { button: true },
      ),
    );
  } else if (position !== "" && !(head && state.style.role === "lifecycle-active")) {
    items.push(line("work:state", position, state.style));
  }
  return items;
}

const SIDEKICK_WORK = "Sidekick’s work";

/** Output of a Round's starting response while no result of it has been delivered. */
const NOT_YET_SENT = "No result has been sent to Sidekick yet.";

/**
 * The title of an open receipt: the Round it is listed under, where it has
 * one, and otherwise the turn it was delivered into.
 *
 * A receipt covering several Rounds names the one its linked Round is.
 */
function receiptHeading(
  view: ReplView,
  receipt: ReplReceiptReading,
  width: number | undefined,
): Described {
  const round =
    receipt.entries.length > 0
      ? (receipt.entries.find((one) => one.key === view.state.linkedEntry) ?? receipt.entries[0])
          ?.round
      : receipt.round?.round;
  if (round === undefined) {
    return line("work:crumbs", `Receipt · turn ${receipt.turn}`, styleOf("pane-heading"));
  }
  const which = `  Round ${round}`;
  // The Round link and the tabs follow on the next row where they do not fit
  // beside the heading, so the heading needs room only for itself.
  const said = width === undefined || SIDEKICK_WORK.length + which.length + 2 <= width ? which : "";
  return line(
    "work:crumbs",
    SIDEKICK_WORK + said,
    styleOf("pane-heading"),
    tokenRuns([
      { text: SIDEKICK_WORK, token: "pane-heading" },
      { text: said, token: "metadata" },
    ]),
  );
}

/** Whether the Round pane's title row offers a recorded receipt's Source and Output. */
function roundTabsShown(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    selectedReceipt(view) !== undefined &&
    !view.state.draftOpen &&
    !documentChosen(view.state, view.live.document) &&
    view.state.route.scopes.length <= 1
  );
}

/**
 * Whether the Round pane reads the selected Round as its Source and its Output.
 *
 * A running Round and a settled one alike, so nothing moves when it settles.
 * A draft, a document, one step's own text and a nested or inspected scope
 * keep the pane to themselves.
 */
function roundPanelsShown(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    selectedReceipt(view) === undefined &&
    workspaceEntry(view) !== undefined &&
    view.roundDocument?.inspection === undefined &&
    !view.state.draftOpen &&
    !documentChosen(view.state, view.live.document) &&
    view.state.route.scopes.length <= 1 &&
    view.state.route.step === undefined
  );
}

/**
 * Whether this frame draws the Round's Source and Output as two readings.
 *
 * A Round always has both; a receipt has both where the column has room for
 * them beside each other, and tabs otherwise.
 */
export function sidesShown(view: ReplView): boolean {
  return (
    view.refusal === undefined &&
    view.restore === undefined &&
    (roundPanelsShown(view) ||
      (roundTabsShown(view) &&
        view.state.route.step === undefined &&
        sidesFit(view.size, sessionsFolded(view))))
  );
}

/** Whether the two readings stand beside each other rather than Output below Source. */
function sidesBeside(view: ReplView): boolean {
  return sidesShown(view) && sidesFit(view.size, sessionsFolded(view));
}

/** The state with this side as the one last used. */
function onSide(state: ReplState, side: ReplRoundTab): ReplState {
  return state.route.tab === side
    ? state
    : Object.freeze({ ...state, route: Object.freeze({ ...state.route, tab: side }) });
}

/** The view that reads one side of the Round, whichever was last used. */
export function sideView(view: ReplView, side: ReplRoundTab): ReplView {
  const state = onSide(view.state, side);
  return state === view.state ? view : withView(view, { state });
}

/**
 * The control a request for focus means in this frame.
 *
 * Source and Output are tabs over one reading or two readings of their own, and
 * a request made for one arrangement names its side in the other.
 */
function sideFocusKey(view: ReplView, key: string): string {
  if (!sidesShown(view)) {
    return key === SOURCE_ANCHOR ? READING_ANCHOR : key;
  }
  return key === "round-tab:source"
    ? SOURCE_ANCHOR
    : key === "round-tab:output"
      ? READING_ANCHOR
      : key;
}

/**
 * The control that keeps focus when a new size changes how it is drawn.
 *
 * That is the side of a Round being read, or a control of a Round's question that
 * comes to stand beside the Sidekick's or stops. `held` is the control focused in
 * `before`. None where the arrangement is the same, or focus is somewhere else.
 */
export function keepingFocus(
  before: ReplView,
  after: ReplView,
  held: string | undefined,
): string | undefined {
  if (questionBeside(before) !== questionBeside(after) && held?.startsWith("drawer:") === true) {
    return entryQuestionOpen(after) ? held : undefined;
  }
  if (sidesShown(before) === sidesShown(after) || !roundTabsShown(after)) {
    return undefined;
  }
  if (
    profileFor(after.size) === "narrow" &&
    (after.state.route.surface !== "entries" || showingSidekick(after))
  ) {
    return undefined;
  }
  if (held === READING_ANCHOR) {
    return !sidesShown(before) && before.state.route.tab === "source" ? SOURCE_ANCHOR : held;
  }
  return held === SOURCE_ANCHOR || held?.startsWith("round-tab:") === true ? held : undefined;
}

/** How far apart Source and Output sit. */
const ROUND_TAB_GAP = TAB_GAP;

/** The cells Source and Output take, each with a blank cell on both sides. */
const ROUND_TABS_CELLS = " Source ".length + ROUND_TAB_GAP + " Output ".length;

/**
 * Whether the live Round reading is following its current instruction.
 *
 * A reader stops following by inspecting a definition or by scrolling the
 * reading to hold an older line, and Follow resumes it. A head Round with no
 * projected document holds no anchor to scroll away from, so its reader is
 * following unless they opened a step or receipt instead.
 */
function followingLive(view: ReplView): boolean {
  const document = view.roundDocument;
  if (document === undefined) {
    return view.state.route.step === undefined && view.state.route.receipt === undefined;
  }
  if (document.inspection !== undefined) {
    return false;
  }
  const anchor = view.state.viewports.roundAnchor;
  return anchor === undefined || anchor.reading !== documentReadingKeyOf(view);
}

interface ReplRoundStatus {
  /** What leads the row: a glyph and the Round, in the state's own colour. */
  readonly title: string;
  readonly role: ReplPresentationRole;
  readonly detail: string;
  readonly detailRole: ReplPresentationRole;
  /** The same words in fewer cells, for a row the detail does not fit. */
  readonly shortDetail?: string;
  /** When what the detail names began, where this process watched it begin. */
  readonly started?: number;
  /** When the Round itself began, on the same terms. */
  readonly roundStarted?: number;
}

/** What the running Round is doing now: its agent's tool call, or the element it is expanding. */
function currentWork(
  view: ReplView,
  entry: string,
): { readonly label?: string; readonly started?: number } {
  const unfinished = view.live.agent.slots.flatMap((slot) =>
    slot.entry === entry && slot.activity !== undefined && slot.activity.finished === undefined
      ? [slot.activity]
      : [],
  );
  const tool = unfinished.findLast((activity) => activity.toolCallId !== undefined);
  if (tool !== undefined) {
    return { label: tool.label, started: tool.started };
  }
  const component = view.live.componentActivity;
  if (component?.entry === entry) {
    // The first of these is the Round itself, which the row already names. An
    // authored command stays "Shell": its interpolated text has not been
    // checked for what it may disclose.
    const label = component.labels.slice(1).join(" › ");
    return { ...(label === "" ? {} : { label }), started: component.started };
  }
  return { started: unfinished.at(-1)?.started };
}

/**
 * What the row above the Round's actions says, or nothing when a Round can start.
 *
 * It is about the newest Round, whichever one is being read, and it is the one
 * place this screen says why a Round cannot be started. A frozen reading knows
 * nothing of what is running, so there it says how to leave.
 */
function roundStatus(view: ReplView): ReplRoundStatus | undefined {
  const { live } = view;
  const readiness = readinessOf(view);
  if (readiness.kind === "history") {
    const newest = newestRound(view)?.order;
    return {
      title: "Reading history",
      role: "field-label",
      detail: newest === undefined ? "Send unavailable" : `Send unavailable · ${newest} is live`,
      detailRole: "metadata",
    };
  }
  const pausing = live.pausable ? live.expansion !== "playing" : live.preparing?.requested === true;
  const open = live.running ? view.model.entries.at(-1) : undefined;
  if (open === undefined) {
    if (live.preparing !== undefined) {
      return {
        title: `${pausing ? PAUSE_GLYPH : "●"} Round ${nextRound(view)}`,
        role: pausing ? "waiting" : "lifecycle-active",
        detail: pausing ? "Pausing…" : "preparing",
        detailRole: pausing ? "waiting" : "lifecycle-active",
      };
    }
    return readiness.kind === "unfinished"
      ? {
          title: `Round ${readiness.order}`,
          role: "field-label",
          detail: "unfinished · no successor can start",
          detailRole: "metadata",
        }
      : undefined;
  }
  const roundStarted = live.roundStarted;
  if (pausing) {
    return {
      title: `${PAUSE_GLYPH} Round ${open.order}`,
      role: "waiting",
      detail: live.expansion === "paused" ? "Paused" : "Pausing…",
      detailRole: "waiting",
      started: live.expansionStarted,
      roundStarted,
    };
  }
  const wait = pendingWaits(live)[0];
  if (wait !== undefined && readiness.kind === wait.kind) {
    return {
      title: `${WAIT_GLYPH} Round ${open.order}`,
      role: "waiting",
      detail: wait.kind === "answer" ? "Waiting for your answer" : "Waiting for permission",
      shortDetail: "Waiting for you",
      detailRole: "waiting",
      started: wait.started,
      roundStarted,
    };
  }
  const work = currentWork(view, open.key);
  const label =
    readiness.kind === "settling" || work.label === undefined
      ? undefined
      : inertCommandText(work.label).replaceAll("\n", " ").trim();
  // Several steps at once have no one name; how many there are is what holds.
  const steps = readiness.kind === "settling" ? 0 : liveBands(view).length;
  if (steps > 1) {
    return {
      title: `● Round ${open.order}`,
      role: "lifecycle-active",
      detail: `${steps} steps`,
      detailRole: "lifecycle-active",
      roundStarted,
    };
  }
  return {
    title: `● Round ${open.order}`,
    role: "lifecycle-active",
    // "running" and "settling" say what the Round itself is doing, and its own
    // time is already at the end of the row.
    ...(label
      ? { detail: label, detailRole: "output", started: work.started }
      : {
          detail: readiness.kind === "settling" ? "settling" : "running",
          detailRole: "lifecycle-active",
        }),
    roundStarted,
  };
}

/**
 * Whether this frame keeps a row for the Round's status.
 *
 * A reader pinned through settlement keeps the row after the Round ends, blank,
 * so the source they hold does not move.
 */
function roundStatusShown(view: ReplView): boolean {
  return (
    roundStatus(view) !== undefined ||
    (!roundEditorVisible(view) &&
      view.state.route.at === undefined &&
      view.state.pinnedDocument !== undefined)
  );
}

/**
 * The Round's status in exactly `room` cells.
 *
 * The Round's own time ends the row and is the last thing given up: the time of
 * what it is doing goes first, then the words. A time is drawn whole or not at
 * all.
 */
function roundStatusRuns(
  view: ReplView,
  status: ReplRoundStatus,
  room: number | undefined,
): readonly ReplTokenRun[] {
  const lasted = (start: number | undefined): number | undefined =>
    start === undefined || view.frameAt === undefined
      ? undefined
      : elapsedSeconds(start, view.frameAt);
  const round = lasted(status.roundStarted);
  const total = round === undefined ? "" : `  ${elapsedTime(round, "running")}`;
  const seconds = lasted(status.started);
  const part =
    seconds === undefined || seconds < PART_SECONDS ? "" : ` · ${elapsedTime(seconds, "running")}`;
  const width = room ?? status.title.length + 2 + status.detail.length + part.length + total.length;
  const title = elided(status.title, width);
  const end = title.length + total.length > width ? "" : total;
  const left = Math.max(0, width - title.length - 2 - end.length);
  const spellings = [
    status.detail,
    ...(status.shortDetail === undefined ? [] : [status.shortDetail]),
  ];
  const whole = spellings.find((words) => words.length + part.length <= left);
  // A command still says which one it is when it is cut. The words for a wait
  // or a pause do not, so they stay whole and give up their time instead.
  const cut = status.detailRole === "output" && left - part.length >= STATUS_DETAIL_CELLS;
  const beside = whole !== undefined || cut ? part : "";
  const words =
    whole ??
    spellings.find((one) => one.length + beside.length <= left) ??
    elided(spellings.at(-1) ?? "", left - beside.length);
  const used = title.length + (words === "" ? 0 : 2 + words.length + beside.length) + end.length;
  return tokenRuns([
    { text: title, token: status.role },
    ...(words === ""
      ? []
      : [
          { text: "  ", token: "control-room" as const },
          { text: words, token: status.detailRole },
          { text: beside, token: "metadata" as const },
        ]),
    { text: " ".repeat(Math.max(0, width - used)), token: "control-room" },
    { text: end, token: "metadata" },
  ]);
}

/** The fewest cells of a command's name worth keeping its own time beside. */
const STATUS_DETAIL_CELLS = 8;

/** How long one part of a Round lasts before its own time is drawn, so a quick one does not flicker. */
const PART_SECONDS = 10;

const PAUSE_GLYPH = "‖";

const WAIT_GLYPH = "?";

/**
 * One entry agent turn as the staged Transcript reads it: the request, marked
 * as the agent's, with its state kept whole, then the reply beneath it.
 *
 * The same keys and the same activation the ordinary rows have, so selecting a
 * turn goes where it always did.
 */
function inputResultRows(
  turn: ReplSessionTurn,
  width: number | undefined,
): readonly ReplSessionRow[] {
  return (turn.inputResults ?? []).flatMap((event, index) => {
    const kind =
      event.type === "question_answer_result" ? "Question answer" : "Permission decision";
    const id = event.type === "question_answer_result" ? event.questionId : event.permissionId;
    const result = event.result;
    const summary = `${kind} ${id}, input ${event.inputId}: ${result.status}${result.status === "invalid" ? ` (${result.reason})` : ""}`;
    const messages = [
      summary,
      ...(result.status === "invalid" && result.reason === "schema"
        ? result.issues.map((issue) => `${issue.instancePath}: ${issue.message}`)
        : []),
    ];
    return messages.map((text, offset) =>
      sessionLine(
        `sessions:turn:${turn.key}:input:${index}:${offset}`,
        fitLine([{ text: "    " }, { text, elide: true }], width),
        styleOf(
          result.status === "invalid" || result.status === "stale" ? "failed-outcome" : "metadata",
        ),
      ),
    );
  });
}

/** What a decided request asked to run, as the one line the Transcript shows. */
function decidedCommand(decision: ReplPermissionDecision): string {
  return inertCommandText(firstTextLine(decision.command ?? decision.title ?? "Tool call"));
}

/**
 * Leaves out the directory a Round's `git` commands all name.
 *
 * Only while they name one directory between them, more than once: a single
 * mention, or a second directory, is a fact the row has to keep.
 */
function withoutSharedDirectory(commands: readonly string[]): (command: string) => string {
  const named = /(^|[\s;&|(])git\s+-C\s+("[^"]*"|'[^']*'|[^\s"']+)(?=\s)/g;
  const directories = commands.flatMap((command) =>
    [...command.matchAll(named)].map((found) => found[2].replace(/^["']|["']$/g, "")),
  );
  return directories.length > 1 && new Set(directories).size === 1
    ? (command) => command.replace(named, "$1git")
    : (command) => command;
}

/** One command in the Transcript, and what its permission request came to where that needs saying. */
function commandRow(
  owner: string,
  text: string,
  decision: ReplPermissionDecision | undefined,
  call = decision?.request,
): ReplSessionRow {
  const keep =
    decision === undefined
      ? ""
      : decision.denied
        ? "  × Denied"
        : decision.by === "person"
          ? "  Allowed by you"
          : "";
  return {
    ...sessionLine(
      `sessions:command:${owner}:${call}`,
      `${CONTROL_ROOM}${COMMAND_MARK}${text}${keep}`,
      styleOf("metadata"),
    ),
    body: {
      text,
      prompt: false,
      keep,
      command: { keepRole: decision?.denied === true ? "failed-outcome" : "output" },
    },
  };
}

/**
 * The commands the Transcript lists under each turn, by the turn's key.
 *
 * Every tool call while the turn's Round runs. Once it settles, only the ones
 * somebody was asked about: those are the decisions this process can still
 * account for, and a finished Round reads as its messages. A call still waiting
 * for an answer has its own row, which is where it is answered.
 */
function transcriptCommands(view: ReplView): ReadonlyMap<string, readonly ReplSessionRow[]> {
  const { agent } = view.live;
  const newest = view.model.entries.at(-1);
  const running = view.live.running && newest?.terminal === undefined ? newest?.key : undefined;
  const byEntry = new Map<
    string,
    { turn: string; id: string; text: string; decision?: ReplPermissionDecision }[]
  >();
  // Every command the Round named, listed or not, so a row keeps its text when
  // the calls beside it leave the list.
  const named = new Map<string, string[]>();
  for (const slot of agent.slots) {
    const decided = new Map(
      agent.decisions.filter((one) => one.turn === slot.key).map((one) => [one.toolCallId, one]),
    );
    const waiting = new Set(
      agent.requests.filter((one) => one.turn === slot.key).map((one) => one.toolCallId),
    );
    const listed = byEntry.get(slot.entry) ?? [];
    byEntry.set(slot.entry, listed);
    const commands = named.get(slot.entry) ?? [];
    named.set(slot.entry, commands);
    for (const call of slot.calls ?? []) {
      const decision = decided.get(call.toolCallId);
      const text = decision === undefined ? call.label : decidedCommand(decision);
      commands.push(text);
      if (waiting.has(call.toolCallId) || (decision === undefined && slot.entry !== running)) {
        continue;
      }
      decided.delete(call.toolCallId);
      listed.push({
        turn: slot.key,
        id: call.toolCallId,
        text,
        decision,
      });
    }
    for (const decision of decided.values()) {
      if (!waiting.has(decision.toolCallId)) {
        const text = decidedCommand(decision);
        commands.push(text);
        listed.push({ turn: slot.key, id: decision.toolCallId, text, decision });
      }
    }
  }
  const rows = new Map<string, ReplSessionRow[]>();
  for (const [entry, listed] of byEntry) {
    const shorten = withoutSharedDirectory(named.get(entry) ?? []);
    for (const one of listed) {
      const own = rows.get(one.turn) ?? [];
      rows.set(one.turn, own);
      own.push(commandRow(one.turn, shorten(one.text), one.decision, one.id));
    }
  }
  return rows;
}

function compactTurn(
  turn: ReplSessionTurn,
  width: number | undefined,
  selectedKey: string | undefined,
  commands: readonly ReplSessionRow[] = [],
): readonly ReplSessionRow[] {
  const rows: ReplSessionRow[] = [];
  const rowKey = `sessions:turn:${turn.key}`;
  const baseStyle =
    turn.status === "cancelled"
      ? styleOf("waiting", { selected: selectedKey === rowKey })
      : turn.status === "failed" || turn.failure !== undefined
        ? styleOf("failed-outcome", { selected: selectedKey === rowKey })
        : styleOf("output", { selected: selectedKey === rowKey });
  const status: readonly ReplLabelPart[] =
    turn.state === "retained" ? [] : [{ text: " · " }, { text: stateOf(turn), keep: true }];
  // The first line of text, found before its controls are spelled out: a tab,
  // a carriage return or a form feed is whitespace to skip, not text to show,
  // and a control that is not whitespace is spelled out rather than dropped, so
  // it cannot leave the row empty either.
  const promptText = inertCommandText(firstTextLine(turn.prompt));
  const keep = status.map((part) => part.text).join("");
  const promptLabel = AGENT_MARK.text + promptText + keep;
  const inspectAction: Readonly<Record<string, Json>> = {
    select: "inspect-transcript-event",
    turnKey: turn.key,
    entry: turn.entry,
    ...(turn.marker === undefined ? {} : { marker: turn.marker }),
    fromKey: rowKey,
  };
  rows.push(
    // Whole, until the fitted preparation cuts the text to the pane's cells
    // and keeps the status after it.
    sessionControl(rowKey, promptLabel, inspectAction, baseStyle, {
      claim: true,
      runs: markedRuns(AGENT_MARK, promptLabel, baseStyle.role),
      ...(promptText.length === 0
        ? {}
        : { message: { prefix: LABEL_ROOM + AGENT_MARK.text.length, text: promptText } }),
      body: { text: promptText, prompt: true, keep },
    }),
  );
  rows.push(...inputResultRows(turn, width));
  for (let index = 0; index < (turn.contextCompactions ?? 0); index++) {
    rows.push({
      key: `sessions:turn:${turn.key}:compacted:${index}`,
      label: "Context compacted",
      style: styleOf("metadata"),
    });
  }
  const reply = inertCommandText(firstTextLine(turn.text));
  if (reply.length > 0) {
    // One row standing for the whole reply. The fitted preparation cuts its
    // first line with the engine's widths to that one row, which keeps this
    // action and its own copyable text, so a click inspects the whole recorded
    // event and a drag copies what is shown.
    rows.push(
      sessionControl(
        `sessions:turn:${turn.key}:text`,
        MARKER_ROOM + reply,
        { ...inspectAction, pointerOnly: true },
        styleOf("output", { selected: selectedKey === rowKey }),
        {
          claim: true,
          message: { prefix: LABEL_ROOM + MARKER_ROOM.length, text: reply },
          body: { text: reply, prompt: false, keep: "" },
        },
      ),
    );
  }
  rows.push(...commands);
  if (
    turn.stopReason !== undefined &&
    turn.stopReason !== "end_turn" &&
    turn.failure === undefined &&
    turn.status !== "cancelled"
  ) {
    rows.push(
      sessionLine(
        `sessions:turn:${turn.key}:stop`,
        fitLine(
          [
            { text: `${CONTROL_ROOM}${MARKER_ROOM}stopped: ` },
            { text: turn.stopReason, elide: true },
          ],
          width,
        ),
        styleOf("metadata"),
      ),
    );
  }
  if (turn.failure !== undefined) {
    const isCancelled = turn.status === "cancelled";
    rows.push(
      sessionLine(
        `sessions:turn:${turn.key}:failed`,
        fitLine(
          [
            { text: `${CONTROL_ROOM}${MARKER_ROOM}${isCancelled ? "■ " : "× "}` },
            { text: headline(turn.failure), elide: true },
          ],
          width,
        ),
        styleOf(isCancelled ? "waiting" : "failed-outcome"),
      ),
    );
  } else if (turn.status === "cancelled") {
    rows.push(
      sessionLine(
        `sessions:turn:${turn.key}:cancelled`,
        fitLine([{ text: `${CONTROL_ROOM}${MARKER_ROOM}■ interrupted` }], width),
        styleOf("waiting"),
      ),
    );
  }
  if (turn.status === "cancelled" && turn.stopReason === undefined) {
    rows.push(
      sessionLine(
        `sessions:turn:${turn.key}:interrupted`,
        CONTROL_ROOM + MARKER_ROOM + "Interrupted",
        styleOf("interrupted-outcome"),
      ),
    );
  }
  const request = turn.request;
  if (request !== undefined) {
    // Focusable, because this list is where the request is drawn. The ordinary
    // composition makes it a plain fact off the Sessions surface and a control
    // on it — the surface being the one place a permission is answered. This
    // composition has no second surface: the Transcript is the one list, and a
    // request announced here with no way to reach it would be a screen that
    // said somebody was waiting and offered nothing to do about it.
    const asks: readonly ReplLabelPart[] = [
      // The control's own marker room already stands before it, as it does before the mark.
      { text: `${MARKER_ROOM}asks: ` },
      {
        text: headline(request.command ?? permissionMessage(request)),
        elide: true,
      },
    ];
    rows.push(
      sessionControl(
        `sessions:request:${request.key}`,
        fitControl(asks, width),
        { select: "permission", request: request.key },
        styleOf("waiting"),
        {},
      ),
    );
  }
  return rows;
}

/**
 * The staged Sidekick pane's own controls: the tray above the composer, Follow
 * and the Sidekick's Send or Stop beside it, the waiting messages, and the
 * composer itself.
 *
 * Queue actions carry only exact pending keys to the root.
 */
function sidekickTabDescriptions(
  body: TabBody,
  view: ReplView,
  context: ReplPresentationContext,
  claim: string | undefined,
): readonly Described[] {
  const items: Described[] = [];
  const input = { select: "sidekick-tab", tab: body.id, revision: body.revision };
  const options = { claim };
  for (const [partIndex, part] of body.parts.entries()) {
    const key = tabPart(body.id, part.key);
    const style = styleOf(
      part.kind === "field"
        ? "field-value"
        : part.kind === "row"
          ? (part.role ?? "source")
          : "source",
    );
    switch (part.kind) {
      case "row": {
        const runs = part.runs.map(({ text, token }) => ({ text: tabText(text), token }));
        const text = runText(runs);
        items.push(
          part.on === undefined
            ? line(key, text, style, runs)
            : row(key, text, { ...input, ...part.on }, style, { ...options, runs }),
        );
        break;
      }
      case "field":
        items.push(
          field(key, tabText(part.prompt), part.value, "sidekick-tab", style, {
            ...options,
            caret: part.caret,
            field: part.key,
            focus: claim === key ? true : undefined,
            tab: { ...input, submit: part.submit, cancel: part.cancel },
          }),
        );
        break;
      case "list": {
        const fitted = context.tabList;
        const window = context.admission.windows.get(SIDEKICK_TAB_WINDOW);
        if (fitted === undefined || window === undefined) {
          break;
        }
        const focused = view.focused === undefined ? undefined : fitted.owners.get(view.focused);
        const fixed = (one: TabBody["parts"][number] | undefined) =>
          one?.kind === "field" || (one?.kind === "row" && one.on !== undefined)
            ? tabPart(body.id, one.key)
            : undefined;
        const before = body.parts
          .slice(0, partIndex)
          .reverse()
          .map(fixed)
          .find((key) => key !== undefined);
        const after = body.parts
          .slice(partIndex + 1)
          .map(fixed)
          .find((key) => key !== undefined);
        for (const piece of fitted.rows.slice(window.from, window.from + window.count)) {
          const extent = fitted.items.get(piece.line);
          if (extent === undefined) {
            continue;
          }
          const item = part.items[extent.index];
          const style = styleOf(item.role ?? "source");
          if (piece.continuation) {
            const indent = "  " + " ".repeat(piece.indent);
            items.push(
              line(SIDEKICK_TAB_CONTINUATION + piece.key, indent + piece.text, style, [
                { text: indent, token: style.role },
                ...piece.runs,
              ]),
            );
            continue;
          }
          const previous = part.items[extent.index - 1];
          const next = part.items[extent.index + 1];
          const group = piece.line;
          const selection = {
            ...input,
            item: item.key,
            group,
            reveal: {
              ArrowUp: previous === undefined ? before : tabItem(body.id, part.key, previous.key),
              ArrowDown: next === undefined ? after : tabItem(body.id, part.key, next.key),
            },
            ArrowUp: previous === undefined ? part.beyond?.up : undefined,
            ArrowDown: next === undefined ? part.beyond?.down : undefined,
          };
          items.push(
            row(group, piece.text, { ...selection, ...item.on }, style, {
              ...options,
              runs: piece.runs,
            }),
          );
          if (focused === group) {
            for (const control of part.controls ?? []) {
              if (
                !context.tabControls?.has(control.name) ||
                !Object.hasOwn(item.trailing ?? {}, control.name)
              ) {
                continue;
              }
              items.push(
                row(
                  tabTrailing(body.id, part.key, item.key, control.name),
                  tabText(control.label),
                  { ...selection, activate: item.trailing?.[control.name] },
                  styleOf("navigate"),
                  { ...options, inline: true },
                ),
              );
            }
          }
        }
        break;
      }
    }
  }
  return items;
}

function configurationButtonLabel(held: ReplConfiguring, reading: ReplSidekickReading): string {
  const settings = reading.requested ?? reading.verified;
  const offered =
    held.offered?.agent === reading.agent &&
    (held.conversation === undefined || held.conversation === reading.conversation)
      ? held.offered
      : undefined;
  const model = settings?.model;
  const effort = settings?.effort;
  const modelName = offered?.models.find((choice) => choice.id === model)?.name ?? model;
  const effortName =
    (model === undefined || effort === undefined
      ? undefined
      : offered?.effortNames.get(model)?.get(effort)) ?? effort;
  return (
    [modelName, effortName].filter((value) => value !== undefined).join(" ") ||
    reading.agent.split("/").at(-1) ||
    reading.agent
  );
}

function sidekickStop(): Described {
  return row("sidekick:stop", "Stop Sidekick", { select: "stop-sidekick" }, styleOf("stop-title"), {
    button: true,
  });
}

function workspaceControls(
  state: ReplState,
  reading: ReplSidekickReading | undefined,
  view: ReplView,
  claim: string | undefined,
  context: ReplPresentationContext,
  workspace: ReplWorkspace,
): readonly Described[] {
  const items: Described[] = [];
  if (reading === undefined) {
    return items;
  }
  if (state.route.sidekick !== undefined) {
    items.push(
      row(
        "sidekick:back",
        "Back to current chat",
        { select: "sidekick-back" },
        styleOf("button-title"),
        { button: true },
      ),
    );
  }
  items.push(
    ...(context.recovery ?? []).flatMap((one) =>
      one.kind === "control" && one.companion !== undefined
        ? [materializeChatRow(one), materializeChatRow(one.companion)]
        : [materializeChatRow(one)],
    ),
  );
  if (reading.refusal !== undefined || !reading.current) {
    return items;
  }
  // Jump to latest precedes the queue in keyboard order.
  if (context.admission.windows.get(SIDEKICK_WINDOW)?.more === true) {
    items.push(
      row(
        "sidekick:latest",
        "Jump to latest ↓",
        { select: "jump-to-latest", name: "Jump to latest" },
        styleOf("navigate"),
        { inline: true },
      ),
    );
  }
  const queueWindow = context.admission.windows.get(QUEUE_WINDOW);
  for (const [at, one] of (context.queueStatus ?? []).entries()) {
    items.push(
      line(
        `queue-status:${at}`,
        one.text,
        styleOf(one.line === "queue-heading" ? "pane-heading" : "waiting"),
      ),
    );
  }
  if (view.tabBody !== undefined) {
    items.push(...sidekickTabDescriptions(view.tabBody, view, context, claim));
  }
  if (workspace.queued.length > 0) {
    const window = queueWindow;
    // Rows rather than messages. The window counts fitted rows, so the
    // description selects the same fitted rows: a slice of messages would put
    // more rows in the tray than it measured room for.
    const sequence = queueSequence(workspace, context.queue);
    // Whether this tray holds more rows than its column allocated it, answered
    // from that declared allocation rather than from a window that has already
    // been admitted. An admitted window is the later of the two answers, and
    // the measurement that produces it needs this one — a capacity measured
    // without the controls that will sit around the viewport is the capacity
    // of a region nobody is going to draw.
    const beside =
      items.filter((one) => one.key === "sidekick:back").length + (context.recovery?.length ?? 0);
    const overflowing = trayAllocation(view, context, beside) !== undefined;
    // Which rows this pass puts in the tray.
    //
    // A tray whose rows fit has no window and no viewport: its rows are its
    // own content, and every pass describes all of them. An overflowing one is
    // measured empty, because a scrolling viewport stretched by its own
    // contents reports the room its contents wanted rather than the room the
    // column gave it — and the window that admits rows into it is derived from
    // that measurement.
    //
    // The width probe is the single exception, and it is not the pass the
    // admission comes from: it draws the sequence's first row so the engine
    // can say how wide that row's control is, which is what every row's text
    // box is then stated from.
    const shownRows = !overflowing
      ? sequence
      : window !== undefined
        ? sequence.slice(window.from, window.from + window.count)
        : context.queueProbe === true
          ? sequence.slice(0, 1)
          : [];
    const controls = sequence.filter((one) => one.first);
    for (const one of shownRows) {
      const mark = messageOrigin(one.message.origin);
      const marked = one.first && one.text.startsWith(CONTROL_ROOM + MARKER_ROOM);
      const said = marked
        ? `${CONTROL_ROOM}${mark.text}${one.text.slice(CONTROL_ROOM.length + MARKER_ROOM.length)}`
        : one.text;
      items.push(
        line(
          `queue:${one.message.key}:row:${one.offset}`,
          said,
          styleOf("queued"),
          marked
            ? tokenRuns([
                { text: CONTROL_ROOM, token: "queued" },
                ...markedRuns(mark, said.slice(CONTROL_ROOM.length), "queued"),
              ])
            : undefined,
        ),
      );
      // The control belongs to the row its message begins at and shares it, so
      // it takes no row of the window, and a continuation shown without its
      // beginning offers no control that would act on the wrong message.
      if (one.first) {
        const at = controls.indexOf(one);
        const reveal: Record<string, string> = {};
        for (const [step, keys] of [
          [-1, ["ArrowUp", "Alt+ArrowUp"]],
          [1, ["ArrowDown", "Alt+ArrowDown"]],
        ] satisfies readonly (readonly [number, readonly string[]])[]) {
          const neighbour = controls[at + step];
          if (neighbour !== undefined && !shownRows.includes(neighbour)) {
            for (const key of keys) {
              reveal[key] = `queue:${neighbour.message.key}:remove`;
            }
          }
        }
        items.push(
          revealing(
            row(
              `queue:${one.message.key}:remove`,
              "X",
              {
                select: "remove-sidekick-message",
                message: one.message.key,
                name: "Remove message",
              },
              styleOf("metadata"),
              { inline: true },
            ),
            reveal,
          ),
        );
      }
    }
  }
  if (queueWindow !== undefined && (queueWindow.less || queueWindow.more)) {
    const cue = CONTROL_ROOM + queueCue(queueSequence(workspace, context.queue), queueWindow);
    items.push(line("queue-overflow", cue, styleOf("metadata")));
  }
  const answer =
    reading.question !== undefined && askingShown(view) !== undefined && !insideAsking(view)
      ? [
          row(
            "sidekick:answer",
            ANSWER_SIDEKICK,
            { select: "sidekick-question", question: reading.question.key },
            styleOf("answer-title"),
            { button: true, ...(claim === "sidekick:answer" ? { focus: true } : {}) },
          ),
        ]
      : [];
  const answerAmong = answerAmongControls(context.widths);
  if (!answerAmong) {
    items.push(...answer);
  }
  items.push(
    row(
      "sidekick:configure",
      context.configure?.text ?? configurationButtonLabel(state.configuring, reading),
      {
        select: "configure",
        ...(reading.conversation === undefined ? {} : { conversation: reading.conversation }),
      },
      styleOf("button-title"),
      {
        button: true,
        ...(claim === "sidekick:configure" ? { focus: true } : {}),
      },
    ),
  );
  if (workspace.loop !== undefined) {
    items.push(
      row(
        LOOP_BUTTON,
        loopButtonLabel(workspace.loop, context.loopBrief === true),
        { select: "open-loop", name: `Loop, ${workspace.loop}` },
        styleOf(workspace.loop === "default" ? "button-title" : "loop-customized"),
        { button: true },
      ),
    );
  }
  if (answerAmong) {
    items.push(...answer);
  }
  const working = reading.busy || workspace.working === true;
  items.push(
    row(
      "sidekick:send",
      working ? "Enqueue" : "Send",
      { select: "send-message" },
      styleOf(state.message.length === 0 ? "inactive" : "button-title"),
      { button: true },
    ),
  );
  if (working && presentedConfiguring(view) === undefined) {
    items.push(sidekickStop());
  }
  if (workspace.queueHeld !== undefined && !working) {
    items.push(
      row(
        "sidekick:start",
        "Start Sidekick",
        { select: "start-sidekick" },
        styleOf("button-title"),
        { button: true },
      ),
    );
  }
  // The field has no label of its own: the box its value is drawn in is what
  // a person points at, and that box's edge is its focus mark.
  const claiming = claim === "sidekick:message";
  items.push(
    field("sidekick:message", "", state.message, "message", styleOf("draft"), {
      field: MESSAGE_FIELD,
      caret: state.messageCaret,
      here: view.focused,
      block: true,
      ...(claiming ? { focus: true } : {}),
    }),
  );
  // The input box reserves blank rows without mounting descriptions for them.
  const rows = messageValueRows(context);
  const displayed = context.measuring
    ? 1
    : context.editors?.get("sidekick:message")?.display.length;
  for (const [at, own] of rows.entries()) {
    if (displayed !== undefined && at >= displayed) {
      break;
    }
    if (at === 0 && state.message.length === 0) {
      const focused = (claim ?? view.focused) === "sidekick:message";
      const runs = placeholderRuns(MESSAGE_PLACEHOLDER, focused);
      items.push(line("sidekick:message:placeholder", runText(runs), styleOf("draft"), runs));
    } else {
      items.push(line(`sidekick:message:value:${at}`, own, styleOf("draft")));
    }
  }
  return items;
}

/** What the loop's button drops where the whole row does not fit. */
export const LOOP_BUTTON_WORD = " Loop";

/** The loop's button: one cell of icon says which loop is in use, whatever its colour shows as. */
function loopButtonLabel(loop: NonNullable<ReplWorkspace["loop"]>, brief: boolean): string {
  return `${loop === "default" ? "↻" : "✎"}${brief ? "" : LOOP_BUTTON_WORD}`;
}

/** What an empty instruction box shows. Presentation only: never part of the instruction. */
const INSTRUCTION_PLACEHOLDER = "What should change?";

/** What an empty Sidekick composer shows. Presentation only: never part of the message. */
const MESSAGE_PLACEHOLDER = "Send sidekick a message";

/** An empty box's hint, behind the cell its caret takes, so focus does not move the hint. */
function placeholderRuns(hint: string, focused: boolean): readonly ReplTokenRun[] {
  return tokenRuns([
    { text: " ", token: focused ? "caret" : "metadata" },
    { text: hint, token: "metadata" },
  ]);
}

/** Format, or the undo standing in its place until the draft next changes. */
function formatControl(view: ReplView): Described {
  const undoing = view.state.formatUndo !== undefined;
  const label = undoing ? "Undo format" : "Format";
  return view.state.draft.length === 0
    ? line("draft:format", ` ${label} `, styleOf("inactive"))
    : row(
        "draft:format",
        label,
        { select: undoing ? "undo-format" : "format-draft" },
        styleOf("button-title"),
        { inline: true },
      );
}

const ANSWER_CONTROL = "Answer";

/** Pause, or the Resume standing in its place, and Stop, while this process has a Round at work. */
function roundControls(view: ReplView): readonly Described[] {
  const { live } = view;
  const open = view.model.entries.at(-1);
  const controls: Described[] = [];
  if (live.pausable || live.preparing !== undefined) {
    // One control under one key, so focus stays on it from Pause to Resume.
    // While expansion is still stopping there is nothing to resume yet: it
    // reads as unavailable, and asking again is the same request.
    const paused = live.pausable && live.expansion === "paused";
    const stopping = live.pausable
      ? live.expansion === "pausing"
      : live.preparing?.requested === true;
    controls.push(
      row(
        "draft:pause",
        paused ? "Resume" : "Pause",
        { select: paused ? "continue" : "pause" },
        styleOf(stopping ? "inactive" : "button-title"),
        { inline: true },
      ),
    );
  }
  if (live.running && view.state.route.at === undefined && open !== undefined) {
    controls.push(
      row("draft:stop", "Stop", { select: "stop-entry", entry: open.key }, styleOf("stop-title"), {
        inline: true,
      }),
    );
  }
  return controls;
}

const DRAFT_DISCARD_QUESTION = "draft:discard:question";
const DRAFT_DISCARD_CANCEL = "draft:discard:cancel";
const DRAFT_DISCARD_CONFIRM = "draft:discard:confirm";

/** The draft's discard question, standing in its action row in place of the draft's own actions. */
function draftDiscardQuestion(): readonly Described[] {
  const escape = { select: "cancel-discard" };
  return [
    // One cell further in, under the pane's title.
    line(DRAFT_DISCARD_QUESTION, " Discard draft?", styleOf("pane-heading")),
    row(
      DRAFT_DISCARD_CANCEL,
      "Cancel",
      { select: "cancel-discard", escape },
      styleOf("button-title"),
      { inline: true },
    ),
    row(
      DRAFT_DISCARD_CONFIRM,
      "Discard",
      { select: "confirm-discard", escape },
      styleOf("stop-title"),
      { inline: true },
    ),
  ];
}

function draftActions(view: ReplView): readonly Described[] {
  return [
    row("draft:close", "Discard", { select: "close-round-draft" }, styleOf("button-title"), {
      inline: true,
    }),
    view.state.draft.length === 0
      ? line("draft:send", " Submit ", styleOf("inactive"))
      : row("draft:send", "Submit", { select: "submit-draft" }, styleOf("submit-title"), {
          inline: true,
        }),
  ];
}

/**
 * One collapsed document label, and everything its measured cut depends on.
 *
 * The cells are the engine's answer, so the renderer that gave it and the
 * terminal size it measured at are part of what it was fitted to.
 */
export interface ReplDocumentLabelFit {
  readonly renderer: ReplRenderer;
  readonly columns: number;
  readonly rows: number;
  readonly path: string;
  readonly state: string;
  readonly room: number;
  /** The fitted path and state, as the row draws them. */
  readonly text: string;
}

/** What the open document's heading calls it. */
export function documentTitle(document: ReplDocumentReading): string {
  return document.title ?? document.path;
}

const LOOP_WORDS = { default: "  Default", customized: "  Customized" } as const;

/** What follows the open document's title: which loop it is, and that it holds unsaved edits. */
export function documentState(document: ReplDocumentReading): string {
  const loop = document.loop === undefined ? "" : LOOP_WORDS[document.loop];
  return loop + (document.edited ? "  Edited" : "");
}

/**
 * The cells the collapsed document row leaves its path and state.
 *
 * The row places a spacer between the path and Open, so it declares two gaps.
 */
export function documentLabelRoom(surface: number | undefined): number | undefined {
  const room = roundFooterWidth(surface);
  return room === undefined ? undefined : room - " Open ".length - 2 * WORKSPACE_DRAFT_GAP;
}

/**
 * The open document's path, and whether it holds unsaved edits, in the room there is.
 *
 * `fitted` is the label as preparation cut it in measured cells; the state is
 * its whole tail whenever it was kept.
 */
function documentName(
  document: ReplDocumentReading,
  room: number | undefined,
  fitted?: string,
): readonly ReplTokenRun[] {
  const state = documentState(document);
  const label =
    fitted ??
    `${fitLine(
      [{ text: documentTitle(document), elide: true }],
      room === undefined ? undefined : room - state.length,
    )}${state}`;
  const path = state.length > 0 && label.endsWith(state) ? label.slice(0, -state.length) : label;
  const loop = document.loop === undefined || path === label ? 0 : LOOP_WORDS[document.loop].length;
  return tokenRuns([
    { text: path, token: "pane-heading" },
    {
      text: label.slice(path.length, path.length + loop),
      token: document.loop === "customized" ? "loop-customized" : "metadata",
    },
    { text: label.slice(path.length + loop), token: "metadata" },
  ]);
}

const DOCUMENT_CONTROL = "document:control:";
const DOCUMENT_RESTORE = "document:control:restore-default";
const DOCUMENT_PASSAGE_CONTROL = "document:passage:control:";

const DOCUMENT_CONTROL_ROLES = {
  button: "button-title",
  commit: "submit-title",
  discard: "stop-title",
} as const;

/** Wrap passage controls across rows at the document body width and gutter inset. */
function wrapPassageControls<T extends { readonly label: string }>(
  controls: readonly T[],
  room: number | undefined,
  inset: number,
): readonly (readonly T[])[] {
  const rows: T[][] = [];
  let left = 0;
  for (const one of controls) {
    // Inline buttons carry one cell of padding on each side (` ${label} `).
    const cells = one.label.length + 2 + WORKSPACE_DRAFT_GAP;
    const last = rows.at(-1);
    if (last === undefined || cells - WORKSPACE_DRAFT_GAP > left) {
      rows.push([one]);
      left = (room ?? Infinity) - inset - cells;
    } else {
      last.push(one);
      left -= cells;
    }
  }
  return rows;
}

/** How many wrapped rows one set of inline passage buttons needs at this width. */
export function documentPassageControlRowCount(
  controls: readonly { readonly label: string }[],
  room: number,
  gutter: number,
): number {
  return wrapPassageControls(controls, room, gutter).length;
}

/** The cells one row of passage buttons takes, each with its padding and the gaps between them. */
export function passageControlCells(controls: readonly { readonly label: string }[]): number {
  return controls.reduce(
    (cells, { label }) => cells + label.length + 2 + WORKSPACE_DRAFT_GAP,
    -WORKSPACE_DRAFT_GAP,
  );
}

const PASSAGE_TOKENS = {
  queued: "lifecycle-active",
  held: "lifecycle-active",
  working: "lifecycle-active",
  cancelled: "metadata",
  failed: "failed-outcome",
} as const;

/** The line whose number says it is where the saved loop cannot run. */
export function documentFaultLine(document: ReplDocumentReading): number | undefined {
  return document.notice?.about === "loop-refused" ? document.notice.line : undefined;
}

/** The bar beside a passage's lines while a request about it is unanswered or unsettled. */
export function documentPassageBars(
  passage: ReplDocumentReading["passage"],
): readonly ReplLineBar[] {
  if (passage?.kind !== "running" && passage?.kind !== "conflict") {
    return [];
  }
  return [
    {
      ...passage.span,
      kind: "changed",
      token: passage.kind === "conflict" ? "waiting" : PASSAGE_TOKENS[passage.state],
    },
  ];
}

/** How many rows a document's passage block takes in the editor body, or none for a button. */
export function documentPassageRowCount(
  passage: ReplDocumentReading["passage"],
  words: ReplPassageWords | undefined,
  room: number,
  gutter: number,
): number {
  if (passage === undefined) {
    return 0;
  }
  const controlCount = wrapPassageControls(passage.controls, room, gutter).length;
  switch (passage.kind) {
    case "ready":
      return 0;
    case "drafting":
      return INSTRUCTION_BOX_ROWS + (passage.notice === undefined ? 0 : 1) + controlCount;
    case "running":
      return (
        (words?.said.length ?? 1) +
        (words?.detail.length ?? 0) +
        (words?.beside === true ? 0 : controlCount)
      );
    case "conflict":
      return 2 + controlCount;
  }
}

/** The rows that say how a passage's request stands, with its mark in its own colour. */
function saidRows(
  words: ReplPassageWords | undefined,
  pad: string,
  mark: ReplPresentationRole,
  said: ReplPresentationRole,
): readonly (readonly Described[])[] {
  return (words?.said ?? []).map((text, at) => {
    const lead = words?.mark ?? "";
    const runs = tokenRuns([
      { text: pad, token: "metadata" },
      { text: at === 0 ? lead : " ".repeat(lead.length), token: mark },
      { text, token: said },
    ]);
    return [line(`document:passage:said:${at}`, runText(runs), styleOf(said), runs)];
  });
}

/** The Change trigger, inline instruction box, status or conflict below the passage. */
function documentPassageItems(
  document: ReplDocumentReading,
  focused: string | undefined,
  room: number | undefined,
  gutter: number,
  visibleRows: number,
  proposal: ReplFittedProposal | undefined,
  words: ReplPassageWords | undefined,
): readonly Described[] {
  const { passage, loaded } = document;
  if (passage === undefined || visibleRows <= 0) {
    return [];
  }
  const pad = " ".repeat(gutter);
  const textRoom = room === undefined ? undefined : Math.max(1, room - gutter);
  const toControlRowItems = (controls: readonly ReplDocumentControl[]) =>
    wrapPassageControls(controls, room, gutter).map((group) =>
      group.map(({ id, label, role, available }) =>
        available
          ? row(
              `${DOCUMENT_PASSAGE_CONTROL}${id}`,
              label,
              { select: "document-control", control: id, loaded },
              styleOf(DOCUMENT_CONTROL_ROLES[role]),
              { inline: true },
            )
          : line(`${DOCUMENT_PASSAGE_CONTROL}${id}`, ` ${label} `, styleOf("inactive")),
      ),
    );
  const rows: (readonly Described[])[] = [];
  switch (passage.kind) {
    case "ready":
      rows.push(...toControlRowItems(passage.controls));
      break;
    case "drafting":
      rows.push([
        field(DOCUMENT_ASK_INPUT, "", passage.caret.value, "document-ask", styleOf("field-value"), {
          field: String(loaded),
          caret: passage.caret,
          here: focused,
        }),
        ...(passage.caret.value === ""
          ? [
              line(
                "document:passage:placeholder",
                passage.question === true ? "What do you want to know?" : INSTRUCTION_PLACEHOLDER,
                styleOf("metadata"),
              ),
            ]
          : []),
      ]);
      if (visibleRows >= INSTRUCTION_BOX_ROWS) {
        rows.push(...Array.from({ length: INSTRUCTION_BOX_ROWS - 1 }, () => []));
      }
      if (passage.notice !== undefined) {
        rows.push([
          line(
            "document:passage:notice",
            `${pad}${fitLine([{ text: `× ${passage.notice}`, elide: true }], textRoom)}`,
            styleOf("failed-outcome"),
          ),
        ]);
      }
      rows.push(...toControlRowItems(passage.controls));
      break;
    case "running": {
      const token = PASSAGE_TOKENS[passage.state];
      const failed = passage.state === "failed";
      const said = saidRows(words, pad, token, failed ? token : "metadata");
      const controls = toControlRowItems(passage.controls);
      if (words?.beside === true) {
        rows.push([...said.flat(), ...controls.flat()]);
      } else {
        rows.push(...said);
      }
      const indent = pad + " ".repeat(words?.mark.length ?? 0);
      for (const [at, text] of (words?.detail ?? []).entries()) {
        rows.push([line(`document:passage:said:detail:${at}`, indent + text, styleOf("metadata"))]);
      }
      if (words?.beside !== true) {
        rows.push(...controls);
      }
      break;
    }
    case "conflict": {
      const scrollable = proposal?.scrollable === true;
      rows.push(...saidRows(words, pad, "waiting", "waiting"));
      if (scrollable) {
        const more =
          proposal.hasAbove && proposal.hasBelow
            ? "↑↓"
            : proposal.hasBelow
              ? "↓ more"
              : "↑ earlier";
        rows.push([line("document:passage:more", pad + more, styleOf("metadata"))]);
      }
      if (proposal?.empty === true || (proposal === undefined && passage.replacement === "")) {
        rows.push([
          line(
            "document:passage:proposal:0",
            `${pad}${fitLine([{ text: "(empty replacement)", elide: true }], textRoom)}`,
            styleOf("metadata"),
          ),
        ]);
      } else {
        const proposalRows = proposal?.rows ?? passage.replacement.split("\n");
        for (const [at, text] of proposalRows.entries()) {
          const runs = tokenRuns([
            { text: pad, token: "source" },
            { text: "│ ", token: "metadata" },
            { text, token: "source" },
          ]);
          rows.push([
            line(`document:passage:proposal:${at}`, `${pad}│ ${text}`, styleOf("source"), runs),
          ]);
        }
      }
      const conflictControls: readonly ReplDocumentControl[] = scrollable
        ? [
            ...passage.controls,
            {
              id: "ask-conflict-up",
              label: "Earlier",
              role: "button",
              available: proposal.hasAbove,
            },
            {
              id: "ask-conflict-down",
              label: "More",
              role: "button",
              available: proposal.hasBelow,
            },
          ]
        : passage.controls;
      rows.push(...toControlRowItems(conflictControls));
      break;
    }
  }
  return rows.slice(0, visibleRows).flat();
}

/** Cells the document's question stands in from its row's edge, under the pane's title. */
export const DOCUMENT_QUESTION_INSET = 1;

/** Rows of the field that asks where to save, which has its box only where rows are to spare. */
export function savePathRows(size: ReplTerminalSize): number {
  return documentTextSpacing(size) > 0 ? INSTRUCTION_BOX_ROWS : 1;
}

/** What the open document asks in its action row: its question, or the disk conflict Save met. */
export function documentAsked(document: ReplDocumentReading | undefined): string | undefined {
  if (document?.question !== undefined) {
    return document.question;
  }
  const notice = document?.notice;
  return document?.prompting === true && notice !== undefined ? `× ${notice.text}` : undefined;
}

/** Why the document's last action did not do what it says. */
function documentNotice(
  { text: full, short, about }: ReplDocumentNotice,
  fitted: readonly string[] | undefined,
  room: number | undefined,
  narrow: boolean,
): readonly Described[] {
  const text = narrow ? (short ?? full) : full;
  const style = styleOf(about === "loop-waiting" ? "lifecycle-active" : "failed-outcome");
  // One cell further out than the text, where every choice's reason fits whole.
  const rows = fitted ?? [
    fitLine(
      [{ text: about === "refusal" || about === "loop-refused" ? `× ${text}` : text, elide: true }],
      room,
    ),
  ];
  return rows.map((own, at) => line(`document:notice:${at}`, ` ${own}`, style));
}
/** The document's own controls, and what they are about to do or did not do. */
function documentAnswers(
  document: ReplDocumentReading,
  question: readonly string[],
  noticeRows: readonly string[] | undefined,
  room: number | undefined,
  /** Digits in the document's last line number. */
  lineDigits: number,
  narrow: boolean,
  focused: string | undefined,
): readonly Described[] {
  const { notice, loaded, changed } = document;
  const inset = " ".repeat(BODY_GUTTER);
  const within = room === undefined ? undefined : room - BODY_GUTTER;
  // A disk conflict is asked by the refusal that names it.
  const conflict = document.prompting === true && document.question === undefined;
  // A loop is not a project file, so it has no address to copy.
  const copyControls: readonly Described[] =
    document.prompting || document.loop !== undefined
      ? []
      : [
          row(
            `${DOCUMENT_CONTROL}copy-link`,
            "Copy link",
            { select: "copy-document-location", target: "document", loaded },
            styleOf("button-title"),
            { inline: true },
          ),
          row(
            `${DOCUMENT_CONTROL}copy-line`,
            // As wide for every line, so moving the caret never wraps these buttons again.
            `Copy #L${String(document.line).padEnd(lineDigits)}`,
            { select: "copy-document-location", target: "line", loaded },
            styleOf("button-title"),
            { inline: true },
          ),
        ];
  return [
    ...question.map((own, at) =>
      line(
        `document:question:${at}`,
        " ".repeat(DOCUMENT_QUESTION_INSET) + own,
        styleOf(conflict ? "failed-outcome" : "pane-heading"),
      ),
    ),
    ...(notice !== undefined
      ? conflict && question.length > 0
        ? []
        : documentNotice(notice, noticeRows, room, narrow)
      : changed === undefined || question.length > 0
        ? []
        : [
            line(
              "document:notice:changed",
              inset + fitLine([{ text: changed.summary, elide: true }], within),
              styleOf("metadata"),
            ),
          ]),
    ...(document.savingTo === undefined
      ? []
      : [
          field(
            DOCUMENT_ASK_INPUT,
            "",
            document.savingTo.value,
            "document-ask",
            styleOf("field-value"),
            {
              field: String(loaded),
              caret: document.savingTo,
              here: focused,
            },
          ),
        ]),
    ...copyControls,
    ...document.controls.map(({ id, label, role, available }) =>
      available
        ? row(
            `${DOCUMENT_CONTROL}${id}`,
            label,
            {
              select: "document-control",
              control: id,
              loaded,
              ...(document.prompting === true
                ? { escape: { select: "document-control", control: "keep", loaded } }
                : {}),
              ...(conflict ? { typing: String(loaded) } : {}),
            },
            styleOf(DOCUMENT_CONTROL_ROLES[role]),
            { inline: true },
          )
        : line(`${DOCUMENT_CONTROL}${id}`, ` ${label} `, styleOf("inactive")),
    ),
  ];
}

function workspaceDraft(
  view: ReplView,
  context: ReplPresentationContext,
  /** Whether this frame draws the Round editor in the pane these controls end. */
  editing: boolean,
): readonly Described[] {
  const items: Described[] = [];
  const controls = roundControls(view);
  const { document } = view.live;
  if (document !== undefined && documentVisible(view)) {
    const room = roundFooterWidth(context.widths?.surface);
    const lineDigits = (view.documentFit?.layout.gutterWidth(document.caret.value) ?? 1) - 1;
    items.push(
      ...documentAnswers(
        document,
        context.documentQuestion ?? [],
        context.documentNotice,
        room,
        lineDigits,
        profileFor(view.size) === "narrow",
        focusClaim(view) ?? view.focused,
      ),
    );
    const documentEditor = context.editors?.get(DOCUMENT_INPUT);
    const inlineRows = documentEditor?.inlineGap?.rows ?? 0;
    const gutter = documentEditor?.left === undefined ? 3 : -documentEditor.left;
    const passageRoom =
      context.documentWidth ?? (room === undefined ? undefined : Math.max(1, room - BODY_GUTTER));
    items.push(
      // Its text stays with its owner: a description is compared on every frame.
      field(DOCUMENT_INPUT, "", "", "document", styleOf("source"), {
        // Names the loaded text, so an edit made to one document reaches no later one.
        field: String(document.loaded),
        here: view.focused,
        block: true,
      }),
      ...(context.document ?? [""]).map((own, at) =>
        line(`document:value:${at}`, own, styleOf("source")),
      ),
      ...documentPassageItems(
        document,
        view.focused,
        passageRoom,
        gutter,
        documentEditor?.passageTrigger === undefined ? inlineRows : 1,
        context.documentProposal,
        context.documentPassage,
      ),
    );
  } else if (document !== undefined) {
    const name = documentName(
      document,
      documentLabelRoom(context.widths?.surface),
      context.documentLabel,
    );
    items.push(
      line("document:name", runText(name), styleOf("pane-heading"), name),
      row("document:open", "Open", { select: "open-document" }, styleOf("button-title"), {
        inline: true,
      }),
    );
  }
  if (roundStatusShown(view)) {
    const status = roundStatus(view);
    const runs =
      status === undefined
        ? tokenRuns([])
        : roundStatusRuns(view, status, roundFooterWidth(context.widths?.surface));
    items.push(
      line("draft:running", runText(runs), styleOf(status?.role ?? "lifecycle-active"), runs),
    );
  }
  if (editing) {
    const focused = (focusClaim(view) ?? view.focused) === "footer:input";
    items.push(
      field("footer:input", "", view.state.draft, "draft", styleOf("waiting"), {
        caret: view.state.draftCaret,
        here: view.focused,
        block: true,
      }),
      ...(view.state.confirmingDiscard === true
        ? draftDiscardQuestion()
        : [formatControl(view), ...draftActions(view)]),
    );
    for (const [at, own] of (context.draft ?? [""]).entries()) {
      if (at === 0 && view.state.draft.length === 0) {
        const runs = placeholderRuns("Executable Markdown", focused);
        items.push(line("draft:placeholder", runText(runs), styleOf("draft"), runs));
      } else {
        items.push(line(`draft:value:${at}`, own, styleOf("draft"), sourceRuns(own)));
      }
    }
  }
  // After the draft's own actions, because they are on the row below them.
  items.push(...controls);
  return items;
}

function nextRound(view: ReplView): number {
  return (newestRound(view)?.order ?? 0) + 1;
}

/** The text column of the staged queue's first message, which its width is read from. */
export const QUEUE_TEXT = "box:queue:text:0";
function tabControlWidth(
  key: string,
  widths: ReadonlyMap<string, number> | undefined,
): number | undefined {
  const parts: unknown = JSON.parse(key.slice(SIDEKICK_TAB_TRAILING.length));
  return Array.isArray(parts) && typeof parts[3] === "string" ? widths?.get(parts[3]) : undefined;
}

export const SIDEKICK_TAB_VIEWPORT = "box:sidekick-tab:viewport";
export const SIDEKICK_TAB_PROBE = "box:sidekick-tab:probe";
export const SIDEKICK_TAB_TEXT = "box:sidekick-tab:text";

export function tabControlProbe(name: string): string {
  return `box:sidekick-tab:control:${JSON.stringify(name)}`;
}

/** The measured editor body below the Round heading. */
export const ROUND_EDITOR_BODY = "box:round-editor:body";

/** The measured body of the open document, below its path. */
export const DOCUMENT_BODY = "box:document:body";

/**
 * How wide a queued message's text is left beside its control.
 *
 * The row's own measured room, less the width the engine gave that control,
 * less the gap the row declares. None before either has been measured.
 */
export function queueTextWidth(
  manifest: ReplLayoutManifest,
  widthOf: (id: string) => number | undefined,
  room: number | undefined,
): number | undefined {
  const control = flatten(manifest.root).find(
    (one) => one.key?.startsWith("queue:") === true && one.key.endsWith(":remove"),
  );
  if (control === undefined || room === undefined || room < 1) {
    return undefined;
  }
  const button = widthOf(control.id);
  if (button === undefined || button < 1) {
    return undefined;
  }
  return Math.max(0, room - button - WORKSPACE_DRAFT_GAP);
}

interface HistoryItem {
  key: string;
  label: string;
  style: ReplRowStyle;
  action?: Record<string, ReplViewData>;
}

/** The cells one History control takes: its label and the marker room before it. */
function historyCells(label: string): number {
  return label.length + 2;
}

/** The cells a page control takes, reserved on both sides once History pages. */
const HISTORY_PAGE_CELLS = historyCells("‹");

/**
 * Whether the timeline's numbers are controls.
 *
 * A frozen position keeps every number but the newest inert.
 */
function inlineHistoryOffered(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    !modalOpen(view) &&
    view.model.entries.length > 0 &&
    view.state.route.at === undefined
  );
}

/**
 * History's Round numbers, divided into pages that fit `width`.
 *
 * Fitted from the newest end, so the oldest page is the one that may be short,
 * and it holds only its own Rounds. The division depends on the Rounds and the
 * width alone — never on which Round is selected or focused — so a number does
 * not move under a second click, and browsing older and newer crosses the same
 * boundaries.
 */
export function historyPagesOf(
  labels: readonly string[],
  width: number,
): readonly (readonly number[])[] {
  const cells = labels.map(historyCells);
  if (cells.reduce((sum, one) => sum + one, 0) <= width) {
    return [labels.map((_, at) => at)];
  }
  const room = width - 2 * HISTORY_PAGE_CELLS;
  const pages: number[][] = [];
  let page: number[] = [];
  let used = 0;
  for (let at = labels.length - 1; at >= 0; at--) {
    if (page.length > 0 && used + cells[at] > room) {
      pages.unshift(page);
      page = [];
      used = 0;
    }
    page.unshift(at);
    used += cells[at];
  }
  pages.unshift(page);
  return pages;
}

function historyGlyph(entry: ReplEntry, view: ReplView): string {
  if (holding(entry, view)) {
    return PAUSE_GLYPH;
  }
  if (roundWait(entry, view) !== undefined) {
    return WAIT_GLYPH;
  }
  const state = workState(entry, view.model, view.live);
  return state.style.role === "lifecycle-active" && entry.key === view.state.humanRound
    ? "⠋"
    : state.word.slice(0, 1);
}

/** The Round number focus is on, or is about to be restored to. */
function historyFocusOrder(view: ReplView): number | undefined {
  const key = focusClaim(view) ?? view.focused;
  if (key === undefined || !key.startsWith("rail:round:")) {
    return undefined;
  }
  const order = Number(key.slice("rail:round:".length));
  return Number.isInteger(order) ? order : undefined;
}

/**
 * Which page of Round numbers this frame shows.
 *
 * The one holding the number focus is on, so a keyboard move across a boundary
 * mounts the page it moved to; otherwise the page a person browsed to; otherwise
 * the one holding the Round being read; otherwise the newest.
 */
function historyPage(
  view: ReplView,
  orders: readonly number[],
  pages: readonly (readonly number[])[],
): number {
  const reading = workspaceEntry(view)?.order;
  const wanted = historyFocusOrder(view) ?? view.state.historyPage ?? reading;
  if (wanted === undefined) {
    return pages.length - 1;
  }
  const found = pages.findIndex((page) => page.some((at) => (orders[at] ?? Infinity) >= wanted));
  return found < 0 ? pages.length - 1 : found;
}

function historyControl(item: HistoryItem, claim?: string): Described {
  return item.action
    ? row(item.key, item.label, item.action, item.style, {
        claim,
        inline: true,
        kind: item.key.startsWith("rail:round:") ? "number" : "button",
      })
    : line(item.key, controlText(item.label, "both"), controlStyle(item.style, "number"));
}

/** The cells the timeline keeps free at its right end while a Round is at work. */
const TIMELINE_ANSWER_CELLS = 9;

/** Whether the timeline keeps those cells free in this frame. */
function answerRoom(view: ReplView): boolean {
  return view.live.running || pendingWaits(view.live).length > 0;
}

export interface ReplTimeline {
  readonly items: readonly HistoryItem[];
  /**
   * Where the blank cells of a row divided into pages go, and how many.
   *
   * They follow the `‹`, so a page's numbers run up to the newest one. The oldest
   * page has no `‹` and may be short: its numbers start the row instead.
   */
  readonly gap?: { readonly after: number; readonly cells: number };
}

/**
 * The timeline: every Round's number, in one row as wide as the terminal.
 *
 * The newest number is the way back to the live reading, so it stays at the end
 * whichever page of the others is shown. A frozen reading knows the numbers
 * after its position and nothing else about them.
 *
 * A Round at work can ask something at any moment, so the cells its answer
 * control needs stay free for as long as it runs: the numbers then keep their
 * places when a question arrives.
 */
export function timelineOf(view: ReplView): ReplTimeline {
  const width = view.size.columns - (answerRoom(view) ? TIMELINE_ANSWER_CELLS : 0);
  const newest = newestRound(view);
  const count = newest?.order ?? view.model.entries.length;
  const entries = new Map(view.model.entries.map((entry) => [entry.order, entry]));
  const reading = workspaceEntry(view)?.order;
  const inline = inlineHistoryOffered(view);
  const modal = modalOpen(view);
  const frozen = view.state.route.at !== undefined;
  // Without a document, the number of the Round a draft covers asks for nothing.
  const covered =
    view.live.document !== undefined &&
    (documentChosen(view.state, view.live.document) || view.state.draftOpen === true);
  const label = (order: number): string => {
    const entry = entries.get(order);
    return entry === undefined ? String(order) : `${order} ${historyGlyph(entry, view)}`;
  };
  const number = (order: number, reveal: Readonly<Record<string, string>>): HistoryItem => {
    const entry = entries.get(order);
    const selected = order === reading;
    const shown = selected && !covered;
    const live = order === newest?.order && (frozen || !shown);
    const target = live
      ? { select: "live", entry: newest.entry, order, settled: newest.settled }
      : entry === undefined || !inline
        ? undefined
        : shown
          ? // Its Round is already read, so it takes focus and asks for nothing.
            { select: "selected-round" }
          : { select: "history-round", entry: entry.key, order };
    return {
      key: roundNumberKey(order),
      label: label(order),
      style: styleOf(entry === undefined ? "history" : roundRole(entry, view), { selected }),
      ...(target === undefined || modal
        ? {}
        : {
            action: {
              ...target,
              ...(selected || (reading === undefined && live) ? { home: true } : {}),
              ...(Object.keys(reveal).length === 0 ? {} : { reveal }),
            },
          }),
    };
  };
  const last = count < 1 ? [] : [number(count, {})];
  const cells = (items: readonly HistoryItem[]): number =>
    items.reduce((sum, item) => sum + historyCells(item.label), 0);
  const older = Array.from({ length: Math.max(0, count - 1) }, (_, at) => at + 1);
  const room = width - cells(last);
  const pages = historyPagesOf(older.map(label), room);
  const at = historyPage(view, older, pages);
  const page = (pages[at] ?? []).map((position) => older[position]);
  const before = pages[at - 1]?.at(-1);
  const after = pages[at + 1]?.[0];
  const turn = (key: string, glyph: string, position: number | undefined): HistoryItem[] => {
    if (position === undefined) {
      return [];
    }
    const order = older[position];
    return [
      {
        key,
        label: glyph,
        style: styleOf("action"),
        ...(modal || !inline
          ? {}
          : {
              action: {
                select: "history-page",
                anchor: order,
                focus: roundNumberKey(order),
                // Keyboard readers cross pages one Round at a time from the numbers.
                pointerOnly: true,
              },
            }),
      },
    ];
  };
  const left = turn("rail:older", "‹", before);
  const right = turn("rail:newer", "›", after);
  const numbers = page.map((order, index) =>
    number(order, {
      ...(index === 0 && before !== undefined ? { ArrowLeft: roundNumberKey(older[before]) } : {}),
      ...(index === page.length - 1 && after !== undefined
        ? { ArrowRight: roundNumberKey(older[after]) }
        : {}),
    }),
  );
  const items = [...left, ...numbers, ...right, ...last];
  return pages.length < 2
    ? { items }
    : {
        items,
        gap: {
          after: left.length === 0 ? numbers.length : left.length,
          cells: Math.max(0, width - cells(items)),
        },
      };
}

/** The colour of a Round's number: its outcome, or amber while it is held back or waits for a person. */
function roundRole(entry: ReplEntry, view: ReplView): ReplPresentationRole {
  return holding(entry, view) || roundWait(entry, view) !== undefined
    ? "waiting"
    : workState(entry, view.model, view.live).style.role;
}

/** Whether this is the running Round and somebody has asked it to pause. */
function holding(entry: ReplEntry, view: ReplView): boolean {
  return (
    view.live.running &&
    view.live.pausable &&
    view.live.expansion !== "playing" &&
    entry.terminal === undefined &&
    entry.key === view.model.entries.at(-1)?.key
  );
}

/**
 * The staged composition's headers, as the two groups each of them holds.
 *
 * Named once, because two readers need the same answer: the preparation that
 * measures whether a header's groups fit one row, and the builder that places
 * them. The Draft's own heading is not here — its field grows into whatever its
 * controls leave, so it has nothing to wrap.
 */
/**
 * How many rows an overflowing tray takes, and how many of them are its window.
 *
 * Declared once, from the same parts the manifest places: the tray's own
 * heading rows, the two rows its navigation takes, the window itself, and the
 * composer's fitted rows. A content-fitted tray leaves the column dividing a
 * remainder between a growing body and a fitted block, and that division is not
 * whole — measured, it put the chat body at 18.0078125 rows and every row under
 * it on a fraction of a cell.
 *
 * The window is bounded by {@link queueRowLimit} and by what the column
 * has left once its heading, the blank row above its body, the chat's own
 * controls and one row of chat are taken. Eight is a maximum rather than a
 * promise: a narrower column allows fewer, and one with no room allows none,
 * which admits no queue rows at all.
 *
 * None where the tray's rows fit what it has, so that tray keeps the
 * content-sized placement the accepted screen was reviewed with.
 */
function trayAllocation(
  view: ReplView,
  context: ReplPresentationContext,
  extras: number,
): { readonly tray: number; readonly queue: number } | undefined {
  const workspace = staged(view);
  if (workspace === undefined || workspace.queued.length === 0) {
    return undefined;
  }
  const heading = context.headers?.has("header:conversation") === true ? 2 : 1;
  const composer =
    TRAY_DIVIDER_ROWS +
    COMPOSER_EDGES +
    messageValueRows(context).length +
    (context.queueStatus?.length ?? 0) +
    WORKSPACE_QUEUE_GAP;
  const sequence = queueSequence(workspace, context.queue);
  const held = sequence.length;
  const outletRows = profileFor(view.size) === "narrow" ? 2 : 0;
  const column = workspaceBodyRows(view.size) - heading - 2 - extras - outletRows;
  const available = column - TRAY_CONTROL_ROWS - composer;
  const limit = queueRowLimit(view.size, sequence);
  if (held <= Math.min(limit, available)) {
    return undefined;
  }
  const queue = Math.max(0, Math.min(limit, available - 1));
  return { tray: TRAY_CONTROL_ROWS + queue + composer + 1, queue };
}

/** The rows the Sidekick's controls take. */
const TRAY_CONTROL_ROWS = 1;

/** The control that opens the Sidekick's question. */
const ANSWER_SIDEKICK = "Answer Sidekick";

/**
 * Whether **Answer Sidekick** has a place among the Sidekick's controls.
 *
 * Only how wide their row is decides, never how long a model's name is, so the
 * button has one place for as long as the window keeps its size.
 */
function answerAmongControls(widths: ReplMeasuredWidths | undefined): boolean {
  return widths !== undefined && headerRoomOf("tray", widths) >= ANSWER_SIDEKICK_ROW_CELLS;
}

/**
 * The most rows the queue shows, which are never part of more messages than
 * {@link workspaceQueueMessages} allows.
 *
 * A window that reaches three messages holds all of a middle one and a row of
 * each neighbour, so one row more than the shortest middle message can only
 * reach two. Any two rows can be two messages, so a queue that may show one has
 * a single row. The answer is the same wherever the queue is scrolled.
 */
function queueRowLimit(size: ReplTerminalSize, sequence: readonly ReplQueuedRow[]): number {
  const rows = workspaceQueueRows(size);
  const messages = workspaceQueueMessages(size);
  if (messages === undefined) {
    return rows;
  }
  const heights = new Map<string, number>();
  for (const { message } of sequence) {
    heights.set(message.key, (heights.get(message.key) ?? 0) + 1);
  }
  if (heights.size <= messages) {
    return rows;
  }
  return messages === 1 ? 1 : Math.min(rows, 1 + Math.min(...[...heights.values()].slice(1, -1)));
}

/**
 * What the row under an overflowing queue says is out of sight each way.
 *
 * It counts messages with no row in the window. Where only more rows of a
 * message already in it are out of sight, the arrow stands without a number.
 */
function queueCue(sequence: readonly ReplQueuedRow[], window: ReplWindow): string {
  const end = window.from + window.count;
  const shown = new Set(sequence.slice(window.from, end).map((one) => one.message.key));
  const hidden = (rows: readonly ReplQueuedRow[]): string => {
    const count = new Set(rows.map((one) => one.message.key).filter((key) => !shown.has(key))).size;
    return count === 0 ? "" : ` ${count}`;
  };
  return [
    window.less ? `↑${hidden(sequence.slice(0, window.from))}` : "",
    window.more ? `↓${hidden(sequence.slice(end))}` : "",
  ]
    .filter((one) => one !== "")
    .join(" ")
    .concat(" more");
}

/** One drawn row of the tray, and the message whose text it carries. */
interface ReplQueuedRow {
  readonly message: ReplQueuedMessage;
  /** Which row of its own message this is; zero is where the message begins. */
  readonly offset: number;
  readonly text: string;
  /** Whether this row begins its message, which is where its control goes. */
  readonly first: boolean;
}

/**
 * Every row the tray's messages occupy, in order, as one sequence.
 *
 * The one list the window counts, slices and draws from, so the rows a capacity
 * is measured against and the rows a frame shows cannot be two different lists.
 * Before the queue is fitted each message is one blank row: that count is the
 * geometry question, and its text would be fitted to nothing.
 */
function queueSequence(
  workspace: ReplWorkspace,
  fitted: readonly ReplFittedLine[] | undefined,
): readonly ReplQueuedRow[] {
  const rows: ReplQueuedRow[] = [];
  for (const message of workspace.queued) {
    const pieces =
      fitted === undefined
        ? [{ text: "", indent: 0 }]
        : fitted.filter((piece) => piece.line === `queue:${message.key}`);
    for (const [offset, piece] of pieces.entries()) {
      const text = `${" ".repeat(piece.indent)}${piece.text}`;
      rows.push(
        Object.freeze({
          message,
          offset,
          text,
          // Where the message begins, which is a fact about the row rather
          // than about its characters: a pass that has fitted no text yet
          // still has a first row, and its control must exist there to be
          // measured.
          first: offset === 0,
        }),
      );
    }
  }
  return Object.freeze(rows);
}

const WORKSPACE_HEADERS: readonly {
  readonly id: string;
  readonly gap: number;
  readonly left: readonly string[];
  readonly right: readonly string[];
}[] = Object.freeze([
  Object.freeze({
    id: "transcript",
    gap: 0,
    left: Object.freeze(["conversation:tab:sessions", "conversation:tab:transcript"]),
    right: Object.freeze([FOLD_BUTTON]),
  }),
  Object.freeze({
    id: "transcript-filter",
    gap: 1,
    left: Object.freeze(["transcript:filter:label"]),
    right: Object.freeze(["transcript:filter:clear"]),
  }),
  Object.freeze({
    id: "work",
    gap: 1,
    left: Object.freeze(["work:back", "work:crumb:*", "work:crumbs"]),
    right: Object.freeze(["work:state", "work:follow", "work:receipt:*", "round-tab:*"]),
  }),
  Object.freeze({
    id: "conversation",
    gap: TAB_GAP,
    left: Object.freeze(["tab:sidekick", SIDEKICK_TAB_HEADER + "*", "tab:bindings"]),
    right: Object.freeze([]),
  }),
  Object.freeze({
    id: "tray",
    gap: BUTTON_GAP,
    // Every key this row can hold, in its order, though **Answer Sidekick** is
    // only on it where there is room. A key the composition did not
    // describe — a tray this execution does not offer — contributes no part, so the row is built from what is actually
    // there rather than from what a wider build would have put there.
    left: Object.freeze(["sidekick:configure", LOOP_BUTTON, "sidekick:answer"]),
    right: Object.freeze(["sidekick:send", "sidekick:stop", "sidekick:start"]),
  }),
]);

/**
 * Whether a control is a filled button whose cells are its characters: one cell
 * of fill in front of the label, and one after it that this row states.
 */
function statedButton(key: string): boolean {
  return (
    key === DETAILS_BUTTON ||
    key === USAGE_CONTROL ||
    key === "footer:asked" ||
    key === "sidekick:answer"
  );
}

/** Whether every character of this text is one cell wide. */
function singleCells(text: string): boolean {
  return /^[ -~]*$/.test(text);
}

/** The keys of the Round pane's own buttons, below its reading or its editor. */
const ROUND_BUTTONS: ReadonlySet<string> = new Set([
  "draft:new",
  "document:open",
  "draft:format",
  "draft:close",
  "draft:send",
  DRAFT_DISCARD_CANCEL,
  DRAFT_DISCARD_CONFIRM,
  "draft:pause",
  "draft:stop",
]);

/**
 * The divider under a row of tabs or a pane's title, `width` cells across.
 *
 * The open tab's line is drawn on it, starting `inset` cells in for the first
 * of `tabs`. It takes the row below them, so the label above it is free to show
 * focus.
 */
function headingDivider(
  id: string,
  region: ReplRegion | undefined,
  width: number,
  tabs: readonly { readonly text: string; readonly style: ReplRowStyle | undefined }[] = [],
  gap: (at: number) => number = () => 0,
  inset = 0,
): ReplBox {
  let before = inset;
  let open = "";
  for (const [at, tab] of tabs.entries()) {
    if (tab.style?.selected === true) {
      // The line is the label's own: a failure mark beside it stands in the gap.
      const label = tab.text.trim();
      before += 1;
      open = "━".repeat(
        label.endsWith(FAILURE_MARK) ? label.length - FAILURE_MARK.length : label.length,
      );
      break;
    }
    before += tab.text.length + gap(at);
  }
  const lead = open === "" ? width : Math.min(width, before);
  const parts = tokenRuns([
    { text: "─".repeat(lead), token: "divider" },
    { text: open, token: "tab-line" },
    { text: "─".repeat(Math.max(0, width - lead - open.length)), token: "divider" },
  ]);
  return box({
    id,
    ...(region === undefined ? {} : { region }),
    props: statedPartProps(width),
    text: parts.map((one) => one.text).join(""),
    style: styleOf("divider"),
    runs: parts,
  });
}

export const SELECTOR_MARK = " \u25be";

/**
 * Which conversation the Transcript selector names, before anything fits it.
 *
 * The whole name, which is what a frame still measuring should be told: it is
 * the longest this control can be, and a pass asking how much room the column
 * wants should not be answered with a name already given up for a width that
 * pass has not established.
 */
export function selectorName(view: ReplView): string {
  if (view.state.route.session === undefined) {
    return "";
  }
  const turns = chronology(view.model, view.live);
  const display = sessionDisplayForFilter(turns, view.state.route.session, true);
  return `${display.agent} · ${display.name}`;
}

export function selectorRoomOf(widths: ReplMeasuredWidths | undefined): number | undefined {
  return widths === undefined
    ? undefined
    : Math.max(0, headerRoomOf("transcript", widths) - "Clear".length - LABEL_ROOM - TAB_GAP);
}
export function configureLabelOf(view: ReplView): string | undefined {
  const reading = view.live.sidekick;
  if (reading === undefined || reading.refusal !== undefined || !reading.current) {
    return undefined;
  }
  return configurationButtonLabel(view.state.configuring, reading);
}

/**
 * Every key one header group names, with a trailing `*` standing for a run.
 *
 * The breadcrumb's ancestors are as many as the scopes somebody selected, so
 * the trail cannot be a fixed list of keys. A `*` names the run instead, and it
 * expands in the order the rows were described — which is the order the trail
 * reads in. Asked of what is actually there, so a reading with no nested scope
 * contributes no ancestor and the row is the row it has always been.
 */
function headerKeysOf(
  keys: readonly string[],
  described: readonly { readonly key: string }[],
): readonly string[] {
  return keys.flatMap((key) => {
    if (!key.endsWith("*")) {
      return [key];
    }
    const prefix = key.slice(0, -1);
    const found: string[] = [];
    for (const one of described) {
      if (one.key.startsWith(prefix) && !found.includes(one.key)) {
        found.push(one.key);
      }
    }
    return found;
  });
}

/** Which measured width one staged header's row is built to. */
function headerRoomOf(id: string, widths: ReplMeasuredWidths): number {
  const inset = id === "conversation" ? TAB_INSET : WORKSPACE_LIST_GUTTER;
  const pane =
    id === "work" ? widths.surface : id.startsWith("transcript") ? widths.list : widths.inspection;
  return pane - inset - WORKSPACE_LIST_GUTTER;
}

/**
 * Each staged header as the one row it would have to be, and the room it has.
 *
 * Fitted by the preparation against the width the engine measured for it: a
 * header whose two groups need more than that row is drawn as two rows
 * instead, which is a row of the pane's own body rather than an overlap, a
 * shortened label or a control left out.
 *
 * The texts are the ones the descriptions carry, read from a pass that has
 * described them — never spelled a second time here, which is how the row that
 * is measured and the row that is drawn stay the same row.
 */
export function workspaceHeaderLines(
  view: ReplView,
  context: ReplPresentationContext,
  widths: ReplMeasuredWidths,
): readonly {
  readonly key: string;
  readonly text: string;
  readonly room: number;
}[] {
  if (staged(view) === undefined) {
    return [];
  }
  const screen = described(view, context);
  // What each row would draw, answered by the same function the measuring pass
  // asks: a row whose characters all mean one thing carries no runs, and a map
  // built from runs alone would read those rows as empty.
  const text = new Map(
    screen.rows.map((one) => {
      const read = readDescription(one.description);
      const text = measurementTextOf(read.component, read.input);
      return [one.key, one.key === "work:follow" || statedButton(one.key) ? text + " " : text];
    }),
  );
  const present = (keys: readonly string[]): readonly string[] =>
    keys.filter((key) => {
      const value = text.get(key);
      return value !== undefined && value !== "";
    });
  const said = (keys: readonly string[], gap: number): string =>
    keys.map((key) => text.get(key) ?? "").join(" ".repeat(gap));

  const lines: { key: string; text: string; room: number }[] = [];
  for (const header of WORKSPACE_HEADERS) {
    // Its placement gives up cells instead of taking a second row.
    if (header.id === "transcript") {
      continue;
    }
    const leftKeys = present(headerKeysOf(header.left, screen.rows));
    const rightKeys = present(headerKeysOf(header.right, screen.rows));
    if (leftKeys.length === 0 || rightKeys.length === 0) {
      continue;
    }
    const room = headerRoomOf(header.id, widths);
    if (header.id === "tray") {
      if (room < 1) {
        continue;
      }
      // The buttons' fill after their labels is a cell of the row, and so is
      // the place kept for **Answer Sidekick** while nothing is asked: a name
      // fitted without it would move the loop button when a question arrives.
      const named = (key: string): string => {
        const said = text.get(key) ?? "";
        return statedButton(key) ? said : `${said} `;
      };
      const answer = answerAmongControls(widths) ? [` ${ANSWER_SIDEKICK} `] : [];
      const left = [
        ...leftKeys.filter((key) => key !== "sidekick:answer").map(named),
        ...answer,
      ].join(" ".repeat(BUTTON_GAP));
      lines.push({
        key: "header:tray",
        // Two gaps, not one: the spacer between the groups has one on each side.
        text: `${left}${" ".repeat(header.gap * 2)}${rightKeys.map(named).join(" ".repeat(header.gap))}`,
        room,
      });
      continue;
    }
    const left = said(leftKeys, header.gap);
    const right = said(rightKeys, header.gap);
    const roundTabs = rightKeys.filter((key) => key.startsWith("round-tab:")).length;
    const gapCells = roundTabs ? (roundTabs - 1) * (ROUND_TAB_GAP - header.gap) : header.gap * 2;
    if (room < 1) {
      continue;
    }
    lines.push({
      key: `header:${header.id}`,
      // Two gaps, not one: the drawn row is the left group, the spacer that
      // takes what is over, and the right group, and the engine puts its gap on
      // both sides of that spacer. A text that counted one of them would say a
      // row fits in the one case where it is exactly one gap too wide, and the
      // engine would then squeeze a fitted label onto a fraction of a cell.
      // The nested Round tabs use their own gap in place of the header gap.
      text: `${left}${" ".repeat(gapCells)}${right}`,
      room,
    });
  }
  return Object.freeze(lines);
}

/**
 * The staged workspace composition's boxes, from the same classified rows.
 *
 * One identity row, the body, and below it one compact History row carrying the
 * contextual actions. The wide and medium profiles give
 * the body three columns — the Transcript of agent work, the Round pane with
 * its Draft, and Bindings/Sidekick with the tray above its composer. The narrow
 * profile routes one outlet instead and puts the controls between outlets in the
 * identity row: the surface it is not showing is in no cell, no frame map and no
 * target.
 *
 * The same measured bodies and windows the ordinary composition publishes, so
 * preparation, admission and fitting read them by the same names.
 */
function workspacePresentation(input: {
  readonly view: ReplView;
  readonly context: ReplPresentationContext;
  readonly descriptions: readonly ReplDescription<ReplAction>[];
  readonly candidates: readonly ReplCandidate[];
  readonly rail: ReplPreparedRail | undefined;
  readonly listColumn: (
    region: ReplRegion,
    fixedSlot: ReplSlot,
    rowSlot: ReplSlot,
    window: string,
    rows?: number,
    room?: number,
    belowSlot?: ReplSlot,
  ) => readonly ReplBox[];
  readonly chatColumn: (region: ReplRegion) => readonly ReplBox[];
  readonly viewports: ReplViewportSlot[];
  readonly regions: { region: ReplRegion; id: string }[];
  readonly contents: { region: ReplRegion; id: string; kind: "pane" | "body" }[];
}): ReplPresentation {
  const { view, context, descriptions, candidates, rail, viewports, regions, contents } = input;
  const size = view.size;
  const profile = profileFor(size);
  const outlet = profile === "narrow";
  const of = (slot: ReplSlot): readonly ReplCandidate[] =>
    candidates.filter((candidate) => candidate.slot === slot);
  const byKey = (key: string): readonly ReplCandidate[] =>
    candidates.filter((candidate) => candidate.key === key);
  const startingWith = (prefix: string): readonly ReplCandidate[] =>
    candidates.filter((candidate) => candidate.key.startsWith(prefix));
  let inlineFields: { id: string; field: ReplDescribedView<ReplAction> }[] | undefined;
  const inlineField = (candidate: ReplCandidate, region: ReplRegion, room?: number): ReplBox => {
    const field = rowBox(candidate, region, room);
    if (context.measuring && candidate.field !== undefined) {
      (inlineFields ??= []).push({ id: field.id, field: candidate.field });
    }
    return field;
  };
  /** One part of a row, exactly as wide as what it says. */
  const part = (
    candidate: ReplCandidate,
    region: ReplRegion | undefined,
    surface?: number,
  ): ReplBox =>
    box({
      id: region === undefined ? `box:${candidate.key}` : `box:${region}:${candidate.key}`,
      key: candidate.key,
      region,
      // Fixed panel labels contain only single-cell glyphs; fit can leave fractional widths.
      props:
        candidate.key === "work:follow" || statedButton(candidate.key)
          ? { ...statedPartProps(candidate.text.length + 1), bg: BUTTON_PROPS.bg }
          : candidate.style.control === "tab" && singleCells(candidate.text)
            ? statedPartProps(candidate.text.length)
            : candidate.button === true
              ? BUTTON_PROPS
              : candidate.key.startsWith("footer:")
                ? statedPartProps(candidate.text.length)
                : fittedPartProps(surface),
      text: candidate.text,
      control: candidate.control,
      style: candidate.style,
      runs: candidate.runs,
    });
  const spacer = (id: string, region: ReplRegion): ReplBox =>
    box({ id, region, props: SPACER_PROPS });
  const header = REPL_PALETTE.paneHeaderSurface;
  /** ASCII tab and draft labels occupy one terminal cell per character. */
  const statedCells = (one: ReplCandidate): number | undefined =>
    one.key === "transcript:filter:label" && context.selector !== undefined
      ? context.selector.cells
      : (one.key.startsWith("draft:") ||
            one.key.startsWith(DOCUMENT_CONTROL) ||
            one.key.startsWith(DOCUMENT_PASSAGE_CONTROL) ||
            one.key === "transcript:sessions" ||
            one.key === "transcript:transcript" ||
            one.key === "transcript:filter:clear" ||
            one.key === "transcript:jump" ||
            one.key === "work:back" ||
            one.key.startsWith("work:receipt:")) &&
          typeof one.text === "string"
        ? one.text.length
        : one.key === "transcript:selector" && context.selector !== undefined
          ? context.selector.cells + LABEL_ROOM
          : undefined;
  const parts = (keys: readonly string[], region: ReplRegion, surface?: number): ReplBox[] =>
    keys.flatMap((key) =>
      byKey(key).map((one) => {
        const cells = statedCells(one);
        return cells === undefined
          ? part(one, region, surface)
          : box({
              id: `box:${region}:${one.key}`,
              key: one.key,
              region,
              props: {
                ...statedPartProps(cells),
                ...(ROUND_BUTTONS.has(one.key) ||
                one.key.startsWith(DOCUMENT_CONTROL) ||
                one.key.startsWith(DOCUMENT_PASSAGE_CONTROL)
                  ? { bg: BUTTON_PROPS.bg }
                  : {}),
              },
              text: one.text,
              control: one.control,
              style: one.style,
              runs: one.runs,
            });
      }),
    );

  /**
   * One staged header, in the one row it fits or the two rows it needs.
   *
   * Two rows keep the groups in their order — the left group's row first, the
   * right group's row under it, still at the trailing edge — so nothing moves
   * out from under a reader who learned where it was at a wider size. The
   * second row is a row of this pane, which is what makes it measured rather
   * than an overlay.
   */
  const headerRows = (
    id: string,
    region: ReplRegion,
    surface: number,
    inside = 0,
  ): readonly ReplBox[] => {
    const rows = headerParts(id, region, surface, inside);
    if (rows.length === 0) {
      return rows;
    }
    if (id === "work") {
      // The tabs end the last of its rows, however many the title takes.
      const tabs = of("round-tabs");
      return [
        ...rows,
        headingDivider(
          `${rows[0].id}:open`,
          region,
          inside,
          tabs,
          () => ROUND_TAB_GAP,
          inside - WORKSPACE_LIST_GUTTER - ROUND_TABS_CELLS,
        ),
      ];
    }
    if (id !== "transcript" && id !== "conversation") {
      return rows;
    }
    const spec = WORKSPACE_HEADERS.find((one) => one.id === id);
    const tabs = headerKeysOf(spec?.left ?? [], candidates).flatMap(byKey);
    const asking = id === "conversation" && tabs.length > 1 && sidekickTabMarked(view, context);
    const line = headingDivider(
      `${rows[0].id}:open`,
      region,
      inside,
      tabs,
      (at) => (asking && at === 0 ? 0 : (spec?.gap ?? 0)),
      id === "transcript" && byKey(FOLD_BUTTON).length > 0
        ? foldPlacement(inside).inset
        : TAB_INSET,
    );
    return [rows[0], line, ...rows.slice(1)];
  };
  /** Where the tabs and the fold button stand in a Transcript column this wide. */
  const foldPlacement = (inside: number) =>
    conversationTabsPlacement(
      inside,
      headerKeysOf(WORKSPACE_HEADERS[0].left, candidates)
        .flatMap(byKey)
        .reduce((cells, one) => cells + one.text.length, 0),
    );
  const headerParts = (
    id: string,
    region: ReplRegion,
    surface: number,
    inside: number,
  ): readonly ReplBox[] => {
    const spec = WORKSPACE_HEADERS.find((header) => header.id === id);
    if (spec === undefined) {
      return [];
    }
    const left = parts(headerKeysOf(spec.left, candidates), region, surface);
    const right = parts(headerKeysOf(spec.right, candidates), region, surface);
    if (id === "work" && sidesShown(view)) {
      // One title stands over both sides, and the Round's status reads on from it.
      const status = right.findIndex((one) => one.key === "work:state");
      if (status >= 0) {
        left.push(...right.splice(status, 1));
      }
    }
    if (id === "transcript" && right.length > 0) {
      const placement = foldPlacement(inside);
      return [
        box({
          id: `box:${region}:header`,
          region,
          props: workspaceHeaderProps(surface, 0, placement.inset, placement.end),
          children: [
            ...left,
            spacer(`box:${region}:header:space`, region),
            // Unfilled until it has focus, so it never reads as a second Back.
            ...right.map((one) => box({ ...one, props: statedPartProps(placement.fold) })),
          ],
        }),
      ];
    }
    if (id === "tray") {
      if (left.length === 0 && right.length === 0) {
        return [];
      }
      const filled = (group: readonly ReplBox[]): readonly ReplBox[] =>
        group.map((one) =>
          one.key === "sidekick:answer" ? one : box({ ...one, props: BUTTON_PROPS }),
        );
      const among = answerAmongControls(context.widths);
      return [
        box({
          id: "box:tray:controls",
          region,
          props: partsRowProps(
            1,
            spec.gap,
            context.widths === undefined || headerRoomOf("tray", context.widths) < 1
              ? undefined
              : headerRoomOf("tray", context.widths),
          ),
          children: [
            box({
              id: "box:tray:settings",
              region,
              props: fittedRowProps(BUTTON_GAP),
              children: filled(left.filter((one) => among || one.key !== "sidekick:answer")),
            }),
            spacer("box:tray:controls:space", region),
            ...filled(right),
          ],
        }),
      ];
    }
    if (left.length === 0 && right.length === 0) {
      return [];
    }
    const tabs = right.filter((one) => one.key?.startsWith("round-tab:"));
    if (tabs.length > 0) {
      right.splice(
        right.length - tabs.length,
        tabs.length,
        box({ id: "box:round-tabs", region, props: fittedRowProps(ROUND_TAB_GAP), children: tabs }),
      );
    }
    const cellsOf = (one: ReplBox): number =>
      one.id === "box:round-tabs" ? ROUND_TABS_CELLS : (one.text ?? "").length + 1;
    const rightCells = right.reduce((sum, one) => sum + cellsOf(one) + spec.gap, 0);
    // The mark takes the cells between this tab and the next, so no tab moves
    // when a question arrives or goes.
    if (id === "conversation" && left.length > 1 && sidekickTabMarked(view, context)) {
      left.splice(
        0,
        2,
        box({
          id: `box:${region}:tab:asking`,
          region,
          props: fittedRowProps(0),
          children: left.slice(0, 2),
        }),
      );
    }
    // The ids the accepted frame published, so a header that still fits one row
    // is the same box it always was. The tray is a row of its own block rather
    // than a pane heading, so it keeps that block's inset instead of a
    // heading's.
    const first =
      id === "conversation"
        ? TAB_ROW
        : id === "transcript-filter"
          ? `box:${region}:${id}`
          : `box:${region}:header`;
    const props = () =>
      workspaceHeaderProps(
        surface,
        spec.gap,
        id === "transcript" || id === "conversation" ? TAB_INSET : undefined,
      );
    if (id === "work" && view.roundDocument && context.widths && left.length > 1) {
      const room = headerRoomOf(id, context.widths);
      const rows: ReplBox[][] = [[]];
      let used = 0;
      for (const crumb of left) {
        const cells = (crumb.text ?? "").length + spec.gap;
        if (used && used + cells > room) {
          rows.push([]);
          used = 0;
        }
        rows[rows.length - 1].push(crumb);
        used += cells;
      }
      if (rows.length > 1) {
        if (used + rightCells > room) {
          rows.push([]);
        }
        return rows.map((crumbs, index) => {
          const key = index === 0 ? first : `${first}:trail:${index}`;
          return box({
            id: key,
            region,
            props: props(),
            children: [
              ...crumbs,
              spacer(`${key}:space`, region),
              ...(index === rows.length - 1 ? right : []),
            ],
          });
        });
      }
    }
    if (
      !(context.headers?.has(`header:${id}`) ?? false) ||
      left.length === 0 ||
      right.length === 0
    ) {
      return [
        box({
          id: first,
          region,
          props: tabs.length > 0 ? workspaceHeaderProps(surface, 0) : props(),
          children:
            tabs.length > 0
              ? [
                  box({
                    id: `${first}:title`,
                    region,
                    props: fittedRowProps(spec.gap),
                    children: left,
                  }),
                  spacer(`${first}:space`, region),
                  box({
                    id: `${first}:right`,
                    region,
                    props: fittedRowProps(spec.gap),
                    children: right,
                  }),
                ]
              : [...left, spacer(`${first}:space`, region), ...right],
        }),
      ];
    }
    const last = right.at(-1);
    if (
      id === "work" &&
      last?.id === "box:round-tabs" &&
      right.length > 1 &&
      context.widths !== undefined &&
      rightCells > headerRoomOf(id, context.widths)
    ) {
      return [left, right.slice(0, -1), [last]].map((group, index) => {
        const key = index === 0 ? first : `${first}:part:${index}`;
        const space = spacer(`${key}:space`, region);
        return box({
          id: key,
          region,
          props: props(),
          children: index === 0 ? [...group, space] : [space, ...group],
        });
      });
    }
    return [
      box({
        id: first,
        region,
        props: props(),
        children: [...left, spacer(`${first}:space`, region)],
      }),
      box({
        id: `${first}:second`,
        region,
        props: props(),
        children: [spacer(`${first}:second:space`, region), ...right],
      }),
    ];
  };

  /** The Transcript of agent work: its heading, and the reading under it. */
  const transcriptColumn = (
    region: ReplRegion,
    body: string,
    inside?: number,
  ): readonly ReplBox[] => {
    contents.push({ region, id: body, kind: "body" });
    const jump = byKey("transcript:jump");
    const totals = startingWith("transcript:usage-total:");
    return [
      ...headerRows("transcript", region, header, inside),
      ...headerRows("transcript-filter", region, REPL_PALETTE.chromeSurface),
      box({
        id: `${body}:gutter`,
        region,
        props: workspaceBodyProps(WORKSPACE_LIST_GUTTER, 0, inside),
        children: [
          box({
            id: body,
            region,
            props: paneContentProps(),
            children: input.listColumn(
              region,
              "sessions-fixed",
              "sessions",
              SESSIONS_WINDOW,
              undefined,
              context.widths?.listBody,
              "sessions-below",
            ),
          }),
        ],
      }),
      ...(jump.length === 0
        ? []
        : [
            box({
              id: `box:${region}:transcript:jump:row`,
              region,
              props: headerRowProps(0, REPL_PALETTE.transcriptPaneSurface),
              children: [
                spacer(`box:${region}:transcript:jump:space`, region),
                ...jump.map((one) => part(one, region, REPL_PALETTE.transcriptPaneSurface)),
              ],
            }),
          ]),
      ...(totals.length === 0
        ? []
        : [box({ id: `box:${region}:usage-gap`, region, props: partsRowProps(1, 0) })]),
      ...totals.map((one) =>
        box({
          id: `box:${region}:${one.key}:row`,
          region,
          props: workspaceHeaderProps(REPL_PALETTE.chromeSurface, 0),
          children: [box({ ...part(one, region), props: statedPartProps(one.text.length) })],
        }),
      ),
      ...byKey(USAGE_CONTROL).map((one) =>
        box({
          id: `box:${region}:${one.key}:row`,
          region,
          props: workspaceHeaderProps(REPL_PALETTE.chromeSurface, 0, TAB_INSET),
          children: [part(one, region)],
        }),
      ),
    ];
  };

  const actionNotice = (
    region: ReplRegion,
    owner: NonNullable<ReplState["refusalOwner"]>,
  ): ReplBox[] =>
    context.actionRefusal === undefined || (view.state.refusalOwner ?? "round") !== owner
      ? []
      : [
          box({
            id: `box:${owner}:refusal`,
            region,
            props: partsRowProps(1, 0),
            text: " " + context.actionRefusal,
            style: styleOf("failed-outcome"),
          }),
        ];

  /** Wrap a group of document or passage buttons across rows in the room available. */
  const controlRows = (
    items: readonly ReplCandidate[],
    idPrefix: string,
    region: ReplRegion,
    room: number | undefined,
    /** Which edge the buttons stand at: a footer's, or a body's right or left one. */
    align: "footer" | "body" | "left",
    leftInset = BODY_GUTTER,
  ): readonly ReplBox[] => {
    const rows: ReplCandidate[][] = [];
    const inset = align === "footer" ? 0 : leftInset;
    // A row that fills the footer has no cell for the gap after a spacer.
    const filled = (own: readonly ReplCandidate[]): boolean =>
      align === "footer" &&
      own.reduce((cells, one) => cells + one.text.length + WORKSPACE_DRAFT_GAP, 0) >
        (room ?? Infinity);
    let left = 0;
    for (const one of items) {
      const cells = one.text.length + WORKSPACE_DRAFT_GAP;
      const last = rows.at(-1);
      if (last === undefined || cells - WORKSPACE_DRAFT_GAP > left) {
        rows.push([one]);
        left = (room ?? Infinity) - inset - cells;
      } else {
        last.push(one);
        left -= cells;
      }
    }
    return rows.map((own, at) =>
      box({
        id: `${idPrefix}:${at}`,
        region,
        props:
          align === "footer"
            ? roundFooterRowProps(room)
            : partsRowProps(1, WORKSPACE_DRAFT_GAP, room),
        children: [
          align === "left"
            ? box({
                id: `${idPrefix}:${at}:inset`,
                region,
                props: statedPartProps(Math.max(0, inset - WORKSPACE_DRAFT_GAP)),
              })
            : filled(own)
              ? undefined
              : spacer(`${idPrefix}:${at}:space`, region),
          ...parts(
            own.map((one) => one.key),
            region,
          ),
        ].filter((one) => one !== undefined),
      }),
    );
  };

  /**
   * The document's buttons, in as many rows as the pane's width makes of them,
   * after the question they answer: at the start of their row where it fits.
   */
  const documentActions = (
    region: ReplRegion,
    room: number | undefined,
    /** The field the question is about, between it and the buttons. */
    asked: readonly ReplBox[],
  ): readonly ReplBox[] => {
    const question = startingWith("document:question:");
    const controls = startingWith(DOCUMENT_CONTROL);
    // Restore default takes a row of its own rather than moving the others.
    const restore = controls.filter((one) => one.key === DOCUMENT_RESTORE);
    const apart =
      restore.length > 0 &&
      controls.reduce((cells, one) => cells + one.text.length + WORKSPACE_DRAFT_GAP, 0) -
        WORKSPACE_DRAFT_GAP >
        (room ?? Infinity);
    if (question.length === 1 && context.documentQuestionBeside === true) {
      return [
        box({
          id: "box:document:actions:0",
          region,
          props: roundFooterRowProps(room),
          children: [
            ...parts([question[0]?.key ?? ""], region),
            spacer("box:document:actions:0:space", region),
            ...parts(
              controls.map((one) => one.key),
              region,
            ),
          ],
        }),
      ];
    }
    const gap = (id: string): readonly ReplBox[] =>
      documentTextSpacing(view.size) > 0
        ? [box({ id: `box:document:restore:${id}`, region, props: partsRowProps(1, 0) })]
        : [];
    return [
      ...question.map((one) =>
        box({
          id: `box:${one.key}`,
          region,
          props: roundFooterRowProps(room),
          children: parts([one.key], region),
        }),
      ),
      ...asked,
      ...(apart
        ? [
            ...(startingWith("document:notice:").length > 0 ? gap("above") : []),
            ...controlRows(restore, "box:document:restore", region, room, "footer"),
            ...gap("below"),
          ]
        : []),
      ...controlRows(
        apart ? controls.slice(restore.length) : controls,
        "box:document:actions",
        region,
        room,
        "footer",
      ),
    ];
  };

  const workColumn = (region: ReplRegion, body: string, inside?: number): readonly ReplBox[] => {
    const draft = of("draft");
    const editing = draft.length > 0;
    if (editing) {
      viewports.push({
        id: ROUND_EDITOR_BODY,
        region,
        window: DRAFT_WINDOW,
        owner: "viewport:draft",
      });
    }
    const document = documentVisible(view) ? view.live.document : undefined;
    const texted = of("document").length > 0;
    if (texted) {
      viewports.push({
        id: DOCUMENT_BODY,
        region,
        window: DOCUMENT_WINDOW,
        owner: "viewport:document",
      });
    }
    const room = context.widths?.surfaceBody;
    const focused = (focusClaim(view) ?? view.focused) === "footer:input";
    const footer = roundFooterWidth(inside) ?? room;

    if (!editing && document === undefined) {
      contents.push({ region, id: body, kind: "body" });
    }
    const opening = parts(["draft:new", "draft:waiting"], region);
    const controls = parts(["draft:pause", "draft:stop"], region);
    // An editor with no Round at work takes this row too.
    const bar =
      opening.length + controls.length === 0
        ? []
        : [...opening, spacer("box:round-bar:space", region), ...controls];
    const notice = actionNotice(region, "round");
    // The discard question stands at the start of the row its answers end, where both fit.
    const asked = byKey(DRAFT_DISCARD_QUESTION)[0];
    const askedBeside =
      asked !== undefined &&
      asked.text.length <=
        questionRoomBeside(
          footer ?? Infinity,
          [DRAFT_DISCARD_CANCEL, DRAFT_DISCARD_CONFIRM]
            .flatMap(byKey)
            .map((one) => one.text.length),
        );
    const spaced = workspaceActivitySpacing(size) > 0;
    const running = byKey("draft:running").length > 0;
    const sides = !editing && inside !== undefined && sidesShown(view);
    const bodyOf = (side: "reading" | "source", width: number | undefined): ReplBox => {
      const id = side === "source" ? SOURCE_BODY : body;
      return box({
        id: `${id}:gutter`,
        region,
        props: workspaceBodyProps(BODY_GUTTER, 0, width),
        children: [
          box({
            id,
            region,
            props: paneContentProps(),
            children: input.listColumn(
              region,
              "reading-fixed",
              side,
              side === "source" ? SOURCE_WINDOW : READING_WINDOW,
              undefined,
              side === "source" ? context.widths?.sourceBody : room,
            ),
          }),
        ],
      });
    };
    const sideOf = (id: string, title: string, width: number, divided: boolean): ReplBox => {
      const within = width - (divided ? 1 : 0);
      return box({
        id,
        region,
        props: sideProps(width, divided),
        children: [
          box({
            id: `${id}:heading`,
            region,
            props: headerRowProps(within, header),
            text: `${" ".repeat(BODY_GUTTER)}${title}`,
            style: styleOf("pane-heading"),
          }),
          box({ id: `${id}:gap`, region, props: partsRowProps(1, 0, within) }),
          bodyOf(divided ? "reading" : "source", within),
        ],
      });
    };
    const split = sideWidths(inside ?? 0);
    if (sides) {
      contents.push({ region, id: SOURCE_BODY, kind: "body" });
    }
    // Output below Source, its heading on the rule between them. Source's
    // height is stated from the measured pair, so both are whole rows.
    const stacked = (width: number): ReplBox => {
      const title = `${" ".repeat(BODY_GUTTER)}Output `;
      const rule = "─".repeat(Math.max(0, width - title.length));
      return box({
        id: ROUND_STACK,
        region,
        props: stackedProps(width, undefined),
        children: [
          box({
            id: SIDE_COLUMNS[0].id,
            region,
            props: stackedProps(width, context.sourceRows),
            children: [bodyOf("source", width)],
          }),
          box({
            id: SIDE_COLUMNS[1].id,
            region,
            props: stackedProps(width, undefined),
            children: [
              box({
                id: `${SIDE_COLUMNS[1].id}:heading`,
                region,
                props: partsRowProps(1, 0, width),
                text: title + rule,
                style: styleOf("pane-heading"),
                runs: tokenRuns([
                  { text: title, token: "pane-heading" },
                  { text: rule, token: "divider" },
                ]),
              }),
              bodyOf("reading", width),
            ],
          }),
        ],
      });
    };
    const reading = [
      ...headerRows("work", region, header, inside),
      sides && sidesBeside(view)
        ? box({
            id: "box:round-sides",
            region,
            props: sidesRowProps(inside),
            children: [
              sideOf(SIDE_COLUMNS[0].id, "Source", split.source, false),
              sideOf(SIDE_COLUMNS[1].id, "Output", split.output, true),
            ],
          })
        : sides
          ? stacked(inside)
          : bodyOf("reading", inside),
    ];
    const heading = document === undefined ? [] : documentName(document, footer);
    const open = byKey("document:open").length > 0;
    /** The instruction box, or its text alone while too little of the pane is left for the box. */
    const instructionBoxes = (
      region: ReplRegion,
      room: number | undefined,
      inset: number,
      visible: number,
    ): readonly ReplBox[] => {
      const boxed = visible >= INSTRUCTION_BOX_ROWS;
      const hint = byKey("document:passage:placeholder");
      return byKey(DOCUMENT_ASK_INPUT).map((one) => {
        const width = Math.max(INSTRUCTION_BOX_CELLS + 1, (room ?? 0) - inset);
        const typed = [
          // An empty field is its left padding and its caret, and the hint follows them.
          box({
            ...rowBox(
              one,
              region,
              hint.length > 0 ? 2 : boxed ? width - INSTRUCTION_BOX_CELLS : width,
            ),
            style: boxed ? styleOf("outlined-value") : one.style,
          }),
          ...hint.map((own) =>
            box({ ...rowBox(own, region, undefined), props: fittedRowProps(0) }),
          ),
        ];
        return box({
          id: "box:document:passage:instruction",
          region,
          props: partsRowProps(boxed ? INSTRUCTION_BOX_ROWS : 1, 0, room),
          children: [
            box({
              id: "box:document:passage:instruction:inset",
              region,
              props: statedPartProps(inset),
            }),
            ...(boxed
              ? [
                  box({
                    id: "box:document:passage:instruction:outline",
                    region,
                    props: instructionBoxProps(
                      (focusClaim(view) ?? view.focused) === DOCUMENT_ASK_INPUT,
                      width,
                    ),
                    children: typed,
                  }),
                ]
              : typed),
          ],
        });
      });
    };
    /** What a passage's request says, with its buttons at the right of it where they fit. */
    const passageWords = (region: ReplRegion, room: number | undefined): readonly ReplBox[] => {
      const beside = context.documentPassage?.beside === true;
      return startingWith("document:passage:said:").map((one, at) =>
        beside && at === 0
          ? box({
              id: "box:document:passage:said",
              region,
              props: partsRowProps(1, WORKSPACE_DRAFT_GAP, room),
              children: [
                box({ ...rowBox(one, region, undefined), props: fittedRowProps(0) }),
                spacer("box:document:passage:said:space", region),
                ...parts(
                  startingWith(DOCUMENT_PASSAGE_CONTROL).map((own) => own.key),
                  region,
                ),
              ],
            })
          : rowBox(one, region, room),
      );
    };
    const documentBodyChildren = (): readonly ReplBox[] => {
      const docBoxes = startingWith("document:value:").map((one) =>
        box({ ...rowBox(one, region, undefined), props: fittedRowProps(0) }),
      );
      const documentEditor = context.editors?.get(DOCUMENT_INPUT);
      const inlineGap = documentEditor?.inlineGap;
      const documentWidth =
        context.documentWidth ??
        (inside === undefined ? undefined : Math.max(1, inside - BODY_GUTTER));
      const passageGutter = documentEditor?.left === undefined ? 3 : -documentEditor.left;
      const trigger = documentEditor?.passageTrigger;
      if (trigger !== undefined) {
        const offered = [...byKey(DOCUMENT_PASSAGE_TRIGGER), ...byKey(DOCUMENT_QUESTION_TRIGGER)];
        const cells =
          offered.reduce((sum, one) => sum + one.text.length, 0) + Math.max(0, offered.length - 1);
        // Where no row of text follows the passage, the blank row under the text holds it.
        const below = trigger.trailing && documentTextSpacing(view.size) > 0;
        return [
          ...docBoxes,
          ...(offered.length === 0
            ? []
            : [
                box({
                  id: "box:document:passage:trigger",
                  region,
                  props: passageTriggerProps(
                    trigger.trailing && !below
                      ? Math.max(passageGutter, (documentWidth ?? 0) - cells)
                      : passageGutter,
                    below ? trigger.row + 1 : trigger.row,
                    cells,
                  ),
                  children: [
                    ...parts([DOCUMENT_PASSAGE_TRIGGER], region),
                    ...(offered.length < 2
                      ? []
                      : [
                          box({
                            id: "box:document:passage:trigger-gap",
                            region,
                            // Filled, or the document's own text shows between the buttons.
                            props: {
                              ...statedPartProps(1),
                              bg: terminalColour(REPL_PALETTE.applicationSurface),
                            },
                          }),
                          ...parts([DOCUMENT_QUESTION_TRIGGER], region),
                        ]),
                  ],
                }),
              ]),
        ];
      }
      if (inlineGap === undefined || inlineGap.rows <= 0) {
        return docBoxes;
      }
      const inlineBoxes = [
        ...instructionBoxes(region, documentWidth, passageGutter, inlineGap.rows),
        ...byKey("document:passage:notice").map((one) => rowBox(one, region, documentWidth)),
        ...passageWords(region, documentWidth),
        ...byKey("document:passage:more").map((one) => rowBox(one, region, documentWidth)),
        ...startingWith("document:passage:proposal:").map((one) =>
          rowBox(one, region, documentWidth),
        ),
        ...controlRows(
          context.documentPassage?.beside === true ? [] : startingWith(DOCUMENT_PASSAGE_CONTROL),
          "box:document:passage:actions",
          region,
          documentWidth,
          "body",
          passageGutter,
        ),
      ].slice(0, inlineGap.rows);
      if (inlineBoxes.length === 0) {
        return docBoxes;
      }
      const splitAt = Math.min(docBoxes.length, inlineGap.afterRow + 1);
      return [...docBoxes.slice(0, splitAt), ...inlineBoxes, ...docBoxes.slice(splitAt)];
    };
    return [
      ...(document !== undefined
        ? [
            box({
              id: "box:document:heading",
              region,
              props: headerRowProps(room, REPL_PALETTE.paneHeaderSurface),
              text: " ".repeat(BODY_GUTTER) + runText(heading),
              style: styleOf("pane-heading"),
              runs: tokenRuns([
                { text: " ".repeat(BODY_GUTTER), token: "control-room" },
                ...heading,
              ]),
            }),
            headingDivider("box:document:rule", region, inside ?? 0),
            ...(texted
              ? [
                  box({
                    id: "box:document:gutter",
                    region,
                    props: workspaceBodyProps(
                      BODY_GUTTER,
                      documentTextSpacing(view.size),
                      inside,
                      documentTextSpacing(view.size),
                    ),
                    children: [
                      box({
                        id: DOCUMENT_BODY,
                        region,
                        props: paneContentProps(),
                        children: [
                          box({
                            id: `${DOCUMENT_BODY}:input`,
                            key: DOCUMENT_INPUT,
                            control: true,
                            region,
                            props: paneContentProps(),
                            children: documentBodyChildren(),
                          }),
                        ],
                      }),
                    ],
                  }),
                  ...startingWith("document:notice:").map((one) =>
                    box({
                      id: `box:${one.key}`,
                      region,
                      props: partsRowProps(1, 0),
                      children: parts([one.key], region),
                    }),
                  ),
                  ...documentActions(
                    region,
                    footer,
                    document.savingTo === undefined
                      ? []
                      : instructionBoxes(
                          region,
                          footer,
                          DOCUMENT_QUESTION_INSET,
                          savePathRows(view.size),
                        ),
                  ),
                ]
              : []),
          ]
        : editing
          ? [
              box({
                id: "box:round-editor:heading",
                region,
                props: headerRowProps(room, REPL_PALETTE.paneHeaderSurface),
                text: fieldLabel(" New round draft"),
                style: styleOf("waiting"),
                runs: tokenRuns([
                  { text: "  ", token: "control-room" },
                  {
                    text: "New round draft",
                    token: focused ? "focused-title" : "waiting",
                  },
                ]),
              }),
              headingDivider("box:round-editor:rule", region, inside ?? 0),
              box({
                id: "box:round-editor:inset",
                region,
                props: workspaceBodyProps(1, 0, room),
                children: [
                  box({
                    id: "box:round-editor:outline",
                    region,
                    props: roundEditorOutlineProps(focused),
                    children: [
                      box({
                        id: ROUND_EDITOR_BODY,
                        region,
                        props: {
                          ...paneContentProps(),
                          bg: terminalColour(REPL_PALETTE.draftSurface),
                        },
                        children: [
                          box({
                            id: `${ROUND_EDITOR_BODY}:input`,
                            key: "footer:input",
                            control: true,
                            region,
                            props: paneContentProps(),
                            children: [
                              ...byKey("draft:placeholder"),
                              ...startingWith("draft:value:"),
                            ].map((one) =>
                              box({
                                ...rowBox(one, region, undefined),
                                props: fittedRowProps(0),
                              }),
                            ),
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
              ...(bar.length === 0 ? notice : []),
              ...(asked === undefined || askedBeside
                ? []
                : [
                    box({
                      id: "box:round-editor:question",
                      region,
                      props: roundFooterRowProps(footer),
                      children: parts([DRAFT_DISCARD_QUESTION], region),
                    }),
                  ]),
              box({
                id: "box:round-editor:actions",
                region,
                props: roundFooterRowProps(footer),
                children: [
                  ...(askedBeside ? parts([DRAFT_DISCARD_QUESTION], region) : []),
                  spacer("box:round-editor:actions:space", region),
                  ...parts(
                    [
                      "draft:format",
                      "draft:close",
                      "draft:send",
                      DRAFT_DISCARD_CANCEL,
                      DRAFT_DISCARD_CONFIRM,
                    ],
                    region,
                  ),
                ],
              }),
            ]
          : reading),
      ...(!open
        ? []
        : [
            box({ id: "box:document-row:rule", region, props: dividerRowProps() }),
            box({
              id: "box:document-row",
              region,
              props: roundFooterRowProps(footer),
              children: [
                ...parts(["document:name"], region),
                spacer("box:document-row:space", region),
                ...parts(["document:open"], region),
              ],
            }),
          ]),
      ...(!running
        ? []
        : [
            // Output ends on this rule, as it does on the controls' once settled.
            ...((spaced || sides) && !open
              ? [box({ id: "box:round-activity:rule", region, props: dividerRowProps() })]
              : []),
            box({
              id: "box:round-activity",
              region,
              props: roundFooterRowProps(footer),
              children: parts(["draft:running"], region),
            }),
            ...(spaced && notice.length === 0
              ? [box({ id: "box:round-activity:gap", region, props: partsRowProps(1, 0) })]
              : []),
          ]),
      ...(bar.length === 0
        ? []
        : [
            ...notice,
            ...(!running && !open
              ? [box({ id: "box:round-bar:divider", region, props: dividerRowProps() })]
              : []),
            // A settled Round's panels keep the rows its running status took, so
            // neither reading moves when it settles.
            ...(!running && !open && sides && roundPanelsShown(view)
              ? [
                  box({ id: "box:round-activity:reserved", region, props: partsRowProps(1, 0) }),
                  ...(spaced && notice.length === 0
                    ? [box({ id: "box:round-activity:gap", region, props: partsRowProps(1, 0) })]
                    : []),
                ]
              : []),
            box({
              id: ROUND_BAR,
              region,
              props: roundFooterRowProps(footer),
              children: bar,
            }),
          ]),
    ];
  };

  /** Bindings or the Sidekick: the tabs, the reading, and the tray below it. */
  const conversationColumn = (
    region: ReplRegion,
    body: string,
    inside?: number,
  ): readonly ReplBox[] => {
    const showing = showingSidekick(view);
    if (showing) {
      contents.push({ region, id: body, kind: "body" });
    }
    const room = context.widths?.body;
    const tray = [
      ...byKey(LOOP_BUTTON),
      ...byKey("sidekick:stop"),
      ...byKey("sidekick:send"),
      ...byKey("sidekick:start"),
    ];
    const held = staged(view);
    // One box per row this frame described, walked in description order so the
    // rows placed are exactly the rows the window admitted. A box per message
    // reports its whole rectangle even where the window clipped it, and the
    // row after it is then placed over the control below.
    const described = candidates.filter((one) => one.key.startsWith("queue:"));
    const removals = new Map(
      described.filter((one) => one.key.endsWith(":remove")).map((one) => [one.key, one]),
    );
    let named = false;
    const queueRows: ReplBox[] = [];
    for (const one of described) {
      if (one.key.endsWith(":remove")) {
        continue;
      }
      const remove = one.key.endsWith(":row:0")
        ? removals.get(one.key.slice(0, -":row:0".length) + ":remove")
        : undefined;
      const control = remove === undefined ? [] : [part(remove, region)];
      // The first text box this frame draws is the one the preparation asks
      // how wide a queued message's text may be; the rest carry their own ids.
      const heading = !named;
      if (heading) {
        named = true;
        contents.push({ region, id: QUEUE_TEXT, kind: "body" });
      }
      queueRows.push(
        box({
          id: `box:${region}:${one.key}:row`,
          region,
          props: partsRowProps(1, WORKSPACE_DRAFT_GAP, room),
          children: [
            // The room this row's text has, as a box of its own: what is left
            // once the engine has measured the control beside it, derived the
            // way the Draft's field is — a grown remainder is not always whole,
            // and measured it left this text 51.005859375 wide with the control
            // on a fraction of a cell. The control is still sized by its own
            // label. The row inside keeps the key, so its cell is drawn under
            // the node that owns it while this box stays measurable.
            box({
              id: heading ? QUEUE_TEXT : `box:${region}:${one.key}:text`,
              region,
              props:
                context.queueText === undefined ? SPACER_PROPS : statedPartProps(context.queueText),
              children: [rowBox(one, region, context.widths?.queue)],
            }),
            ...control,
          ],
        }),
      );
    }
    const queueViewport = `box:${QUEUE_WINDOW}:viewport`;
    // The rows this body draws besides its chat.
    const recovery = recoveryBoxes(startingWith("sidekick:recovery:"), region, room);
    const extras = byKey("sidekick:back").length + recovery.length;
    const allocation = trayAllocation(view, context, extras);
    if ((held?.queued.length ?? 0) > 0 && (allocation !== undefined || queueRows.length > 0)) {
      viewports.push(
        Object.freeze({
          id: queueViewport,
          region,
          window: QUEUE_WINDOW,
          owner: `viewport:${QUEUE_WINDOW}`,
        }),
      );
    }
    const plugin = view.tabBody;
    if (plugin?.list !== undefined) {
      viewports.push({
        id: SIDEKICK_TAB_VIEWPORT,
        region,
        window: SIDEKICK_TAB_WINDOW,
        owner: `viewport:${SIDEKICK_TAB_WINDOW}`,
      });
    }
    // The field's own node is the box its value rows are drawn in, so pointing
    // anywhere inside the edge reaches it and the edge says whether it holds focus.
    const composerRows = [
      ...byKey("sidekick:message:placeholder"),
      ...startingWith("sidekick:message:value:"),
    ];
    const composerHeight = messageValueRows(context).length;
    const composer =
      byKey("sidekick:message").length === 0
        ? []
        : [
            box({
              id: `box:${region}:sidekick:message:outline`,
              region,
              props: composerOutlineProps(
                (focusClaim(view) ?? view.focused) === "sidekick:message",
              ),
              children: [
                box({
                  id: `box:${region}:sidekick:message`,
                  key: "sidekick:message",
                  control: true,
                  region,
                  props: composerInputProps(composerHeight),
                  // Fitted rather than grown, so each row keeps its runs: the
                  // caret and the muted placeholder are drawn from them.
                  children: composerRows.map((one) =>
                    box({ ...rowBox(one, region, undefined), props: fittedRowProps(0) }),
                  ),
                }),
              ],
            }),
          ];
    const trayHeader = headerRows("tray", region, REPL_PALETTE.conversationSurface);
    const answer = answerAmongControls(context.widths) ? [] : byKey("sidekick:answer");
    const latest = byKey("sidekick:latest");
    const rule = (name: string, width?: number) =>
      box({ id: `${trayDivider(region)}:${name}`, region, props: dividerRowProps(width) });
    const divider = box({
      id: trayDivider(region),
      region,
      props: partsRowProps(TRAY_DIVIDER_ROWS, 0, inside),
      children: [
        ...(answer.length === 0 ? [] : [rule("start", WORKSPACE_LIST_GUTTER)]),
        ...answer.map((one) => part(one, region)),
        rule("line"),
        ...latest.map((one) => part(one, region)),
        ...(latest.length === 0 ? [] : [rule("tail", DIVIDER_TAIL_CELLS)]),
      ],
    });
    // The cue follows admission. The allocated viewport must still be present
    // in the earlier measurement, when neither a cue nor its rows are drawn.
    const showQueue = allocation !== undefined || queueRows.length > 0;
    const queueStatus = startingWith("queue-status:").map((one) => rowBox(one, region, room));
    const queueOverflow = byKey("queue-overflow").map((one) => rowBox(one, region, room));
    const queueShown = showQueue || queueStatus.length > 0;
    const queueGap = queueShown ? WORKSPACE_QUEUE_GAP : 0;
    // Recovery adds reading controls while the chat body grows. Keep its tray
    // on whole rows using the same admitted parts this manifest places.
    const trayRows =
      allocation?.tray ??
      (recovery.length > 0
        ? TRAY_DIVIDER_ROWS +
          trayHeader.length +
          queueStatus.length +
          queueRows.length +
          queueOverflow.length +
          queueGap +
          (composer.length === 0 ? 0 : composerHeight + COMPOSER_EDGES)
        : "fit");
    const tabColumn =
      plugin === undefined
        ? undefined
        : plugin.parts.flatMap((one): readonly ReplBox[] => {
            if (one.kind === "list") {
              const rows = of("plugin-list");
              const byOwner = new Map<string, ReplCandidate[]>();
              for (const candidate of rows) {
                const owner = context.tabList?.owners.get(candidate.key);
                if (candidate.key.startsWith(SIDEKICK_TAB_TRAILING) && owner !== undefined) {
                  const group = byOwner.get(owner) ?? [];
                  group.push(candidate);
                  byOwner.set(owner, group);
                }
              }
              return [
                box({
                  id: SIDEKICK_TAB_VIEWPORT,
                  region,
                  props: viewportProps(),
                  children:
                    context.widths === undefined
                      ? [
                          box({
                            id: SIDEKICK_TAB_PROBE,
                            region,
                            props: partsRowProps(1, 1),
                            children: [
                              box({ id: SIDEKICK_TAB_TEXT, region, props: SPACER_PROPS }),
                              ...(one.controls ?? []).map((control) =>
                                box({
                                  id: tabControlProbe(control.name),
                                  region,
                                  props: fittedPartProps(),
                                  text: controlText(tabText(control.label), "both"),
                                }),
                              ),
                            ],
                          }),
                        ]
                      : rows
                          .filter((candidate) => !candidate.key.startsWith(SIDEKICK_TAB_TRAILING))
                          .map((candidate) =>
                            box({
                              id: `box:${region}:${candidate.key}:row`,
                              region,
                              props: partsRowProps(1, 1, room),
                              children: [
                                box({
                                  id: `box:${region}:${candidate.key}:text`,
                                  region,
                                  props: statedPartProps(context.tabTextWidth ?? 0),
                                  children: [rowBox(candidate, region, context.tabTextWidth)],
                                }),
                                ...(byOwner.get(candidate.key) ?? []).map((control) => {
                                  const width = tabControlWidth(control.key, context.tabControls);
                                  return box({
                                    ...part(control, region),
                                    props: statedPartProps(width ?? 0),
                                  });
                                }),
                              ],
                            }),
                          ),
                }),
              ];
            }
            return byKey(tabPart(plugin.id, one.key)).map((candidate) =>
              one.kind === "field"
                ? inlineField(candidate, region, room)
                : rowBox(candidate, region, room),
            );
          });
    return [
      ...headerRows("conversation", region, header, inside),
      box({
        id: showing ? `${body}:gutter` : "box:inspection:reading:gutter",
        region,
        props: workspaceBodyProps(WORKSPACE_LIST_GUTTER, 0, inside),
        children: [
          box({
            id: showing ? body : "box:inspection:reading",
            region,
            props: paneContentProps(),
            children: [
              ...(tabColumn ?? input.chatColumn(region)),
              ...byKey("sidekick:back").map((one) =>
                buttonRow(one, region, room, CONTROL_ROOM.length),
              ),
              ...recovery,
            ],
          }),
        ],
      }),
      ...(showing
        ? actionNotice(region, plugin === undefined ? "sidekick" : `tab:${plugin.id}`)
        : []),
      ...(tray.length === 0 && composer.length === 0
        ? []
        : [
            box({
              id: "box:tray",
              region,
              props: workspaceBlockProps(trayRows, REPL_PALETTE.conversationSurface, 0, inside),
              // Waiting messages keep the shaded tray surface; the controls
              // and the input sit on the pane's own.
              children: [
                divider,
                ...(!queueShown
                  ? []
                  : [
                      box({
                        id: "box:tray:queue",
                        region,
                        props: trayPartProps(WORKSPACE_LIST_GUTTER, REPL_PALETTE.composerSurface),
                        children: [
                          ...queueStatus,
                          // A tray whose rows fit places them where the accepted screen
                          // has them. One that does not is a window of the rows it was
                          // allocated, whose room the engine measures like any other.
                          ...((held?.queued.length ?? 0) > 0 && showQueue
                            ? [
                                box({
                                  id: queueViewport,
                                  region,
                                  props: viewportProps(allocation?.queue ?? queueRows.length),
                                  children: queueRows,
                                }),
                              ]
                            : queueRows),
                          ...queueOverflow,
                        ],
                      }),
                      ...(queueGap === 0
                        ? []
                        : [
                            box({
                              id: "box:tray:queue:gap",
                              region,
                              props: partsRowProps(queueGap, 0),
                            }),
                          ]),
                    ]),
                box({
                  id: "box:tray:input",
                  region,
                  props: trayPartProps(WORKSPACE_LIST_GUTTER),
                  children: [...trayHeader, ...composer],
                }),
              ],
            }),
          ]),
    ];
  };

  const columns: ReplBox[] = [];
  if (outlet) {
    // One routed surface, and nothing else. The surface this route did not
    // select is described nowhere, so it is in no cell and no target map.
    regions.push({ region: "content", id: "box:content" });
    const routed = view.state.route.surface;
    const routedRows = showingSidekick(view)
      ? conversationColumn("content", SIDEKICK_BODY, size.columns)
      : routed === "sessions"
        ? transcriptColumn("content", SIDEBAR_BODY, size.columns)
        : workColumn("content", TRANSCRIPT_BODY, size.columns);
    columns.push(
      box({
        id: "box:content",
        region: "content",
        props: workspaceColumnProps(size.columns, REPL_PALETTE.applicationSurface, false),
        children: routedRows,
      }),
    );
  } else {
    const folded = sessionsFolded(view);
    const sessions = workspaceInsideWidth(workspaceTranscriptWidth(size, folded), false);
    const work = workspaceWorkWidth(size, folded);
    const conversation = workspaceConversationWidth(size, folded);
    regions.push(
      ...(folded ? [] : [{ region: "sidebar" as const, id: "box:sidebar" }]),
      { region: "transcript", id: "box:transcript" },
      { region: "inspection", id: "box:inspection" },
    );
    contents.push({ region: "transcript", id: "box:transcript:content", kind: "pane" });
    contents.push({ region: "inspection", id: "box:inspection:content", kind: "pane" });
    if (!folded) {
      columns.push(
        box({
          id: "box:sidebar",
          region: "sidebar",
          props: workspaceColumnProps(
            sessions,
            REPL_PALETTE.transcriptPaneSurface,
            false,
            workspaceHeadingGap(size),
          ),
          children: transcriptColumn("sidebar", SIDEBAR_BODY, sessions),
        }),
      );
    }
    columns.push(
      box({
        id: "box:transcript",
        region: "transcript",
        props: workspaceColumnProps(
          work,
          REPL_PALETTE.applicationSurface,
          !folded,
          workspaceHeadingGap(size),
          folded ? 1 : 0,
        ),
        children: [
          box({
            id: "box:transcript:content",
            region: "transcript",
            // Stated, so the width a header is fitted to is the width its row
            // has: a growing content box reports its own content instead.
            props: workspaceBodyProps(0, 0, workspaceInsideWidth(work, true)),
            children: workColumn("transcript", TRANSCRIPT_BODY, workspaceInsideWidth(work, true)),
          }),
        ],
      }),
      box({
        id: "box:inspection",
        region: "inspection",
        props: workspaceColumnProps(
          conversation,
          REPL_PALETTE.conversationSurface,
          true,
          workspaceHeadingGap(size),
        ),
        children: [
          box({
            id: "box:inspection:content",
            region: "inspection",
            props: workspaceBodyProps(0, 0, workspaceInsideWidth(conversation, true)),
            children: conversationColumn(
              "inspection",
              SIDEKICK_BODY,
              workspaceInsideWidth(conversation, true),
            ),
          }),
        ],
      }),
    );
  }

  // Whichever drawer is presented, through the one calculation both use.
  const rect = presentedRect(view, context);
  const [title] = of("drawer-title");
  if (rect !== undefined && title !== undefined) {
    const id = `box:${DRAWER_WINDOW}:viewport`;
    const configuring = presentedConfiguring(view) !== undefined;
    const kind = drawerKind(of("drawer-actions"), configuring);
    const form = kind === "form";
    viewports.push(
      Object.freeze({
        id,
        region: "drawer",
        window: DRAWER_WINDOW,
        owner: "viewport:drawer",
        ...(form ? { gutter: DRAWER_INSET } : {}),
      }),
    );
    regions.push({ region: "drawer", id: "box:drawer:layer" });
    const spaced = profileFor(size) !== "narrow" || permissionOpen(view);
    // The active tab already draws this edge. Leave the whole rule uncovered.
    const shared = configuring && rect.y === workspaceTopRows(size) + 1;
    const layer = shared ? { ...rect, y: rect.y + 1, height: rect.height - 1 } : rect;
    const more = context.admission.windows.get(DRAWER_WINDOW)?.more;
    columns.push(
      box({
        id: "box:drawer:layer",
        region: "drawer",
        props: drawerLayerProps(layer, context.capture, kind, shared),
        children: drawerFrame(
          configuring ? undefined : title,
          of("drawer-actions"),
          [
            ...(context.drawerHelp ?? []).map((text, at) =>
              box({
                id: `box:drawer:help:${at}`,
                region: "drawer",
                props: form
                  ? formRowProps(context.widths?.drawer)
                  : partsRowProps(1, 0, context.widths?.drawer),
                text,
                style: styleOf("metadata"),
              }),
            ),
            ...(form && spaced && (context.drawerHelp ?? []).length > 0
              ? [box({ id: "box:drawer:help:space", region: "drawer", props: rowProps(undefined) })]
              : []),
            box({
              id,
              region: "drawer",
              props: viewportProps(),
              children: drawerBoxes(of("drawer"), context.widths?.drawer, context.editors, form),
            }),
            ...(presentedConfiguring(view) === undefined
              ? []
              : [
                  box({
                    id: "box:configure:action-gap",
                    region: "drawer",
                    props: partsRowProps(1, 0),
                    text: more ? " ↓ more" : "",
                    style: styleOf("metadata"),
                  }),
                ]),
          ],
          context.widths?.drawer,
          spaced,
        ),
      }),
    );
  }

  // Last, so it is drawn over whatever is open and answers the pointer there.
  const [session] = byKey(DETAILS_SESSION);
  const [unsaved] = byKey(DETAILS_UNSAVED);
  const [unsavedNote] = byKey(DETAILS_UNSAVED_NOTE);
  const [leave] = byKey(DETAILS_EXIT);
  if (session !== undefined && leave !== undefined) {
    const infoRows = [session, unsaved, unsavedNote].filter(
      (one): one is NonNullable<typeof one> => one !== undefined,
    );
    const maxInside = Math.max(1, size.columns - TAB_INSET - 2);
    const inside = Math.min(
      maxInside,
      Math.max(...infoRows.map((one) => one.text.length), leave.text.length) + 1,
    );
    columns.push(
      box({
        id: DETAILS_LAYER,
        props: detailsProps(inside + 2, infoRows.length + 1 + 2),
        children: [
          ...infoRows.map((one) =>
            box({ ...part(one, undefined), props: statedPartProps(inside) }),
          ),
          box({
            ...part(leave, undefined),
            props: { ...statedPartProps(inside), bg: BUTTON_PROPS.bg },
          }),
        ],
      }),
    );
  }

  const button = byKey(DETAILS_BUTTON);
  const travel = [BACK_BUTTON, FORWARD_BUTTON].flatMap(byKey);
  const reopen = sessionsFolded(view)
    ? headerKeysOf(WORKSPACE_HEADERS[0].left, candidates).flatMap(byKey)
    : [];
  const timeline = context.timeline ?? timelineOf(view);
  const numbers = of("history-items").map((item) => rowBox(item, "footer", item.text.length));
  if (timeline.gap !== undefined && timeline.gap.cells > 0) {
    numbers.splice(
      timeline.gap.after,
      0,
      box({
        id: "box:history:gap",
        region: "footer",
        props: statedPartProps(timeline.gap.cells),
      }),
    );
  }
  const answer = byKey("footer:asked");
  if (answer.length > 0) {
    const used = timeline.items.reduce(
      (cells, item) => cells + historyCells(item.label),
      timeline.gap?.cells ?? 0,
    );
    const free = size.columns - TIMELINE_ANSWER_CELLS - used;
    numbers.push(
      ...(free < 1
        ? []
        : [box({ id: "box:history:free", region: "footer", props: statedPartProps(free) })]),
      ...answer.map((one) => part(one, "footer")),
    );
  }
  regions.push({ region: "footer", id: "box:footer" });
  const views = ["sessions:heading", "entries:heading", "surface:sidekick"].flatMap(byKey);
  const viewCells =
    views.reduce((cells, one) => cells + one.text.length, 0) +
    TAB_GAP * Math.max(0, views.length - 1) +
    (askingOutOfSight(view) && !showingSidekick(view) ? 0 : QUESTION_MARK.length) +
    WORKSPACE_LIST_GUTTER;
  const viewLine = headingDivider(
    "box:identity:open",
    undefined,
    size.columns,
    views,
    () => TAB_GAP,
    Math.max(0, size.columns - viewCells),
  );
  return {
    descriptions,
    ...(inlineFields === undefined ? {} : { inlineFields }),
    manifest: Object.freeze({
      profile,
      size: Object.freeze({ ...size }),
      root: box({
        id: "box:root",
        props: rootProps(size),
        children: [
          box({
            id: "box:identity",
            props: stackProps(workspaceBarRows(size)),
            children: [
              box({
                id: "box:identity:line",
                props: bandRowProps(REPL_PALETTE.chromeSurface),
                children: [
                  box({ id: "box:identity:gutter", props: statedPartProps(TAB_INSET) }),
                  ...button.map((one) => part(one, undefined)),
                  ...(travel.length > 0
                    ? [box({ id: "box:identity:gap:travel", props: statedPartProps(TAB_GAP) })]
                    : []),
                  // One filled block whatever either arrow can do, so nothing
                  // moves or changes shape when one becomes inactive.
                  ...travel.map((one) =>
                    box({
                      ...part(one, undefined),
                      props: { ...statedPartProps(TRAVEL_CELLS), bg: BUTTON_PROPS.bg },
                    }),
                  ),
                  ...reopen.flatMap((one) => [
                    box({ id: "box:identity:gap:reopen", props: statedPartProps(TAB_GAP) }),
                    box({
                      ...part(one, undefined),
                      props: { ...statedPartProps(one.text.length + 1), bg: BUTTON_PROPS.bg },
                    }),
                  ]),
                  box({ id: "box:identity:space", props: SPACER_PROPS }),
                  ...(outlet
                    ? [
                        box({
                          id: "box:identity:views",
                          props: viewSwitcherProps(REPL_PALETTE.chromeSurface),
                          children: [
                            ...["sessions:heading", "entries:heading"]
                              .flatMap(byKey)
                              .map((one) => part(one, undefined)),
                            box({
                              id: "box:identity:views:sidekick",
                              props: fittedRowProps(0),
                              children: [
                                ...byKey("surface:sidekick").map((one) => part(one, undefined)),
                                // Kept for the mark, so the views stay in place
                                // when a question or a failure arrives.
                                ...(askingOutOfSight(view) && !showingSidekick(view)
                                  ? []
                                  : [
                                      box({
                                        id: "box:identity:views:mark",
                                        props: statedPartProps(QUESTION_MARK.length),
                                        ...(failureMarked(view, context)
                                          ? {
                                              // In the cell the question's mark takes.
                                              text: FAILURE_MARK.trim(),
                                              style: styleOf("failed-outcome"),
                                              runs: tokenRuns([
                                                {
                                                  text: FAILURE_MARK.trim(),
                                                  token: "failed-outcome",
                                                },
                                              ]),
                                            }
                                          : {}),
                                      }),
                                    ]),
                              ],
                            }),
                          ],
                        }),
                      ]
                    : []),
                ],
              }),
              ...(outlet ? [viewLine] : []),
            ],
          }),
          box({ id: "box:body", props: bodyProps(false), children: columns }),
          box({
            id: "box:footer",
            region: "footer",
            props: stackProps(WORKSPACE_HISTORY_ROWS),
            children: [
              box({ id: "box:history:rule", region: "footer", props: dividerRowProps() }),
              box({
                id: "box:history",
                region: "footer",
                props: bandRowProps(REPL_PALETTE.historySurface),
                children: numbers,
              }),
            ],
          }),
        ],
      }),
      viewports: Object.freeze(viewports),
      actions: undefined,
      regions: Object.freeze(regions.map((region) => Object.freeze(region))),
      contents: Object.freeze(contents.map((content) => Object.freeze(content))),
      history: rail ?? EMPTY_BAND,
    }),
  };
}

/** The staged queue's messages as the lines its text column fits, or none. */
export function queueLinesOf(
  view: ReplView,
): readonly { readonly key: string; readonly text: string }[] | undefined {
  const workspace = staged(view);
  if (workspace === undefined || !showingSidekick(view)) {
    return undefined;
  }
  return workspace.queued.flatMap((message) =>
    message.text.split("\n").map((text) => ({
      key: `queue:${message.key}`,
      text: `${CONTROL_ROOM}${MARKER_ROOM}${text}`,
    })),
  );
}

/**
 * What the Round pane shows behind the Round editor.
 *
 * The open document until somebody chooses a Round over it, and again once it
 * is opened anew. The one reading of that choice: whether the pane draws the
 * document, and the destination Back and Forward record, both come from it.
 */
export function roundPaneChoice(
  state: ReplState,
  document: ReplDocumentReading | undefined,
): ReplRoundPaneChoice {
  return document !== undefined && state.documentLeft !== document.opening ? "document" : "round";
}

/** What making this choice changes: the Round editor closes, and the draft stays as it is. */
export function choosingRoundPane(
  document: ReplDocumentReading | undefined,
  choice: ReplRoundPaneChoice,
) {
  return {
    draftOpen: false,
    documentLeft: choice === "round" ? document?.opening : undefined,
  } as const;
}

/** Whether the Round pane's choice is the document: the draft covers it, and choosing a Round leaves it. */
function documentChosen(state: ReplState, document: ReplDocumentReading | undefined): boolean {
  return state.draftOpen !== true && roundPaneChoice(state, document) === "document";
}

/** Whether this frame draws the open document in the Round pane. */
export function documentVisible(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    documentChosen(view.state, view.live.document) &&
    !drawerBeside(view) &&
    (profileFor(view.size) !== "narrow" ||
      (view.state.route.surface === "entries" && !showingSidekick(view)))
  );
}

/** What choosing a Round changes: the draft and the document stay as they are, behind it. */
export function showingRound(document: ReplDocumentReading | undefined) {
  return choosingRoundPane(document, "round");
}

export function roundEditorVisible(view: ReplView): boolean {
  return (
    staged(view) !== undefined &&
    view.state.draftOpen === true &&
    (profileFor(view.size) !== "narrow" ||
      (view.state.route.surface === "entries" && !showingSidekick(view)))
  );
}

export type { ReplDrawerRef };

export function queueStatusLinesOf(
  view: ReplView,
): readonly { readonly key: string; readonly text: string }[] {
  const reason =
    (staged(view)?.queued.length ?? 0) > 0 ? staged(view)?.queueHeld?.reason : undefined;
  return [
    ...((staged(view)?.queued.length ?? 0) > 0
      ? [{ key: "queue-heading", text: CONTROL_ROOM + "Queue" }]
      : []),
    ...(reason === undefined ? [] : [{ key: "queue-hold", text: reason }]),
  ];
}
