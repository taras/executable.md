import { Ok, type Operation, type Result } from "effection";
import { inertCommandText } from "./command-output.ts";
import { runText, type ReplViewData } from "./description.ts";
import {
  createPlainFitStore,
  fitPlain,
  type ReplFittedLine,
  type ReplEditor,
  type ReplPlainFitStore,
} from "./fitting.ts";
import { indexWrappedItems, type ReplWrappedItems } from "./layout-admission.ts";
import type { ReplRenderer } from "./renderer.ts";
import { tabItem, tabTrailing, type TabPart } from "./tabs.ts";
import type { ReplTerminalSize } from "./terminal.ts";

export type TabList = Extract<TabPart<ReplViewData>, { kind: "list" }>;

export interface FittedTabList extends ReplWrappedItems<ReplFittedLine> {
  readonly owners: ReadonlyMap<string, string>;
}

export function tabText(text: string): string {
  return inertCommandText(text).replaceAll("\n", " ");
}

export interface TabEditorFit {
  readonly inputs: string;
  readonly value: ReplEditor;
}

export function createTabListFit() {
  const cuts = createPlainFitStore();
  // Plain cuts depend on available columns, while viewport height controls admission.
  const geometry = (size: ReplTerminalSize) => ({ columns: size.columns, rows: 0 });
  const store: ReplPlainFitStore = {
    ...cuts,
    held: (text, room, size) => cuts.held(text, room, geometry(size)),
    keep: (text, room, size, held) => cuts.keep(text, room, geometry(size), held),
    settle: (texts, room, size) => cuts.settle(texts, room, geometry(size)),
  };
  let cached: { list: TabList; room: number; columns: number; value: FittedTabList } | undefined;
  return function* (
    id: string,
    list: TabList,
    room: number,
    size: ReplTerminalSize,
    renderer: ReplRenderer,
  ): Operation<Result<FittedTabList>> {
    if (cached?.list === list && cached.room === room && cached.columns === size.columns) {
      return Ok(cached.value);
    }
    const result = yield* fitTabList(id, list, room, size, renderer, store);
    if (result.ok) {
      cached = { list, room, columns: size.columns, value: result.value };
    }
    return result;
  };
}

function* fitTabList(
  id: string,
  list: TabList,
  room: number,
  size: ReplTerminalSize,
  renderer: ReplRenderer,
  store: ReplPlainFitStore,
): Operation<Result<FittedTabList>> {
  const lines = list.items.map((item) => {
    const runs = item.runs.map(({ text, token }) => ({ text: tabText(text), token }));
    return { key: tabItem(id, list.key, item.key), runs, text: runText(runs) };
  });
  const fitted = yield* fitPlain(renderer, size, lines, room, store);
  if (!fitted.ok) {
    return fitted;
  }
  const owners = new Map<string, string>();
  for (const [index, { key }] of lines.entries()) {
    owners.set(key, key);
    for (const control of list.controls ?? []) {
      owners.set(tabTrailing(id, list.key, list.items[index].key, control.name), key);
    }
  }
  return Ok({ ...indexWrappedItems(fitted.value, lines), owners });
}
