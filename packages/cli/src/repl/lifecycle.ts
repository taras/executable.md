/**
 * What this process is doing right now, element by element.
 *
 * Core says where one expansion has reached; this is where the session keeps
 * what it was told, for as long as the entry that caused it is open. It is a
 * reading, not a record: a cold process reconstructs none of it, and an entry
 * that goes takes its observations with it. The one thing that outlives it is
 * what the session copies out of `terminal()` into the root's own result as it
 * closes, and that copy is the session's record, not this reading.
 *
 * ## One call, not one name
 *
 * An expansion id names a logical element. A document that writes the same
 * element twice, or writes one inside a `<Loop>`, produces several *calls* of
 * it, and a reader watching the second must not be shown the first. Each
 * actual call is given an occurrence key of this entry's own, and the
 * enclosing key is bound around the delegation, so the calls under one element
 * are its children and a repeated id never overwrites anything.
 *
 * The lineage is presentation and only presentation. It is bound in a context
 * a descendant can rebind, which is exactly why nothing that must be
 * authoritative reads it: a generated fragment inherits where it is being
 * shown while its capability environment stays as narrow as it was.
 *
 * ## Consumers are siblings of the dispatch, never children
 *
 * Core publishes an element's terminal phase after the whole middleware
 * dispatch has unwound. A consumer spawned on the handler's own frame is torn
 * down before that, so it never learns the element finished — and one the
 * handler *joined* would wait for a phase that cannot arrive until the handler
 * returns. Consumers therefore run on the entry's own owner, started before
 * the delegation and outliving it.
 */

import { createSignal, each, ensure, scoped, useScope } from "effection";
import type { Operation, Scope, Stream, Task } from "effection";
import { Component } from "@executablemd/core/api";
import type { ComponentExpansionPhase, ComponentExpansionRequest } from "@executablemd/core/api";
import { createContext } from "effection";
import type { Context } from "effection";
import type { CodeBlockLead, ExecutionInstallation } from "@executablemd/core/host";
import {
  codeBlockLead,
  componentRendersElsewhere,
  componentAwaitsSelection,
  takeComponentContribution,
  wantComponentContribution,
} from "@executablemd/core/host";
import type { SourcePosition } from "@executablemd/core";
import { API } from "@executablemd/runtime";
import { Agent, isSessionRequest } from "@executablemd/agent/api";
import { ReplClock } from "./frame.ts";

/** Where one call of one element has reached, as a reader sees it. */
export type ReplLifecyclePhase = "enter" | "active" | "exit" | "settled" | "failed" | "cancelled";

/** One actual call of one authored element. */
export interface ReplOccurrence {
  /** This entry's own key for this call. Never a logical id. */
  readonly key: string;
  /** The logical element this is a call of. */
  readonly expansion: string;
  readonly name: string;
  /** The call this one was reached through, or none at the top. */
  readonly parent: string | undefined;
  readonly position: Readonly<SourcePosition> | undefined;
  readonly phase: ReplLifecyclePhase;
  /** Why an element that has not settled is waiting, if it is. */
  readonly waiting: readonly ReplWaitReason[];
  /**
   * What this call rendered at its invocation site, once it has settled.
   *
   * The text the document shows where this element was written — carried from
   * the completion observation so a reader following the live breadcrumb can
   * read a returned child's contribution in its caller's body. None until the
   * call settles, and none for a call that rendered nothing there.
   */
  readonly rendered?: string;
  /** How much of the root's Output had been emitted when this call began. */
  readonly at?: number;
  /** When this process saw the call begin, on the REPL's clock. */
  readonly started?: number;
  /**
   * Whether what this call renders goes somewhere other than where it is
   * written — a binding, a captured region, or text an `<Output>` leaves out —
   * as the execution itself decided it. Present only when it does.
   */
  readonly elsewhere?: true;
  /**
   * Whether, while it runs, it is still undecided whether what this call
   * renders stands where it is written: it is outside the `<Output>` regions
   * of a body that selects. Only the text the execution told it will keep is
   * shown for it until then. Present only while that holds.
   */
  readonly selecting?: true;
}

/** What an element is waiting on, counted rather than guessed. */
export type ReplWaitReason = "question" | "permission" | "expansion";

/**
 * Counting one reason an element is waiting, for whoever actually waits.
 *
 * The narrow half of the lifecycle, handed to a provider so it can say "this
 * element is waiting on me" without being able to read, change or end anything
 * else. A provider given none counts nothing, which is what an execution with
 * no session reading behaves like.
 */
export interface ReplWaits {
  hold(reason: ReplWaitReason): Operation<() => void>;
  prompt?(): Operation<ReplActivityPrompt | undefined>;
}

interface ReplActivityPrompt {
  readonly occurrence: string;
  shell(id: string, phase: "entered" | "exited"): Operation<void>;
}

/** Everything this entry is doing, detached and immutable. */
export interface ReplLifecycleReading {
  /** The entry these observations belong to, or none between entries. */
  readonly entry: string | undefined;
  /** Every call, in the order it was first observed. */
  readonly occurrences: readonly ReplOccurrence[];
  /** Every run of an authored code block, in the order it started. */
  readonly blocks?: readonly ReplBlockRun[];
}

/**
 * One run of one code block written at a known place.
 *
 * A block is not an element, so it has no call of its own: it is told apart
 * by where it was written, which is all a reader needs to find its fences.
 */
export interface ReplBlockRun {
  /** This entry's own key for this run, which its command text is credited to. */
  readonly key?: string;
  /** The call this run was reached through, or none at the top. */
  readonly parent?: string;
  /** How much of the root's Output had been emitted when this run began. */
  readonly at?: number;
  /** When this process saw the run begin, on the REPL's clock. */
  readonly started?: number;
  readonly position: Readonly<SourcePosition>;
  readonly phase: "active" | "settled" | "failed" | "cancelled";
  /**
   * How much text the region it was written in held when it began, and that
   * text where it may be shown. Present only where this process follows that
   * region.
   */
  readonly lead?: { readonly length: number; readonly text?: string };
  /**
   * The call whose rendering that region is — a `<Spawn>`, or an invocation
   * whose content renders in place — or none for the root's text.
   */
  readonly region?: string;
}

/** Nothing observed. What a reading is between entries, and after one closes. */
export const NO_LIFECYCLE: ReplLifecycleReading = Object.freeze({
  entry: undefined,
  occurrences: Object.freeze([]),
});

export interface ReplLifecycle extends ReplWaits {
  /** Installed into one execution, carrying this session's observation. */
  readonly installation: ExecutionInstallation;
  /** Begin this entry's generation. Updates from an older one are refused. */
  open(entry: string, kind?: "round" | "response"): Operation<void>;
  /** End it, and drop what it was holding. */
  close(entry: string): void;
  /** What this entry is doing now. Detached: the caller may keep it. */
  reading(): ReplLifecycleReading;
  /**
   * The root emitted this much more Output.
   *
   * Told synchronously as the root emits, so a call or block run that begins
   * after a stretch of the root's text knows it follows that text.
   */
  emitted(length: number): void;
  /** The block run whose command is writing, when one is. */
  command(): Operation<string | undefined>;
  /**
   * This entry's reading once every observer has read every phase it was told.
   *
   * Core publishes a terminal phase synchronously, but each observer reads it on
   * its own task, so a reading taken the moment the root returns can still say
   * "running" about a call that already completed. This waits for those tasks,
   * every one of which ends with its call's terminal phase. None when this is not
   * the entry being observed.
   */
  terminal(entry: string): Operation<ReplLifecycleReading | undefined>;
  activity(): ReplActivity | undefined;
  readonly activityChanges: Stream<void, never>;
  /** Announced whenever the reading changed. */
  readonly changes: Stream<ReplLifecycleReading, never>;
}

/**
 * The call a descendant was reached through.
 *
 * Presentation lineage, nothing else. It is an ordinary context, so a
 * descendant may rebind it for its own descendants — which is why no
 * authority, identity or durable decision reads it.
 */
const CurrentOccurrence: Context<string | undefined> = createContext<string | undefined>(
  "repl.lifecycle.occurrence",
  undefined,
);

/** The block run a command's text belongs to. Presentation lineage, like the call above. */
const CurrentBlock: Context<string | undefined> = createContext<string | undefined>(
  "repl.lifecycle.block",
  undefined,
);

export interface ReplActivity {
  readonly entry: string;
  readonly labels: readonly string[];
  readonly started: number;
}

interface ActivityNode {
  readonly label: string;
  readonly parent: ActivityNode | undefined;
  readonly started: number;
  display?: string;
}

interface Observed {
  key: string;
  expansion: string;
  name: string;
  parent: string | undefined;
  position: Readonly<SourcePosition> | undefined;
  phase: ReplLifecyclePhase;
  waiting: ReplWaitReason[];
  rendered: string | undefined;
  at: number;
  started: number;
  /** The request this call was issued, while the execution may still answer for it. */
  request?: ComponentExpansionRequest;
  elsewhere: boolean;
  activity?: ActivityNode;
}

/** Where what one observed call renders goes, as the execution has decided it so far. */
function placement(one: Observed): { elsewhere?: true; selecting?: true } {
  if (one.elsewhere || (one.request !== undefined && componentRendersElsewhere(one.request))) {
    return { elsewhere: true };
  }
  if (one.request === undefined || !componentAwaitsSelection(one.request)) {
    return {};
  }
  // A call that stopped before deciding never renders where it is written.
  return one.phase === "failed" || one.phase === "cancelled"
    ? { elsewhere: true }
    : { selecting: true };
}

interface ObservedBlock {
  key: string;
  parent: string | undefined;
  at: number;
  started: number;
  position: Readonly<SourcePosition>;
  phase: ReplBlockRun["phase"];
  lead?: { readonly length: number; readonly text?: string };
  region?: string;
}

export function useReplLifecycle(): Operation<ReplLifecycle> {
  return {
    *[Symbol.iterator]() {
      // The owner every consumer runs under: the session's own scope, which
      // outlives any one element's dispatch.
      const owner: Scope = yield* useScope();
      const changes = createSignal<ReplLifecycleReading, never>();
      let generation: string | undefined;
      let sequence = 0;
      const observed = new Map<string, Observed>();
      const blocks: ObservedBlock[] = [];
      /** This generation's followed calls, by the request each was issued. */
      const followedKeys = new WeakMap<ComponentExpansionRequest, string>();
      let emitted = 0;
      // One per call this generation observed, each ending once its call's
      // terminal phase has been read.
      const observers: Task<void>[] = [];
      const activityChanges = createSignal<void, never>();
      const active = new Set<ActivityNode>();
      let round: ActivityNode | undefined;
      let cached: { readonly activity: ReplActivity | undefined } | undefined;

      function changed(): void {
        cached = undefined;
        activityChanges.send();
      }

      function activePath(): ReplActivity | undefined {
        const ancestors = new Set([...active].map((node) => node.parent));
        const leaves = [...active].filter(
          (node) => !ancestors.has(node) && (node !== round || active.size === 1),
        );
        const leaf = leaves.length === 1 ? leaves[0] : undefined;
        if (generation === undefined || leaf === undefined) {
          return undefined;
        }
        const labels: string[] = [];
        for (let node: ActivityNode | undefined = leaf; node !== undefined; node = node.parent) {
          if (!active.has(node)) {
            return undefined;
          }
          labels.unshift(
            node.display === undefined ? node.label : `${node.label} (${node.display})`,
          );
        }
        return { entry: generation, labels, started: leaf.started };
      }

      function* start(label: string, parent: ActivityNode | undefined): Operation<ActivityNode> {
        const node = { label, parent, started: yield* ReplClock.operations.now() };
        active.add(node);
        changed();
        return node;
      }

      function finish(node: ActivityNode): void {
        if (active.delete(node)) {
          changed();
        }
      }

      function* current(): Operation<ActivityNode | undefined> {
        const key = yield* CurrentOccurrence.get();
        return key === undefined ? undefined : observed.get(key)?.activity;
      }

      function* name(label: string, display: string): Operation<void> {
        const node = yield* current();
        if (node?.label === label && node.display !== display && active.has(node)) {
          node.display = display;
          changed();
        }
      }

      const announce = (): void => {
        changes.send(reading());
      };
      const reading = (): ReplLifecycleReading =>
        Object.freeze({
          entry: generation,
          occurrences: Object.freeze(
            [...observed.values()].map((one) =>
              Object.freeze({
                key: one.key,
                expansion: one.expansion,
                name: one.name,
                parent: one.parent,
                position: one.position,
                phase: one.phase,
                waiting: Object.freeze([...one.waiting]),
                rendered: one.rendered,
                at: one.at,
                started: one.started,
                ...placement(one),
              }),
            ),
          ),
          blocks: Object.freeze(blocks.map((one) => Object.freeze({ ...one }))),
        });

      /**
       * Run one code block, observing where it was written and how it ended.
       *
       * A bound block's exit status is data its document reads, so only an
       * ordinary block that exits nonzero has failed.
       */
      function* watched<T>(
        position: Readonly<SourcePosition> | undefined,
        returned: (result: T) => boolean,
        run: () => Operation<T>,
        lead?: CodeBlockLead,
      ): Operation<T> {
        const entry = generation;
        if (entry === undefined || position === undefined) {
          return yield* run();
        }
        sequence += 1;
        // A region this process does not know a call for is not one it follows.
        const region = lead?.region === undefined ? undefined : followedKeys.get(lead.region);
        const placed = lead !== undefined && (lead.region === undefined || region !== undefined);
        const one: ObservedBlock = {
          key: `${entry}#${sequence}`,
          parent: yield* CurrentOccurrence.get(),
          at: emitted,
          started: yield* ReplClock.operations.now(),
          position,
          phase: "active",
          ...(placed
            ? {
                lead: {
                  length: lead.length,
                  ...(lead.text === undefined ? {} : { text: lead.text }),
                },
                ...(region === undefined ? {} : { region }),
              }
            : {}),
        };
        blocks.push(one);
        announce();
        let ended = false;
        try {
          const result = yield* CurrentBlock.with(one.key, run);
          one.phase = returned(result) ? "settled" : "failed";
          ended = true;
          return result;
        } catch (error) {
          one.phase = "failed";
          ended = true;
          throw error;
        } finally {
          if (!ended) {
            one.phase = "cancelled";
          }
          if (generation === entry) {
            announce();
          }
        }
      }

      function* settle(key: string, phase: ComponentExpansionPhase): Operation<void> {
        const one = observed.get(key);
        if (one === undefined) {
          return;
        }
        if (phase.phase === "complete") {
          one.phase = phase.result.ok ? "settled" : "failed";
        } else if (phase.phase === "cancelled") {
          one.phase = "cancelled";
        } else if (phase.phase === "exit") {
          one.phase = "exit";
        } else {
          one.phase = phase.phase;
        }
        if (phase.phase === "active") {
          const parent = one.parent === undefined ? undefined : observed.get(one.parent)?.activity;
          one.activity = yield* start(one.name, parent);
        } else if (phase.phase !== "enter" && one.activity !== undefined) {
          finish(one.activity);
        }
        announce();
      }

      const lifecycle: ReplLifecycle = {
        installation: {
          *install(): Operation<void> {
            yield* Agent.around({
              *agent(args, next) {
                const resolved = yield* next(...args);
                if (args[0] !== undefined) {
                  yield* name("Agent", resolved);
                }
                return resolved;
              },
              *session(args, next) {
                const result = yield* next(...args);
                const request = args[0];
                if (isSessionRequest(request) && request.name !== undefined) {
                  yield* name("Session", request.name);
                }
                return result;
              },
            });
            yield* API.Process.around({
              *exec([options], next) {
                const entry = round;
                const [executable, mode] = options.command;
                if (entry === undefined || executable !== "bash" || mode !== "-c") {
                  return yield* next(options);
                }
                return yield* scoped(function* () {
                  const parent = (yield* current()) ?? entry;
                  let shell: ActivityNode | undefined;
                  yield* ensure(() => {
                    if (shell !== undefined) {
                      finish(shell);
                    }
                  });
                  shell = yield* start("Shell", parent);
                  return yield* next(options);
                });
              },
            });
            yield* Component.around({
              *applyModifiers([modifiers, block], next) {
                return yield* watched(
                  block.position,
                  (result) => result.exitCode === 0,
                  () => next(modifiers, block),
                  yield* codeBlockLead(),
                );
              },
              applyBoundModifiers([modifiers, block], next) {
                return watched(
                  block.position,
                  () => true,
                  () => next(modifiers, block),
                );
              },
              *expand([request]: [ComponentExpansionRequest], next) {
                const entry = generation;
                if (entry === undefined) {
                  // Nothing is open to attribute this to. Observation is never
                  // a reason to change what executes, so it is delegated as it
                  // is and nothing is recorded.
                  yield* next(request);
                  return;
                }
                sequence += 1;
                const key = `${entry}#${sequence}`;
                const parent = yield* CurrentOccurrence.get();
                const one: Observed = {
                  key,
                  expansion: request.expansion.id,
                  name: request.expansion.name,
                  parent,
                  position: request.expansion.position,
                  phase: "enter",
                  waiting: [],
                  rendered: undefined,
                  at: emitted,
                  started: yield* ReplClock.operations.now(),
                  elsewhere: false,
                };
                observed.set(key, one);
                announce();
                // Started before the delegation and owned by the session, so
                // it is still there when the terminal phase is published after
                // this handler has unwound.
                observers.push(
                  owner.run(function* () {
                    for (const phase of yield* each(request.phases)) {
                      if (generation === entry) {
                        yield* settle(key, phase);
                      }
                      yield* each.next();
                    }
                  }),
                );
                // The execution records what this call rendered at its site
                // against the request it was issued, once it has cleared
                // disclosure. Interest is registered before the delegation and
                // read back after it returns, so the contribution is attributed
                // to this exact occurrence — a repeated id never claims
                // another's — by the request itself rather than a forgeable name.
                // Only a Round is followed into a body, so only a Round opens a
                // box: a response run leaves the execution building nothing.
                const following = round !== undefined;
                if (following) {
                  wantComponentContribution(request);
                  one.request = request;
                  followedKeys.set(request, key);
                }
                // Bound *around* the delegation rather than set on this frame,
                // which is what makes it the enclosing key for everything the
                // call reaches — generated descendants included — and for
                // nothing beside it.
                yield* CurrentOccurrence.with(key, () => next(request));
                if (following) {
                  // Still undecided once the call has returned is left out.
                  one.elsewhere =
                    componentRendersElsewhere(request) || componentAwaitsSelection(request);
                  one.request = undefined;
                  const rendered = takeComponentContribution(request);
                  if (rendered !== undefined && generation === entry) {
                    one.rendered = rendered;
                    announce();
                  }
                }
              },
            });
          },
        },
        *open(entry: string, kind = "round"): Operation<void> {
          generation = entry;
          sequence = 0;
          emitted = 0;
          observed.clear();
          blocks.length = 0;
          observers.length = 0;
          active.clear();
          round = kind === "round" ? yield* start("Round", undefined) : undefined;
          announce();
        },
        close(entry: string): void {
          if (generation !== entry) {
            return;
          }
          generation = undefined;
          observed.clear();
          blocks.length = 0;
          observers.length = 0;
          active.clear();
          round = undefined;
          changed();
          announce();
        },
        reading,
        emitted(length: number): void {
          emitted += length;
        },
        command: () => CurrentBlock.get(),
        *terminal(entry: string): Operation<ReplLifecycleReading | undefined> {
          // Indexed rather than iterated: a call the root started can still be
          // observed while an earlier observer is being waited for.
          for (let at = 0; at < observers.length; at += 1) {
            if (generation !== entry) {
              return undefined;
            }
            yield* observers[at];
          }
          return generation === entry ? reading() : undefined;
        },
        activity() {
          cached ??= { activity: activePath() };
          return cached.activity;
        },
        activityChanges,
        *prompt() {
          const key = yield* CurrentOccurrence.get();
          const prompt = key === undefined ? undefined : observed.get(key)?.activity;
          if (key === undefined || prompt?.label !== "Prompt" || !active.has(prompt)) {
            return undefined;
          }
          const shells = new Map<string, ActivityNode>();
          yield* ensure(() => {
            for (const node of shells.values()) {
              finish(node);
            }
          });
          return {
            occurrence: key,
            *shell(id, phase) {
              if (!active.has(prompt)) {
                return;
              }
              const node = shells.get(id);
              if (phase === "entered" && node === undefined) {
                shells.set(id, yield* start("Shell", prompt));
              } else if (phase === "exited" && node !== undefined) {
                shells.delete(id);
                finish(node);
              }
            },
          };
        },
        *hold(reason: ReplWaitReason): Operation<() => void> {
          // The call that is waiting is the one this wait was taken inside.
          const key = yield* CurrentOccurrence.get();
          const one = key === undefined ? undefined : observed.get(key);
          if (one === undefined) {
            return () => {};
          }
          one.waiting.push(reason);
          announce();
          let released = false;
          return () => {
            if (released) {
              return;
            }
            released = true;
            const at = one.waiting.indexOf(reason);
            if (at >= 0) {
              one.waiting.splice(at, 1);
            }
            announce();
          };
        },
        changes,
      };

      yield* ensure(() => {
        generation = undefined;
        observed.clear();
      });
      return lifecycle;
    },
  };
}
