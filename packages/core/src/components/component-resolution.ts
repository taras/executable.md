/**
 * What canonical execution keeps of the component definitions it produced.
 *
 * Two closed executions need the same guarantee: the definition a document
 * expands is the one canonical execution selected, whatever the public
 * `Component.importComponent` chain did to the answer on its way back. A
 * workflow closed over a component bundle needs it, and so does a generated
 * fragment closed over an allowlist of pinned observation identities.
 *
 * The mechanism is one table. A witness is issued where the answer is produced
 * and verified where it is invoked, so the three ways a handler can decide an
 * import — answering without delegating, replacing what came back, and changing
 * it afterwards — are one question: is this the answer canonical execution
 * produced for this name, still describing what core produced?
 *
 * What comes back is core's own copy, never the object that travelled through
 * the chain. So verification decides whether an import is *refused*, and
 * nothing a handler still holds decides what is *invoked*.
 */

import { definitionGeneratedRefusal } from "./generated-metadata.ts";
import { INLINE_SOURCE_PATH } from "../root-source.ts";
import type {
  ComponentDefinition,
  FunctionComponentDefinition,
  RenderSource,
  Segment,
  SourcePosition,
  TextSegment,
} from "../types.ts";

/** A definition an import may answer with. */
export type ImportedDefinition = ComponentDefinition | FunctionComponentDefinition;

/**
 * Canonical resolution of the component names one closed execution imports.
 *
 * Held by canonical core and passed by value into core's own expansion, so no
 * document, component, or middleware can reach it, replace it, or add to it.
 */
export interface ComponentResolution {
  /**
   * Whether canonical execution owns this name's resolution rather than the
   * chain.
   *
   * Owning a name's resolution includes refusing it canonically when no
   * definition is admitted; it does not mean a usable definition was found.
   * Ownership covers *that name*, not the whole execution. A workflow bundle
   * closes every import because a workflow run is a run of one pinned tree; a
   * host declaring exact Markdown closes only the names it declared, so an
   * unrelated name resolves and composes exactly as it does in an execution
   * that closes nothing.
   */
  resolves(name: string): boolean;
  /**
   * The definition this import may invoke, or the refusal saying why it may
   * invoke none. Asked only for a name `resolves()` answered for.
   */
  verify(name: string, answer: ImportedDefinition): ImportedDefinition;
}

/** Why an answer is not the one canonical execution produced for this name. */
export type ImportRefusal = "unissued" | "another-name" | "changed";

/** What canonical execution kept of one definition it produced. */
interface Witness {
  readonly name: string;
  /**
   * Core's own copy of its own answer, taken before the public chain could see
   * the definition and reachable from nowhere but here.
   *
   * This is what gets invoked. Verification below decides whether the answer
   * that came back still describes it, but what a component expands is never
   * the object middleware was holding.
   */
  readonly canonical: ImportedDefinition | undefined;
}

/**
 * Core's own copy of one definition.
 *
 * A structured clone of the data, with the implementation carried across by
 * reference so a function component is invoked as exactly the function core
 * selected. Definitions core produces hold parsed JSON and scanned segments,
 * both of which clone; anything that does not is a value core did not build, so
 * the copy is absent and verification fails closed.
 */
export function retain(definition: ImportedDefinition): ImportedDefinition | undefined {
  try {
    if (definition.kind === "function") {
      // Cloned without the implementation, because a function is not
      // structured-cloneable and must not be copied anyway: `<Test>` is
      // recognized by the identity of the function core registered.
      const { fn, ...data } = definition;
      return { ...structuredClone(data), fn };
    }
    return structuredClone(definition);
  } catch {
    return undefined;
  }
}

function copyScannedTextSources(
  source: Segment[],
  target: Segment[],
  scannedTextSources: WeakMap<TextSegment, RenderSource>,
): void {
  for (const [index, segment] of source.entries()) {
    const copy = target[index];
    if (segment.type === "text" && copy?.type === "text") {
      const range = scannedTextSources.get(segment);
      if (range !== undefined) {
        scannedTextSources.set(copy, range);
      }
    } else if (segment.type === "component" && copy?.type === "component") {
      copyScannedTextSources(segment.children, copy.children, scannedTextSources);
    }
  }
}

/**
 * Whether `answer` still describes `canonical`, reading data and nothing else.
 *
 * Deliberately not a serialization. `JSON.stringify()` consults `toJSON()` and
 * invokes getters, so a definition can be mutated and then made to describe
 * itself as it was — a masking `toJSON()`, or an accessor that answers once for
 * the check and differently for the read. So this compares own property
 * descriptors: a member that computes its value is not a member core wrote, and
 * a definition holding one is refused rather than read twice.
 *
 * A function is compared by identity, and a prototype other than the one core's
 * copy carries is a different object however its members read.
 */
function describesSame(canonical: unknown, answer: unknown): boolean {
  if (typeof canonical === "function" || typeof answer === "function") {
    return canonical === answer;
  }
  if (canonical === null || typeof canonical !== "object") {
    return Object.is(canonical, answer);
  }
  if (answer === null || typeof answer !== "object") {
    return false;
  }
  if (Array.isArray(canonical) !== Array.isArray(answer)) {
    return false;
  }
  if (Object.getPrototypeOf(canonical) !== Object.getPrototypeOf(answer)) {
    return false;
  }
  const keys = Reflect.ownKeys(canonical);
  if (keys.length !== Reflect.ownKeys(answer).length) {
    return false;
  }
  for (const key of keys) {
    const described = Object.getOwnPropertyDescriptor(answer, key);
    if (described === undefined || !("value" in described)) {
      return false;
    }
    const own = Object.getOwnPropertyDescriptor(canonical, key);
    if (own === undefined || !describesSame(own.value, described.value)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether `answer` still describes what core produced, reading it defensively.
 *
 * Shared, because two resolutions ask it: the execution-wide one below, and the
 * per-occurrence one a private import is verified through. Reading the answer
 * runs whatever it is made of — a proxy's traps, an exotic object's own
 * machinery — so a value that refuses to be compared is a value that failed the
 * comparison.
 */
export function stillDescribes(canonical: unknown, answer: unknown): boolean {
  return read(() => describesSame(canonical, answer)) === true;
}

/** One read of a value the chain controls: its answer, or nothing. */
function read<T>(inspect: () => T): T | undefined {
  try {
    return inspect();
  } catch {
    return undefined;
  }
}

/**
 * The definitions canonical execution produced, and what they were when it
 * produced them.
 *
 * Weak, and keyed by the object itself: an answer that reaches the call site is
 * verified because it *is* the object the terminal minted, not because it
 * resembles one.
 */
/**
 * One published answer: core's own copy, and which provider installation
 * published it.
 *
 * The two travel together because a caller needs both and must not obtain them
 * separately. The definition is core's copy, taken when it was published, and
 * the origin is the publishing installation's — provenance a reader and a
 * documentation symbol are shown, never a statement about what the
 * implementation is.
 */
export interface IdentifiedAnswer {
  readonly origin: string;
  readonly definition: ImportedDefinition;
}

/**
 * What one published answer was published as, and which resolutions published
 * it.
 *
 * One implementation says what it is once, so the name and the installation
 * belong to the object: a new resolution cannot take it for another provider.
 *
 * What the implementation *is* is no longer stated beside it. The identity and
 * the effect of each generated form are on the definition, declared by whoever
 * owns the implementation, so a provider publishes the definition and states
 * nothing a reader would have to reconcile with it.
 *
 * Which import it answered is a different question, and the answer to it is per
 * resolution — so the copies are keyed by the window *object*, not by a number
 * describing one. A caller asking about provenance presents the window it is
 * holding, so the comparison is between two references to one thing rather than
 * between a record and whatever the owner's mutable current state happens to
 * say. A number would have to be trusted against that mutable state; an object
 * cannot be forged into being the one the caller opened.
 *
 * A reusable provider returns one immutable definition to every import it
 * answers, so the record outside the window keys the object alone and holds
 * what every resolution of it has in common. Keying the whole record by the
 * object would make the first resolution part of that object's permanent
 * identity, and refuse the same definition the second time.
 */
interface Answer {
  readonly name: string;
  /**
   * The installation origin that published it.
   *
   * Provenance: it says which provider installation spoke, for a reader and a
   * documentation symbol. It is no part of what the implementation is — that is
   * the definition's own metadata.
   */
  readonly origin: string;
  /** Which provider installation published it, so a second cannot overwrite. */
  readonly installation: object;
  /**
   * Core's copy of the definition the first publication supplied.
   *
   * A publication is a statement about *this* definition, so a later
   * publication of the same object has to supply the same definition. Without
   * this baseline, a provider could publish an object, edit it, and have the
   * next window retain the edited version — a different implementation, and
   * different generated metadata, under the first one's publication.
   *
   * Absent when the definition in the first publication could not be copied at
   * all, which is not a state a later publication can improve: an answer core
   * could not retain is not one it can start vouching for because the object
   * has since changed.
   */
  readonly baseline: ImportedDefinition | undefined;
  /**
   * One retained copy per resolution this answer was published in.
   *
   * Window keys are weak: retaining an answer does not keep its past
   * resolutions alive. The outer record is weakly keyed by the answer, too.
   * Presence is the provenance check: a window that never published this
   * answer has no entry, and `identify` answers nothing for it however many
   * other windows did. Neither weak association promises collection timing.
   */
  readonly copies: WeakMap<ResolutionWindow, ImportedDefinition | undefined>;
}

/** A provider request used after its execution ended. */
export const REVOKED_ANSWER_IDENTIFICATION =
  "the execution that installed this answer provider has ended, so nothing it publishes " +
  "identifies an implementation here";

/** A definition published outside the handler invocation it would have answered. */
export const SETTLED_ANSWER =
  "this resolution has settled, so a definition published now identifies nothing. An answer is " +
  "published by the handler invocation the import asked, while that invocation is still " +
  "deciding; a handler that has returned, or one recording after the fact, is not supplying it.";

/** A second, different statement from one installation about one resolution. */
export const SPENT_OPPORTUNITY =
  "this provider already published which implementation answers this import, and one import is " +
  "one implementation. The next resolution offers a fresh request; this one is decided.";

/**
 * One open resolution, and the only way to end it.
 *
 * Handed to canonical execution rather than published: the window belongs to
 * the import that opened it, and closing somebody else's would settle a
 * decision still being made. It is also the value a caller presents to
 * `identify`, so what proves an answer belongs to this import is holding the
 * object rather than describing it.
 */
export interface ResolutionWindow {
  /** The component this resolution is deciding. */
  readonly name: string;
  /** Which resolution this is, for a reader following two of them. */
  readonly occurrence: number;
  /** Stop accepting publications for this resolution. Idempotent. */
  close(): void;
}

/**
 * What one handler invocation may publish for the import it was asked.
 *
 * Minted per invocation, and closed the moment that invocation returns, throws
 * or is cancelled. This is what a provider publishes a definition through: the
 * installation gives a provider the right to *be asked*, and the request gives
 * it the right to answer this one asking. Separating them is what makes a
 * publication provable — a stable installation handle can only say "some
 * provider", while a request says "this handler, deciding this import, right
 * now".
 *
 * `answer` takes the definition and nothing else. The name is fixed when the
 * request is minted, from what the chain asked, so a handler cannot answer for
 * a component it was not asked about; and which identity and effect each
 * generated form runs as is the definition's own, declared by whoever owns the
 * implementation. A provider that had to state those separately could describe
 * an implementation it did not supply.
 */
export interface ComponentAnswerRequest {
  /** The component this invocation was asked to resolve. */
  readonly name: string;
  /** Where the element that asked was written, when the chain knew. */
  readonly position?: Readonly<SourcePosition>;
  /**
   * Publish the definition that answers this import, as this provider.
   *
   * Synchronous, and it performs nothing: no component body runs, no I/O
   * happens, and the definition's own generated metadata is read and validated
   * off core's copy of it rather than off the object the chain still holds.
   */
  answer(definition: ImportedDefinition): ImportedDefinition;
}

/** One minted request, and the caller's own handle for ending it. */
export interface OpenAnswerRequest {
  readonly request: ComponentAnswerRequest;
  /**
   * End it, synchronously.
   *
   * Called from the `finally` of the invocation that opened it, so it runs
   * whether the handler returned, threw or was cancelled. Nothing yields here:
   * a lease that needed a suspension point to close would still be open across
   * one.
   */
  close(): void;
}

/**
 * One provider installation's private right to be asked.
 *
 * Holding this is the right to be asked, fixed to one origin. It is not the
 * right to answer: every publication goes through a request this mints for one
 * invocation, so a retained installation handle can open a *new* request but
 * cannot revive a settled one or reach another provider's.
 */
export interface ProviderInstallation {
  /**
   * Begin one handler invocation's request for one asked name.
   *
   * The request captures the resolution that is open when it is minted, by
   * identity, which is how it finds the asking it answers. Nothing about where
   * the handler runs takes part in that, and nothing about it reaches the
   * provider.
   */
  open(name: string, position?: Readonly<SourcePosition>): OpenAnswerRequest;
}

/** A definition a provider published where this execution cannot record one. */
export class AnswerIdentityError extends Error {
  override name = "AnswerIdentityError";
}

export class CanonicalImports {
  readonly #scannedTextSources?: WeakMap<TextSegment, RenderSource>;
  readonly #issued = new WeakMap<object, Witness>();
  /**
   * The definitions providers published, in the same owner that holds issuance.
   *
   * One owner rather than two registries: retention, exact-object lookup, the
   * `stillDescribes` comparison and the lifecycle are one question asked about
   * one table, and a parallel WeakMap would be a second place for an answer to
   * be verified from.
   */
  readonly #answers = new WeakMap<object, Answer>();
  /**
   * Whether this owner identifies anything yet.
   *
   * Starts inactive. Canonical execution registers teardown, then activates,
   * then creates provider installations — so a failure between construction
   * and activation cannot leave a live answer owner with no teardown behind
   * it.
   */
  #active = false;
  /**
   * The one resolution this owner has open, if it has one.
   *
   * A provider installation outlives every resolution it takes part in, while
   * a fresh request belongs to one handler invocation. Canonical execution
   * asks the chain for one name, reads the answer, and closes the occurrence.
   * An identity statement arriving outside that window is a losing or delayed
   * handler recording into a decision already made, which is exactly what an
   * admission must not acquire afterwards.
   *
   * So the window carries both terms. The occurrence keeps an identity
   * statement from belonging to a resolution other than the live one, and the
   * name keeps a handler settled for one name from recording under it while a
   * different name is being resolved.
   *
   * One window at a time, because component answers are resolved in one serial
   * capture phase before any document expands: the execution asks for each
   * admitted name in turn, and nothing concurrent is resolving beside it. A
   * request captures the window object itself before its handler runs, so a
   * handler delegating through any number of descendant scopes still answers the
   * resolution it was opened in — no scope takes part in this at all.
   */
  #window: ResolutionWindow | undefined;
  /** How many resolutions this owner has opened, so each one is its own. */
  #occurrences = 0;
  /**
   * The resolutions each installation has already stated an answer for.
   *
   * Secondary. What proves a statement belongs to an import is the request's
   * captured window, not this; this only keeps one provider from naming two
   * different implementations for one import, where only one of them could be
   * what it resolved to.
   *
   * A set of windows per installation rather than the last one it answered.
   * Windows follow one another, and one installation may legitimately answer in
   * window A and then in window B — while a request kept from A may still try to
   * state a second, different answer for A after B was answered. Remembering only
   * the most recent window would have let that one through.
   *
   * Keyed by the installation's own frozen token, so an installation stays
   * reusable: it answers several admitted names and the same name resolved more
   * than once, because each of those is a different window.
   */
  readonly #spent = new WeakMap<object, WeakSet<ResolutionWindow>>();

  constructor(scannedTextSources?: WeakMap<TextSegment, RenderSource>) {
    this.#scannedTextSources = scannedTextSources;
  }

  /** Begin identifying. Called after teardown is registered. */
  activate(): void {
    this.#active = true;
  }

  /** Stop. Called at teardown, on completion, failure or cancellation. */
  revoke(): void {
    this.#active = false;
    // Whatever was open goes with it: an execution torn down mid-resolution
    // leaves nothing claimable.
    this.#window = undefined;
  }

  get identifying(): boolean {
    return this.#active;
  }

  /**
   * Open the identity-recording window for one resolution of one name.
   *
   * Canonical execution calls this immediately before asking the ordinary chain
   * and closes it in a `finally`, so the window ends the same way whether the
   * resolution answered, fell back, failed or was cancelled. Nothing else opens
   * one: there is no path from a document, a component or a provider to this
   * method.
   */
  beginResolution(name: string): ResolutionWindow {
    if (!this.#active) {
      throw new AnswerIdentityError(REVOKED_ANSWER_IDENTIFICATION);
    }
    this.#occurrences += 1;
    const occurrence = this.#occurrences;
    const owner = this;
    const window: ResolutionWindow = {
      name,
      occurrence,
      close(): void {
        // By identity, and idempotent: a close that ran twice must not clear a
        // window somebody else opened afterwards.
        if (owner.#window === window) {
          owner.#window = undefined;
        }
      },
    };
    this.#window = window;
    return window;
  }

  /**
   * One provider installation's right to be asked, fixed to that origin.
   *
   * Holding this is the right to be *asked*. It states nothing on its own:
   * every answer goes through a request this mints for one handler invocation,
   * so a retained installation handle can be asked again — which a multi-name
   * provider needs — and can never revive a settled request or reach another
   * provider's.
   *
   * Ordinary closures throughout. A separately loaded copy of core receives
   * this object and can answer with it; what it cannot do is state an origin
   * canonical execution did not give it, or reach the table any other way —
   * there is no shared symbol, module registry or context name behind this.
   */
  provider(origin: string): ProviderInstallation {
    const installation = Object.freeze({});
    const owner = this;
    return {
      open(name: string, position?: Readonly<SourcePosition>): OpenAnswerRequest {
        // Captured by identity, here, at the moment this invocation begins. A
        // request minted while resolution N is open answers resolution N or
        // nothing: it holds the object, so it cannot be made to describe
        // whichever window is open later, and running its handler in a
        // descendant scope changes nothing about which window it captured.
        const opened = owner.#window;
        let live = true;
        const request: ComponentAnswerRequest = Object.freeze({
          name,
          // Copied, like everything else a provider is shown. The scanner's
          // position is the engine's own mutable object, and handing it over
          // would let a provider edit what a *later* reader of that element
          // sees — a diagnostic seam turned into a write.
          ...(position === undefined ? {} : { position: capturePosition(position) }),
          answer(definition: ImportedDefinition): ImportedDefinition {
            return owner.#record(
              installation,
              origin,
              { name, window: opened, live: () => live },
              definition,
            );
          },
        });
        return Object.freeze({
          request,
          close(): void {
            live = false;
          },
        });
      },
    };
  }

  #record(
    installation: object,
    origin: string,
    asked: {
      name: string;
      window: ResolutionWindow | undefined;
      live: () => boolean;
    },
    answer: ImportedDefinition,
  ): ImportedDefinition {
    if (!this.#active) {
      throw new AnswerIdentityError(REVOKED_ANSWER_IDENTIFICATION);
    }
    // Three questions, and each of them is about the invocation rather than
    // about the provider: is this handler still deciding; is the resolution it
    // was asked in the one still open, by identity; and is the name it was asked
    // the name that resolution is deciding. A stable installation handle answers
    // none of them, which is why it does not publish.
    const open = asked.window;
    if (!asked.live() || open === undefined || open !== this.#window || open.name !== asked.name) {
      throw new AnswerIdentityError(SETTLED_ANSWER);
    }
    const held =
      typeof answer === "object" && answer !== null ? this.#answers.get(answer) : undefined;
    if (held !== undefined) {
      // What this object answers for was settled by its first publication.
      // Publishing it again is what a provider installed twice does, and what a
      // reusable one does for every import it answers; anything else is two
      // providers disagreeing about one object, and the first publication
      // stands — a later one that overwrote it would let a second provider take
      // the first's implementation.
      if (held.installation !== installation || held.name !== asked.name) {
        throw new AnswerIdentityError(
          `this answer was already published by "${held.origin}" for "${held.name}", and a ` +
            "second publication does not replace it. One implementation is published once.",
        );
      }
      if (held.copies.has(open)) {
        // Already recorded for this exact resolution, so there is nothing to
        // add: one import is one implementation, and this is that one again.
        return answer;
      }
      // Retained once before it is compared: the answer may run user-controlled
      // machinery when read, so comparing it and then retaining it would leave
      // a gap in which those two reads could describe different definitions.
      // Asked before anything is recorded and before the window is spent, so a
      // refusal leaves both untouched.
      const copy = retain(answer);
      if (
        held.baseline === undefined ||
        copy === undefined ||
        !stillDescribes(held.baseline, copy)
      ) {
        throw new AnswerIdentityError(
          "this answer no longer describes the implementation that was published, so a further " +
            "import cannot be answered with it. One implementation is published once — its " +
            "function, its schema and the generated metadata on it — and stays that.",
        );
      }
      // The same definition answering a different import. That is one provider
      // reused, not a second answer — but it still spends *this* resolution, so
      // a different answer afterwards refuses as it always did.
      if (this.#spent.get(installation)?.has(open) === true) {
        throw new AnswerIdentityError(SPENT_OPPORTUNITY);
      }
      held.copies.set(open, copy);
      this.#spend(installation, open);
      return answer;
    }
    // Secondary, and about the provider rather than the invocation: publishing a
    // *different* implementation for an import this provider already answered
    // is two answers where only one could be what it resolved to.
    if (this.#spent.get(installation)?.has(open) === true) {
      throw new AnswerIdentityError(SPENT_OPPORTUNITY);
    }
    // Copied on the way in, so a later edit of the published object is visible
    // as the change it is.
    const baseline = retain(answer);
    // Read off core's own copy rather than off the object the chain still
    // holds: a definition whose metadata answers one way for a check and
    // another way for the read would otherwise be validated as one thing and
    // retained as another. An answer that could not be copied at all is left
    // for the comparison below to fail closed on, because there is nothing
    // here to validate.
    const refusal = baseline === undefined ? undefined : definitionGeneratedRefusal(baseline);
    if (refusal !== undefined) {
      throw new AnswerIdentityError(
        `this answer ${refusal}. A generated form is offered under an absolute URL and one ` +
          "effect, by the declaration that owns the implementation.",
      );
    }
    const copies = new WeakMap<ResolutionWindow, ImportedDefinition | undefined>();
    copies.set(open, baseline);
    this.#answers.set(answer, {
      name: asked.name,
      origin,
      installation,
      baseline,
      copies,
    });
    this.#spend(installation, open);
    return answer;
  }

  /**
   * Record that this installation has answered this resolution.
   *
   * Spent for this window and no other: another import is a different window,
   * which is what lets one installation answer several admitted names, the same
   * name resolved twice, and sibling spawns resolving at the same time — while a
   * second answer in a window it already spent still refuses.
   */
  #spend(installation: object, open: ResolutionWindow): void {
    const spent = this.#spent.get(installation);
    if (spent === undefined) {
      this.#spent.set(installation, new WeakSet([open]));
    } else {
      spent.add(open);
    }
  }

  /**
   * Core's own copy of the definition a provider published for this exact
   * answer and the installation that published it, or nothing when none did.
   *
   * Read after the whole public chain has returned, so what is asked about is
   * the final answer rather than an intermediate one. Nothing here refuses: an
   * answer nobody published is an ordinary answer, and whether that is enough
   * is the caller's question.
   *
   * The copy is the one taken when the definition was published rather than one
   * made now, and it is what comes back. Answering with anything less would
   * leave the caller holding the chain's object and needing to copy it itself —
   * one more read of a value the chain controls, after the read this one
   * checked. An alternating proxy or an accessor that answers twice would pass
   * the check and hand the second answer to the copy. So the check and the
   * thing kept are one result of one call, and the object that travelled
   * through the chain is never read again. Which identity and effect each of
   * its forms is offered under is on the copy, because it is the definition's
   * own.
   */
  identify(resolution: ResolutionWindow, answer: unknown): IdentifiedAnswer | undefined {
    if (!this.#active || typeof answer !== "object" || answer === null) {
      return undefined;
    }
    const published = this.#answers.get(answer);
    if (published === undefined) {
      return undefined;
    }
    // The caller presents the resolution it opened, and this answer has to have
    // been published in *that* one, under the name it decides. Nothing here
    // consults the owner's current window: provenance read out of mutable state
    // would describe whenever the question was asked rather than which import
    // the publication answered. A window that never published this answer holds
    // no copy of it, whatever its siblings did.
    if (published.name !== resolution.name || !published.copies.has(resolution)) {
      return undefined;
    }
    // This window's own copy, taken when it was published. A published object
    // the chain went on to edit is not the thing that was published: reading it
    // runs whatever it is made of, and a value that refuses to be compared has
    // failed the comparison.
    const canonical = published.copies.get(resolution);
    if (canonical === undefined || !stillDescribes(canonical, answer)) {
      return undefined;
    }
    return Object.freeze({ origin: published.origin, definition: canonical });
  }

  /**
   * Record that canonical execution produced this answer for this name, and
   * keep core's own copy of it.
   *
   * The copy is taken here, before the definition is handed to the public
   * chain, so it is a copy of what core decided rather than of whatever the
   * chain gave back.
   *
   * **Once per object.** A second import of the same name is handed the same
   * definition, and re-copying it here would take the baseline from whatever
   * the chain had already done to it: a handler that changed the definition in
   * place would be refused for the import it changed, and then *be* the
   * baseline the next import is compared against — so the second attempt would
   * pass the check and run. The first copy is the one core decided, so it is
   * the one that is kept. A different name re-copies as it always did, because
   * that entry is what the `another-name` refusal reads.
   */
  issue(name: string, definition: ImportedDefinition): ImportedDefinition {
    const held = this.#issued.get(definition);
    if (held !== undefined && held.name === name) {
      return definition;
    }
    const canonical = retain(definition);
    if (
      this.#scannedTextSources !== undefined &&
      name === "__root__" &&
      definition.kind === "markdown" &&
      definition.path === INLINE_SOURCE_PATH &&
      canonical?.kind === "markdown"
    ) {
      copyScannedTextSources(
        definition.bodySegments,
        canonical.bodySegments,
        this.#scannedTextSources,
      );
    }
    this.#issued.set(definition, { name, canonical });
    return definition;
  }

  /**
   * Core's own copy of the definition this import may invoke.
   *
   * Verified at the call site, after the public chain has returned and before
   * anything is expanded or called. Each closed execution words its own
   * refusal, so `refuse` builds the error this resolution throws.
   */
  verify(
    name: string,
    answer: ImportedDefinition,
    refuse: (refusal: ImportRefusal) => Error,
  ): ImportedDefinition {
    const witness =
      typeof answer === "object" && answer !== null ? this.#issued.get(answer) : undefined;
    if (witness === undefined) {
      throw refuse("unissued");
    }
    if (witness.name !== name) {
      throw refuse("another-name");
    }
    const { canonical } = witness;
    // Reading the answer runs whatever it is made of — a proxy's traps, an
    // exotic object's own machinery — so a value that refuses to be compared is
    // a value that failed the comparison.
    if (canonical === undefined || read(() => describesSame(canonical, answer)) !== true) {
      throw refuse("changed");
    }
    return canonical;
  }
}

/**
 * One authored position, copied and frozen for a provider to read.
 *
 * The scanner's object belongs to the engine and is read again after any
 * handler has seen it, so it crosses this boundary by value like every other
 * thing a provider is shown. Four members, written out: a spread would carry
 * whatever a future member turned out to be, and this is a surface a host's
 * code holds.
 */
function capturePosition(position: Readonly<SourcePosition>): Readonly<SourcePosition> {
  return Object.freeze({
    ...(position.path === undefined ? {} : { path: position.path }),
    ...(position.generatedSource === undefined
      ? {}
      : { generatedSource: position.generatedSource }),
    offset: position.offset,
    line: position.line,
    column: position.column,
  });
}

/**
 * How one closed tier words a refusal of an answer it did not produce.
 *
 * The tiers share retention because an execution has one answer per import, and
 * word their own refusals because "a workflow bundle" and "the Markdown this
 * host declared" are different things for a reader to be told about.
 */
export interface ImportTier {
  /** Whether this tier is the one that answers for `name`. */
  claims(name: string): boolean;
  /**
   * Whether this tier closes every import in the execution, or only the names
   * it reserves.
   *
   * A workflow bundle closes the execution: a run is a run *of* that pinned
   * tree, and a name resolving outside it is the thing the bundle exists to
   * prevent. Exact declared Markdown closes only what it declares: the host
   * reserved those names and nothing else, so closing an unrelated import
   * would take away a supported way to decide what a name means without any
   * declaration having said anything about it.
   */
  readonly closesExecution: boolean;
  /** The error this tier throws when the answer is not the one core produced. */
  refuse(refusal: ImportRefusal): Error;
}

/**
 * Canonical resolution for one closed execution, however many tiers close it.
 *
 * One `CanonicalImports` for the whole execution: a witness is issued where the
 * answer is produced and verified where it is invoked, so which tier produced
 * an answer decides only how a refusal reads, never whether one is admitted.
 */
export class ExecutionImports implements ComponentResolution {
  readonly #imports: CanonicalImports;
  readonly #tiers: readonly ImportTier[];

  /**
   * The owner is handed in rather than made here, because it outlives this
   * object at both ends. Canonical execution constructs it before any
   * installation runs — inactive, with its teardown already registered — so a
   * provider can state identities during profile capture, long before the tiers
   * this resolution is built from exist.
   */
  constructor(tiers: readonly ImportTier[], imports: CanonicalImports) {
    this.#tiers = tiers;
    this.#imports = imports;
  }

  /** Record that canonical execution produced this answer for this name. */
  issue(name: string, definition: ImportedDefinition): ImportedDefinition {
    return this.#imports.issue(name, definition);
  }

  /** Whether canonical execution owns this name's resolution. */
  resolves(name: string): boolean {
    return this.#answering(name) !== undefined;
  }

  /** Core's own copy of the definition this import may invoke. */
  verify(name: string, answer: ImportedDefinition): ImportedDefinition {
    const tier = this.#answering(name);
    return this.#imports.verify(name, answer, (refusal) => {
      if (tier === undefined) {
        return new Error("this execution admits no import of this name");
      }
      return tier.refuse(refusal);
    });
  }

  /**
   * The tier this name is closed by, if any.
   *
   * A tier that reserves the name answers for it; otherwise a tier that closes
   * the whole execution does, which is what keeps a bundled run's every import
   * — and every refusal's wording — exactly what it was.
   */
  #answering(name: string): ImportTier | undefined {
    return (
      this.#tiers.find((candidate) => candidate.claims(name)) ??
      this.#tiers.find((candidate) => candidate.closesExecution)
    );
  }
}
