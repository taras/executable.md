/**
 * The destinations this screen has shown, for Back and Forward.
 *
 * Process-local: the list starts empty on every open, and no location or record
 * carries it. A destination is what a person would call the place they were —
 * a Round and its reading, an earlier position, a receipt, a filtered session,
 * a saved chat, or the open document at a line — and none of how they were
 * looking at it. Scrolling, focus, drawers, the Round draft and the surface
 * a narrow screen switches between are not part of one, so changing them adds
 * nothing and going Back leaves them alone.
 *
 * The draft is execution-wide and stays out of every step: Back changes what
 * is shown, never what is being typed.
 */

import type { ReplRoute } from "./route.ts";

/** What the Round pane shows behind the Round editor: the open document or the selected Round. */
export type ReplRoundPaneChoice = "document" | "round";

/** One place Back or Forward can return to. */
export interface ReplDestination {
  /** The route's place-naming members, without the draft, drawers or document address. */
  readonly route: ReplRoute;
  readonly pane: ReplRoundPaneChoice;
  /** The document and its caret's source line, when the pane shows one. */
  readonly document?: { readonly path: string; readonly line: number };
}

/** The steps shown so far, and which of them is showing. */
export interface ReplBackForward {
  readonly steps: readonly ReplDestination[];
  readonly at: number;
  /** A step waiting on the editor's question before it is shown. */
  readonly pending?: ReplPendingStep;
}

/**
 * A step to a document the editor does not hold, waiting on its question.
 *
 * Nothing moves while it waits: the place stays where it was, and only the
 * editor's question is drawn. The step is taken once the document it names
 * opens. Any other answer leaves the place and the history as they were, and
 * choosing somewhere else in the meantime ends the wait and is recorded as
 * any choice is.
 */
export interface ReplPendingStep {
  readonly at: number;
  readonly destination: ReplDestination;
  /** The place showing while the question waits. */
  readonly showing: ReplDestination;
  /** What the Round pane showed before the question took it. */
  readonly pane: ReplRoundPaneChoice;
  /** Whether the Round editor stood over that pane, to open again if the step is not taken. */
  readonly draft: boolean;
}

/** The members of a route that name a place rather than how it is being read. */
function placeOf(route: ReplRoute): ReplRoute {
  const { document: _document, documentLine: _line, ...rest } = route;
  return Object.freeze({
    ...rest,
    drawers: Object.freeze([]),
    draft: undefined,
  });
}

/** The destination a screen with this route and Round pane choice is showing. */
export function destinationOf(
  route: ReplRoute,
  pane: ReplRoundPaneChoice,
  document: { readonly path: string; readonly line: number } | undefined,
): ReplDestination {
  return Object.freeze({
    route: placeOf(route),
    pane: document === undefined ? "round" : pane,
    ...(pane === "document" && document !== undefined
      ? { document: Object.freeze({ path: document.path, line: document.line }) }
      : {}),
  });
}

/**
 * Whether two destinations are the same place.
 *
 * The document's line is not part of the place: moving the caret updates the
 * step it is on. The surface, the narrow view and the right-hand pane are tab
 * choices, not places. A Round shows its Source and Output together, so which
 * of them has focus is not a place either; a receipt's two tabs are.
 */
export function samePlace(one: ReplDestination, other: ReplDestination): boolean {
  const a = one.route;
  const b = other.route;
  return (
    one.pane === other.pane &&
    one.document?.path === other.document?.path &&
    a.execution === b.execution &&
    a.at === b.at &&
    a.inspect === b.inspect &&
    a.tab === b.tab &&
    a.step === b.step &&
    a.receipt === b.receipt &&
    a.session === b.session &&
    a.sidekick === b.sidekick &&
    a.scopes.length === b.scopes.length &&
    a.scopes.every((scope, index) => scope === b.scopes[index])
  );
}

/**
 * The history after a screen showed this destination.
 *
 * The same place updates the step it is on; a new one replaces every step
 * after it.
 */
export function recorded(
  history: ReplBackForward | undefined,
  destination: ReplDestination,
): ReplBackForward {
  if (history === undefined) {
    return Object.freeze({ steps: Object.freeze([destination]), at: 0 });
  }
  const showing = history.steps[history.at];
  if (showing !== undefined && samePlace(showing, destination)) {
    if (showing.document?.line === destination.document?.line) {
      return history;
    }
    const steps = [...history.steps];
    steps[history.at] = destination;
    return Object.freeze({ steps: Object.freeze(steps), at: history.at });
  }
  return Object.freeze({
    steps: Object.freeze([...history.steps.slice(0, history.at + 1), destination]),
    at: history.at + 1,
  });
}

/** The step one move away, or none at either end. */
export function stepTo(
  history: ReplBackForward | undefined,
  direction: -1 | 1,
): { readonly at: number; readonly destination: ReplDestination } | undefined {
  if (history === undefined) {
    return undefined;
  }
  const at = history.at + direction;
  const destination = history.steps[at];
  return destination === undefined ? undefined : { at, destination };
}

/** The same steps with a different one showing, and nothing waiting. */
export function arrivedAt(history: ReplBackForward, at: number): ReplBackForward {
  return Object.freeze({ steps: history.steps, at });
}

/** The same steps with this one waiting on the editor's question. */
export function waitingFor(history: ReplBackForward, pending: ReplPendingStep): ReplBackForward {
  return Object.freeze({ steps: history.steps, at: history.at, pending: Object.freeze(pending) });
}
