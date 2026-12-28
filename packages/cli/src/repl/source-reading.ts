/**
 * One entry, as the thing a reader came to look at: what it produced, and the
 * source that produced it with what each part of it is doing.
 *
 * Private to this REPL. It takes a frozen model entry, whatever the session's
 * lifecycle reading currently says, and the live output of a run still going,
 * and answers one immutable list of logical lines. It measures nothing, draws
 * nothing and reads no context: a description asks it what to show and the
 * frame decides how wide that is.
 *
 * ## Output first, then source
 *
 * A reader opens an entry to see what it came to. The source is why it came to
 * that, and it is long — so the result is above it and both share one window,
 * which is what makes scrolling down from an answer into the reason for it one
 * movement rather than two panes to reconcile.
 *
 * ## Static syntax is not execution
 *
 * `inspectSource` says where the executable elements of a text are written. It
 * says nothing about whether any of them ran: a retained prefix shows the same
 * elements it always showed, and a cold process reconstructs no phase at all.
 * So an element acquires a phase only from an observation actually attributed
 * to it — matched on this entry, its lineage and its recorded source position —
 * and source nothing was observed in gets the rail that means *nothing was
 * observed here*, never a borrowed one.
 *
 * ## Generated source replaces, and keeps its own offsets
 *
 * An `<Evaluate>` that admitted a generated fragment shows that fragment where
 * its producer was written, because the producer is an implementation detail of
 * text the reader is being asked to read. The enclosure bytes stay exactly as
 * authored and only what they enclose is substituted, so the opening and
 * closing tags a reader sees are the ones in their file.
 *
 * The fragment is a *child region* rather than a splice: its offsets index its
 * own text, which is the only space its own recorded positions were ever
 * counted in. Splicing would renumber them and attribute its elements to the
 * wrong bytes of somebody else's file.
 */

import { formatSource, inspectSource, inspectSourceDraft } from "@executablemd/core";
import type { SourceElement } from "@executablemd/core";
import type { RoundPassage } from "./round-document.ts";
import type { ReplEntry, ReplGenerated, ReplScope } from "./model.ts";
import { executionRail, observedStates, retainedStates, statesKey } from "./execution-rail.ts";
import type { ReplExecutionRail, ReplRailRow, ReplStepStates } from "./execution-rail.ts";
import type { ReplLifecycleReading, ReplOccurrence } from "./lifecycle.ts";
import { styleOf } from "./presentation-style.ts";
import type { ReplPresentationRole, ReplRowStyle } from "./presentation-style.ts";
import { tokenRuns } from "./description.ts";
import type { ReplTokenRun } from "./description.ts";
import { sourceDocumentRuns, sourceRuns, trimLeadingBlankLines } from "./presentation-text.ts";
import { inertCommandText, styledCommandText, styledParts } from "./command-output.ts";
import { markdownLines, outputLines } from "./markdown.ts";
import type { ReplMarkdownLine, ReplMarkdownStore } from "./markdown.ts";
import { passageRows } from "./passage-rows.ts";
import type { ReplCommandChunk } from "./command-output.ts";
import type { TerminalPassage } from "@executablemd/core/host";
import { outputParts } from "./round-output.ts";
import type { ReplOutputBand } from "./round-output.ts";
import type { ReplOutputPart } from "./round-output.ts";

/** What this terminal draws for each phase, glyph and word together. */
const BADGES: Readonly<
  Record<
    "enter" | "active" | "waiting" | "exit" | "settled" | "failed",
    {
      readonly glyph: string;
      readonly word: string;
      readonly role: ReplPresentationRole;
    }
  >
> = Object.freeze({
  enter: Object.freeze({ glyph: "▶", word: "ENTER", role: "lifecycle-enter" }),
  active: Object.freeze({ glyph: "●", word: "ACTIVE", role: "lifecycle-active" }),
  waiting: Object.freeze({ glyph: "●", word: "WAITING", role: "lifecycle-waiting" }),
  exit: Object.freeze({ glyph: "◀", word: "EXIT", role: "lifecycle-exit" }),
  settled: Object.freeze({ glyph: "✓", word: "SETTLED", role: "lifecycle-settled" }),
  failed: Object.freeze({ glyph: "×", word: "FAILED", role: "lifecycle-failed" }),
});

/**
 * Every reading a badge can hold, so the stable status column is a measurement
 * rather than a guess.
 *
 * The widest is a cleanup wait, which is two readings at once; a frame reserves
 * for that and every phase-only change afterwards reuses the same reservation
 * and the same source cuts. Cancellation keeps this terminal's existing word
 * rather than acquiring a glyph the archive never gave it.
 */
export const READING_STATUSES: readonly string[] = Object.freeze([
  ...Object.values(BADGES).map((one) => `${one.glyph} ${one.word}`),
  `${BADGES.exit.glyph} ${BADGES.exit.word} · ${BADGES.waiting.glyph} ${BADGES.waiting.word}`,
  "cancelled",
]);

/** One line of a reading, before anything has been fitted to a width. */
export interface ReplReadingLine extends ReplMarkdownLine {
  /** Stable within one reading, so a window and a target agree on a row. */
  readonly key: string;
  readonly sourceSlice?: (from: number, to: number) => string;
  readonly instruction?: boolean;
  /** Whether this line starts the innermost step that failed, which marks its rail `×`. */
  readonly failure?: boolean;
  /** Which region this line is in, as a rail role. */
  readonly rail: ReplPresentationRole;
  /** How deeply nested the region is, counted from the entry's own source. */
  readonly depth: number;
  /**
   * The running step this line stands for, drawn across the reading's whole
   * width with the frame's own clock. Its text is empty: nothing in it is the
   * Round's, so nothing in it is copied.
   */
  readonly band?: ReplOutputBand;
  /**
   * What the element owning this line is doing, or none.
   *
   * Present on the first line of an observed element's opening delimiter and on
   * the first line of its closing one, and nowhere else: a badge on every
   * wrapped continuation would say the phase changed between two halves of one
   * tag.
   */
  readonly badge: readonly ReplTokenRun[] | undefined;
  readonly style: ReplRowStyle;
}

/** One captioned part of a reading. */
export interface ReplReadingSection {
  readonly caption: string;
  readonly captionStyle: ReplRowStyle;
  readonly lines: readonly ReplReadingLine[];
}

/** One entry's whole reading: what it produced, then what produced it. */
export interface ReplReading {
  readonly tab?: "source" | "output" | undefined;
  readonly output: ReplReadingSection;
  readonly commands?: readonly ReplReadingSection[];
  /** Why the entry failed, which ends everything it produced. */
  readonly failure?: readonly ReplReadingLine[];
  readonly source: ReplReadingSection;
}

/** Nothing to read. What a prefix that admitted no entry shows. */
export const NO_READING: ReplReading = Object.freeze({
  output: Object.freeze({
    caption: "No entry output recorded at this checkpoint.",
    captionStyle: styleOf("metadata"),
    lines: Object.freeze([]),
  }),
  source: Object.freeze({
    caption: "Source",
    captionStyle: styleOf("pane-heading"),
    lines: Object.freeze([]),
  }),
});

/**
 * One reading as the flat list of logical lines it is drawn as.
 *
 * Captions included, because a caption is a row of the reading rather than a
 * fixed heading above it: the two halves share one vertical window, so
 * scrolling from a result down into the source that produced it has to carry
 * the words that say which is which.
 */
export function readingLines(reading: ReplReading): readonly ReplReadingLine[] {
  if (reading.tab === "source") {
    return reading.source.lines;
  }
  return Object.freeze([
    ...(reading.tab === "output" && reading.output.caption === "Output"
      ? []
      : [caption("output", reading.output)]),
    ...reading.output.lines,
    ...(reading.commands ?? []).flatMap((section, index) => [
      caption(`command:${index}`, section),
      ...section.lines,
    ]),
    ...(reading.failure ?? []),
    ...(reading.tab === "output"
      ? []
      : [caption("source", reading.source), ...reading.source.lines]),
  ]);
}

function caption(key: string, section: ReplReadingSection): ReplReadingLine {
  return Object.freeze({
    key: `caption:${key}`,
    text: section.caption,
    runs: tokenRuns([{ text: section.caption, token: section.captionStyle.role }]),
    rail: "rail-pending",
    depth: 0,
    badge: undefined,
    style: section.captionStyle,
  });
}

/**
 * The exact source text and its kind (document or fragment) are the whole key:
 * inspection depends on those two inputs alone. A frame can reuse inspections
 * it already asked for or ones the previous frame left behind. Settling keeps
 * only what this frame asked for, and starts the next frame with an empty
 * set of requests.
 */
export function createSourceInspectionStore() {
  let previous = new Map<string, ReturnType<typeof inspectSource>>();
  let current = new Map<string, ReturnType<typeof inspectSource>>();
  let document:
    | {
        source: string;
        style: ReplRowStyle;
        outcomes: string;
        lines: readonly ReplReadingLine[];
      }
    | undefined;
  const commands = new WeakMap<
    object,
    {
      readonly text: string;
      readonly prefix: string;
      readonly style: ReplRowStyle;
      readonly lines: readonly ReplReadingLine[];
    }
  >();
  return {
    /**
     * A command's lines, held by the frozen record its text came from — its
     * chunk, or the entry's result — because every frame that shows them asks.
     */
    commandLines(owner: object, text: string, prefix: string, style: ReplRowStyle) {
      const held = commands.get(owner);
      if (
        held?.text === text &&
        held.prefix === prefix &&
        held.style.role === style.role &&
        held.style.selected === style.selected &&
        held.style.inspected === style.inspected
      ) {
        return held.lines;
      }
      const lines = commandLines(text, prefix, style);
      commands.set(owner, { text, prefix, style, lines });
      return lines;
    },
    settledSource(source: string, style: ReplRowStyle, steps?: ReplStepStates) {
      // Two entries can admit the same text and end differently, so what their
      // instructions completed with is part of what this reading is of.
      const outcomes = steps === undefined ? "" : statesKey(steps);
      if (
        document?.source !== source ||
        document.style.inspected !== style.inspected ||
        document.outcomes !== outcomes
      ) {
        document = { source, style, outcomes, lines: settledSource(source, style, steps) };
      }
      return document.lines;
    },
    inspect(text: string, kind: Parameters<typeof inspectSource>[1]) {
      const key = `${kind}\u0000${text}`;
      const read = current.get(key) ?? previous.get(key) ?? inspectSource(text, kind);
      current.set(key, read);
      return read;
    },
    settle() {
      previous = current;
      current = new Map();
    },
  };
}

export type ReplSourceInspectionStore = ReturnType<typeof createSourceInspectionStore>;

/** What a reading is being built for. */
export interface ReplReadingRequest {
  readonly tab?: "source" | "output" | undefined;
  readonly commandOutput?: readonly ReplCommandChunk[];
  readonly entry: ReplEntry;
  /** This session's observations, or an empty reading for a retained prefix. */
  readonly lifecycle: ReplLifecycleReading;
  readonly liveInstructions?: boolean;
  /** Text a run still going has emitted, or empty. */
  readonly live: string;
  /** Where command text lies in what that run has emitted. */
  readonly livePassages?: readonly TerminalPassage[];
  /** Where this entry's steps were when it closed in this process, if it did. */
  readonly closedSteps?: ReplLifecycleReading;
  /** Whether this reading is a retained position rather than the live head. */
  readonly inspected: boolean;
  /** Where the owner of this reading holds its formatted Output, if anywhere. */
  readonly formatted?: ReplMarkdownStore;
  readonly sourceInspections?: ReplSourceInspectionStore;
  /**
   * Whether the live head marks each running step where its Output stands, and
   * whether there is room to set those marks apart from the text beside them.
   */
  readonly bands?: { readonly gaps: boolean };
}

/** A saved receipt uses the settled document tabs and fitting of an entry. */
export function receiptReading(
  source: string,
  packet: string,
  tab: "source" | "output",
  formatted?: ReplMarkdownStore,
  inspections?: ReplSourceInspectionStore,
  verbatim = false,
): ReplReading {
  const style = styleOf("pane-heading");
  return {
    tab,
    output: {
      caption: "Output",
      captionStyle: style,
      lines:
        tab === "output" && verbatim
          ? plain(packet, "output", styleOf("output"), true)
          : tab === "output"
            ? written(packet, "output", styleOf("output"), formatted, true)
            : [],
    },
    source: tab === "source" ? documentSource(source, inspections) : NO_READING.source,
  };
}

function documentSource(
  source: string,
  inspections?: ReplSourceInspectionStore,
  inspected = false,
  steps?: ReplStepStates,
): ReplReadingSection {
  return {
    caption: "Source",
    captionStyle: styleOf("pane-heading"),
    lines: (inspections?.settledSource ?? settledSource)(
      source,
      styleOf("source", { inspected }),
      steps,
    ),
  };
}

/**
 * How far an entry's steps ran: what this process observes of it while it
 * runs, or else what its records retained — every command it finished, and,
 * once it settled, its instruction record.
 */
function entrySteps({ entry, lifecycle }: ReplReadingRequest): ReplStepStates {
  const terminal = entry.terminal;
  return terminal === undefined && lifecycle.entry === entry.key
    ? observedStates(lifecycle, entry.key, entry.scope.path)
    : retainedStates(terminal?.instructions, terminal?.status, {
        records: entry.records,
        path: entry.scope.path,
        source: entry.source,
      });
}

/**
 * One entry as output then source.
 *
 * The two halves are decided from the typed record, never from the text that
 * came out of it: a document whose own prose contains the word `failed` is
 * still output, and a root that closed `err` is a failure whatever it rendered.
 */
export function entryReading(request: ReplReadingRequest): ReplReading {
  const parts = request.tab === "source" ? [] : entryParts(request);
  // Text places its commands among it, and so does a running step. With
  // neither, the commands follow whatever the entry says about its outcome.
  const placed = parts.some((part) => part.kind !== "command");
  return Object.freeze({
    ...(request.tab === undefined ? {} : { tab: request.tab }),
    output:
      request.tab === "source"
        ? NO_READING.output
        : placed
          ? Object.freeze({
              caption: "Output",
              captionStyle: styleOf("pane-heading", { inspected: request.inspected }),
              lines: Object.freeze(partLines(request, parts)),
            })
          : outputSection(request),
    commands: Object.freeze(
      (placed ? [] : parts).flatMap((part) =>
        part.kind === "command"
          ? [
              Object.freeze({
                caption: `Command ${part.chunk.channel}`,
                captionStyle: styleOf("pane-heading", {
                  inspected: request.inspected,
                }),
                lines: commandPartLines(request, part.chunk, part.key),
              }),
            ]
          : [],
      ),
    ),
    failure: request.tab === "source" ? Object.freeze([]) : failureLines(request),
    source:
      request.tab === "source"
        ? documentSource(
            request.entry.source,
            request.sourceInspections,
            request.inspected,
            entrySteps(request),
          )
        : request.tab === "output"
          ? NO_READING.source
          : sourceSection(request),
  });
}

/** This entry's Output in document order, from its text, steps and commands. */
function entryParts(request: ReplReadingRequest): readonly ReplOutputPart[] {
  const { entry, lifecycle } = request;
  const terminal = entry.terminal;
  return outputParts({
    text: terminal === undefined ? request.live : terminal.output,
    passages: terminal === undefined ? request.livePassages : terminal.passages,
    base: terminal === undefined ? "output:live" : "output",
    // This process's observations until the entry closes, then what they were
    // when it closed: a root settles before its observations are put away.
    steps: lifecycle.entry === entry.key ? lifecycle : request.closedSteps,
    chunks: request.commandOutput ?? [],
    settled: terminal !== undefined,
    // Only the live head says what is running now. A retained position and a
    // settled Round say what happened.
    bands:
      request.bands !== undefined &&
      !request.inspected &&
      terminal === undefined &&
      lifecycle.entry === entry.key,
  });
}

/**
 * Output's lines: its text, each command's channels under their labels where
 * the command stands, and text the settled Round no longer holds, dimmed under
 * a label of its own.
 */
function partLines(
  request: ReplReadingRequest,
  parts: readonly ReplOutputPart[],
): readonly ReplReadingLine[] {
  const { inspected, formatted } = request;
  const lines: ReplReadingLine[] = [];
  const gaps = request.bands?.gaps === true;
  // A band is set apart from the text beside it by one blank row each way,
  // where the panel has room for that; two bands together need none between.
  let below: string | undefined;
  const push = (...more: readonly ReplReadingLine[]) => {
    if (below !== undefined && more.length > 0) {
      if (more[0].text !== "") {
        lines.push(gap(`band-gap:${below}:below`));
      }
      below = undefined;
    }
    lines.push(...more);
  };
  let withheld = false;
  /** The row the last command's final newline opened, while it is the last row. */
  let opened: string | undefined;
  for (const part of joined(parts)) {
    if (part.kind === "band") {
      withheld = false;
      // A short panel spends no row on the blank a command's last newline
      // leaves: the band below it already ends that command's lines. Blank
      // lines the command wrote itself are its own, and stay.
      if (!gaps && opened !== undefined && lines.at(-1)?.key === opened) {
        lines.pop();
      }
      opened = undefined;
      const last = lines.at(-1);
      if (gaps && last !== undefined && last.band === undefined && last.text !== "") {
        lines.push(gap(`band-gap:${part.key}:above`));
      }
      below = undefined;
      lines.push(
        Object.freeze({
          key: part.key,
          text: "",
          runs: [],
          rail: "rail-active",
          depth: 0,
          badge: undefined,
          style: styleOf("running-band"),
          band: part.band,
        }),
      );
      below = gaps ? part.key : undefined;
      continue;
    }
    if (part.kind === "command") {
      withheld = false;
      const written = commandPartLines(request, part.chunk, part.key);
      push(
        caption(part.key, {
          caption: `Command ${part.chunk.channel}`,
          captionStyle: styleOf("pane-heading", { inspected }),
          lines: [],
        }),
        ...written,
      );
      opened = part.chunk.text.endsWith("\n") ? written.at(-1)?.key : undefined;
      continue;
    }
    opened = undefined;
    const style = styleOf("output", { inspected });
    const read = output(
      part.text,
      part.passages,
      part.key,
      style,
      formatted,
      request.tab === "output",
    );
    if (part.withheld !== true) {
      withheld = false;
      push(...read);
      continue;
    }
    if (!withheld) {
      push(
        caption(`withheld:${part.key}`, {
          caption: "Not in the final output",
          captionStyle: styleOf("metadata", { inspected }),
          lines: [],
        }),
      );
    }
    withheld = true;
    // Keyed apart, so a copy of the Output leaves them out.
    push(
      ...read.map((one) => ({
        ...one,
        key: `withheld:${one.key}`,
        runs: dimmed(one.runs),
      })),
    );
  }
  return lines;
}

/**
 * Text that reads on from the text before it, nothing standing between them,
 * as one stretch under the first one's key: a step's place in the root's text
 * is where Output is cut, never where its Markdown breaks, so a paragraph or
 * the blank line between two is read as the unbroken text reads it.
 */
function joined(parts: readonly ReplOutputPart[]): readonly ReplOutputPart[] {
  const read: ReplOutputPart[] = [];
  for (const part of parts) {
    const last = read.at(-1);
    if (
      part.kind !== "text" ||
      last?.kind !== "text" ||
      (last.withheld === true) !== (part.withheld === true)
    ) {
      read.push(part);
      continue;
    }
    const shift = last.text.length;
    const passages: TerminalPassage[] = [...(last.passages ?? [])];
    for (const { start, end } of part.passages ?? []) {
      const before = passages.at(-1);
      // A passage cut where the text was is one passage again.
      if (before !== undefined && before.end === start + shift) {
        passages[passages.length - 1] = { start: before.start, end: end + shift };
      } else {
        passages.push({ start: start + shift, end: end + shift });
      }
    }
    read[read.length - 1] = {
      ...last,
      text: last.text + part.text,
      ...(passages.length === 0 ? {} : { passages }),
    };
  }
  return read;
}

/** A blank row that sets a band apart, which a short panel does without. */
function gap(key: string): ReplReadingLine {
  return Object.freeze({
    key,
    text: "",
    runs: [],
    rail: "rail-pending",
    depth: 0,
    badge: undefined,
    style: styleOf("output"),
  });
}

function commandPartLines(
  request: ReplReadingRequest,
  chunk: ReplCommandChunk,
  key: string,
): readonly ReplReadingLine[] {
  return heldCommandLines(
    request,
    chunk,
    chunk.text,
    key,
    styleOf("output", { inspected: request.inspected }),
  );
}

/**
 * What this entry produced.
 *
 * Text still arriving and the retained final result read under the same
 * heading, so nothing changes but the text when the Round settles. A root that
 * settled having rendered nothing is not an absence of information — it is the
 * outcome, which is said instead. A prefix that froze before any output is the
 * one reading that says nothing was recorded.
 */
function outputSection(request: ReplReadingRequest): ReplReadingSection {
  const { entry, live, inspected, formatted } = request;
  const terminal = entry.terminal;
  if (terminal === undefined) {
    // Still going. Its own emitted text, if any has arrived.
    if (live.length > 0 || request.liveInstructions === true) {
      return Object.freeze({
        caption: "Output",
        captionStyle: styleOf("pane-heading", { inspected }),
        lines: output(
          live,
          request.livePassages,
          "output:live",
          styleOf("output", { inspected }),
          formatted,
          // The Output reading is laid out as its settled document will be,
          // so no row moves when the Round settles.
          request.tab === "output",
        ),
      });
    }
    return Object.freeze({
      caption: "No entry output recorded at this checkpoint.",
      captionStyle: styleOf("metadata", { inspected }),
      lines: Object.freeze([]),
    });
  }
  if (terminal.output.length > 0) {
    return Object.freeze({
      caption: "Output",
      captionStyle: styleOf("pane-heading", { inspected }),
      lines: output(
        terminal.output,
        terminal.passages,
        "output",
        styleOf("output", { inspected }),
        formatted,
        request.tab === "output",
      ),
    });
  }
  // Settled with nothing rendered. The outcome is the reading, and it is read
  // from the recorded status rather than from any word in any prose.
  const outcome: ReplPresentationRole =
    terminal.status === "ok"
      ? "successful-outcome"
      : terminal.status === "err"
        ? "failed-outcome"
        : "waiting";
  const said = terminal.status === "cancelled" ? "cancelled" : `closed ${terminal.status}`;
  return Object.freeze({
    caption: "No rendered output.",
    captionStyle: styleOf("metadata", { inspected }),
    lines: plain(said, "output:outcome", styleOf(outcome, { inspected })),
  });
}

/**
 * Why this entry failed, and only where there is a reason to give.
 *
 * An `ok`, a cancellation and an entry that never settled have no reason to
 * show, and inventing text for them would describe a failure that did not
 * happen. It is apart from the Output because an entry can render something
 * and then fail, and the reason follows what it rendered and what its commands
 * wrote. A failed command's reason quotes what that command wrote, so it is
 * read as command text too.
 */
function failureLines(request: ReplReadingRequest): readonly ReplReadingLine[] {
  const { entry, inspected } = request;
  const terminal = entry.terminal;
  return terminal?.status === "err" && terminal.message !== undefined
    ? heldCommandLines(
        request,
        terminal,
        `failed: ${terminal.message}`,
        "output:reason",
        styleOf("failed-outcome", { inspected }),
      )
    : Object.freeze([]);
}

/**
 * Fit-ready lines for the caller text, entered invocations and their bodies.
 *
 * A passage read from a source is that source as written, and each of its rows
 * carries the rail of the step it belongs to. The running Prompt's reply is
 * that Prompt's, so it keeps the running rail.
 */
export function documentLines(
  passages: readonly RoundPassage[],
  formatted?: ReplMarkdownStore,
  reply?: string,
): readonly ReplReadingLine[] {
  return passages.flatMap((part) => {
    if (part.reply && reply === undefined) {
      return [];
    }
    const text = part.reply ? "Reply\n\n" + (reply ?? "") + "▍" : part.text;
    const call = part.invocation;
    const observed = observation(call);
    // The brackets say the call is running, so the reading repeats no
    // entered or active badge. A wait or an exit is still said beside it.
    const badge = (observed.closing ?? observed.opening).filter(
      (run) => run.token !== BADGES.enter.role && run.token !== BADGES.active.role,
    );
    const delimiter = call ?? part.closes;
    const { rail, offsets } = part;
    const lines =
      rail !== undefined && offsets !== undefined
        ? delimiterLines(plain(text, part.key, styleOf("source")), undefined)
        : delimiter
          ? delimiterLines(plain(text, part.key, styleOf("source")), delimiter, "source")
          : written(text, part.key, styleOf("output"), formatted, false, true);
    return lines.map((one, i) => {
      const at = offsets?.[i];
      const row = at === undefined ? undefined : rail?.row(at, one.text);
      const coloured =
        at === undefined || rail === undefined
          ? one.runs
          : railRuns(one.runs, (column, token) => rail.delimiter(at + column, token));
      const runs = row?.skipped === true ? dimmed(coloured) : coloured;
      return {
        ...one,
        key: part.lineKeys?.[i] ?? (i === 0 ? part.key : one.key),
        runs,
        ...(part.indent &&
          one.text && {
            text: part.indent + one.text,
            ...(one.table && {
              table: { ...one.table, prefix: part.indent.length + one.table.prefix },
            }),
            runs: tokenRuns([{ text: part.indent, token: "punctuation" }, ...runs]),
          }),
        // A row read from source is marked by its innermost running step,
        // which can be a command inside the call the breadcrumb follows.
        instruction: row === undefined ? i === 0 && part.instruction : row.mark === "running",
        badge: i === 0 && badge.some((run) => run.token !== "punctuation") ? badge : undefined,
        rail: part.reply ? ("lifecycle-active" as const) : observed.rail,
        ...(row && railOf(row)),
      };
    });
  });
}

/** A delimiter's lines, read as one tag so a closing bracket on a later line is found. */
function delimiterLines<Line extends ReplReadingLine>(
  lines: readonly Line[],
  call: ReplOccurrence | undefined,
  rest?: ReplPresentationRole,
): readonly Line[] {
  const runs = sourceDocumentRuns(lines.map((one) => one.text));
  return lines.map((one, index) => ({
    ...one,
    runs: stateBrackets(runs[index] ?? one.runs, call, rest),
  }));
}

/**
 * A delimiter's runs with its angle brackets in its call's state: cyan while
 * it runs, green once it returned and red when it failed. A pending or
 * cancelled call keeps the source's own colours, and `rest` replaces every
 * other role when the line is drawn in one. With no call observed, `recorded`
 * is what the entry's result says the instruction completed with, if anything.
 */
function stateBrackets(
  runs: readonly ReplTokenRun[],
  call: ReplOccurrence | undefined,
  rest?: ReplPresentationRole,
  recorded?: ReplPresentationRole,
): readonly ReplTokenRun[] {
  const state: ReplPresentationRole | undefined =
    call === undefined
      ? recorded
      : call.phase === "settled"
        ? "successful-outcome"
        : call.phase === "failed"
          ? "failed-outcome"
          : call.phase === "cancelled"
            ? undefined
            : "lifecycle-active";
  return tokenRuns(
    runs.map((run) => ({
      text: run.text,
      token: run.token === "xmd-delimiter" ? (state ?? run.token) : (rest ?? run.token),
    })),
  );
}

function written(
  text: string,
  prefix: string,
  style: ReplRowStyle,
  formatted: ReplMarkdownStore | undefined,
  settledDocument = false,
  terminalStyles = false,
): readonly ReplReadingLine[] {
  return unobserved(
    formatted?.lines(text, style.role, true, undefined, settledDocument, terminalStyles) ??
      markdownLines(text, style.role, true, settledDocument, terminalStyles),
    prefix,
    style,
  );
}

/** A Round's Output from its first line of text, with its command text as a terminal shows it. */
function output(
  text: string,
  passages: readonly TerminalPassage[] | undefined,
  prefix: string,
  style: ReplRowStyle,
  formatted: ReplMarkdownStore | undefined,
  settledDocument: boolean,
): readonly ReplReadingLine[] {
  const standing = passageRows(text, passages ?? []);
  const [first] = standing;
  if (first === undefined) {
    return written(trimLeadingBlankLines(text), prefix, style, formatted, settledDocument, true);
  }
  // The blank lines a command wrote are its own.
  const from = Math.min(text.length - trimLeadingBlankLines(text).length, first.start);
  const shown = text.slice(from);
  const placed = standing.map(({ start, end }) => ({ start: start - from, end: end - from }));
  return unobserved(
    formatted?.output(shown, style.role, settledDocument, placed) ??
      outputLines(shown, style.role, settledDocument, placed),
    prefix,
    style,
  );
}

/** A command's lines, from the store its reader holds where it holds one. */
function heldCommandLines(
  { sourceInspections }: ReplReadingRequest,
  owner: object,
  text: string,
  prefix: string,
  style: ReplRowStyle,
): readonly ReplReadingLine[] {
  return (
    sourceInspections?.commandLines(owner, text, prefix, style) ?? commandLines(text, prefix, style)
  );
}

/** What a command wrote, line by line, in the colours and weight it wrote it in. */
function commandLines(
  text: string,
  prefix: string,
  style: ReplRowStyle,
): readonly ReplReadingLine[] {
  const read = styledCommandText(text);
  let from = 0;
  return unobserved(
    read.text.split("\n").map((one) => {
      const runs = tokenRuns(styledParts(read, from, from + one.length, style.role));
      from += one.length + 1;
      return { text: one, runs };
    }),
    prefix,
    style,
  );
}

/** Display lines as reading lines nothing has been observed in. */
function unobserved(
  lines: readonly ReplMarkdownLine[],
  prefix: string,
  style: ReplRowStyle,
): readonly ReplReadingLine[] {
  return Object.freeze(
    lines.map((one, index) =>
      Object.freeze({
        key: `${prefix}:${index}`,
        ...one,
        rail: "rail-pending" as const,
        depth: 0,
        badge: undefined,
        style,
      }),
    ),
  );
}

/** Show the retained occurrence identified by a step location. */
export function stepReading(label: string, text: string): ReplReading {
  return {
    tab: "output",
    output: {
      caption: label,
      captionStyle: styleOf("pane-heading"),
      lines: plain(text, "step", styleOf("source")),
    },
    source: NO_READING.source,
  };
}

/**
 * A step opened from its breadcrumb, as Source reads it.
 *
 * The opening line's indentation is display only: every line is set back by
 * it, no further than its own left edge, and copying gives the authored line.
 * Its rail and brackets say nothing about how the step ran.
 */
export function breadcrumbReading(label: string, source: string): ReplReading {
  const authored = source.split("\n");
  const indent = /^[ \t]*/.exec(authored[0])?.[0].length ?? 0;
  const lines = authored.map((line) =>
    line.slice(Math.min(indent, /^[ \t]*/.exec(line)?.[0].length ?? 0)),
  );
  const display = lines.map(inertCommandText);
  const runs = sourceDocumentRuns(display);
  const style = styleOf("source");
  return {
    tab: "output",
    output: {
      caption: label,
      captionStyle: styleOf("pane-heading"),
      lines: lines.map((line, index) =>
        Object.freeze({
          key: `step:${index}`,
          text: display[index],
          runs: runs[index],
          ...(display[index] !== authored[index] && {
            sourceSlice: originalSlice(line, display[index], authored[index]),
          }),
          rail: "rail-pending" as const,
          depth: 0,
          badge: undefined,
          style,
        }),
      ),
    },
    source: NO_READING.source,
  };
}

/**
 * Display formatter indentation while keeping selections in the admitted text.
 *
 * Each row carries the rail of the step it belongs to, from the outcomes its
 * steps reached, and a step with an outcome has it in its angle brackets. The
 * record names opening delimiters by their offset in the admitted text and the
 * reader is drawn from the formatted text, so a formatter edit, which changes
 * only a line's prefix, moves every later cell on that line by the same amount.
 * A line whose escaped controls changed its width keeps source colours rather
 * than being coloured at a guessed column.
 */
function settledSource(
  source: string,
  style: ReplRowStyle,
  steps?: ReplStepStates,
): readonly ReplReadingLine[] {
  const formatted = formatSource(source);
  const original = source.split("\n");
  const lines = (formatted.ok ? formatted.value : source).split("\n");
  const display = lines.map(inertCommandText);
  const runs = sourceDocumentRuns(display);
  const rail =
    steps === undefined || original.length !== lines.length ? undefined : sourceRail(source, steps);
  let start = 0;
  return lines.map((line, index) => {
    const admitted = original[index];
    const text = display[index];
    const sourceSlice = text === admitted ? undefined : originalSlice(line, text, admitted);
    const at = start;
    start += admitted.length + 1;
    const shift = line.length - admitted.length;
    const row = rail?.row(at, admitted);
    const coloured =
      rail === undefined || text !== line
        ? runs[index]
        : railRuns(runs[index], (column, token) =>
            column < shift ? undefined : rail.delimiter(at + column - shift, token),
          );
    return {
      key: `src:${index}`,
      text,
      runs: row?.skipped === true ? dimmed(coloured) : coloured,
      ...(sourceSlice && { sourceSlice }),
      ...railOf(row),
      depth: 0,
      badge: undefined,
      style,
    };
  });
}

function sourceRail(source: string, steps: ReplStepStates): ReplExecutionRail | undefined {
  const read = inspectSource(source, "document");
  return read.ok
    ? executionRail(source, read.value, inspectSourceDraft(source, "document").fences, steps)
    : undefined;
}

/** A line's rail, and its mark where it starts the innermost running or failed step. */
function railOf(row: ReplRailRow | undefined) {
  return {
    rail: row?.rail ?? ("rail-pending" as const),
    ...(row?.mark === "running" && { instruction: true }),
    ...(row?.mark === "failed" && { failure: true }),
  };
}

/** Runs with each delimiter character in its step's colour, where it has one. */
function railRuns(
  runs: readonly ReplTokenRun[],
  roleAt: (column: number, token: ReplPresentationRole) => ReplPresentationRole | undefined,
): readonly ReplTokenRun[] {
  let column = 0;
  return tokenRuns(
    runs.flatMap((run) => {
      const from = column;
      column += run.text.length;
      const roles = [...run.text].map((_, at) => roleAt(from + at, run.token));
      return roles.every((role) => role === undefined)
        ? [run]
        : [...run.text].map((character, at) => ({
            text: character,
            token: roles[at] ?? run.token,
          }));
    }),
  );
}

/** A skipped row: its text read but not run. */
function dimmed(runs: readonly ReplTokenRun[]): readonly ReplTokenRun[] {
  return tokenRuns(runs.map((run) => ({ text: run.text, token: "inactive" })));
}

/** A formatter edit changes a line's prefix; an escaped control expands one code unit. */
function originalSlice(formatted: string, display: string, original: string) {
  // A structural prefix can format to an empty row. Selecting that row
  // still includes the admitted spaces, even though it has no glyph offsets.
  if (formatted.length === 0) {
    return () => original;
  }
  const added = formatted.length - original.length;
  const offsets: number[] = [];
  if (display !== formatted) {
    for (let at = 0; at < formatted.length; at++) {
      const cells = inertCommandText(formatted[at]).length;
      for (let cell = 0; cell < cells; cell++) {
        offsets.push(at);
      }
    }
    offsets.push(formatted.length);
  }
  function offset(at: number) {
    return at === 0 ? 0 : Math.max(0, (offsets[at] ?? at) - added);
  }
  return (from: number, to: number) => original.slice(offset(from), offset(to));
}

/** Text as lines nothing has been observed in. */
function plain(
  text: string,
  prefix: string,
  style: ReplRowStyle,
  copyOriginal = false,
): readonly ReplReadingLine[] {
  return Object.freeze(
    text.split("\n").map((original, index) => {
      const display = inertCommandText(original);
      return Object.freeze({
        key: `${prefix}:${index}`,
        text: display,
        runs: tokenRuns([{ text: display, token: style.role }]),
        ...(copyOriginal &&
          display !== original && {
            sourceSlice: originalSlice(original, display, original),
          }),
        rail: "rail-pending" as const,
        depth: 0,
        badge: undefined,
        style,
      });
    }),
  );
}

/**
 * The source this entry admitted, with what each part of it is doing.
 *
 * A refusal is not a blank pane: inspection refusing this text means the
 * scanner would refuse it too, and a reader looking at source the engine will
 * not accept needs to be told that rather than shown unmarked prose. The exact
 * text is still shown, because it is theirs.
 */
function sourceSection(request: ReplReadingRequest): ReplReadingSection {
  const { entry, inspected } = request;
  const lines: ReplReadingLine[] = [];
  const build = new Build(request, lines);
  build.region(entry.source, "document", entry.scope, undefined, 0, "src");
  return Object.freeze({
    caption: "Source",
    captionStyle: styleOf("pane-heading", { inspected }),
    lines: Object.freeze(lines),
  });
}

/** Where one element's phase and its rail came from. */
interface Observation {
  readonly rail: ReplPresentationRole;
  readonly opening: readonly ReplTokenRun[];
  readonly closing: readonly ReplTokenRun[] | undefined;
}

/** Source nothing has been observed in. Not a phase: an absence of one. */
const UNOBSERVED: Observation = Object.freeze({
  rail: "rail-pending",
  opening: Object.freeze([]),
  closing: undefined,
});

/**
 * One reading under construction.
 *
 * A class rather than a pile of threaded parameters because the recursion
 * carries six things through every generated child region and one of them — the
 * row counter — has to stay unique across all of them.
 */
class Build {
  readonly #request: ReplReadingRequest;
  readonly #lines: ReplReadingLine[];
  readonly #runningLeaves: ReadonlySet<string>;
  #next = 0;

  constructor(request: ReplReadingRequest, lines: ReplReadingLine[]) {
    this.#request = request;
    this.#lines = lines;
    const running = request.liveInstructions
      ? request.lifecycle.occurrences.filter(
          (call) => call.phase === "active" || call.phase === "exit",
        )
      : [];
    const parents = new Set(running.map((call) => call.parent));
    this.#runningLeaves = new Set(
      running.filter((call) => !parents.has(call.key)).map((call) => call.key),
    );
  }

  /**
   * One text as reading lines, recursing into the elements it is written with.
   *
   * `owner` is the scope whose recorded positions index this text, and
   * `generated` names the fragment this text *is* when it is one. The two
   * together are what an observation is matched on, which is why neither is
   * ever guessed from a name or a sibling.
   */
  region(
    text: string,
    kind: "document" | "fragment",
    owner: ReplScope | undefined,
    generated: string | undefined,
    depth: number,
    prefix: string,
  ): void {
    const read = this.#request.sourceInspections?.inspect(text, kind) ?? inspectSource(text, kind);
    if (!read.ok) {
      // The scanner refuses this text. Its exact bytes are still the reader's,
      // and the refusal is said rather than drawn as ordinary prose.
      this.#say(
        `this source cannot be read: ${read.error.message}`,
        "failed-outcome",
        UNOBSERVED.rail,
        depth,
        `${prefix}:refused`,
      );
      this.#plain(text, depth, UNOBSERVED.rail, prefix);
      return;
    }
    this.#elements(text, read.value, 0, text.length, owner, generated, depth, prefix);
  }

  /**
   * The elements written between two offsets, and the prose between them.
   *
   * Nesting comes from canonical interval containment and from nothing else —
   * not from a name, not from indentation, not from the order two tags happen
   * to appear in. An element whose whole span lies inside another's is that
   * one's child; one that merely follows it is its sibling.
   */
  #elements(
    text: string,
    elements: readonly SourceElement[],
    from: number,
    to: number,
    owner: ReplScope | undefined,
    generated: string | undefined,
    depth: number,
    prefix: string,
  ): void {
    let at = from;
    for (const [index, element] of elements.entries()) {
      const span = spanOf(element);
      if (span.start < from || span.end > to) {
        continue;
      }
      if (span.start < at) {
        // Inside one already emitted as a child of an earlier element.
        continue;
      }
      if (span.start > at) {
        this.#plain(
          text.slice(at, span.start),
          depth,
          UNOBSERVED.rail,
          `${prefix}:${index}:before`,
        );
      }
      this.#element(text, elements, element, owner, generated, depth, `${prefix}:${index}`);
      at = span.end;
    }
    if (at < to) {
      this.#plain(text.slice(at, to), depth, UNOBSERVED.rail, `${prefix}:tail`);
    }
  }

  /**
   * One element: its opening delimiter, what it encloses, its closing one.
   *
   * The rail runs the whole way through, continuations and generated children
   * included, because it says which region a row is in. The badge appears on
   * the first line of each delimiter only.
   */
  #element(
    text: string,
    elements: readonly SourceElement[],
    element: SourceElement,
    owner: ReplScope | undefined,
    generated: string | undefined,
    depth: number,
    prefix: string,
  ): void {
    // One reading per actual call, in the order they were observed, each in
    // its own source group. An element nothing was observed of is read once
    // and unobserved, which is the same shape with no call in it.
    const calls = this.#occurrences(element, owner, generated);
    if (calls.length === 0) {
      this.#call(text, elements, element, owner, generated, depth, prefix, undefined);
      return;
    }
    for (const [index, one] of calls.entries()) {
      this.#call(
        text,
        elements,
        element,
        owner,
        generated,
        depth,
        calls.length === 1 ? prefix : `${prefix}@${index}`,
        one,
      );
    }
  }

  /** One call of one element, as its delimiters and what they enclose. */
  #call(
    text: string,
    elements: readonly SourceElement[],
    element: SourceElement,
    owner: ReplScope | undefined,
    generated: string | undefined,
    depth: number,
    prefix: string,
    call: ReplOccurrence | undefined,
  ): void {
    const observed = observation(call);
    // A self-closing element has one delimiter, so whatever would have been
    // said beside its closing tag is said beside the only tag it has. Dropping
    // it would leave an element that plainly settled reading as unobserved.
    const opening =
      element.closing === undefined ? (observed.closing ?? observed.opening) : observed.opening;
    const recorded = this.#recorded(element, owner, generated);
    this.#delimiter(
      text.slice(element.opening.start, element.opening.end),
      depth,
      observed.rail,
      `${prefix}:open`,
      opening,
      call,
      recorded,
      call !== undefined && this.#runningLeaves.has(call.key),
    );
    // What this element's enclosure holds: the fragment it generated, if it
    // admitted one, and otherwise the source its author wrote there.
    const replacement = this.#generated(element, owner, generated);
    if (replacement !== undefined) {
      this.region(
        replacement.source,
        "fragment",
        replacement.scope,
        replacement.identity,
        depth + 1,
        `${prefix}:gen`,
      );
    } else if (element.closing !== undefined) {
      this.#elements(
        text,
        elements,
        element.opening.end,
        element.closing.start,
        owner,
        generated,
        depth + 1,
        `${prefix}:in`,
      );
    }
    if (element.closing !== undefined) {
      this.#delimiter(
        text.slice(element.closing.start, element.closing.end),
        depth,
        observed.rail,
        `${prefix}:close`,
        observed.closing,
        call,
        recorded,
      );
    }
  }

  /**
   * What the entry's result says this element completed with, if it says.
   *
   * Only for an element written in the entry's own admitted source: an
   * imported definition or a generated fragment is somebody else's text, and an
   * offset that happens to coincide there is not this instruction.
   */
  #recorded(
    element: SourceElement,
    owner: ReplScope | undefined,
    generated: string | undefined,
  ): ReplPresentationRole | undefined {
    const { entry } = this.#request;
    if (generated !== undefined || owner?.kind !== "entry" || owner.path !== entry.path) {
      return undefined;
    }
    const found = entry.terminal?.instructions?.find((one) => one.offset === element.opening.start);
    return found === undefined
      ? undefined
      : found.outcome === "ok"
        ? "successful-outcome"
        : "failed-outcome";
  }

  /**
   * A delimiter as lines, with its badge on the first of them.
   *
   * A tag written across several lines is several lines here too, and only the
   * first carries the reading — a second badge on a continuation would say the
   * phase belonged to half a tag.
   */
  #delimiter(
    text: string,
    depth: number,
    rail: ReplPresentationRole,
    prefix: string,
    badge: readonly ReplTokenRun[] | undefined,
    call: ReplOccurrence | undefined,
    recorded?: ReplPresentationRole,
    instruction = false,
  ): void {
    const visible = this.#request.liveInstructions
      ? badge?.filter((run) => run.token === BADGES.waiting.role || run.token === BADGES.exit.role)
      : badge;
    const shown = visible !== undefined && visible.length > 0 ? visible : undefined;
    const pieces = text.split("\n");
    const runs = sourceDocumentRuns(pieces);
    for (const [index, one] of pieces.entries()) {
      this.#push({
        key: `${prefix}:${index}`,
        text: one,
        runs: stateBrackets(runs[index] ?? sourceRuns(one), call, undefined, recorded),
        rail,
        depth,
        badge: index === 0 ? shown : undefined,
        instruction: index === 0 && instruction,
        style: styleOf("source", { inspected: this.#request.inspected }),
      });
    }
  }

  /**
   * Prose as lines, each cut only at its own explicit newline.
   *
   * A blank logical line stays one row: dropping it would edit the shape of
   * somebody's document, and the whole point of this pane is that it is theirs.
   */
  #plain(text: string, depth: number, rail: ReplPresentationRole, prefix: string): void {
    if (text.length === 0) {
      return;
    }
    const pieces = text.split("\n");
    // A region that began right after a newline ends its predecessor's row
    // rather than opening an empty one of its own.
    for (const [index, one] of pieces.entries()) {
      if (one.length === 0 && (index === 0 || index === pieces.length - 1)) {
        continue;
      }
      this.#push({
        key: `${prefix}:${index}`,
        text: one,
        runs: sourceRuns(one),
        rail,
        depth,
        badge: undefined,
        style: styleOf("source", { inspected: this.#request.inspected }),
      });
    }
  }

  #say(
    text: string,
    role: ReplPresentationRole,
    rail: ReplPresentationRole,
    depth: number,
    key: string,
  ): void {
    this.#push({
      key,
      text,
      runs: tokenRuns([{ text, token: role }]),
      rail,
      depth,
      badge: undefined,
      style: styleOf(role, { inspected: this.#request.inspected }),
    });
  }

  #push(line: Omit<ReplReadingLine, "key"> & { readonly key: string }): void {
    this.#next += 1;
    this.#lines.push(Object.freeze({ ...line, key: `${line.key}#${this.#next}` }));
  }

  /**
   * Every call of this element, in the order they were observed.
   *
   * A document that writes one element inside a `<Loop>`, or writes the same
   * element twice, produces several *calls* of it at one source position. Each
   * is its own reading: showing only the last would say the earlier ones never
   * happened, and showing one badge for all of them would say several calls
   * were one.
   */
  #occurrences(
    element: SourceElement,
    owner: ReplScope | undefined,
    generated: string | undefined,
  ): readonly ReplOccurrence[] {
    const { lifecycle, entry } = this.#request;
    if (lifecycle.entry !== entry.key) {
      return [];
    }
    const path = owner?.path;
    const found: ReplOccurrence[] = [];
    for (const one of lifecycle.occurrences) {
      const position = one.position;
      if (position === undefined || position.offset !== element.opening.start) {
        continue;
      }
      if (position.generatedSource !== generated) {
        continue;
      }
      if (generated === undefined && path !== undefined && position.path !== path) {
        continue;
      }
      found.push(one);
    }
    return found;
  }

  /**
   * The generated fragment this element admitted, or nothing.
   *
   * Exactly one `Evaluate` opening at the owner's canonical recorded position.
   * Nothing is matched by name, by sibling order or by what the fragment looks
   * like: an ambiguous or absent ownership keeps the producer on screen, which
   * is what the author actually wrote, instead of attributing somebody's
   * generated text to the wrong enclosure.
   */
  #generated(
    element: SourceElement,
    owner: ReplScope | undefined,
    generated: string | undefined,
  ):
    | { readonly source: string; readonly scope: ReplScope | undefined; readonly identity: string }
    | undefined {
    if (owner === undefined || element.name !== "Evaluate") {
      return undefined;
    }
    const admitted = owner.generated.filter((one) => admittedAt(one, element, owner, generated));
    if (admitted.length !== 1) {
      return undefined;
    }
    const one = admitted[0];
    const source = one.source;
    if (source === undefined) {
      return undefined;
    }
    // The scope this fragment was admitted as, so its own elements are matched
    // against its own recorded positions.
    const scope = owner.scopes.find(
      (child) => child.kind === "generated" && child.marker === one.marker,
    );
    return { source, scope, identity: one.marker };
  }
}

/**
 * Whether one admitted fragment belongs to this element's enclosure.
 *
 * A refusal keeps the producer visible; so does a fragment whose recorded
 * position is not this opening, or belongs to a different text than the one
 * being read.
 */
function admittedAt(
  one: ReplGenerated,
  element: SourceElement,
  owner: ReplScope,
  generated: string | undefined,
): boolean {
  if (one.decision !== "admitted" || one.source === undefined) {
    return false;
  }
  const scope = owner.scopes.find(
    (child) => child.kind === "generated" && child.marker === one.marker,
  );
  const position = scope?.position;
  if (position === undefined) {
    return false;
  }
  return position.offset === element.opening.start && position.generatedSource === generated;
}

/**
 * What has actually been observed of this element, or nothing.
 *
 * Matched on the entry's own lifecycle reading, the recorded source position
 * and the fragment that position belongs to. A retained prefix has no
 * observations at all, so every element in it reads as unobserved — which is
 * the truth: static syntax does not prove execution.
 */
function observation(one: ReplOccurrence | undefined): Observation {
  if (one === undefined) {
    return UNOBSERVED;
  }
  const waiting = one.waiting.length > 0;
  switch (one.phase) {
    case "enter":
      return reading(waiting ? "rail-waiting" : "rail-active", waiting ? ["waiting"] : ["enter"]);
    case "active":
      return reading(waiting ? "rail-waiting" : "rail-active", waiting ? ["waiting"] : ["active"]);
    // An element whose body returned is releasing what it acquired. The wait
    // is said as well as the exit, and the rail stays the exit's: a cleanup
    // wait is a thing happening *during* exit, not instead of it.
    case "exit":
      return reading("rail-exit", [], waiting ? ["exit", "waiting"] : ["exit"]);
    case "settled":
      return reading("rail-settled", [], ["settled"]);
    case "failed":
      return reading("rail-settled", [], ["failed"]);
    // This terminal's existing word for a reading that stopped. The archive
    // gave cancellation no glyph, and inventing one would make it a seventh
    // phase nobody specified.
    case "cancelled":
      return Object.freeze({
        rail: "rail-settled" as const,
        opening: Object.freeze([]),
        closing: tokenRuns([{ text: "cancelled", token: "waiting" }]),
      });
  }
}

function reading(
  rail: ReplPresentationRole,
  opening: readonly (keyof typeof BADGES)[],
  closing?: readonly (keyof typeof BADGES)[],
): Observation {
  return Object.freeze({
    rail,
    opening: badgeRuns(opening),
    closing: closing === undefined ? undefined : badgeRuns(closing),
  });
}

/**
 * One badge as its runs.
 *
 * Glyph and word together, as the accepted presentation insists, so a reading
 * survives a reader who cannot tell two of these colours apart. Two readings in
 * one badge keep their own accents and are joined by a separator that is
 * neither of them.
 */
function badgeRuns(phases: readonly (keyof typeof BADGES)[]): readonly ReplTokenRun[] {
  const parts: { readonly text: string; readonly token: ReplPresentationRole }[] = [];
  for (const [index, phase] of phases.entries()) {
    const badge = BADGES[phase];
    if (index > 0) {
      parts.push({ text: " · ", token: "punctuation" });
    }
    parts.push({ text: `${badge.glyph} ${badge.word}`, token: badge.role });
  }
  return tokenRuns(parts);
}

function spanOf(element: SourceElement): { readonly start: number; readonly end: number } {
  return {
    start: element.opening.start,
    end: element.closing === undefined ? element.opening.end : element.closing.end,
  };
}
