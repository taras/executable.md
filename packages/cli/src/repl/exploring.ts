/**
 * Say what one Sidekick response did to find something out.
 *
 * Every sentence is fixed text filled in from what the command recorded. No
 * agent writes one, and none says why a command ran.
 */
import type { SidekickOperation } from "./sidekick/model.ts";
import { inertCommandText } from "./command-output.ts";

/** One command a response ran, with what it was given and how it ended. */
export type ReplResponseOperation = Pick<
  SidekickOperation,
  "component" | "status" | "arguments"
> & {
  readonly failure?: string;
};

/** What the receipt a row opens already shows. */
export interface ReplReceiptText {
  /** The saved source of the response, where its Source tab has one. */
  readonly source?: string;
  /** The packet the next turn was sent. */
  readonly packet: string;
}

/** One row's sentence, and the shorter one for a row the first does not fit. */
export interface ReplExploration {
  readonly text: string;
  readonly short?: string;
}

const READS: ReadonlySet<string> = new Set([
  "REPL.Bindings",
  "REPL.Syntax",
  "REPL.Environment",
  "REPL.Search",
  "REPL.Chat",
  "REPL.File.Read",
  "REPL.InspectImage",
  "REPL.ImportAsset",
  "REPL.EntryOutput",
  "REPL.Entry.Source",
  "REPL.Entry.Prompt",
  "REPL.Entry.Output",
  "REPL.Entry.Journal",
]);

const SEARCHED: ReadonlyMap<string, string> = new Map([
  ["files", "files"],
  ["history", "history"],
  ["both", "files and history"],
  ["chat", "earlier chats"],
]);

const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** A refusal the packet reports, on a line of its own or under its heading. */
const REFUSED = /^((?:REPL|Sidekick|Guide)(?:\.\w+)+|Elicit) (?:refused|failed): /gm;

/**
 * Whether everything one response ran was a read that ended.
 *
 * A command that changes something, one this build does not know and one whose
 * result nobody recorded are none of them exploring, so a response holding one
 * is not described here at all.
 */
export function explores(operations: readonly ReplResponseOperation[] | undefined): boolean {
  return (
    operations !== undefined &&
    operations.length > 0 &&
    operations.every(
      (one) =>
        one.status !== "unfinished" &&
        (READS.has(one.component) || one.component.startsWith("Guide.")),
    )
  );
}

function member(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, name)
    ? Object.getOwnPropertyDescriptor(value, name)?.value
    : undefined;
}

/**
 * One recorded value, where the receipt shows that same value.
 *
 * A command records what an expression came to, and the receipt may show only
 * the expression. Such a value is left out, and its sentence says less.
 */
function shown(value: unknown, receipt: ReplReceiptText): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const written = JSON.stringify(value);
  return receipt.source?.includes(written) === true || receipt.packet.includes(written)
    ? inertCommandText(value).replaceAll("\n", " ")
    : undefined;
}

function shownRound(value: unknown, receipt: ReplReceiptText): string {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    const written = new RegExp(`(?:\\bentry=\\{\\s*|"entry"\\s*:\\s*)${value}\\b(?!\\.)`);
    if (written.test(receipt.source ?? "") || written.test(receipt.packet)) {
      return `Round ${value}`;
    }
  }
  return "a Round";
}

function sentence(operation: ReplResponseOperation, receipt: ReplReceiptText): string {
  const { component, arguments: given } = operation;
  const failed = operation.status !== "ok";
  const say = (did: string, could: string, what: string): string =>
    `${failed ? `Couldn't ${could}` : did} ${what}`;
  switch (component) {
    case "REPL.Search": {
      const scope = member(given, "scope");
      const where =
        scope === undefined ? "files and history" : SEARCHED.get(shown(scope, receipt) ?? "");
      const query = shown(member(given, "query"), receipt);
      return say(
        "Searched",
        "search",
        [where ?? "saved text", ...(query === undefined ? [] : [`for "${query}"`])].join(" "),
      );
    }
    case "REPL.File.Read":
      return say(
        "Read",
        "read",
        shown(member(member(given, "request"), "path"), receipt) ?? "a file",
      );
    case "REPL.InspectImage":
      return say("Looked at", "look at", "an image");
    case "REPL.ImportAsset": {
      const image = ["destination", "source"].some((name) =>
        IMAGE.test(shown(member(given, name), receipt) ?? ""),
      );
      return say("Imported", "import", image ? "an image" : "a file");
    }
    case "REPL.Entry.Output":
      return say("Read", "read", `${shownRound(member(given, "entry"), receipt)}'s output`);
    case "REPL.Entry.Journal":
      return say("Checked", "check", `${shownRound(member(given, "entry"), receipt)}'s history`);
    case "REPL.Chat":
      return say("Looked through", "look through", "earlier chats");
    default:
      return failed ? `${component} failed` : `Ran ${component}`;
  }
}

/**
 * What one receipt's row says, or none where the response did more than read.
 *
 * A command refused before it was recorded is only in the packet. A row that
 * left it out would report the rest as though everything had answered.
 */
export function explorationOf(
  operations: readonly ReplResponseOperation[] | undefined,
  receipt: ReplReceiptText,
): ReplExploration | undefined {
  if (operations === undefined || !explores(operations)) {
    return undefined;
  }
  const failed = operations.filter((one) => one.status !== "ok");
  for (const [, component] of receipt.packet.matchAll(REFUSED)) {
    if (!failed.some((one) => one.component === component)) {
      return undefined;
    }
  }
  const sentences = operations.map((one) => sentence(one, receipt));
  const [first = ""] = sentences;
  if (sentences.length === 1) {
    return Object.freeze({ text: first });
  }
  return Object.freeze({
    text: sentences.join("; "),
    short:
      `Ran ${sentences.length} commands` + (failed.length === 0 ? "" : `, ${failed.length} failed`),
  });
}
