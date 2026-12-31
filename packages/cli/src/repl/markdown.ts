/**
 * Markdown somebody wrote, as the logical lines and styled runs this screen
 * draws it with.
 *
 * Shared by the two readings that show written prose: a Sidekick conversation
 * body and an entry's rendered Output. Display only. The string passed in is
 * the one every journal, save and raw read keeps; nothing here reaches back
 * into it.
 *
 * The Lezer Markdown grammar, with GFM tables, task lists and autolinks, reads
 * the body into a syntax tree whose every node is a span of the body. A line is
 * drawn from those spans: delimiters are left out, headings, emphasis, list
 * markers, link labels and code become styled runs, and everything else is the
 * text as written. Raw HTML, component-like tags, images and delimiters
 * that never closed stay literal. Output and settled replies can also show the
 * destination of a validated web link as ordinary text.
 *
 * A table's rows are drawn as written, each one carrying the table read into
 * formatted cells. Its columns depend on the room it is drawn in, so a reading
 * that knows that room lays the table out in their place.
 *
 * Fenced code keeps every payload line as written, indentation and blank lines
 * included. Controls are made inert before the grammar reads the text, so a
 * carriage return cannot become a line break. Line breaks are the body's own:
 * one written line is one logical line, and wrapping stays with the measured
 * fitting every reading already uses.
 *
 * An entry's Output and the agent's side of a chat can hold what a command
 * printed, so their readers ask for terminal styles: the colour and weight
 * written there are read off before the grammar sees the text and laid over the
 * roles the Markdown gave it.
 *
 * A reading that prepares the same body every frame holds its formatted lines
 * in a {@link ReplMarkdownStore}.
 */

import { Autolink, parser, Table, TaskList } from "@lezer/markdown";
import type { InlineContext } from "@lezer/markdown";
import { inertCommandText, styledCommandText, styledParts, styledRole } from "./command-output.ts";
import type { ReplStyledText } from "./command-output.ts";
import { runText, tokenRuns } from "./description.ts";
import type { ReplTokenRun } from "./description.ts";
import type { ReplPresentationRole } from "./presentation-style.ts";
import { passageRows } from "./passage-rows.ts";
import { projectTerminalPassage } from "./terminal-passage.ts";
import type { TerminalLine } from "./terminal-passage.ts";
import type { TerminalPassage } from "@executablemd/core/host";

/** One logical line of formatted text. The runs concatenate to exactly `text`. */
export interface ReplMarkdownLine {
  readonly flowWords?: boolean;
  readonly text: string;
  readonly runs: readonly ReplTokenRun[];
  /**
   * The table this line is one written row of, and how many code units of
   * `text` its containers put in front of that row. Every line of one table
   * carries the same table.
   */
  readonly table?: { readonly table: ReplMarkdownTable; readonly prefix: number };
}

/** One table cell as formatted runs, its delimiters and surrounding spaces left out. */
interface ReplMarkdownCell {
  readonly text: string;
  readonly runs: readonly ReplTokenRun[];
}

/**
 * A table as formatted cells, every row as wide as the widest one written, so
 * no cell the body holds is dropped. A header cell is strong.
 */
export interface ReplMarkdownTable {
  readonly header: readonly ReplMarkdownCell[];
  readonly align: readonly ReplMarkdownAlignment[];
  readonly rows: readonly (readonly ReplMarkdownCell[])[];
}

type ReplMarkdownAlignment = "left" | "center" | "right";

/**
 * The formatted lines one preparation owner is holding on to.
 *
 * A frame formats the same bodies as the frame before it unless one of them
 * changed: a Draft keystroke changes none, and a streamed delta changes one.
 * This answers a body asked for before with the lines it was formatted into,
 * compared by exact text, role, destination display and terminal styles, and keeps only what the owner's latest
 * preparation asked for — so a body that changed, closed or went out of view is
 * dropped at the next {@link settle}, and nothing outlives the owner. A live
 * preview can offer its previous tree to the next append. Its lines are still
 * rebuilt with the new body’s definitions.
 */
export interface ReplMarkdownStore {
  /** This body's lines. A stream key identifies the live preview across appends. */
  lines(
    source: string,
    role: ReplPresentationRole,
    showDestinations?: boolean,
    streamKey?: string,
    settledDocument?: boolean,
    terminalStyles?: boolean,
  ): readonly ReplMarkdownLine[];
  /** A Round's Output, whose `passages` are command text. */
  output(
    source: string,
    role: ReplPresentationRole,
    settledDocument: boolean,
    passages: readonly TerminalPassage[],
  ): readonly ReplMarkdownLine[];
  /** Keep only the bodies asked for since the last settle. */
  settle(): void;
}

export function createMarkdownStore(parsePreview = parseMarkdown): ReplMarkdownStore {
  let held = new Map<string, readonly ReplMarkdownLine[]>();
  let asked = new Map<string, readonly ReplMarkdownLine[]>();
  let previous: PreviewParse | undefined;
  let current: PreviewParse | undefined;
  return {
    lines(
      source,
      role,
      showDestinations = false,
      streamKey,
      settledDocument = false,
      terminalStyles = false,
    ) {
      const key = `${role}\u0000${showDestinations}\u0000${settledDocument}\u0000${terminalStyles}\u0000${source}`;
      let found = asked.get(key) ?? held.get(key);
      if (streamKey !== undefined) {
        const prior = current ?? previous;
        if (prior?.streamKey === streamKey && prior.key === key) {
          current = prior;
        } else if (found === undefined) {
          const grown =
            prior !== undefined &&
            prior.streamKey === streamKey &&
            prior.role === role &&
            prior.showDestinations === showDestinations &&
            prior.terminalStyles === terminalStyles &&
            source.length > prior.source.length &&
            source.startsWith(prior.source)
              ? prior
              : undefined;
          const { read, scanned } = terminalStyles
            ? styledOutput(source, (text) => parsePreview(text, reusable(grown?.scanned, text)))
            : { read: { text: inertCommandText(source) }, scanned: undefined };
          const tree =
            scanned?.text === read.text
              ? scanned.tree
              : parsePreview(read.text, reusable(grown?.drawn, read.text));
          found = renderMarkdown(read, tree, role, showDestinations, settledDocument);
          current = {
            streamKey,
            key,
            role,
            showDestinations,
            terminalStyles,
            source,
            drawn: { text: read.text, tree },
            scanned,
          };
        }
      }
      found ??= markdownLines(source, role, showDestinations, settledDocument, terminalStyles);
      asked.set(key, found);
      return found;
    },
    output(source, role, settledDocument, passages) {
      const ranges = passages.map(({ start, end }) => `${start}-${end}`).join(",");
      const key = `output\u0000${role}\u0000${settledDocument}\u0000${ranges}\u0000${source}`;
      const found =
        asked.get(key) ?? held.get(key) ?? outputLines(source, role, settledDocument, passages);
      asked.set(key, found);
      return found;
    },
    settle() {
      held = asked;
      asked = new Map();
      previous = current;
      current = undefined;
    },
  };
}

/**
 * The lines one body is drawn as, with its ordinary text in `role`.
 *
 * Plain text comes back as one line per written line, each one run in `role`.
 */
export function markdownLines(
  source: string,
  role: ReplPresentationRole,
  showDestinations = false,
  settledDocument = false,
  terminalStyles = false,
): readonly ReplMarkdownLine[] {
  if (!terminalStyles) {
    const text = inertCommandText(source);
    return renderMarkdown({ text }, parseMarkdown(text), role, showDestinations, settledDocument);
  }
  const { read, scanned } = styledOutput(source);
  const tree = scanned?.text === read.text ? scanned.tree : parseMarkdown(read.text);
  return renderMarkdown(read, tree, role, showDestinations, settledDocument);
}

/**
 * A Round's Output, with each passage of command text drawn as its own terminal
 * shows it and everything around the passages read as Markdown.
 *
 * A passage that does not stand on rows of its own is ordinary Output. One the
 * terminal cannot show is too, below a line saying why.
 */
export function outputLines(
  source: string,
  role: ReplPresentationRole,
  settledDocument: boolean,
  passages: readonly TerminalPassage[],
): readonly ReplMarkdownLine[] {
  const parts = outputParts(source, passages);
  const defined = new Map<string, string | null>();
  const read = parts.map((part) => {
    const projected = part.terminal ? projectTerminalPassage(part.text) : undefined;
    if (projected?.ok) {
      return projected.value;
    }
    const { read, scanned } = styledOutput(part.text);
    const tree = scanned?.text === read.text ? scanned.tree : parseMarkdown(read.text);
    // A link is defined once for the whole Output, whichever side of a passage it is on.
    for (const [label, url] of definedLinks(read.text, tree.topNode)) {
      if (!defined.has(label)) {
        defined.set(label, url);
      }
    }
    return { read, tree, refused: projected?.error };
  });
  return Object.freeze(
    read.flatMap((part) => {
      if (!("tree" in part)) {
        return terminalLines(part, role);
      }
      const lines = renderMarkdown(part.read, part.tree, role, true, settledDocument, defined);
      return part.refused === undefined ? lines : [refusal(part.refused), ...lines];
    }),
  );
}

interface OutputPart {
  readonly text: string;
  readonly terminal: boolean;
}

/** Output cut at its passages, without the line breaks that set each one apart. */
function outputParts(source: string, passages: readonly TerminalPassage[]): OutputPart[] {
  const parts: OutputPart[] = [];
  let at: number | undefined = 0;
  const markdown = (from: number, to: number) => {
    const before = source.slice(from, to).replace(/[^\S\n]+$/, "");
    if (before !== "") {
      parts.push({ text: before.slice(0, -1), terminal: false });
    }
  };
  for (const { start, end, next } of passageRows(source, passages)) {
    markdown(at ?? start, start);
    parts.push({ text: source.slice(start, end), terminal: true });
    at = next;
  }
  if (at !== undefined) {
    parts.push({ text: source.slice(at), terminal: false });
  }
  return parts;
}

/** Why a passage is not drawn as a terminal shows it. */
function refusal(error: Error): ReplMarkdownLine {
  const text = `Shown without terminal layout: ${error.message}.`;
  return Object.freeze({ text, runs: tokenRuns([{ text, token: "metadata" }]) });
}

function terminalLines(
  lines: readonly TerminalLine[],
  role: ReplPresentationRole,
): readonly ReplMarkdownLine[] {
  return lines.map((line) => {
    const runs = tokenRuns(
      line.map(({ text, style }) =>
        Object.keys(style).length === 0
          ? { text, token: role }
          : { text, token: role, terminal: style },
      ),
    );
    return Object.freeze({ text: runText(runs), runs });
  });
}

/** Text with its terminal styles read off, as the Markdown formatting reads them. */
export function styledOutputText(source: string): ReplStyledText {
  return styledOutput(source).read;
}

/**
 * Text with its terminal styles read off, and the parse of its text where
 * finding the examples in it took one.
 *
 * A sequence spelled out in a code span or a fence is an example somebody
 * wrote and stays the text it is. Indented code is not an example: a test
 * report indents its diffs and nested steps, and that is all it means by it.
 */
function styledOutput(
  source: string,
  parse?: (text: string) => Tree,
): { readonly read: ReplStyledText; readonly scanned: Parsed | undefined } {
  return readStyles(withoutStrayLinkEnds(source), parse);
}

/** What healing writes after a segment whose last `[` nothing closed. */
const HEALED_LINK_END = "](streamdown:incomplete-link)";

/**
 * Rendered text without the link ends healing wrote for a terminal escape.
 *
 * Healing takes the `[` of an escape for a link nobody finished, and what it
 * appends is in the recorded text. An end that completes a link once the
 * escapes are read is that link's, and one in a code span or a fence is an
 * example; both stay. Where a stray end closed the text, so did the blank
 * lines in front of it.
 */
export function withoutStrayLinkEnds(source: string): string {
  if (!source.includes(HEALED_LINK_END) || !/(?:\x1b|\\x1b)\[/.test(source)) {
    return source;
  }
  const { text } = readStyles(source).read;
  const tree = parseMarkdown(text);
  const stray: boolean[] = [];
  for (const { index } of text.matchAll(/\]\(streamdown:incomplete-link\)/g)) {
    const at = tree.resolveInner(index, 1);
    const written =
      at.name === "LinkMark" ||
      [at.name, at.parent?.name].some((name) => name === "InlineCode" || name === "FencedCode");
    stray.push(!written);
  }
  let next = 0;
  const kept = source.replaceAll(HEALED_LINK_END, (end) => (stray[next++] ? "" : end));
  return stray.at(-1) && source.endsWith(HEALED_LINK_END) ? kept.trimEnd() : kept;
}

function readStyles(
  source: string,
  parse: (text: string) => Tree = (text) => parseMarkdown(text),
): { readonly read: ReplStyledText; readonly scanned: Parsed | undefined } {
  const scans: Parsed[] = [];
  const read = styledCommandText(source, (text) => {
    const tree = parse(text);
    scans.push({ text, tree });
    const code = new Uint8Array(text.length);
    tree.cursor().iterate(({ name, from, to }) => {
      if (name === "InlineCode" || name === "FencedCode") {
        code.fill(1, from, to);
      }
    });
    return (at) => code[at] === 1;
  });
  return { read, scanned: scans[0] };
}

type Tree = ReturnType<typeof MARKDOWN.parse>;

/** One text and the tree it parsed to. */
interface Parsed {
  readonly text: string;
  readonly tree: Tree;
}

/**
 * The part of an earlier parse a longer text can reuse: its completed lines,
 * where the new text still starts with them.
 */
function reusable(parsed: Parsed | undefined, text: string) {
  // Lezer checks this boundary for a newline before looking for reusable blocks.
  const end = (parsed?.text.lastIndexOf("\n") ?? -1) + 1;
  return parsed !== undefined && end >= 1024 && text.startsWith(parsed.text.slice(0, end))
    ? [{ from: 0, to: end, offset: 0, tree: parsed.tree, openStart: false, openEnd: true }]
    : undefined;
}

interface PreviewParse {
  readonly streamKey: string;
  readonly key: string;
  readonly role: ReplPresentationRole;
  readonly showDestinations: boolean;
  readonly terminalStyles: boolean;
  readonly source: string;
  /** The text drawn and its tree. */
  readonly drawn: Parsed;
  /** The text the examples were found in, before any spelled sequence was read. */
  readonly scanned: Parsed | undefined;
}

function renderMarkdown(
  { text, styles }: ReplStyledText,
  tree: Tree,
  role: ReplPresentationRole,
  showDestinations: boolean,
  settledDocument: boolean,
  defined = definedLinks(text, tree.topNode),
): readonly ReplMarkdownLine[] {
  const top = tree.topNode;
  const reading: Reading = {
    text,
    styles,
    role,
    showDestinations,
    settledDocument,
    defined,
    tables: new WeakMap(),
  };
  return Object.freeze(
    blockLines(reading, blocksOf(reading, childrenOf(top)), [], true, 0, text.length).map(
      (parts) => {
        const runs = tokenRuns(parts);
        const drawn = runs.map((run) => run.text).join("");
        const row = reading.tables.get(parts);
        return Object.freeze(
          row === undefined
            ? { text: drawn, runs, ...(parts.flowWords && { flowWords: true }) }
            : {
                text: drawn,
                runs,
                table: Object.freeze({ table: row.table, prefix: drawn.length - row.own }),
              },
        );
      },
    ),
  );
}

const MARKDOWN = parser.configure([Table, TaskList, Autolink]);

const MAX_EMPHASIS_RUN = 256;
const MAX_INLINE_EMPHASIS_MARKS = 1024;

/**
 * Lezer expands matched marker runs into nested nodes before writing the tree.
 * Keep an oversized run literal. In an inline section dense enough to build
 * the same depth from shorter runs, leave its emphasis delimiters as written.
 */
export function parseMarkdown(
  text: string,
  fragments?: Parameters<typeof MARKDOWN.parse>[1],
): ReturnType<typeof MARKDOWN.parse> {
  let checked: InlineContext | undefined;
  let excessive = false;
  return MARKDOWN.configure({
    parseInline: [
      {
        // The bracket of a terminal escape left as text opens no link.
        name: "TerminalEscape",
        before: "Link",
        parse: (context, next, from) =>
          next === "[".charCodeAt(0) && context.slice(from - 4, from) === "\\x1b" ? from + 1 : -1,
      },
      {
        name: "BoundEmphasis",
        before: "Emphasis",
        parse(context, next, from) {
          if (next !== "*".charCodeAt(0) && next !== "_".charCodeAt(0)) {
            return -1;
          }
          let to = from + 1;
          while (context.char(to) === next) {
            to += 1;
          }
          // Escape can consume a run's first marker before Emphasis sees it.
          // Use the same source run as the section's budget counts.
          let start = from;
          while (to - start <= MAX_EMPHASIS_RUN && context.char(start - 1) === next) {
            start -= 1;
          }
          if (to - start > MAX_EMPHASIS_RUN) {
            return to;
          }
          if (checked !== context) {
            checked = context;
            let marks = 0;
            excessive = false;
            for (const [run] of context.text.matchAll(/\*+|_+/g)) {
              if (run.length <= MAX_EMPHASIS_RUN) {
                marks += run.length;
                if (marks > MAX_INLINE_EMPHASIS_MARKS) {
                  excessive = true;
                  break;
                }
              }
            }
          }
          return excessive ? to : -1;
        },
      },
    ],
  }).parse(text, fragments);
}

type SyntaxNode = ReturnType<typeof MARKDOWN.parse>["topNode"];

interface Reading extends ReplStyledText {
  readonly settledDocument: boolean;
  readonly role: ReplPresentationRole;
  readonly showDestinations: boolean;
  /** The destination each defined link label names, as written. */
  readonly defined: ReadonlyMap<string, string | null>;
  /** The table each written table row belongs to, and how long the row's own text is. */
  readonly tables: WeakMap<Line, { readonly table: ReplMarkdownTable; readonly own: number }>;
}

interface Part {
  readonly text: string;
  readonly token: ReplPresentationRole;
}

type Line = Part[] & { flowWords?: boolean };

interface Span {
  readonly from: number;
  readonly to: number;
}

interface Style extends Span {
  readonly role: ReplPresentationRole;
  /** How deeply nested; the deepest style over a character decides it. */
  readonly depth: number;
}

type Block =
  | {
      readonly kind: "inline";
      readonly from: number;
      readonly to: number;
      /** Where its drawn text ends: a setext heading's underline is not drawn. */
      readonly until: number;
      readonly base: ReplPresentationRole;
      readonly styles: readonly Style[];
      readonly hidden: readonly Span[];
      readonly destinations: ReadonlyMap<number, { readonly from: number; readonly url: string }>;
    }
  | { readonly kind: "code"; readonly from: number; readonly to: number; readonly fenced: boolean }
  | {
      readonly kind: "literal";
      readonly from: number;
      readonly to: number;
      readonly token: ReplPresentationRole;
    }
  | {
      readonly kind: "list";
      readonly from: number;
      readonly to: number;
      readonly items: readonly SyntaxNode[];
    }
  | {
      readonly kind: "quote";
      readonly from: number;
      readonly to: number;
      readonly children: readonly SyntaxNode[];
    }
  | {
      readonly kind: "table";
      readonly from: number;
      readonly to: number;
      readonly node: SyntaxNode;
    };

/**
 * A container a line is written inside, and what it takes from the line's start.
 *
 * A quote takes its `>`. A list item's first line starts after its marker, and
 * each further line gives up as many leading spaces as that marker's column.
 */
type Container =
  | { readonly kind: "quote" }
  | {
      readonly kind: "item";
      readonly from: number;
      readonly content: number;
      readonly indent: number;
    };

function childrenOf(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    children.push(child);
  }
  return children;
}

function normalized(label: string): string {
  return label.slice(1, -1).trim().replace(/\s+/g, " ").toLowerCase();
}

function definedLinks(text: string, top: SyntaxNode): ReadonlyMap<string, string | null> {
  const defined = new Map<string, string | null>();
  if (!text.includes("]:")) {
    return defined;
  }
  top.cursor().iterate((ref) => {
    if (ref.name === "LinkReference") {
      const label = ref.node.getChild("LinkLabel");
      if (label !== null) {
        const key = normalized(text.slice(label.from, label.to));
        if (!defined.has(key)) {
          const url = ref.node.getChild("URL");
          defined.set(key, url === null ? null : text.slice(url.from, url.to));
        }
      }
      return false;
    }
    return undefined;
  });
  return defined;
}

function blocksOf(reading: Reading, nodes: readonly SyntaxNode[]): Block[] {
  const blocks: Block[] = [];
  for (const node of nodes) {
    const { name, from, to } = node;
    if (name === "Paragraph" || name === "Task") {
      blocks.push(inline(reading, node, reading.role));
    } else if (/^(ATX|Setext)Heading\d$/.test(name)) {
      blocks.push(inline(reading, node, "source-heading"));
    } else if (name === "FencedCode" || name === "CodeBlock") {
      blocks.push({ kind: "code", from, to, fenced: name === "FencedCode" });
    } else if (name === "BulletList" || name === "OrderedList") {
      blocks.push({ kind: "list", from, to, items: node.getChildren("ListItem") });
    } else if (name === "Blockquote") {
      blocks.push({ kind: "quote", from, to, children: childrenOf(node) });
    } else if (name === "Table") {
      blocks.push({ kind: "table", from, to, node });
    } else if (name === "HorizontalRule") {
      blocks.push({ kind: "literal", from, to, token: "punctuation" });
    } else if (name !== "ListMark" && name !== "QuoteMark") {
      // HTML, a reference definition: drawn as written.
      blocks.push({ kind: "literal", from, to, token: reading.role });
    }
  }
  return blocks;
}

/** A paragraph, heading or task: its span less the delimiters, styled. */
function inline(
  reading: Reading,
  node: SyntaxNode,
  base: ReplPresentationRole,
): Extract<Block, { kind: "inline" }> {
  const { text } = reading;
  const hidden: Span[] = [];
  const styles: Style[] = [];
  const destinations = new Map<number, { from: number; url: string }>();
  const style = (span: Span, role: ReplPresentationRole, depth: number) => {
    styles.push({ from: span.from, to: span.to, role, depth });
  };
  const walk = (nodes: readonly SyntaxNode[], depth: number) => {
    for (const one of nodes) {
      switch (one.name) {
        case "HeaderMark":
          if (!node.name.startsWith("Setext")) {
            hidden.push(headerMark(reading.text, node, one));
          }
          break;
        case "Emphasis":
        case "StrongEmphasis":
          // Emphasis inside a heading is the heading.
          if (base !== "source-heading") {
            style(one, one.name === "Emphasis" ? "markdown-em" : "markdown-strong", depth + 1);
          }
          walk(childrenOf(one), depth + 1);
          break;
        case "Link": {
          const marks = one.getChildren("LinkMark");
          const close = marks[1];
          if (close === undefined || close.from === one.from + 1) {
            break;
          }
          const urls = one.getChildren("URL");
          const reference =
            urls.length === 0 || (reading.showDestinations && marks.length === 2)
              ? reading.defined.get(referenceKey(text, one, close))
              : undefined;
          if (urls.length === 0 && reference === undefined) {
            break;
          }
          style(one, "markdown-link", depth + 1);
          const own = urls.find((url) => url.from >= close.to);
          const target = marks.length > 2 ? own && text.slice(own.from, own.to) : reference;
          const url = reading.showDestinations ? webDestination(target) : undefined;
          if (url === undefined) {
            hidden.push(...urls);
            walk(childrenOf(one), depth + 1);
          } else {
            hidden.push({ from: close.from, to: one.to });
            walk(
              childrenOf(one).filter((child) => child.from < close.from),
              depth + 1,
            );
            destinations.set(close.from, { from: one.from + 1, url });
          }
          break;
        }
        case "Autolink":
          style(one, "markdown-link", depth + 1);
          hidden.push(...one.getChildren("LinkMark"));
          break;
        case "URL":
          // A bare address the GFM autolink grammar recognized.
          style(one, "markdown-link", depth + 1);
          break;
        case "InlineCode":
          hidden.push(...codeSpanDelimiters(text, one));
          style(one, "markdown-code", depth + 1);
          break;
        case "Escape":
          hidden.push({ from: one.from, to: one.from + 1 });
          break;
        case "TaskMarker":
          // The checkbox and the space after it, on its item's first line.
          style(
            { from: one.from, to: text[one.to] === " " ? one.to + 1 : one.to },
            "punctuation",
            depth + 1,
          );
          break;
        case "EmphasisMark":
        case "LinkMark":
        case "LinkLabel":
        case "LinkTitle":
          hidden.push(one);
          break;
        case "Image":
        case "HTMLTag":
        case "Entity":
        case "HardBreak":
        case "Comment":
        case "ProcessingInstruction":
          break;
        default:
          walk(childrenOf(one), depth);
      }
    }
  };
  walk(childrenOf(node), 0);
  // A setext heading ends where its underline line begins.
  const underline = node.name.startsWith("Setext") ? node.getChild("HeaderMark") : null;
  const until = underline === null ? node.to : lineStart(text, underline.from);
  return {
    kind: "inline",
    from: node.from,
    to: node.to,
    until,
    base,
    styles,
    hidden,
    destinations,
  };
}

function referenceKey(text: string, link: SyntaxNode, close: SyntaxNode): string {
  const label = link.getChild("LinkLabel");
  return normalized(
    label === null || label.to - label.from === 2
      ? text.slice(link.from, close.to)
      : text.slice(label.from, label.to),
  );
}

function webDestination(target: string | null | undefined): string | undefined {
  if (target == null) {
    return undefined;
  }
  const raw = target.replace(/^<(.*)>$/s, "$1");
  const url = raw.replace(/\\([!-/:-@[-`{-~])/g, "$1");
  // Inert control spellings retain a backslash. Entity spellings are ambiguous
  // here because the display grammar supplies spans, not decoded destinations.
  if (
    !/^https?:\/\/[^/?#]/i.test(url) ||
    /[\s\\<>\p{Cc}]|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);|%(?![\da-f]{2})/iu.test(url)
  ) {
    return undefined;
  }
  return URL.parse(url)?.hostname ? url : undefined;
}

/** What an ATX heading's `#` marks take, with the spacing between them and its text. */
function headerMark(text: string, heading: SyntaxNode, mark: SyntaxNode): Span {
  let from = mark.from;
  let to = mark.to;
  if (mark.from === heading.from) {
    while (text[to] === " " || text[to] === "\t") {
      to += 1;
    }
  } else {
    while (from > heading.from && (text[from - 1] === " " || text[from - 1] === "\t")) {
      from -= 1;
    }
  }
  return { from, to };
}

/** A code span's backticks, and the one space each side CommonMark strips. */
function codeSpanDelimiters(text: string, span: SyntaxNode): Span[] {
  const ticks = /^`+/.exec(text.slice(span.from, span.to))?.[0].length ?? 0;
  let inner = span.from + ticks;
  let end = span.to - ticks;
  const content = text.slice(inner, end);
  if (
    content.length > 2 &&
    content.startsWith(" ") &&
    content.endsWith(" ") &&
    content.trim() !== ""
  ) {
    inner += 1;
    end -= 1;
  }
  return [
    { from: span.from, to: inner },
    { from: end, to: span.to },
  ];
}

/**
 * Blocks as lines, with the lines written between them.
 *
 * The rows between two blocks are the lines the source wrote there: as written
 * at the outermost level, spaces included, and blank where a container's own
 * prefix is all a line holds. At the start and end of the outermost body every
 * one of those lines is a row, as splitting the text on its line breaks gives.
 * A nested body leaves its leading and trailing lines to its container.
 */
function blockLines(
  reading: Reading,
  blocks: readonly Block[],
  containers: readonly Container[],
  outermost: boolean,
  from: number,
  to: number,
): Line[] {
  const { text, role } = reading;
  const lines: Line[] = [];
  const between = (start: number, end: number, keep: "between" | "leading" | "trailing") => {
    const written = text.slice(start, end).split("\n");
    const first = keep === "leading" ? 0 : 1;
    const last = keep === "trailing" ? written.length : written.length - 1;
    let at = start;
    for (const [index, one] of written.entries()) {
      if (index >= first && index < last) {
        if (outermost) {
          lines.push(one.length === 0 ? [] : styledParts(reading, at, at + one.length, role));
        } else {
          const rest = contentStart(text, at, containers);
          const end = at + one.length;
          lines.push(
            text.slice(rest, end).trim() === "" ? [] : styledParts(reading, rest, end, role),
          );
        }
      }
      at += one.length + 1;
    }
  };
  let previous: number | undefined;
  let previousHeading = false;
  for (const block of blocks) {
    const heading = block.kind === "inline" && block.base === "source-heading";
    const start = lineStart(text, block.from);
    if (previous !== undefined) {
      if (outermost && reading.settledDocument && (heading || previousHeading)) {
        lines.push([]);
      } else {
        between(previous, start, "between");
      }
    } else if (outermost) {
      between(from, start, "leading");
    }
    lines.push(...blockOf(reading, block, containers));
    previousHeading = heading;
    previous = withoutTrailingBreaks(text, block.to);
  }
  if (outermost) {
    between(previous ?? from, to, previous === undefined ? "leading" : "trailing");
    if (previous === undefined) {
      // A body with no block at all: its last written line too.
      const written = text.slice(from, to).split("\n");
      const last = written[written.length - 1];
      lines.push(last.length === 0 ? [] : styledParts(reading, to - last.length, to, role));
    }
  }
  return lines;
}

function blockOf(reading: Reading, block: Block, containers: readonly Container[]): Line[] {
  switch (block.kind) {
    case "inline":
      return inlineLines(reading, block, containers);
    case "code":
      return codeLines(reading, block, containers);
    case "literal":
      return writtenLines(reading.text, block, containers).map((one) =>
        styledParts(reading, one.from, one.to, block.token),
      );
    case "quote":
      return blockLines(
        reading,
        blocksOf(reading, block.children),
        [...containers, { kind: "quote" }],
        false,
        block.from,
        block.to,
      ).map((one) => carried(reading, one, [{ text: "│ ", token: "punctuation" }, ...one]));
    case "list":
      return listLines(reading, block.items, containers);
    case "table": {
      const table = tableOf(reading, block.node);
      return writtenLines(reading.text, block, containers).map((one) => {
        const line: Line = styledParts(reading, one.from, one.to, reading.role);
        reading.tables.set(line, { table, own: one.to - one.from });
        return line;
      });
    }
  }
}

/** A line with a container's prefix in front, still the table row it was. */
function carried(reading: Reading, inner: Line, line: Line): Line {
  if (inner.flowWords) {
    line.flowWords = true;
  }
  const row = reading.tables.get(inner);
  if (row !== undefined) {
    reading.tables.set(line, row);
  }
  return line;
}

/**
 * A table's header, alignments and rows as formatted cells.
 *
 * A cell is the text between two of its row's delimiters, so an empty one is
 * still a column. A row shorter than the widest is filled with empty cells.
 */
function tableOf(reading: Reading, node: SyntaxNode): ReplMarkdownTable {
  const header = node.getChild("TableHeader");
  const written = [
    header === null ? [] : cellsOf(header).map((cell) => cellOf(reading, cell, true)),
    ...node
      .getChildren("TableRow")
      .map((row) => cellsOf(row).map((cell) => cellOf(reading, cell, false))),
  ];
  const columns = Math.max(0, ...written.map((row) => row.length));
  const filled = written.map((row) =>
    Object.freeze(Array.from({ length: columns }, (_, at) => row[at] ?? EMPTY_CELL)),
  );
  const delimiter = node.getChild("TableDelimiter");
  const marks =
    delimiter === null ? [] : delimiterCells(reading.text.slice(delimiter.from, delimiter.to));
  return Object.freeze({
    header: filled[0],
    align: Object.freeze(
      Array.from({ length: columns }, (_, at): ReplMarkdownAlignment => {
        const mark = marks[at] ?? "";
        if (mark.endsWith(":")) {
          return mark.startsWith(":") ? "center" : "right";
        }
        return "left";
      }),
    ),
    rows: Object.freeze(filled.slice(1)),
  });
}

const EMPTY_CELL: ReplMarkdownCell = Object.freeze({ text: "", runs: Object.freeze([]) });

/** Each cell of one row, or `undefined` where the space between two delimiters holds none. */
function cellsOf(row: SyntaxNode): (SyntaxNode | undefined)[] {
  const delimiters = row.getChildren("TableDelimiter");
  const cells = row.getChildren("TableCell");
  const spans: Span[] = [];
  let start = row.from;
  for (const one of delimiters) {
    spans.push({ from: start, to: one.from });
    start = one.to;
  }
  spans.push({ from: start, to: row.to });
  if (delimiters[0]?.from === row.from) {
    spans.shift();
  }
  if (delimiters.length > 0 && delimiters[delimiters.length - 1].to === row.to) {
    spans.pop();
  }
  return spans.map((span) => cells.find((cell) => cell.from >= span.from && cell.to <= span.to));
}

/** The trimmed text between the pipes of a delimiter row. */
function delimiterCells(row: string): string[] {
  const cells = row.split("|").map((one) => one.trim());
  if (row.trimStart().startsWith("|")) {
    cells.shift();
  }
  if (row.trimEnd().endsWith("|")) {
    cells.pop();
  }
  return cells;
}

/**
 * One cell's text, formatted as a paragraph is. The backslash of an escaped
 * pipe is left out, code spans included, because inside a table that pipe is
 * the cell's text rather than a delimiter.
 */
function cellOf(reading: Reading, cell: SyntaxNode | undefined, header: boolean): ReplMarkdownCell {
  if (cell === undefined) {
    return EMPTY_CELL;
  }
  const { text } = reading;
  const block = inline(reading, cell, header ? "markdown-strong" : reading.role);
  const { hidden, roles } = inlineRoles(reading, block, cell.from, cell.to);
  const line: Line = [];
  for (let at = cell.from; at < cell.to; at += 1) {
    const destination = block.destinations.get(at);
    if (destination !== undefined) {
      appendLinkDestination(line, destination, text, hidden, cell.from, at, block.base);
    }
    const escapedPipe = text[at] === "\\" && at + 1 < cell.to && text[at + 1] === "|";
    if (hidden[at - cell.from] !== 1 && !escapedPipe) {
      push(line, text[at], roles[at - cell.from]);
    }
  }
  const runs = tokenRuns(line);
  return Object.freeze({ text: runs.map((run) => run.text).join(""), runs });
}

/** Where the text of each source line a block spans is, inside its containers. */
function writtenLines(text: string, span: Span, containers: readonly Container[]): Span[] {
  const end = withoutTrailingBreaks(text, span.to);
  const lines: Span[] = [];
  for (let at = lineStart(text, span.from); ; ) {
    const next = text.indexOf("\n", at);
    const lineEnd = next < 0 || next > end ? end : next;
    lines.push({ from: Math.min(contentStart(text, at, containers), lineEnd), to: lineEnd });
    if (next < 0 || next >= end) {
      return lines;
    }
    at = next + 1;
  }
}

/**
 * Fenced or indented code, from its source lines.
 *
 * The fences are punctuation and every line between them is code. A line closes
 * the fence only with the opener's character, at least as many of it and
 * nothing after them but spaces; an unterminated fence holds everything after
 * its opening line.
 */
function codeLines(
  reading: Reading,
  block: { readonly from: number; readonly to: number; readonly fenced: boolean },
  containers: readonly Container[],
): Line[] {
  const written = writtenLines(reading.text, block, containers);
  const line = (one: Span) => reading.text.slice(one.from, one.to);
  const closed = written.length > 1 && closes(line(written[0]), line(written[written.length - 1]));
  return written.map((one, at) =>
    styledParts(
      reading,
      one.from,
      one.to,
      block.fenced && (at === 0 || (closed && at === written.length - 1))
        ? "punctuation"
        : "markdown-code",
    ),
  );
}

function closes(opening: string, line: string): boolean {
  const opened = /^ {0,3}(`{3,}|~{3,})/.exec(opening)?.[1];
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
  return (
    opened !== undefined &&
    closing !== undefined &&
    closing[0] === opened[0] &&
    closing.length >= opened.length
  );
}

/**
 * A list's items, each under its marker, with an item's further lines set in
 * under the marker's width. A bullet is drawn as `•`; an ordered item keeps the
 * number and delimiter it was written with.
 */
function listLines(
  reading: Reading,
  items: readonly SyntaxNode[],
  containers: readonly Container[],
): Line[] {
  const { text } = reading;
  const lines: Line[] = [];
  let previous: number | undefined;
  for (const item of items) {
    if (previous !== undefined) {
      const blank = text.slice(previous, lineStart(text, item.from)).split("\n").length - 2;
      for (let at = 0; at < blank; at += 1) {
        lines.push([]);
      }
    }
    const match = MARKER.exec(text.slice(item.from));
    const written = match?.[1] ?? "-";
    const marker = /^\d/.test(written) ? `${written} ` : "• ";
    const width = match?.[0].length ?? 2;
    const own: Container = {
      kind: "item",
      from: item.from,
      content: item.from + width,
      indent: item.from - contentStart(text, lineStart(text, item.from), containers) + width,
    };
    const body = blockLines(
      reading,
      blocksOf(reading, childrenOf(item)),
      [...containers, own],
      false,
      item.from,
      item.to,
    );
    for (const [offset, one] of (body.length === 0 ? [[]] : body).entries()) {
      if (offset > 0 && one.length === 0) {
        lines.push([]);
        continue;
      }
      lines.push(
        carried(reading, one, [
          { text: offset === 0 ? marker : " ".repeat(marker.length), token: "punctuation" },
          ...one,
        ]),
      );
    }
    previous = withoutTrailingBreaks(text, item.to);
  }
  return lines;
}

const MARKER = /^\s*(\d{1,9}[.)]|[-+*])( {1,4}(?! )| ?)/;

/** Where a source line's own text starts, once its containers' prefixes are taken. */
function contentStart(text: string, start: number, containers: readonly Container[]): number {
  const next = text.indexOf("\n", start);
  const lineEnd = next < 0 ? text.length : next;
  let at = start;
  for (const container of containers) {
    if (container.kind === "quote") {
      at += /^ {0,3}> ?/.exec(text.slice(at, lineEnd))?.[0].length ?? 0;
    } else if (container.from >= at && container.from <= lineEnd) {
      at = Math.min(container.content, lineEnd);
    } else {
      let spaces = 0;
      while (spaces < container.indent && text[at + spaces] === " ") {
        spaces += 1;
      }
      at += spaces;
    }
  }
  return Math.min(at, lineEnd);
}

/**
 * A paragraph, heading or task line by line: what the line holds after its
 * containers' prefixes, less the hidden delimiters, in the roles its styles
 * give it. The whitespace a line was written with at its start stays.
 */
function inlineLines(
  reading: Reading,
  block: Extract<Block, { kind: "inline" }>,
  containers: readonly Container[],
): Line[] {
  const { text } = reading;
  const begin = lineStart(text, block.from);
  const end = withoutTrailingBreaks(text, block.until);
  const { hidden, roles } = inlineRoles(reading, block, begin, end);
  const lines: Line[] = [];
  for (let start = begin; start < end || lines.length === 0; ) {
    const next = text.indexOf("\n", start);
    const lineEnd = next < 0 || next > end ? end : next;
    const line: Line = [];
    let at = contentStart(text, start, containers);
    while (at < lineEnd && (text[at] === " " || text[at] === "\t")) {
      push(line, text[at], block.base);
      at += 1;
    }
    for (; at < lineEnd; at += 1) {
      const destination = block.destinations.get(at);
      if (destination !== undefined) {
        appendLinkDestination(line, destination, text, hidden, begin, at, block.base);
      }
      if (hidden[at - begin] !== 1) {
        push(line, text[at], roles[at - begin]);
      }
    }
    if (reading.settledDocument) {
      line.flowWords = true;
    }
    lines.push(line);
    if (next < 0 || next >= end) {
      break;
    }
    start = next + 1;
  }
  return lines;
}

function appendLinkDestination(
  line: Line,
  destination: { readonly from: number; readonly url: string },
  text: string,
  hidden: Uint8Array,
  begin: number,
  at: number,
  base: ReplPresentationRole,
): void {
  let label = "";
  for (let index = destination.from; index < at; index += 1) {
    if (hidden[index - begin] !== 1) {
      label += text[index];
    }
  }
  if (label !== destination.url) {
    push(line, ` (${destination.url})`, base);
  }
}

/** Over `begin` to `end`, which characters are hidden and what role each of the rest takes. */
function inlineRoles(
  reading: Reading,
  block: Extract<Block, { kind: "inline" }>,
  begin: number,
  end: number,
): { readonly hidden: Uint8Array; readonly roles: readonly ReplPresentationRole[] } {
  const hidden = new Uint8Array(end - begin);
  for (const one of block.hidden) {
    hidden.fill(1, Math.max(one.from, begin) - begin, Math.max(0, Math.min(one.to, end) - begin));
  }
  const depth = new Int16Array(end - begin).fill(-1);
  const roles = new Array<ReplPresentationRole>(end - begin).fill(block.base);
  for (const one of block.styles) {
    for (let at = Math.max(one.from, begin); at < Math.min(one.to, end); at += 1) {
      if (one.depth >= depth[at - begin]) {
        depth[at - begin] = one.depth;
        roles[at - begin] = one.role;
      }
    }
  }
  if (reading.styles !== undefined) {
    for (let at = begin; at < end; at += 1) {
      roles[at - begin] = styledRole(roles[at - begin], reading.styles[at]);
    }
  }
  return { hidden, roles };
}

function push(line: Line, character: string, token: ReplPresentationRole): void {
  const last = line[line.length - 1];
  if (last !== undefined && last.token === token) {
    line[line.length - 1] = { text: last.text + character, token };
  } else {
    line.push({ text: character, token });
  }
}

function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", at - 1) + 1;
}

function withoutTrailingBreaks(text: string, to: number): number {
  let end = to;
  while (end > 0 && text[end - 1] === "\n") {
    end -= 1;
  }
  return end;
}
