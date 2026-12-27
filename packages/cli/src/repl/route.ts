/**
 * Where the REPL is, as one string a person can copy.
 *
 * A location names the Journal, the surface, the structure selected inside it,
 * the drawers stacked over it and — optionally — the exact history position the
 * whole view is frozen at. That is everything a second process needs to
 * reconstruct what the first one was showing, which is why nothing about the
 * *running* process appears here: pause is expansion control and keyboard focus
 * is derived, so neither is a place, and a URL that carried them would describe
 * a session instead of a view.
 *
 * ```text
 * xmd://repl/<execution>/<surface>[/<entry>][/<scope>]*[/+<drawer>]*
 *   [?at=<marker>][&inspect][&draft=<text>][&session=<session-key>]
 *   [&receipt=<saved-feedback-key>][&view=source|output|sidekick][&right=bindings|sidekick]
 *   [&sidekick=<conversation-id>][&document=<path>][#L<line>]
 * ```
 *
 * The codec is pure and has no model. `decodeLocation` decides only what the
 * grammar can decide — a malformed escape, a missing segment, an illegal
 * combination — and `resolveLocation` decides everything that depends on what a
 * Journal actually holds, by looking the exact objects up in a frozen model. The
 * split is what keeps a typo in a location from being answered with a guess
 * about the history.
 *
 * `draft` is the next entry's text, and it is execution-wide. An admitted entry
 * is immutable, so what is being typed is always the one *after* whatever a
 * reader is looking at — which is why it accompanies a selected entry, a nested
 * scope, a drawer stack, a conversation filter and a frozen history position
 * rather than being a state the execution can only be in before its first entry.
 *
 * `view` and `right` are the two choices the Sidekick adds, and they are
 * independent of the surface and of each other: `view=sidekick` names the
 * Sidekick as the reading, while the entries or sessions surface stays selected
 * underneath it, and `right` retains which right-hand pane was being read.
 * Omitting `view` selects the surface itself, and omitting `right` means the
 * Sidekick — so every location written before they existed still decodes to the
 * view it described and still encodes to exactly its own spelling.
 *
 * `session` selects one Agent conversation to filter the Sessions list by. It
 * is the provider's own session key, which is the one name for a conversation
 * that a second process reading the same Journal would arrive at too. The live
 * permission drawer is spelled `+permission` and carries nothing: the request it
 * opens over belongs to this process, and a URL naming one would be a URL
 * naming something no other reader could ever have.
 *
 * `+input:<name>` and `+output:<name>` open one value of the selected entry's
 * Input or Output. Both read the entry rather than the innermost scope, so the
 * same name under each view, and under each entry, is a different value.
 */

import { Err, Ok } from "effection";
import type { Result } from "effection";
import type { SidekickFeedback } from "./sidekick/model.ts";

import { entryInputBindings, entryOutput, roundSteps } from "./model.ts";
import type {
  ReplAgentSession,
  ReplBinding,
  ReplElicitation,
  ReplModel,
  ReplScope,
} from "./model.ts";

type ReceiptOrigin = Pick<SidekickFeedback, "conversation" | "response" | "turn">;

export function receiptKey(origin: ReceiptOrigin): string {
  return `${origin.conversation}:${origin.response}:${origin.turn}`;
}

/** The one scheme and authority a REPL location has. */
const PREFIX = "xmd://repl/";

/** What a location could not say, and why nothing was selected. */
export class ReplRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplRouteError";
  }
}

/** The two surfaces this slice has. */
export type ReplSurface = "entries" | "sessions";

/**
 * The reading a location names instead of its surface.
 *
 * One value, because the surface is still the two above: a person reading the
 * Sidekick has not stopped having an entries or sessions surface selected, and
 * the saved one is what they come back to.
 */
export type ReplReading = "sidekick";
export type ReplRoundTab = "source" | "output";

/** Which right-hand pane a location retains. */
export type ReplPane = "bindings" | "sidekick";

/** Which of an entry's two binding readings is meant: what it started with, or its result. */
export type ReplBindingsView = "input" | "output";

/** One drawer in the stack, as the grammar spells it. */
export type ReplDrawerRef =
  | { readonly kind: "binding"; readonly name: string }
  | { readonly kind: "entry-value"; readonly view: ReplBindingsView; readonly name: string }
  | { readonly kind: "recorded-elicit"; readonly marker: string }
  | { readonly kind: "live-elicit" }
  | { readonly kind: "live-permission" }
  /** `+history`, kept so saved locations still read; it opens no drawer. */
  | { readonly kind: "history" };

/** A drawer reference that opens something. */
export type ReplOpenableDrawer = Exclude<ReplDrawerRef, { readonly kind: "history" }>;

/** One decoded location. Every member is what the grammar said, parsed. */
export interface ReplRoute {
  readonly execution: string;
  readonly surface: ReplSurface;
  /** The entry and then each nested scope key, outermost first. */
  readonly scopes: readonly string[];
  readonly drawers: readonly ReplDrawerRef[];
  /** The history position the whole view is frozen at, or none for the head. */
  readonly at: string | undefined;
  /** Whether that frozen position is read-only. Requires `at`. */
  readonly inspect: boolean;
  /**
   * Text typed for the next entry and not yet admitted.
   *
   * Execution-wide rather than a state one entry can be in: an entry is
   * immutable once admitted, so what is being typed is always the *next* one and
   * is a different thing from whichever entry a reader happens to be looking at.
   * It therefore accompanies a selected entry, a nested scope, either surface, a
   * drawer stack, a conversation filter and a frozen history position.
   */
  readonly draft: string | undefined;
  /**
   * The one conversation the Sessions list is filtered to, by provider session
   * key. Absent means every conversation.
   */
  readonly session: string | undefined;
  /**
   * The reading selected instead of the surface, or none for the surface.
   *
   * Beside {@link surface} rather than a third spelling of it, because the two
   * are independent: somebody who reads the Sidekick and comes back is owed the
   * entries or sessions surface they left, and a location that spelled the
   * Sidekick as a surface would have had to forget it.
   */
  readonly view: ReplReading | undefined;
  readonly receipt?: string;
  readonly tab?: ReplRoundTab | undefined;
  readonly step?: string | undefined;
  /**
   * Which right-hand pane this location retains, or none.
   *
   * Absent is the Sidekick, which is what a location written before this member
   * existed means by saying nothing — and saying nothing is what keeps those
   * locations spelled exactly as they were.
   */
  readonly right: ReplPane | undefined;
  /**
   * The saved Sidekick chat to read, by its CLI conversation ID.
   *
   * Absent follows the current chat. Selecting one changes only the reading;
   * it never changes which conversation Send or Retry may continue.
   */
  readonly sidekick: string | undefined;
  /** Project-relative path of the document editor target, when this location names one. */
  readonly document?: string | undefined;
  /** One-based source line anchor (`#L42`) within {@link document}, when named. */
  readonly documentLine?: number | undefined;
}

/**
 * What this execution's Sidekick says, for a location that names one of them.
 *
 * Separate from the entry facts beside it because the two files are separate
 * histories with separate owners: nothing in an entry prefix answers for a
 * chat, and nothing in a chat answers for an entry. A caller that has no
 * Sidekick passes none, which is a different answer from a Sidekick that has
 * held no conversation.
 */
export interface ReplSidekickAvailability {
  /** Every saved chat this history holds, in the order it prepared them. */
  readonly chats: readonly string[];
  readonly receipts?: readonly ReceiptOrigin[];
  /**
   * The saved responses whose Submit admitted a Round, as `conversation:response`.
   *
   * A receipt location may name one before its result is delivered: what it
   * reads is that response's saved source.
   */
  readonly started?: readonly string[];
  /**
   * The provider conversations its applicable facts establish, earliest first.
   *
   * Complete saved facts plus this process's exact live publication facts.
   * They are applicable beside any entry position, because freezing the entry
   * prefix freezes entry facts and says nothing about a chat.
   */
  readonly sessions: readonly string[];
  /** Why this history cannot be read at all, when that is the answer. */
  readonly refusal: string | undefined;
}

/**
 * What this process can say about state no Journal holds.
 *
 * A waiting question, a waiting permission request and a conversation that has
 * started but settled nothing are all live facts: a history records answers and
 * completed turns, so no reading of any prefix can establish one. The process
 * holding them says so, and a caller that holds none passes {@link NO_LIVE} —
 * which is also the default, because a caller that cannot say is a caller with
 * nothing to say, and resolving a drawer it does not have would accept a URL
 * naming something nothing will mount.
 */
export interface ReplLiveAvailability {
  /** Whether a live question is waiting to be answered. */
  readonly elicit: boolean;
  /** Whether a live permission request is selected and waiting. */
  readonly permission: boolean;
  /** The non-empty session keys live turns have started under. */
  readonly sessions: readonly string[];
  /**
   * What this execution's Sidekick says, where the screen has one.
   *
   * Here because the model this route resolves against is the *entry* history,
   * which holds not one chat record — so the only thing that can answer for a
   * saved chat or a chat's provider conversation is the caller composing both
   * readings. Absent is no Sidekick at all.
   */
  readonly sidekick?: ReplSidekickAvailability;
}

/** No live capability at all: what a cold reader of a Journal has. */
export const NO_LIVE: ReplLiveAvailability = Object.freeze({
  elicit: false,
  permission: false,
  sessions: Object.freeze([]),
});

/** One drawer resolved against a model. */
export type ReplDrawer =
  | { readonly kind: "binding"; readonly name: string; readonly binding: ReplBinding }
  | {
      readonly kind: "entry-value";
      readonly view: ReplBindingsView;
      readonly name: string;
      readonly binding: ReplBinding;
    }
  | { readonly kind: "recorded-elicit"; readonly elicitation: ReplElicitation }
  | { readonly kind: "live-elicit" }
  | { readonly kind: "live-permission" };

/** What one location selects in one model. */
export interface ReplSelection {
  readonly route: ReplRoute;
  readonly surface: ReplSurface;
  /** The root scope of the entry this location selected, when it selected one. */
  readonly entry: ReplScope | undefined;
  /** The entry and each selected nested scope, outermost first. */
  readonly ancestry: readonly ReplScope[];
  /** The innermost selected scope, which is the entry when only it was named. */
  readonly scope: ReplScope | undefined;
  /**
   * The retained conversation the filter names, when the history holds it.
   *
   * None where no filter was asked for, and none where the key names a live
   * conversation that has settled nothing yet — there is no retained group to
   * point at until one of its turns is appended.
   */
  readonly session: ReplAgentSession | undefined;
  /**
   * The saved Sidekick chat this location reads, when it names one.
   *
   * The exact ID, because that is what a CLI conversation is named by and the
   * reading is the whole of what it selects. None is the current chat, which is
   * what omission means — never a chat chosen on somebody's behalf.
   */
  readonly sidekick: string | undefined;
  readonly drawers: readonly ReplDrawer[];
}

/**
 * Decode one location into a typed route.
 *
 * Equivalent spellings decode to the same route: percent escapes are resolved,
 * and query members are read by name rather than by position. What decoding
 * refuses is the grammar's own business — an unreadable escape, an absent
 * execution or surface, `inspect` with no position to inspect, a drawer before
 * a scope, a drawer on a surface that cannot hold it, or a member nothing
 * defines.
 */
export function decodeLocation(location: string): Result<ReplRoute> {
  if (!location.startsWith(PREFIX)) {
    return refuse(`a REPL location begins with ${PREFIX}`);
  }
  const rest = location.slice(PREFIX.length);
  const hash = rest.indexOf("#");
  const beforeFragment = hash === -1 ? rest : rest.slice(0, hash);
  const fragmentText = hash === -1 ? undefined : rest.slice(hash + 1);
  const split = beforeFragment.indexOf("?");
  const pathText = split === -1 ? beforeFragment : beforeFragment.slice(0, split);
  const queryText = split === -1 ? "" : beforeFragment.slice(split + 1);

  const segments = pathText.length === 0 ? [] : pathText.split("/");
  if (segments.length < 2) {
    return refuse("a REPL location names an execution and a surface");
  }
  const decoded: string[] = [];
  for (const segment of segments) {
    if (segment.length === 0) {
      return refuse("a REPL location has no empty path segment");
    }
    const value = decodeSegment(segment);
    if (value === undefined) {
      return refuse("a REPL location's escapes must be readable");
    }
    decoded.push(value);
  }

  const execution = decoded[0];
  if (!isOpaqueExecution(execution)) {
    return refuse("an execution is named by the opaque identifier the REPL created for it");
  }
  const surface = decoded[1];
  if (surface !== "entries" && surface !== "sessions") {
    return refuse('a REPL location addresses the "entries" or the "sessions" surface');
  }

  const scopes: string[] = [];
  const drawers: ReplDrawerRef[] = [];
  for (const segment of decoded.slice(2)) {
    if (segment.startsWith("+")) {
      const drawer = readDrawer(segment.slice(1));
      if (drawer === undefined) {
        return refuse("a drawer segment names a drawer this REPL has");
      }
      drawers.push(drawer);
      continue;
    }
    if (drawers.length > 0) {
      return refuse("a REPL location's scopes precede its drawers");
    }
    scopes.push(segment);
  }
  const misplaced = misplacedDrawer(surface, drawers);
  if (misplaced !== undefined) {
    return refuse(misplaced);
  }

  const query = readQuery(queryText);
  if (query === undefined) {
    return refuse("a REPL location's query must be readable and hold only what it defines");
  }
  if (query.inspect && query.at === undefined) {
    return refuse("inspecting a history position needs the position");
  }
  if (fragmentText !== undefined && query.document === undefined) {
    return refuse("a REPL location has no fragment");
  }
  let documentLine: number | undefined;
  if (fragmentText !== undefined) {
    documentLine = readDocumentLine(fragmentText);
    if (documentLine === undefined) {
      return refuse("a document line anchor must use #L followed by a one-based line number");
    }
  }
  if (query.document !== undefined && surface !== "entries") {
    return refuse('a document location addresses the "entries" surface');
  }
  if (query.document !== undefined && query.at !== undefined) {
    return refuse("a document location cannot be frozen at a history position");
  }

  return Ok({
    execution,
    surface,
    scopes: Object.freeze(scopes),
    drawers: Object.freeze(drawers),
    at: query.at,
    inspect: query.inspect,
    draft: query.draft,
    session: query.session,
    view: query.view,
    ...(query.receipt === undefined ? {} : { receipt: query.receipt }),
    ...(query.step === undefined ? {} : { step: query.step }),
    ...(query.tab === undefined ? {} : { tab: query.tab }),
    right: query.right,
    sidekick: query.sidekick,
    ...(query.document === undefined ? {} : { document: query.document }),
    ...(documentLine === undefined ? {} : { documentLine }),
  });
}

/**
 * Why this surface cannot hold what this path put on it, or nothing.
 *
 * About drawers, and only about them: each one belongs to one surface. Sessions
 * has no binding or answer to inspect, and the permission drawer opens over the
 * turn a conversation is having, which is a thing only Sessions shows.
 *
 * The selected entry and the scopes beneath it are *not* a surface's business.
 * Which surface is being read and which entry is selected are two independent
 * members of one location — a person who goes to Sessions to follow a
 * conversation and comes back is owed the entry they left, and a location that
 * could not spell both would have to forget it on the way.
 */
function misplacedDrawer(
  surface: ReplSurface,
  drawers: readonly ReplDrawerRef[],
): string | undefined {
  if (surface !== "sessions") {
    return drawers.some((drawer) => drawer.kind === "live-permission")
      ? "a live permission request is answered on the Sessions surface"
      : undefined;
  }
  return drawers.every((drawer) => drawer.kind === "live-permission")
    ? undefined
    : "the Sessions surface holds only the live permission drawer";
}

/**
 * Which surface owns one drawer.
 *
 * The same rule {@link misplacedDrawer} enforces, asked the other way round, so
 * that activating a control can take somebody to the surface its drawer belongs
 * to instead of refusing them there. One function, because two spellings of one
 * ownership rule is how a route came to be adopted on a surface that could not
 * spell it.
 */
export function surfaceForDrawer(drawer: ReplDrawerRef): ReplSurface {
  return drawer.kind === "live-permission" ? "sessions" : "entries";
}

/**
 * The one canonical spelling of a route.
 *
 * Canonical means one answer: segments in structural order, drawers after them
 * in stack order, and the query members in this fixed order. A route this
 * function cannot spell is an impossible route rather than an unusual one, so it
 * raises instead of emitting something `decodeLocation` would then refuse.
 */
export function encodeLocation(route: ReplRoute): string {
  validateEncodableRoute(route);
  return spellLocation(route);
}

export function locationReader(route: ReplRoute): () => string {
  validateEncodableRoute(route);
  const snapshot: ReplRoute = {
    ...route,
    scopes: [...route.scopes],
    drawers: route.drawers.map((drawer) => ({ ...drawer })),
  };
  return () => spellLocation(snapshot);
}

/**
 * The canonical deep-link address for one project document and optional
 * one-based source line. Carries no draft, document text or recovery state.
 */
export function documentLocation(execution: string, document: string, line?: number): string {
  return encodeLocation({
    execution,
    surface: "entries",
    scopes: Object.freeze([]),
    drawers: Object.freeze([]),
    at: undefined,
    inspect: false,
    draft: undefined,
    session: undefined,
    view: undefined,
    right: undefined,
    sidekick: undefined,
    document,
    ...(line === undefined ? {} : { documentLine: line }),
  });
}

function validateEncodableRoute(route: ReplRoute): void {
  if (!isOpaqueExecution(route.execution)) {
    throw new TypeError("a REPL location names an execution by its opaque identifier");
  }
  if (route.inspect && route.at === undefined) {
    throw new TypeError("inspecting a history position needs the position");
  }
  if (route.session !== undefined && route.session.length === 0) {
    throw new TypeError("a session filter names one conversation");
  }
  if (route.receipt === "") {
    throw new TypeError("a receipt location names a saved receiving turn");
  }
  if (route.sidekick !== undefined && route.sidekick.length === 0) {
    throw new TypeError("a selected chat names one saved Sidekick conversation");
  }
  if (route.document !== undefined && route.document.length === 0) {
    throw new TypeError("a document location names one project path");
  }
  if (route.document !== undefined && route.surface !== "entries") {
    throw new TypeError('a document location addresses the "entries" surface');
  }
  if (route.document !== undefined && route.at !== undefined) {
    throw new TypeError("a document location cannot be frozen at a history position");
  }
  if (route.documentLine !== undefined) {
    if (route.document === undefined) {
      throw new TypeError("a document line anchor requires a document path");
    }
    if (!Number.isSafeInteger(route.documentLine) || route.documentLine < 1) {
      throw new TypeError("a document line anchor must be a one-based line number");
    }
  }
  const misplaced = misplacedDrawer(route.surface, route.drawers);
  if (misplaced !== undefined) {
    throw new TypeError(misplaced);
  }
}

function spellLocation(route: ReplRoute): string {
  const path = [route.execution, route.surface, ...route.scopes].map(encodeSegment);
  for (const drawer of route.drawers) {
    path.push(`+${encodeSegment(spellDrawer(drawer))}`);
  }
  const query: string[] = [];
  if (route.at !== undefined) {
    query.push(`at=${encodeValue(route.at)}`);
  }
  if (route.inspect) {
    query.push("inspect");
  }
  if (route.draft !== undefined) {
    query.push(`draft=${encodeValue(route.draft)}`);
  }
  // Last, after every member that was canonical before it: a location written
  // by an older build and one written by this one have to agree character for
  // character where they say the same thing.
  if (route.session !== undefined) {
    query.push(`session=${encodeValue(route.session)}`);
  }
  if (route.step !== undefined) {
    query.push(`step=${encodeValue(route.step)}`);
  }
  // And after that one, for the same reason: a location written before either of
  // these existed has to come back out spelled exactly as it went in, which it
  // does only while every member that was canonical before them keeps its place.
  // Neither value needs encoding — each is one word of this grammar's own.
  if (route.receipt !== undefined) {
    query.push(`receipt=${encodeValue(route.receipt)}`);
  }
  if (route.tab !== undefined) {
    // A foreground Sidekick retains the Round view underneath it.
    query.push(`${route.view === "sidekick" ? "tab" : "view"}=${route.tab}`);
  }
  if (route.view !== undefined) {
    query.push(`view=${route.view}`);
  }
  if (route.right !== undefined) {
    query.push(`right=${route.right}`);
  }
  // Last again, after every member that was canonical before it, so a location
  // written before this one existed still comes back out spelled exactly as it
  // went in. Its value is a conversation ID this host minted, so it is encoded
  // rather than emitted: what the grammar admits is not what a name may hold.
  if (route.sidekick !== undefined) {
    query.push(`sidekick=${encodeValue(route.sidekick)}`);
  }
  if (route.document !== undefined) {
    query.push(`document=${encodeSegment(route.document)}`);
  }
  const search = query.length === 0 ? "" : `?${query.join("&")}`;
  const fragment = route.documentLine === undefined ? "" : `#L${route.documentLine}`;
  return `${PREFIX}${path.join("/")}${search}${fragment}`;
}

/**
 * Resolve one route against one frozen model.
 *
 * Every answer is an object the model already holds, so two readings of one
 * prefix are the same reading and nothing here can invent a value the Journal
 * did not record. A target that is absent refuses; so does a drawer stack whose
 * earlier members were left out, because a stack with a hole in it does not
 * describe a surface anybody saw.
 *
 * `live` is everything the model cannot answer. A waiting question, a waiting
 * permission request and a conversation that has started but settled nothing
 * are facts no history holds — a Journal records answers and completed turns —
 * so the process holding them says so here. A historical route ignores all of
 * it: a view frozen at an earlier position is a view of what was recorded then,
 * and letting the present satisfy it would show the present as the past.
 */
export function resolveLocation(
  model: ReplModel,
  route: ReplRoute,
  live: ReplLiveAvailability = NO_LIVE,
): Result<ReplSelection> {
  if (route.at !== model.selection) {
    return Err(
      new ReplRouteError(
        "this route selects a history position the model was not projected at. Project the " +
          "prefix the route names before resolving against it.",
      ),
    );
  }
  // The same structural rule decoding applies, so a route is refused here —
  // where a caller is choosing whether to adopt it — rather than at the moment
  // something asks for its canonical spelling. Resolution used to accept a
  // drawer this surface cannot hold, the reducer adopted it, and the next frame
  // raised out of `encodeLocation` and ended the command.
  const misplaced = misplacedDrawer(route.surface, route.drawers);
  if (misplaced !== undefined) {
    return Err(new ReplRouteError(`${misplaced}.`));
  }
  if (route.document !== undefined) {
    if (route.document.length === 0) {
      return Err(new ReplRouteError("a document location names one project path."));
    }
    if (route.surface !== "entries") {
      return Err(new ReplRouteError('a document location addresses the "entries" surface.'));
    }
    if (route.at !== undefined) {
      return Err(new ReplRouteError("a document location cannot be frozen at a history position."));
    }
  }
  if (route.documentLine !== undefined) {
    if (route.document === undefined) {
      return Err(new ReplRouteError("a document line anchor requires a document path."));
    }
    if (!Number.isSafeInteger(route.documentLine) || route.documentLine < 1) {
      return Err(new ReplRouteError("a document line anchor must be a one-based line number."));
    }
  }
  if (
    route.receipt !== undefined &&
    (route.scopes.length > 0 ||
      route.step !== undefined ||
      !(
        live.sidekick?.receipts?.some((origin) => receiptKey(origin) === route.receipt) ||
        live.sidekick?.started?.includes(route.receipt)
      ))
  ) {
    return Err(new ReplRouteError("This location does not identify a saved feedback receipt."));
  }
  const filtered = selectConversation(model, route, live);
  if (!filtered.ok) {
    return filtered;
  }
  // The saved chat this location reads, before any entry scope is walked: a
  // selector naming a chat this execution never held is a typo to answer, and
  // answering it with the current chat would show somebody somebody else's
  // conversation under the name they asked for.
  const chat = selectChat(route, live);
  if (!chat.ok) {
    return chat;
  }
  // The first structural member is the entry, by its own admission-order key,
  // and every nested scope is resolved beneath that one entry. An entry this
  // prefix did not admit refuses here rather than falling back to another: a
  // location naming something the history does not hold is a location to
  // answer, not to guess at.
  //
  // Resolved for either surface, because which surface is being read and which
  // entry is selected are independent: Sessions draws no entry of its own, and
  // a location that reached it by forgetting the selection could not bring
  // anybody back to what they were reading.
  const ancestry: ReplScope[] = [];
  let entry: ReplScope | undefined;
  let scope: ReplScope | undefined;
  for (const key of route.scopes) {
    if (scope === undefined) {
      const admitted = model.entries.find((candidate) => candidate.key === key)?.scope;
      if (admitted === undefined) {
        return Err(
          new ReplRouteError(
            model.entries.length === 0
              ? "this route selects an entry, and this execution has not admitted one yet."
              : `this execution has no ${key}.`,
          ),
        );
      }
      entry = admitted;
      scope = admitted;
      ancestry.push(scope);
      continue;
    }
    const child = scope.scopes.find((candidate) => candidate.key === key);
    if (child === undefined) {
      return Err(new ReplRouteError(`${scope.key} holds no ${key} at this history position.`));
    }
    scope = child;
    ancestry.push(child);
  }

  if (route.step !== undefined) {
    const round = model.entries.find((one) => one.key === entry?.key);
    if (
      round === undefined ||
      route.tab !== undefined ||
      route.scopes.length !== 1 ||
      !roundSteps(round).some((step) => step.scopes === undefined && step.marker === route.step)
    ) {
      return Err(new ReplRouteError("This Round has no recorded step at that location."));
    }
  }
  const opened = openDrawers(model, route, scope, live);
  if (!opened.ok) {
    return opened;
  }

  return Ok({
    route,
    surface: route.surface,
    entry,
    ancestry: Object.freeze(ancestry),
    scope,
    session: filtered.value,
    sidekick: chat.value,
    drawers: opened.value,
  });
}

/**
 * The saved chat a selector names, or why this execution cannot read one.
 *
 * Three refusals, and each is a different fact. An execution with no Sidekick
 * at all has no saved chat to select — which is what a legacy single-file
 * history is, and reading one does not upgrade it. A history this version
 * cannot read keeps its own refusal rather than answering with the current
 * chat or an empty one. And an ID this history does not hold refuses, because
 * falling back to the current chat would hand somebody a different
 * conversation under the name they copied.
 *
 * A prepared or failed association resolves like any other: it is a chat this
 * execution really held, with a setup status of its own, and reading it is not
 * a statement that anything may be sent to it.
 */
function selectChat(route: ReplRoute, live: ReplLiveAvailability): Result<string | undefined> {
  if (route.sidekick === undefined) {
    return Ok(undefined);
  }
  const known = live.sidekick;
  if (known === undefined) {
    return Err(
      new ReplRouteError(
        "this execution has no Sidekick history, so it holds no saved chat to read.",
      ),
    );
  }
  if (known.refusal !== undefined) {
    return Err(new ReplRouteError(known.refusal));
  }
  return known.chats.includes(route.sidekick)
    ? Ok(route.sidekick)
    : Err(new ReplRouteError(`this execution's Sidekick holds no chat ${route.sidekick}.`));
}

/**
 * The conversation a filter names, or why this prefix cannot show one.
 *
 * At the live head a key may be one this process has started and nothing has
 * settled yet, which no history holds and only the process can say. At a
 * historical position it may only be one that prefix retained: a conversation
 * that started after the position a reader is looking at had not happened yet,
 * and answering with it would show the present as the past.
 *
 * An unknown key refuses. Filtering to a conversation nothing holds would be an
 * empty list that looks exactly like a conversation with no turns.
 */
function selectConversation(
  model: ReplModel,
  route: ReplRoute,
  live: ReplLiveAvailability,
): Result<ReplAgentSession | undefined> {
  if (route.session === undefined) {
    return Ok(undefined);
  }
  const retained = model.sessions.find((session) => session.sessionKey === route.session);
  if (retained !== undefined) {
    return Ok(retained);
  }
  if (route.at === undefined && live.sessions.includes(route.session)) {
    return Ok(undefined);
  }
  // The Sidekick's own, beside the entry facts rather than inside the head
  // branch above. Freezing an entry prefix freezes *entry* facts: a chat is a
  // separate history with no position in this one, so a key its complete
  // reading establishes is applicable at every entry checkpoint — and an
  // entry-only key absent from the selected prefix still refuses, because
  // nothing here widens what that prefix retained.
  if (live.sidekick?.sessions.includes(route.session) === true) {
    return Ok(undefined);
  }
  return Err(
    new ReplRouteError(
      route.at === undefined
        ? `this execution holds no conversation ${route.session}.`
        : `no conversation ${route.session} had started at this history position.`,
    ),
  );
}

function openDrawers(
  model: ReplModel,
  route: ReplRoute,
  scope: ReplScope | undefined,
  live: ReplLiveAvailability,
): Result<readonly ReplDrawer[]> {
  const drawers: ReplDrawer[] = [];
  for (const reference of route.drawers) {
    // A saved `+history` names the drawer earlier versions opened over a
    // frozen position. It still decodes and spells, and opens nothing.
    if (reference.kind === "history") {
      continue;
    }
    const drawer = openDrawer(model, route, scope, reference, live);
    if (!drawer.ok) {
      return drawer;
    }
    drawers.push(drawer.value);
  }
  return Ok(Object.freeze(drawers));
}

function openDrawer(
  model: ReplModel,
  route: ReplRoute,
  scope: ReplScope | undefined,
  reference: ReplOpenableDrawer,
  live: ReplLiveAvailability,
): Result<ReplDrawer> {
  if (reference.kind === "live-permission") {
    if (route.surface !== "sessions") {
      return Err(
        new ReplRouteError("a live permission request is answered on the Sessions surface."),
      );
    }
    if (route.at !== undefined) {
      return Err(
        new ReplRouteError(
          "a permission request belongs to a turn this process is running, and this view is " +
            "frozen at an earlier position. Return to the live head to answer it.",
        ),
      );
    }
    if (!live.permission) {
      // The same reason a live question's drawer cannot be reopened: a request
      // that is still waiting is not in any history, so every retained fact is
      // consistent with none ever arriving. Only the process holding one — and
      // holding the exact one this drawer opens over — may say so.
      return Err(
        new ReplRouteError(
          "nothing is asking for permission. A permission drawer belongs to the process holding " +
            "the request, and no history records one that is still waiting — so this location " +
            "cannot be reopened into answering it.",
        ),
      );
    }
    return Ok({ kind: "live-permission" });
  }
  if (reference.kind === "binding") {
    if (scope === undefined) {
      return Err(
        new ReplRouteError("a binding drawer opens over the scope that published the name."),
      );
    }
    if (scope.archived) {
      return Err(new ReplRouteError("this scope's binding values have not been loaded."));
    }
    const binding = scope.bindings.find((candidate) => candidate.name === reference.name);
    if (binding === undefined) {
      return Err(
        new ReplRouteError(`${scope.key} publishes no ${reference.name} at this history position.`),
      );
    }
    return Ok({ kind: "binding", name: reference.name, binding });
  }
  if (reference.kind === "entry-value") {
    return openEntryValue(model, route, reference.view, reference.name);
  }
  if (reference.kind === "live-elicit") {
    if (route.surface !== "entries") {
      return Err(
        new ReplRouteError(
          "a live question belongs to the entry that is asking it, which is read on the Rounds " +
            "surface. Activate the waiting question to go there.",
        ),
      );
    }
    if (route.at !== undefined) {
      return Err(
        new ReplRouteError(
          "a live question belongs to the running expansion, and this view is frozen at an " +
            "earlier position. Return to the live head to answer it.",
        ),
      );
    }
    // Entries are serial, so only the last one a prefix admitted can still be
    // asking. A route naming an earlier entry beside this drawer describes a
    // settled transcript with a live question drawn over it, which is somebody
    // else's question attributed to the entry being read.
    const asking = model.entries[model.entries.length - 1];
    const selected = route.scopes[0];
    if (selected !== undefined && asking !== undefined && selected !== asking.key) {
      return Err(
        new ReplRouteError(
          `${selected} has settled, and a live question belongs to ${asking.key}, which is the ` +
            "entry still running. Select that entry to answer it.",
        ),
      );
    }
    if (!live.elicit) {
      // Nothing retained can establish this drawer. A waiting question is the
      // one thing a Journal never holds — it records answers — so `settled`,
      // the recorded elicitations and every other fact in the model are all
      // consistent with no question ever arriving. A route resolved here
      // without one replays a whole execution, mounts nothing and reports
      // success. Only the process actually asking may open it.
      return Err(
        new ReplRouteError(
          "nothing is being asked. A live question's drawer belongs to the process holding the " +
            "question, and no history records one that is still waiting — so this location " +
            "cannot be reopened into answering it.",
        ),
      );
    }
    return Ok({ kind: "live-elicit" });
  }
  if (scope === undefined) {
    return Err(new ReplRouteError("an answered question is inspected in the scope that asked it."));
  }
  const elicitation = scope.elicitations.find((candidate) => candidate.marker === reference.marker);
  if (elicitation === undefined) {
    if (model.entries.length === 0) {
      return Err(new ReplRouteError("this execution has recorded no question."));
    }
    return Err(new ReplRouteError(`${scope.key} recorded no question at ${reference.marker}.`));
  }
  return Ok({ kind: "recorded-elicit", elicitation });
}

/**
 * One value of the selected entry's Input or Output.
 *
 * Output exists only where this prefix holds the entry's successful result, so
 * a running, failed, stopped or older entry refuses rather than answering with
 * values its result never carried.
 */
function openEntryValue(
  model: ReplModel,
  route: ReplRoute,
  view: ReplBindingsView,
  name: string,
): Result<ReplDrawer> {
  const entry = model.entries.find((candidate) => candidate.key === route.scopes[0]);
  if (entry === undefined) {
    return Err(new ReplRouteError(`an ${view} value opens over the entry that holds it.`));
  }
  if (entry.archived) {
    return Err(new ReplRouteError("this entry's binding values have not been loaded."));
  }
  const output = view === "output" ? entryOutput(entry) : undefined;
  if (output !== undefined && output.state !== "ok") {
    return Err(
      new ReplRouteError(`${entry.key} has no successful Output at this history position.`),
    );
  }
  const bindings = output?.bindings ?? entryInputBindings(model, entry);
  const binding = bindings.find((candidate) => candidate.name === name);
  if (binding === undefined) {
    return Err(
      new ReplRouteError(
        `${entry.key}'s ${view === "input" ? "Input" : "Output"} holds no ${name} at this ` +
          "history position.",
      ),
    );
  }
  return Ok({ kind: "entry-value", view, name, binding });
}

/** The drawer one segment names, or none when nothing names it. */
function readDrawer(text: string): ReplDrawerRef | undefined {
  const at = text.indexOf(":");
  const kind = at === -1 ? text : text.slice(0, at);
  const argument = at === -1 ? undefined : text.slice(at + 1);

  if (kind === "history") {
    return argument === undefined ? { kind: "history" } : undefined;
  }
  if (kind === "permission") {
    // No argument, ever. Which request is being answered is process-local, and
    // a key for it in a URL would publish a live identity nothing else can use.
    return argument === undefined ? { kind: "live-permission" } : undefined;
  }
  if (kind === "binding") {
    return argument === undefined || argument.length === 0
      ? undefined
      : { kind: "binding", name: argument };
  }
  if (kind === "input" || kind === "output") {
    return argument === undefined || argument.length === 0
      ? undefined
      : { kind: "entry-value", view: kind, name: argument };
  }
  if (kind === "elicit") {
    if (argument === undefined) {
      return { kind: "live-elicit" };
    }
    return argument.length === 0 ? undefined : { kind: "recorded-elicit", marker: argument };
  }
  return undefined;
}

function spellDrawer(drawer: ReplDrawerRef): string {
  if (drawer.kind === "history") {
    return "history";
  }
  if (drawer.kind === "binding") {
    return `binding:${drawer.name}`;
  }
  if (drawer.kind === "entry-value") {
    return `${drawer.view}:${drawer.name}`;
  }
  if (drawer.kind === "live-permission") {
    return "permission";
  }
  return drawer.kind === "recorded-elicit" ? `elicit:${drawer.marker}` : "elicit";
}

/** What the query said, or none when it said something it does not define. */
function readQuery(text: string):
  | {
      at: string | undefined;
      inspect: boolean;
      draft: string | undefined;
      session: string | undefined;
      view: ReplReading | undefined;
      receipt?: string;
      tab: ReplRoundTab | undefined;
      step: string | undefined;
      right: ReplPane | undefined;
      sidekick: string | undefined;
      document: string | undefined;
    }
  | undefined {
  let at: string | undefined;
  let inspect = false;
  let draft: string | undefined;
  let session: string | undefined;
  let view: ReplReading | undefined;
  let receipt: string | undefined;
  let tab: ReplRoundTab | undefined;
  let step: string | undefined;
  let right: ReplPane | undefined;
  let sidekick: string | undefined;
  let document: string | undefined;
  if (text.length === 0) {
    return { at, inspect, draft, session, view, tab, step, right, sidekick, document };
  }
  let hasView = false;
  for (const member of text.split("&")) {
    if (member.length === 0) {
      return undefined;
    }
    const equals = member.indexOf("=");
    const name = decodeSegment(equals === -1 ? member : member.slice(0, equals));
    const value = equals === -1 ? undefined : decodeSegment(member.slice(equals + 1));
    if (name === undefined || (equals !== -1 && value === undefined)) {
      return undefined;
    }
    if (name === "at" && value !== undefined && value.length > 0 && at === undefined) {
      at = value;
      continue;
    }
    if (name === "inspect" && value === undefined && !inspect) {
      inspect = true;
      continue;
    }
    if (name === "draft" && value !== undefined && draft === undefined) {
      draft = value;
      continue;
    }
    if (name === "session" && value !== undefined && value.length > 0 && session === undefined) {
      session = value;
      continue;
    }
    if (name === "receipt" && value && receipt === undefined) {
      receipt = value;
      continue;
    }
    if (name === "step" && value !== undefined && value.length > 0 && step === undefined) {
      step = value;
      continue;
    }
    if (name === "view") {
      if (hasView) {
        return undefined;
      }
      hasView = true;
    }
    if (
      (name === "view" || name === "tab") &&
      (value === "source" || value === "output") &&
      tab === undefined
    ) {
      tab = value;
      continue;
    }
    if (name === "view" && value === "sidekick" && view === undefined) {
      view = value;
      continue;
    }
    if (name === "right" && (value === "bindings" || value === "sidekick") && right === undefined) {
      right = value;
      continue;
    }
    // A conversation ID, so it is read like the filter above it rather than
    // against a closed set: empty is refused because a bare selector names no
    // chat, and a second one is refused because two answers to one question is
    // not a location. There is no `chat=` spelling of this; one query member
    // means one name.
    if (name === "sidekick" && value !== undefined && value.length > 0 && sidekick === undefined) {
      sidekick = value;
      continue;
    }
    if (name === "document" && value !== undefined && value.length > 0 && document === undefined) {
      document = value;
      continue;
    }
    return undefined;
  }
  return { at, inspect, draft, session, view, receipt, tab, step, right, sidekick, document };
}

function readDocumentLine(fragment: string): number | undefined {
  const match = /^L([1-9][0-9]*)$/.exec(fragment);
  if (match === null) {
    return undefined;
  }
  const line = Number(match[1]);
  return Number.isSafeInteger(line) && line >= 1 ? line : undefined;
}

/**
 * Whether this is an identifier the REPL could have created.
 *
 * Narrow on purpose: the execution segment becomes a file name, so the grammar
 * admits only characters that cannot address a directory, a parent, or a hidden
 * name. Checked in the codec rather than at the filesystem, so an impossible
 * identifier never reaches a path at all.
 */
export function isOpaqueExecution(execution: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(execution);
}

/** Every character a segment or value keeps as written. */
const LITERAL = /^[A-Za-z0-9\-._~:@]$/;

function encodeSegment(text: string): string {
  let encoded = "";
  for (const character of text) {
    encoded += LITERAL.test(character) ? character : percent(character);
  }
  return encoded;
}

function encodeValue(text: string): string {
  let encoded = "";
  for (const character of text) {
    encoded += LITERAL.test(character) || character === "/" ? character : percent(character);
  }
  return encoded;
}

function percent(character: string): string {
  let encoded = "";
  for (const byte of new TextEncoder().encode(character)) {
    encoded += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return encoded;
}

/** One segment's text, or none when its escapes will not read. */
function decodeSegment(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

function refuse(message: string): Result<ReplRoute> {
  return Err(new ReplRouteError(message));
}
