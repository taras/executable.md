import type { Operation, Result, Stream } from "effection";
import type { ReplCaret } from "./caret.ts";
import type { ReplTokenRun, ReplViewData } from "./description.ts";
import type { ReplPresentationRole } from "./presentation-style.ts";

export type TabEvent<Action, Completion> =
  | { readonly kind: "action"; readonly action: Action; readonly item?: string }
  | { readonly kind: "field"; readonly key: string; readonly caret: ReplCaret }
  | { readonly kind: "completed"; readonly result: Result<Completion> };

export type TabReveal =
  | { readonly kind: "header" }
  | { readonly kind: "part"; readonly key: string }
  | { readonly kind: "item"; readonly list: string; readonly key: string };

export interface TabUpdate<State, Intent> {
  readonly state: State;
  readonly intent?: Intent;
  readonly reveal?: TabReveal;
  readonly refusal?: string;
  readonly clearRefusal?: true;
}

export interface TabKeys<Action> {
  readonly activate?: Action;
  readonly space?: Action;
}

export interface TabRow<Action> {
  readonly key: string;
  readonly runs: readonly ReplTokenRun[];
  readonly role?: ReplPresentationRole;
  readonly on?: TabKeys<Action>;
}

export type TabPart<Action> =
  | (TabRow<Action> & { readonly kind: "row" })
  | {
      readonly kind: "list";
      readonly key: string;
      readonly items: readonly (TabRow<Action> & {
        readonly trailing?: Readonly<Record<string, Action>>;
      })[];
      readonly controls?: readonly { readonly name: string; readonly label: string }[];
      readonly beyond?: { readonly up?: Action; readonly down?: Action };
    }
  | {
      readonly kind: "field";
      readonly key: string;
      readonly prompt: string;
      readonly value: string;
      readonly caret?: ReplCaret;
      readonly submit: Action;
      readonly cancel?: Action;
    };

export interface TabDefinition<Model, State, Action extends ReplViewData, Intent, Completion> {
  readonly id: string;
  decodeAction(data: ReplViewData): Action | undefined;
  open(session: {
    readonly workspace: string;
  }): Operation<TabSource<Model, State, Intent, Completion>>;
  label(model: Model): string;
  view(model: Model, state: State): readonly TabPart<Action>[];
  update(state: State, event: TabEvent<Action, Completion>, model: Model): TabUpdate<State, Intent>;
}

export interface TabSource<Model, State, Intent, Completion> {
  readonly initial: State;
  current(): Model;
  readonly changes: Stream<void, never>;
  perform(intent: Intent): Operation<Result<Completion>>;
}

const OPEN_TAB = Symbol.for("executablemd.cli.repl.open-tab");
const TAB_ID = /^[a-z][a-z0-9-]*$/;

export interface ReplTab {
  readonly id: string;
  [OPEN_TAB](session: { readonly workspace: string }): Operation<OpenReplTab>;
}

export interface TabBody {
  readonly id: string;
  readonly revision: number;
  readonly parts: readonly TabPart<ReplViewData>[];
  readonly list?: Extract<TabPart<ReplViewData>, { kind: "list" }>;
}

export type TabInput =
  | {
      readonly kind: "action";
      readonly revision: number;
      readonly data: ReplViewData;
      readonly item?: string;
    }
  | {
      readonly kind: "field";
      readonly revision: number;
      readonly key: string;
      readonly caret: ReplCaret;
    };

export interface TabTransition {
  readonly reveal?: TabReveal;
  readonly refusal?: string;
  readonly clearRefusal?: true;
  readonly perform?: () => Operation<TabTransition>;
}

export interface OpenReplTab {
  readonly id: string;
  readonly changes: Stream<void, never>;
  label(): string;
  body(): TabBody;
  adopt(revision: number): void;
  update(input: TabInput): TabTransition | undefined;
}

export function defineReplTab<Model, State, Action extends ReplViewData, Intent, Completion>(
  definition: TabDefinition<Model, State, Action, Intent, Completion>,
): ReplTab {
  const id = definition.id;
  if (typeof id !== "string" || !TAB_ID.test(id)) {
    throw new Error(`Invalid REPL tab ID: ${id}`);
  }
  for (const member of ["decodeAction", "open", "label", "view", "update"] as const) {
    if (typeof definition[member] !== "function") {
      throw new Error(`REPL tab ${id} requires a callable ${member}`);
    }
  }
  return Object.freeze({
    id,
    *[OPEN_TAB](session: { readonly workspace: string }) {
      const source = yield* definition.open(session);
      let state = source.initial;
      let label: { model: Model; value: string } | undefined;
      let prepared: { model: Model; state: State; body: TabBody } | undefined;
      let mounted: typeof prepared;

      function apply(event: TabEvent<Action, Completion>, model: Model): TabTransition {
        const {
          state: next,
          intent,
          reveal,
          refusal,
          clearRefusal,
        } = definition.update(state, event, model);
        state = next;
        return {
          reveal,
          refusal,
          clearRefusal,
          ...(event.kind === "completed" || intent === undefined
            ? {}
            : {
                *perform() {
                  const result = yield* source.perform(intent);
                  return apply({ kind: "completed", result }, source.current());
                },
              }),
        };
      }

      return {
        id,
        changes: source.changes,
        label() {
          const model = source.current();
          if (label === undefined || !Object.is(label.model, model)) {
            label = { model, value: definition.label(model) };
          }
          return label.value;
        },
        body() {
          const model = source.current();
          if (
            prepared === undefined ||
            !Object.is(prepared.model, model) ||
            !Object.is(prepared.state, state)
          ) {
            const parts = definition.view(model, state);
            const list = validateParts(id, parts);
            const body = { id, revision: (prepared?.body.revision ?? 0) + 1, parts, list };
            prepared = { model, state, body };
          }
          return prepared.body;
        },
        adopt(revision: number) {
          if (prepared?.body.revision === revision) {
            mounted = prepared;
          }
        },
        update(input: TabInput) {
          if (mounted === undefined || input.revision !== mounted.body.revision) {
            return undefined;
          }
          if (input.kind === "field") {
            return apply({ kind: "field", key: input.key, caret: input.caret }, mounted.model);
          }
          const action = definition.decodeAction(input.data);
          if (action !== undefined) {
            return apply(
              {
                kind: "action",
                action,
                ...(input.item === undefined ? {} : { item: input.item }),
              },
              mounted.model,
            );
          }
        },
      };
    },
  });
}

export function captureTabs(input: unknown, selected: Set<string>): readonly ReplTab[] {
  if (input === undefined) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw new Error("repl.tabs must be an array");
  }
  const tabs: ReplTab[] = [];
  const entries: readonly unknown[] = input;
  for (const tab of entries) {
    if (!registeredTab(tab)) {
      throw new Error("repl.tabs must contain descriptors from defineReplTab");
    }
    if (selected.has(tab.id)) {
      throw new Error(`Duplicate REPL tab ID: ${tab.id}`);
    }
    selected.add(tab.id);
    tabs.push(tab);
  }
  return Object.freeze(tabs);
}

export function openReplTab(
  tab: ReplTab,
  session: { readonly workspace: string },
): Operation<OpenReplTab> {
  return tab[OPEN_TAB](session);
}

function registeredTab(value: unknown): value is ReplTab {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    TAB_ID.test(value.id) &&
    OPEN_TAB in value &&
    typeof value[OPEN_TAB] === "function"
  );
}

function validateParts<Action>(id: string, parts: readonly TabPart<Action>[]) {
  const keys = new Set<string>();
  let list: Extract<TabPart<Action>, { kind: "list" }> | undefined;
  function unique(key: string, seen: Set<string>) {
    if (typeof key !== "string" || seen.has(key)) {
      throw new Error(`Invalid or duplicate key in REPL tab ${id}: ${key}`);
    }
    seen.add(key);
  }
  for (const part of parts) {
    unique(part.key, keys);
    if (part.kind === "list") {
      if (list !== undefined) {
        throw new Error(`REPL tab ${id} declares more than one list`);
      }
      list = part;
      const items = new Set<string>();
      const controls = new Set<string>();
      for (const item of part.items) {
        unique(item.key, items);
      }
      for (const control of part.controls ?? []) {
        unique(control.name, controls);
      }
    } else if (part.kind !== "row" && part.kind !== "field") {
      throw new Error(`Unknown part in REPL tab ${id}`);
    }
  }
  return list;
}

export const SIDEKICK_TAB_HEADER = "sidekick-tab-header:";
export const SIDEKICK_TAB_PART = "sidekick-tab-part:";
export const SIDEKICK_TAB_ITEM = "sidekick-tab-item:";
export const SIDEKICK_TAB_WINDOW = "sidekick-tab-window";

export function tabHeader(id: string): string {
  return SIDEKICK_TAB_HEADER + id;
}

export function tabPart(id: string, key: string): string {
  return SIDEKICK_TAB_PART + JSON.stringify([id, key]);
}

export function tabItem(id: string, list: string, item: string): string {
  return SIDEKICK_TAB_ITEM + JSON.stringify([id, list, item]);
}

export function tabRevealKey(id: string, reveal: TabReveal): string {
  switch (reveal.kind) {
    case "header":
      return tabHeader(id);
    case "part":
      return tabPart(id, reveal.key);
    case "item":
      return tabItem(id, reveal.list, reveal.key);
  }
}

export const SIDEKICK_TAB_TRAILING = "sidekick-tab-trailing:";
export const SIDEKICK_TAB_CONTINUATION = "sidekick-tab-continuation:";

export function tabTrailing(id: string, list: string, item: string, name: string): string {
  return SIDEKICK_TAB_TRAILING + JSON.stringify([id, list, item, name]);
}
