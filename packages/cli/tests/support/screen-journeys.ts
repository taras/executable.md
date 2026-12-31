/**
 * The words this product draws, and the keyboard routes a person takes to them.
 *
 * Every helper here is built from `support/repl-page.ts`'s own readings:
 * `shows`, `occurrences`, `found`, `locate`, the three scopes and drawn rows.
 * None names a fixed terminal column or builds a view. A route is a key count
 * measured on a fresh mount from a named opening state, written down here with
 * the receipt that measured it.
 *
 * Labels and headings are product text. A product that renames one renames it
 * here, which is the coupling a person's own reading already has.
 */

import { race, sleep, withResolvers } from "effection";
import type { Operation } from "effection";

import type { ReplModel, ReplScope } from "../../src/repl/model.ts";
import { decodeLocation, encodeLocation } from "../../src/repl/route.ts";
import { ReplTerminal } from "../../src/repl/terminal.ts";
import { controlsTop } from "./composer-input.ts";
import { MOUNTED_DEADLINE_MS } from "./mounted-repl.ts";
import { frameOpened, roundStatusRow } from "./repl-frame.ts";
import type { Terminal } from "./mounted-repl.ts";
import type {
  PageKey,
  ReplPage,
  ScreenBounds,
  ScreenCell,
  ScreenReading,
  ScreenScope,
} from "./repl-page.ts";

/** The suffix in the Round editor heading. */
export const DRAFT = "New round draft";

/** The Sidekick tab, which its own Send is drawn below and right of. */
export const SIDEKICK = "Sidekick";

/** The other tab of that pane, whose selection takes the Sidekick's place. */
export const BINDINGS = "Bindings";

/** What an empty Sidekick composer shows in place of a message. */
export const PLACEHOLDER = "Send sidekick a message";

/** Whether this reading draws the Sidekick composer's input box. */
export function composerShown(reading: ScreenReading): boolean {
  return reading.composer !== undefined;
}

/** Whether the composer's edge is drawn in the focus colour. */
export function composerFocused(reading: ScreenReading): boolean {
  return reading.composer?.focused === true;
}

/**
 * The top-left corner of the composer's edge, which sits on the row above its
 * value and one column left of it.
 */
export function composerAt(reading: ScreenReading): ScreenCell {
  const box = reading.composer;
  if (box === undefined) {
    throw new Error(`the Sidekick composer is not drawn. rows=${JSON.stringify(reading.rows)}`);
  }
  return { row: box.top - 1, column: box.left - 1 };
}

/** The Sidekick's own Send and Stop, by the one bounded layout statement available. */
export const SIDEKICK_TABS: ScreenScope = {
  within: { top: 2, bottom: 3, left: 0, right: Infinity },
};
export const SIDEKICK_PANE: ScreenScope = {
  within: {
    name: "the Sidekick pane above History",
    of: (reading) => ({
      top: 3,
      left: reading.found(SIDEKICK, SIDEKICK_TABS)
        ? reading.locate(SIDEKICK, SIDEKICK_TABS).column
        : reading.size.columns,
      right: reading.size.columns,
      bottom: reading.size.rows - 1,
    }),
  },
};

/**
 * The cells inside the Sidekick composer's edge, where its value is drawn.
 *
 * The multiline composer shares rows with the Draft, so the edge bounds both
 * the rows and the columns that belong to it.
 */
export const COMPOSER_VALUE: ScreenScope = {
  within: { name: "the Sidekick composer's input", of: (reading) => reading.composer },
};

/**
 * The rows the Draft draws its own value on.
 *
 * Below its heading, which is where a field of this product puts its value. The
 * composer's rows are below it too, so a case that must tell one field from the
 * other asks for this and for {@link COMPOSER_VALUE} being empty of it.
 */
export const DRAFT_VALUE: ScreenScope = { after: DRAFT, rightOf: DRAFT, rightOffset: -2 };

/**
 * The Sidekick's own Send and Stop, found from its composer rather than its tab.
 *
 * The composer's edge is drawn once wherever that field exists, and the pane's
 * controls are at or right of its left edge while the Draft's are left of it.
 * A drawer of this pane covers its tab but not the composer, so this scope
 * keeps answering while {@link SIDEKICK_PANE} cannot.
 */
export const SIDEKICK_CONTROLS: ScreenScope = {
  within: {
    name: "the columns at or right of the Sidekick composer's edge",
    of: (reading) =>
      reading.composer && {
        top: 0,
        bottom: reading.rows.length,
        left: reading.composer.left - 1,
        right: reading.size.columns,
      },
  },
};

/**
 * The selected work's Stop sits in the action row below the running activity,
 * with a blank row between them where three panes are drawn.
 *
 * The Sidekick's controls are drawn on that same row wherever both panes are,
 * so this ends at the composer's edge.
 */
export const ROUND_RUNNING: ScreenScope = {
  within: {
    name: "the running Round action row",
    of: (reading) => {
      const activity = reading.rows.findLastIndex((row) => /[●?‖] Round \d+  /.test(row));
      const top = activity < 0 ? 0 : activity + 1;
      return {
        top,
        bottom: activity < 0 ? 0 : top + 2,
        left: 0,
        right: reading.composer === undefined ? reading.size.columns : reading.composer.left - 1,
      };
    },
  },
};

/** The glyph the Sidekick's Loop button starts with, whichever loop runs. */
export const LOOP = "∞";

/** A loop that answers each message and leaves a finished Round with the person. */
export const REPLY_ONLY_LOOP = `<Loop>
  <Sidekick.NextMessage as="input" />
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`;

/** The Sidekick tray's filled buttons. */
export const ENQUEUE = "Enqueue";
export const SEND = "Send";
export const STOP = "Stop Sidekick";

/**
 * The Sidekick tray's controls: the rows directly above the composer's edge, from
 * the settings button's row down, at or right of that edge. Send is an ordinary word, so
 * the rows themselves are the scope — the placeholder and the chat say it
 * elsewhere.
 */
export const TRAY_CONTROLS: ScreenScope = {
  within: {
    name: "the Sidekick tray's controls",
    of: (reading) =>
      reading.composer && {
        top: controlsRow(reading),
        bottom: reading.composer.top - 1,
        left: reading.composer.left - 1,
        right: reading.size.columns,
      },
  },
};

/** The row the tray's controls start on, which holds the settings button. */
export function controlsRow(reading: ScreenReading): number {
  if (reading.composer === undefined) {
    throw new Error("this screen draws no Sidekick composer");
  }
  return controlsTop(
    reading.rows.map((row) => [...row]),
    reading.composer,
  );
}

/** How many times the tray's controls row shows this title, or none where no composer is drawn. */
export function trayFound(reading: ScreenReading, title: string): number {
  return reading.composer === undefined ? 0 : reading.found(title, TRAY_CONTROLS);
}

/** What the button that sends an open question's form starts with, before who asked. */
export const FORM_SUBMIT = "Submit to ";

/** The button that sends the answer to the Sidekick's own question. */
const SIDEKICK_SUBMIT = `${FORM_SUBMIT}Sidekick`;

/**
 * The heading of an open drawer: its title, then its filled Close at the end of
 * the row or of the pane. A title's words are one space apart, so the match
 * starts at the title rather than at a column to its left.
 */
const FORM_HEADING = /\S+(?: \S+)* +Close(?= *(?:│|$))/;

/** The cells of the open form's heading row, from its first letter through its Close. */
export function formHeading(reading: ScreenReading): ScreenBounds {
  const top = reading.rows.findIndex((row) => FORM_HEADING.test(row));
  const heading = FORM_HEADING.exec(reading.rows[top] ?? "");
  if (heading === null) {
    throw new Error("this screen draws no form heading");
  }
  return {
    top,
    bottom: top + 1,
    left: heading.index,
    right: heading.index + heading[0].length,
  };
}

/** A form's text field, by the edge it starts with. */
export const FIELD_EDGE = "▎";

/** Whether any Stop for the Sidekick is offered: the tray's button or Configure's. */
export function sidekickStopShown(reading: ScreenReading): boolean {
  return trayFound(reading, STOP) > 0 || reading.shows("[stop]");
}

/** How the History rail marks an entry that reached each outcome. */
export const RAIL: Readonly<Record<string, string>> = Object.freeze({
  ok: "✓",
  err: "×",
  cancelled: "-",
  unfinished: "●",
});

/** Send one Tab and wait for the screen it draws. */
export function* tab(page: ReplPage): Operation<void> {
  const before = page.screen().index;
  yield* page.key("Tab");
  yield* page.until("the screen after a Tab", (one) => one.index > before);
}

/** Send one Backspace and wait for the screen it draws. */
export function* backspace(page: ReplPage): Operation<void> {
  const before = page.screen().index;
  yield* page.key("Backspace");
  yield* page.until("the screen after a Backspace", (one) => one.index > before);
}

/** Type into whatever holds the keystrokes, and wait until the screen shows it. */
export function* typed(page: ReplPage, text: string): Operation<void> {
  yield* page.type(text);
  yield* page.until(`the screen showing ${JSON.stringify(text)}`, (one) => one.shows(text));
}

/** Focus the Draft directly, or follow the caller’s explicit keyboard route. */
export function* intoDraft(page: ReplPage, route: readonly PageKey[] = []): Operation<void> {
  if (route.length === 0) {
    if (
      page.screen().rows[0]?.includes("Rounds") &&
      !page.screen().shows("+ New Round") &&
      !page.screen().shows("New round draft")
    ) {
      yield* page.press("Rounds", { onRow: "XMD REPL" });
      yield* page.until(
        "the Round outlet",
        (one) => one.shows("+ New Round") || one.shows("New round draft"),
      );
    }
    if (!page.screen().shows("New round draft")) {
      yield* page.press("+ New Round");
    } else if (!page.screen().focuses("New round draft")) {
      if (numberFocused(page.screen())) {
        yield* page.type("\x072");
        yield* page.until("Draft actions focused", (one) => one.focuses("Submit"));
        yield* page.key("Backtab");
        yield* page.key("Backtab");
      } else {
        yield* page.type("\x075");
      }
    }
    yield* page.until("Round editor focus", (one) => one.focuses("New round draft"));
    return;
  }
  for (const name of route) {
    const before = page.screen().index;
    yield* page.key(name);
    yield* page.until(`the screen after ${name}`, (one) => one.index > before);
    yield* sleep(30);
  }
}

/**
 * Select the Sidekick, which is what gives its composer the keystrokes.
 *
 * Its own tab is the route, taken from the other one so the selection is a
 * real change: pressing the composer's prompt moves no focus on this product.
 */
export function* intoComposer(page: ReplPage): Operation<void> {
  yield* pressTab(page, BINDINGS, (one) => !composerShown(one));
  yield* pressTab(page, SIDEKICK, (one) => composerShown(one));
}

/**
 * Press one of the pane's tabs until the pane is the one it names.
 *
 * Measured: with an entry running, the first press on a tab leaves the reading
 * it draws unchanged and the second selects the pane, while on an idle screen
 * the first is enough. Pressing a tab already selected changes nothing, so the
 * walk is bounded and repeats are harmless.
 */
function* pressTab(
  page: ReplPage,
  tabLabel: string,
  chosen: (reading: ScreenReading) => boolean,
): Operation<void> {
  for (let press = 0; press < 3 && !chosen(page.screen()); press += 1) {
    const before = page.screen().index;
    yield* page.press(tabLabel, SIDEKICK_TABS);
    yield* page.until(`the screen after pressing ${tabLabel}`, (one) => one.index > before);
  }
  if (!chosen(page.screen())) {
    throw new Error(`pressing ${tabLabel} never gave its pane the reading. ${page.describe()}`);
  }
}

/** Paste source into the editor and wait for a visible fragment near its caret. */
export function* pasteDraft(
  page: ReplPage,
  text: string,
  route: readonly PageKey[] = [],
): Operation<void> {
  yield* intoDraft(page, route);
  const line = text.trimEnd().split("\n").at(-1) ?? "";
  const witness = (text.endsWith("\n") ? line.trimStart().slice(0, 12) : line.slice(-12)).trim();
  yield* page.type(text);
  if (witness !== "") {
    yield* page.until(
      `the Draft holding ${JSON.stringify(witness)}`,
      (one) => draftOpen(one) && draftShows(one, witness),
    );
  }
}

/** Put this text in the already active Draft. */
export function* draftText(
  page: ReplPage,
  text: string,
  route: readonly PageKey[] = [],
): Operation<void> {
  yield* intoDraft(page, route);
  yield* typed(page, text);
}

/** Submit enough recorded agent prompts to scroll the Round Transcript. */
export function* submitTranscriptTurns(page: ReplPage, count: number): Operation<void> {
  const prompts = Array.from({ length: count }, (_, index) => {
    page.repl.fake.script({ reply: "Reply witness " + index });
    return '<Prompt text="turn-' + String(index).padStart(2, "0") + '" />';
  });
  yield* pasteDraft(page, ['<Session name="manifest">', ...prompts, "</Session>"].join("\n"));
  yield* page.press("Submit");
  yield* page.until("the retained Transcript", (one) => one.readyFor(2));
}

/** Submit the composer's text with the Sidekick action shown in the tray. */
export function* sendMessage(page: ReplPage, text: string): Operation<void> {
  yield* intoComposer(page);
  yield* typed(page, text);
  const reading = yield* page.until(
    "the Sidekick composer action",
    (one) => trayFound(one, SEND) === 1 || trayFound(one, ENQUEUE) === 1,
  );
  yield* page.press(trayFound(reading, ENQUEUE) === 1 ? ENQUEUE : SEND, TRAY_CONTROLS);
}

/** Whether a failed Sidekick turn is said inline: a message's reply, or an automatic step. */
export function failedInline(reading: ScreenReading): boolean {
  return reading.shows("× Reply failed") || reading.shows("↳ × Sidekick reply failed");
}

/** Wait for a failed turn in the conversation, with no notice drawn over it. */
export function* inlineFailure(page: ReplPage): Operation<ScreenReading> {
  const failed = yield* page.until("the inline Sidekick failure", failedInline);
  if (failed.shows("Click X or press Esc")) {
    throw new Error(`a failure notice covers the conversation. ${page.describe()}`);
  }
  return failed;
}

/** Ask the Sidekick something and wait for a reply that shows this. */
export function* asked(page: ReplPage, text: string, shown: string): Operation<void> {
  yield* sendMessage(page, text);
  yield* page.until(`the reply showing ${JSON.stringify(shown)}`, (one) => one.shows(shown));
}

/** Press the Sidekick's own Stop. Waits for nothing: what Stop does is the case's question. */
export function stopSidekick(page: ReplPage): Operation<void> {
  // Its own Stop is in its pane. A drawer of its own covers that pane's tab,
  // and then the Stop to press is the drawer's: at or right of the way out
  // every drawer draws, which the Draft's own Stop is left of.
  const reading = page.screen();
  if (trayFound(reading, STOP) === 1) {
    return page.press(STOP, TRAY_CONTROLS);
  }
  if (reading.occurrences("[stop]") === 1) {
    return page.press("[stop]");
  }
  return page.press("[stop]", { onRow: "[close]" });
}

/** Its own Send offered and its own Stop gone. */
export function sidekickIdle(reading: ScreenReading): boolean {
  // A drawer of this pane covers its composer, and a pane with no composer
  // offers no Send: asked then, the answer is that it is not at rest.
  if (!composerShown(reading)) {
    return false;
  }
  return trayFound(reading, SEND) === 1 && trayFound(reading, STOP) === 0;
}

/**
 * The Sidekick pane's own rows, as this screen draws them.
 *
 * The wide tab row crosses the divider at the pane's left edge. At one outlet
 * the tab row has no divider before Sidekick and the pane is full width.
 */
export function paneLines(reading: ScreenReading): string[] {
  // A drawer over this pane covers its tab row, and then the pane draws none
  // of its own rows.
  if (!reading.found(SIDEKICK, SIDEKICK_TABS)) {
    return [];
  }
  const { row: tabs, column } = reading.locate(SIDEKICK, SIDEKICK_TABS);
  const floor = reading.rows[tabs].lastIndexOf("│", column) + 1;
  return reading.rows.map((row, index) =>
    index > tabs ? row.slice(Math.min(floor, row.length)) : "",
  );
}

/** Whether the Sidekick's own pane shows this text. */
export function sidekickShows(reading: ScreenReading, text: string): boolean {
  return paneLines(reading).some((row) => row.includes(text));
}

/** Wait until the History rail marks this entry with the mark its outcome has. */
export function entrySettles(
  page: ReplPage,
  order: number,
  outcome: keyof typeof RAIL,
): Operation<ScreenReading> {
  return page.until(
    `entry ${order} reaching ${outcome}`,
    (one) => railMark(one, order) === RAIL[outcome],
  );
}

/**
 * The mark the History rail gives one entry, or none where no screen names it.
 *
 * Read from the timeline's own row, where each number is followed by its mark.
 */
export function railMark(reading: ScreenReading, order: number): string | undefined {
  // The cancelled mark is a hyphen, which is a range inside a class anywhere but
  // the end of one: it goes last, beside the mark a refused entry wears.
  const marks = Object.values(RAIL).filter((mark) => mark !== RAIL.cancelled);
  const mark = new RegExp(`(?:^|\\s)${order} ([${marks.join("")}U⠋‖?-])`).exec(
    reading.rows.at(-1) ?? "",
  )?.[1];
  return mark === "⠋" || mark === "‖" || mark === "?" ? RAIL.unfinished : mark;
}

/** Whether focus is on the timeline's number for this Round, or on any of its numbers. */
export function numberFocused(reading: ScreenReading, order?: number): boolean {
  return new RegExp(`^${order ?? "\\d+"}\\b`).test(reading.focusedAt(-1) ?? "");
}

/** Whether the Sessions or Transcript pane heads a group with this Round's number. */
export function groupHeaded(reading: ScreenReading, order: number): boolean {
  return reading.rows.some((row) =>
    new RegExp(`^\\s*${order}(?: ·|\\s*$)`).test(row.split("│", 1)[0] ?? ""),
  );
}

/** The newest Round's number, as the timeline ends with it. */
export function newestNumber(reading: ScreenReading): number | undefined {
  const found = /(?:^|\s)(\d+)(?: \S)?\s*$/.exec(reading.rows.at(-1) ?? "")?.[1];
  return found === undefined ? undefined : Number(found);
}

/** Press the newest Round's number, which returns an older reading to the live one. */
export function* pressLive(page: ReplPage): Operation<void> {
  const newest = newestNumber(page.screen());
  if (newest === undefined) {
    throw new Error(`the timeline has no number: ${JSON.stringify(page.screen().rows.at(-1))}`);
  }
  yield* pressNumber(page, newest);
}

/** Press one Round's number where the timeline draws it. */
export function* pressNumber(page: ReplPage, order: number): Operation<void> {
  yield* pressOnTimeline(
    page,
    new RegExp(`(?:^|\\s)(${order})(?=\\s|$)`),
    `Round ${order}'s number`,
  );
}

function* pressOnTimeline(page: ReplPage, pattern: RegExp, what: string): Operation<void> {
  const shown = page.screen();
  const row = shown.rows.at(-1) ?? "";
  const found = pattern.exec(row);
  if (found === null) {
    throw new Error(`${what} is not on the timeline: ${JSON.stringify(row)}`);
  }
  const left = found.index + found[0].length - found[1].length;
  yield* page.press(found[1], {
    within: {
      top: shown.rows.length - 1,
      bottom: shown.rows.length,
      left,
      right: left + found[1].length,
    },
  });
}

/** Whether a drawer is open: its own way out is drawn, as a form's button or as a drawer's. */
export function drawerOpen(reading: ScreenReading): boolean {
  return reading.shows("[close]") || reading.rows.some((row) => FORM_HEADING.test(row));
}

/** Whether a permission request's form is open: its heading row says so. */
export function permissionOpen(reading: ScreenReading): boolean {
  return reading.rows.some((row) => /Permission requested +Close/.test(row));
}

/** The value the Round {@link retainBinding} submits keeps under `kept`. */
export const KEPT_READING = "retained reading";

/** Submit one Round that retains `kept`, and wait for it to settle. */
export function* retainBinding(page: ReplPage, order = 1): Operation<void> {
  yield* pasteDraft(page, `<Let as="kept" value="${KEPT_READING}" />`);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* entrySettles(page, order, "ok");
}

/**
 * Open the retained `kept` binding's drawer from Bindings' Output reading.
 *
 * A route drawer with its own Close, over a Round {@link retainBinding}
 * submitted. Bindings is in the inspection column, so this opens at a width
 * that draws it.
 */
export function* openBindingDrawer(page: ReplPage): Operation<void> {
  yield* selectPane(page, "bindings");
  const column = (one: ScreenReading) => {
    const heading = one.rows.findIndex((line) => line.includes(SIDEKICK));
    const left = one.rows[heading]?.lastIndexOf("│", one.rows[heading].indexOf(SIDEKICK)) ?? -1;
    if (left < 0) {
      throw new Error(`this screen draws no inspection column: ${JSON.stringify(one.rows)}`);
    }
    return { left: left + 1, right: one.size.columns, top: heading + 1, bottom: one.size.rows };
  };
  yield* page.press("Output", { within: column(page.screen()) });
  yield* page.until("the Output bindings", (one) => one.shows("kept ="));
  yield* page.press("kept =", { within: column(page.screen()) });
  yield* page.until(
    "the binding drawer",
    (one) => drawerOpen(one) && one.shows("Binding · kept") && one.shows(`"${KEPT_READING}"`),
  );
}

/**
 * This location, reading one nested component of a Round instead.
 *
 * A finished Round offers no control for its nested components, so a saved
 * location is how a reading of one opens. `occurrence` counts the calls of that
 * name in depth-first order.
 */
export function nestedLocation(
  location: string,
  model: ReplModel,
  order: number,
  name: string,
  occurrence = 0,
): string {
  const decoded = decodeLocation(location);
  if (!decoded.ok) {
    throw decoded.error;
  }
  const entry = model.entries[order - 1]?.scope;
  if (entry === undefined) {
    throw new Error(`this history holds no Round ${order}`);
  }
  const paths = (scope: ReplScope, above: readonly string[]): readonly (readonly string[])[] =>
    scope.scopes.flatMap((child) => {
      const path = [...above, child.key];
      return [...(child.name === name ? [path] : []), ...paths(child, path)];
    });
  const scopes = paths(entry, [entry.key])[occurrence];
  if (scopes === undefined) {
    throw new Error(`Round ${order} called ${name} fewer than ${occurrence + 1} times`);
  }
  return encodeLocation({ ...decoded.value, scopes, tab: undefined, step: undefined, drawers: [] });
}

/**
 * Read one Round through the timeline, the way a person does: its number, turning
 * pages with `‹` and `›` until the number is drawn. Ends with focus on it.
 *
 * Activating the number of the Round being read asks for nothing, so that Round
 * is left alone and focus stays where it was.
 */
export function* chooseInlineRound(page: ReplPage, order: number): Operation<void> {
  if (new RegExp(`Round ${order}\\b`).test(page.screen().rows[2] ?? "")) {
    return;
  }
  const drawn = (one: ScreenReading) =>
    [...(one.rows.at(-1) ?? "").matchAll(/(?:^|\s)(\d+)(?=\s|$)/g)].map((found) =>
      Number(found[1]),
    );
  while (!drawn(page.screen()).includes(order)) {
    // The newest number is on every page, so the others say where this page is.
    const numbers = drawn(page.screen()).slice(0, -1);
    const before = page.screen().index;
    const older = numbers.length === 0 || order < Math.min(...numbers);
    yield* pressOnTimeline(
      page,
      older ? /(?:^|\s)(‹)(?=\s|$)/ : /(?:^|\s)(›)(?=\s|$)/,
      older ? "the older page control" : "the newer page control",
    );
    yield* page.until("another page of numbers", (one) => one.index > before);
  }
  yield* pressNumber(page, order);
  yield* page.until(`Round ${order} read from the timeline`, (one) => numberFocused(one, order));
}

/** Press the way out of the open drawer, or of the Sidekick's form where no drawer is open. Waits for nothing. */
export function pressClose(page: ReplPage): Operation<void> {
  const reading = page.screen();
  if (reading.shows("[close]")) {
    return page.press("[close]");
  }
  return drawerOpen(reading)
    ? page.press("Close", { within: formHeading(reading) })
    : page.press("Close", { onRow: SIDEKICK_SUBMIT });
}

/** Put the open drawer away with its own Close, or the Sidekick's form where no drawer is open. */
export function* closeDrawer(page: ReplPage): Operation<void> {
  if (!drawerOpen(page.screen())) {
    yield* pressClose(page);
    yield* page.until("the Sidekick's form closing", (one) => !one.shows(SIDEKICK_SUBMIT));
    return;
  }
  yield* pressClose(page);
  yield* page.until(
    "the drawer closing and restoring its input destination",
    (one) => !drawerOpen(one) && !one.shows("Enter closes"),
  );
}

/** Whether the person said this, as the chat attributes it. */
export function saidByPerson(reading: ScreenReading, text: string): boolean {
  return reading.shows(`[U] ${text}`);
}

/** Whether the Sidekick said this, as the chat attributes it. */
export function saidBySidekick(reading: ScreenReading, text: string): boolean {
  return reading.shows(`[S] ${text}`);
}

/** The words of a refusal, for a case that asserts the refusal itself. */
export function* refusal(attempt: Operation<unknown>): Operation<string> {
  try {
    yield* attempt;
  } catch (caught) {
    return caught instanceof Error ? caught.message : String(caught);
  }
  throw new Error("that operation was expected to refuse, and it completed");
}

/** Collapse whitespace, for a value the screen wrapped over several rows. */
export function unwrapped(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Wait for the first screen a command this case started drew for a person.
 *
 * For a case that runs `runReplProgram` itself, with options the page does not
 * mount: the same middleware the page installs, around the write the product
 * already had, so the wait is per completed write rather than a poll. The way
 * out is on every drawable screen of this product, so its label is what says
 * there is one. Install this before the command is spawned and yield the
 * operation it answers with where the screen has to be up.
 */
export function* drawnScreen(terminal: Terminal): Operation<Operation<void>> {
  const first = withResolvers<void>();
  yield* ReplTerminal.around({
    *write([bytes], next) {
      yield* next(bytes);
      if (frameOpened(terminal.screen?.rows() ?? [])) {
        first.resolve();
      }
    },
  });
  return race([
    first.operation,
    (function* (): Operation<void> {
      yield* sleep(MOUNTED_DEADLINE_MS);
      throw new Error(`no screen offering the way out was drawn within ${MOUNTED_DEADLINE_MS}ms`);
    })(),
  ]);
}

/** The round bar stays visible while Send temporarily hides the heading. */
export function draftOpen(reading: ScreenReading): boolean {
  return reading.rows.some((row) => row.includes("Discard") && row.includes("Submit"));
}

/** Whether the open editor's interior holds this text. */
export function draftShows(reading: ScreenReading, text: string): boolean {
  if (!draftOpen(reading)) {
    throw new Error("the Round editor is closed");
  }
  const actions = reading.locate("Discard");
  const bottom = reading.rows
    .slice(0, actions.row)
    .findLastIndex((row) =>
      [...row.matchAll(/└─+┘/g)].some(
        (edge) => edge.index <= actions.column && edge.index + edge[0].length > actions.column,
      ),
    );
  const bottomEdge = /└─+┘/.exec(reading.rows[bottom] ?? "");
  if (bottomEdge === null) {
    throw new Error("the open Round editor has no bottom border");
  }
  const { column: left } = reading.locate(bottomEdge[0], { onRow: bottomEdge[0] });
  const topEdge = `┌${"─".repeat(bottomEdge[0].length - 2)}┐`;
  const { row: top } = reading.locate(topEdge, { onRow: topEdge });
  return (
    reading.found(text, {
      within: {
        top: top + 1,
        bottom,
        left: left + 2,
        right: left + bottomEdge[0].length - 2,
      },
    }) > 0
  );
}

/** Whether the Draft holds this text, and the composer does not. */
export function draftHolds(reading: ScreenReading, text: string): boolean {
  return draftShows(reading, text) && reading.found(text, COMPOSER_VALUE) === 0;
}

/** Whether the composer holds this text. */
export function composerHolds(reading: ScreenReading, text: string): boolean {
  return reading.found(text, COMPOSER_VALUE) > 0;
}

/** Whether a question's form is open: its own button says so. */
export function formOpen(reading: ScreenReading): boolean {
  return reading.shows(FORM_SUBMIT);
}

/** Whether the Sidekick's own question has the keys: its form is drawn, and what goes to it is not. */
export function answeringSidekick(reading: ScreenReading): boolean {
  return reading.shows(SIDEKICK_SUBMIT) && !reading.shows("Answer Sidekick");
}

/** Go to the Sidekick's own question and wait for its form to have the keys. */
export function* openQuestion(page: ReplPage): Operation<void> {
  yield* page.press("Answer Sidekick");
  yield* page.until("the question's first field owning input", answeringSidekick);
}

/**
 * Reach a question form's second field, the one that takes text.
 *
 * This product's review forms ask for a choice and then for text, so the local
 * moves run through the options, however many there are, to the first line that
 * is typed into.
 */
export function* intoSecondField(page: ReplPage): Operation<void> {
  while (!page.screen().focuses(FIELD_EDGE)) {
    const before = page.screen().index;
    yield* page.key("Alt+ArrowDown");
    yield* page.until("the next stop in the form", (one) => one.index > before);
  }
}

/** Walk that route and type this answer, which is what says the field took it. */
export function* answerField(page: ReplPage, name: string, text: string): Operation<void> {
  yield* intoSecondField(page);
  yield* page.type(text);
  yield* page.until(`${name} holding ${JSON.stringify(text)}`, (one) =>
    fieldShows(one, name, text),
  );
}

/** Whether the open form shows this text in the first text field under this name. */
export function fieldShows(reading: ScreenReading, name: string, text: string): boolean {
  return reading.rows.some(
    (row, at) =>
      row.includes(name) &&
      reading.rows
        .slice(at + 1)
        .find((one) => one.includes(`${FIELD_EDGE} `))
        ?.includes(text) === true,
  );
}

/** Choose one of the options a form draws for a choice field, and wait for its mark. */
export function* chooseOption(page: ReplPage, label: string): Operation<void> {
  yield* page.press(`○ ${label}`);
  yield* page.until(`${label} being chosen`, (one) => one.shows(`◉ ${label}`));
}

/** Submit the open form with its own control. */
export function submitForm(page: ReplPage): Operation<void> {
  return page.press(FORM_SUBMIT);
}

/** Open Configure from the Sidekick composer and wait for what it draws. */
export function* openConfigure(page: ReplPage): Operation<void> {
  const screen = page.screen();
  const composer = screen.composer;
  if (composer === undefined) {
    throw new Error("this screen draws no Sidekick composer");
  }
  yield* page.press(configureLabel(screen), {
    within: { ...composer, top: controlsRow(screen), bottom: controlsRow(screen) + 1 },
  });
  yield* page.until("Configure", (one) => one.shows("Refresh"));
}

/**
 * The pane's own way to configure, as it is drawn.
 *
 * It names the agent this conversation holds, and a replacement changes that
 * name — so the control is read from the screen rather than spelled out by a
 * case that would then be naming an agent instead of a control.
 */
export function configureLabel(reading: ScreenReading): string {
  const composer = reading.composer;
  const row =
    composer === undefined
      ? ""
      : (reading.rows[controlsRow(reading)]?.slice(composer.left - 1, composer.right + 1) ?? "");
  return row.trimStart().replace(/^>/, "").split(/ {2,}/)[0].trim();
}

/** Select one of the inspection column's two tabs and wait for its reading. */
export function selectPane(page: ReplPage, pane: "sidekick" | "bindings"): Operation<void> {
  return pane === "sidekick"
    ? pressTab(page, SIDEKICK, (one) => composerShown(one))
    : pressTab(page, BINDINGS, (one) => !composerShown(one));
}

/**
 * Whether the open drawer shows this text in its own cells.
 *
 * At or right of the way out every drawer draws, which is the drawer's own
 * left edge: the readings behind it are left of that cell.
 */
export function drawerShows(reading: ScreenReading, text: string): boolean {
  return drawerLines(reading).some((row) => row.includes(text));
}

/**
 * The open drawer's own row offering this choice, or none.
 *
 * A choice is drawn as its mark and its name, and a grouped one carries its
 * group before the name — "( ) Speed \u00b7 Fast" — so the row is found by the
 * mark and the name together rather than by one string.
 */
function choiceRow(reading: ScreenReading, name: string): string | undefined {
  if (!reading.shows("Refresh")) {
    return undefined;
  }
  const bottom = reading.locate("Refresh").row;
  return drawerLines(reading)
    .slice(0, bottom)
    .find((row) => row.includes(name));
}

/** Wait until the open drawer offers this choice. */
export function offeredChoice(page: ReplPage, name: string): Operation<ScreenReading> {
  return page.until(`the choice of ${name}`, (one) => choiceRow(one, name) !== undefined);
}

/** Whether this choice is offered at all. */
export function offered(reading: ScreenReading, name: string): boolean {
  return choiceRow(reading, name) !== undefined;
}

/** Whether this choice wears the mark the chosen one wears. */
export function chosen(page: ReplPage, name: string): boolean {
  const reading = page.screen();
  const onRow = choiceRow(reading, name);
  if (onRow === undefined) {
    return false;
  }
  return (
    onRow.slice(0, onRow.indexOf(name)).lastIndexOf("◉") >
    onRow.slice(0, onRow.indexOf(name)).lastIndexOf("○")
  );
}

/** Press this choice, inside the drawer that offers it, and wait for its mark. */
export function* chooseOffered(page: ReplPage, name: string): Operation<void> {
  yield* offeredChoice(page, name);
  yield* page.press(name, { onRow: choiceRow(page.screen(), name) });
  yield* page.until(`${name} being chosen`, () => chosen(page, name));
}

/** Wait for the open drawer to go, however it was asked to. */
export function drawerGone(page: ReplPage): Operation<ScreenReading> {
  return page.until("the drawer closing", (one) => !drawerOpen(one) && !one.shows("Refresh"));
}

/** Press the drawer's own way out and wait for it to go. */
export function* closeConfigure(page: ReplPage): Operation<void> {
  yield* page.press("Close", { onRow: "Refresh" });
  yield* drawerGone(page);
}

/**
 * Replace the agent Configure is holding.
 *
 * Configure enters its Agent field. Backspaces take the name it holds and the
 * replacement is typed in.
 * Receipt: work/terminal-field-routes-2/receipts/.
 */
export function* replaceAgent(page: ReplPage, name: string): Operation<void> {
  yield* retypeAgent(page, name);
}

/**
 * Type a name over the one that field already holds.
 *
 * For a second replacement in the same drawer session, where the field has the
 * keystrokes already: walking its route again would walk away from it.
 */
export function* retypeAgent(page: ReplPage, name: string): Operation<void> {
  yield* clearAgentField(page);
  yield* page.type(name);
  yield* page.until(
    `the Agent field holding ${JSON.stringify(name)}`,
    (one) => agentName(one) === name,
  );
}

/** The name Configure's Agent field is drawn holding, after its own prompt. */
export function agentName(reading: ScreenReading): string {
  const row = drawerLines(reading).find((one) => one.includes("Agent ")) ?? "";
  return row.slice(row.indexOf("Agent ") + "Agent ".length).trim();
}

/**
 * Take the name that field holds, one Backspace at a time.
 *
 * Read from the field's own value rather than from a count of characters: the
 * name it holds is whatever an earlier replacement left there, and the field
 * clips a name wider than its own room.
 */
export function* clearAgentField(page: ReplPage): Operation<void> {
  for (let press = 0; press < 80 && agentName(page.screen()) !== ""; press += 1) {
    yield* backspace(page);
  }
  if (agentName(page.screen()) !== "") {
    throw new Error(`the Agent field still holds a name. ${page.describe()}`);
  }
}

/** Page through drawer Content until it shows this text. */
export function* scrollDrawerTo(page: ReplPage, text: string): Operation<void> {
  for (let press = 0; press < 180 && !drawerShows(page.screen(), text); press += 1) {
    const before = page.screen().index;
    yield* page.key("PageDown");
    yield* page.until("the drawer scrolling", (one) => one.index > before);
  }
  if (!drawerShows(page.screen(), text)) {
    throw new Error(`the drawer never showed ${JSON.stringify(text)}. ${page.describe()}`);
  }
}

/** The open drawer's own rows, from the way out it draws rightward. */
function drawerEdge(reading: ScreenReading): number {
  if (reading.shows("Refresh")) {
    return reading.locate("Refresh").column - 2;
  }
  if (!reading.shows("[close]")) {
    return formHeading(reading).left;
  }
  const wayOut = "[close]";
  return Math.min(
    ...["[stop]", wayOut]
      .filter((label) => reading.found(label, { onRow: wayOut }) === 1)
      .map((label) => reading.locate(label, { onRow: wayOut }).column),
  );
}

export function drawerLines(reading: ScreenReading): string[] {
  if (!drawerOpen(reading) && !reading.shows("Refresh")) {
    return [];
  }
  const edge = drawerEdge(reading);
  const bottom = reading.shows("Refresh") ? reading.locate("Refresh").row + 1 : reading.rows.length;
  return reading.rows.slice(0, bottom).map((row) => row.slice(Math.min(edge, row.length)));
}

/** The rows to the left of the open drawer, which is what it does not cover. */
export function besideDrawer(reading: ScreenReading): string[] {
  if (!drawerOpen(reading) && !reading.shows("Refresh")) {
    return [...reading.rows];
  }
  const edge = drawerEdge(reading);
  return reading.rows.map((row) => row.slice(0, Math.min(edge, row.length)));
}

/**
 * Press the control that adopts what Configure is holding.
 *
 * It is Apply, except while what it would do is a replacement — then this
 * drawer draws the way to start the conversation that replacement needs, in
 * its place. Waits for nothing: what adopting does is the case's question.
 */
export function* applyConfigure(page: ReplPage): Operation<void> {
  yield* page.press(drawerShows(page.screen(), "Start new chat") ? "Start new chat" : "Apply", {
    onRow: "Refresh",
  });
}
