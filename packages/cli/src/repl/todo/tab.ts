import { Err, Ok, type Result } from "effection";
import { parseFilesFailure } from "@executablemd/runtime";
import { defineReplTab, type ReplCaret, type TabPart, type TabReveal } from "../../repl-api.ts";
import { SidekickIdleSend } from "../sidekick/dispatch.ts";
import {
  editTodo,
  todoNeighbour,
  TodoEditError,
  type TodoDocument,
  type TodoItem,
} from "./document.ts";
import { Todo } from "./service.ts";
import { TodoSourceError } from "./source.ts";
import { todoInline } from "./inline.ts";

type Action =
  | "add"
  | "edit"
  | "toggle"
  | "up"
  | "down"
  | "remove"
  | "save"
  | "cancel"
  | "completed";
type Editor = {
  readonly source: string;
  readonly index: number;
  readonly text: string;
  readonly caret?: ReplCaret;
};
type Reading = {
  readonly editor?: Editor;
  /** Completed items start hidden behind their heading in every live session. */
  readonly completedOpen: boolean;
};
type Save = { readonly opening: string; readonly replacement: string; readonly index: number };
type Saved = { readonly items: readonly TodoItem[]; readonly index: number };
type Checklist = {
  readonly part: Extract<TabPart<Action>, { kind: "list" }>;
  readonly positions: ReadonlyMap<string, number>;
};

const HEADER: TabReveal = { kind: "header" };
const COMPLETED = "completed";
const EDITOR: TabReveal = { kind: "part", key: "editor" };
const COUNT: TabReveal = { kind: "item", list: "tasks", key: COMPLETED };
const ADD: TabPart<Action> = {
  kind: "row",
  key: "add",
  runs: [{ text: "+", token: "action" }],
  role: "action",
  on: { activate: "add", space: "add" },
};

function taskKeys(items: readonly TodoItem[]): readonly string[] {
  const occurrences = new Map<string, number>();
  return items.map((item) => {
    const occurrence = occurrences.get(item.text) ?? 0;
    occurrences.set(item.text, occurrence + 1);
    return JSON.stringify([item.text, occurrence]);
  });
}

/** Where focus goes once a change is saved, among the rows this reading shows. */
function savedReveal({ items, index }: Saved, completedOpen: boolean): TabReveal {
  let at = Math.max(0, Math.min(index, items.length - 1));
  if (items[at] === undefined) {
    return HEADER;
  }
  if (items[at].completed && !completedOpen) {
    const following = items.findIndex((item, other) => other > at && !item.completed);
    const open = following < 0 ? items.findLastIndex((item) => !item.completed) : following;
    if (open < 0) {
      return COUNT;
    }
    at = open;
  }
  return { kind: "item", list: "tasks", key: taskKeys(items)[at] };
}

/** The item a removal leaves in this one's place, by its position after the removal. */
function removedIndex(items: readonly TodoItem[], index: number): number {
  const following = todoNeighbour(items, index, 1);
  return following === undefined ? (todoNeighbour(items, index, -1) ?? index) : following - 1;
}

function checklistOf(document: TodoDocument, completedOpen: boolean): Checklist {
  const keys = taskKeys(document.items);
  const positions = new Map(keys.map((key, index) => [key, index]));
  const rows: Checklist["part"]["items"] = document.items.map((item, index) => ({
    key: keys[index],
    runs: [{ text: item.completed ? "☑ " : "☐ ", token: "source" }, ...todoInline(item.text)],
    role: item.completed ? "subdued-strikethrough" : "source",
    on: { activate: "edit", space: "toggle" },
    trailing: { up: "up", down: "down", remove: "remove" },
  }));
  const completed = document.items.length - document.openItems;
  const heading: Checklist["part"]["items"][number] = {
    key: COMPLETED,
    runs: [{ text: `${completedOpen ? "▾" : "▸"} Completed ${completed}`, token: "source" }],
    role: "source",
    on: { activate: "completed", space: "completed" },
  };
  return {
    positions,
    part: {
      kind: "list",
      key: "tasks",
      controls: [
        { name: "up", label: "↑" },
        { name: "down", label: "↓" },
        { name: "remove", label: "x" },
      ],
      beyond: { down: "add" },
      items: [
        ...rows.filter((_, index) => !document.items[index].completed),
        ...(completed === 0 ? [] : [heading]),
        ...(completedOpen ? rows.filter((_, index) => document.items[index].completed) : []),
      ],
    },
  };
}

function todoModel(source: Result<TodoDocument>) {
  const checklists = new Map<boolean, Checklist>();
  return {
    source,
    checklist(completedOpen: boolean) {
      if (!source.ok) {
        return undefined;
      }
      const checklist = checklists.get(completedOpen) ?? checklistOf(source.value, completedOpen);
      checklists.set(completedOpen, checklist);
      return checklist;
    },
  };
}

export const todoTab = defineReplTab<ReturnType<typeof todoModel>, Reading, Action, Save, Saved>({
  id: "todo",
  decodeAction(value) {
    switch (value) {
      case "add":
      case "edit":
      case "toggle":
      case "up":
      case "down":
      case "remove":
      case "save":
      case "cancel":
      case "completed":
        return value;
    }
  },
  *open() {
    const service = yield* Todo.get();
    if (service === undefined) {
      throw new Error("The TODO session is not initialized.");
    }
    let model = todoModel(service.current);
    return {
      initial: { completedOpen: false },
      current() {
        const source = service.current;
        if (model.source !== source) {
          model = todoModel(source);
        }
        return model;
      },
      changes: service.changes,
      *perform(intent) {
        try {
          const send = yield* SidekickIdleSend.get();
          const items = yield* service.save(intent.opening, intent.replacement, send);
          return Ok({ items, index: intent.index });
        } catch (error) {
          if (
            !(error instanceof TodoEditError) &&
            !(error instanceof TodoSourceError) &&
            parseFilesFailure(error) === undefined
          ) {
            throw error;
          }
          return Err(error instanceof Error ? error : new Error(String(error)));
        }
      },
    };
  },
  label({ source }) {
    const count = source.ok ? source.value.openItems : 0;
    return count > 0 ? `TODO ${count}` : "TODO";
  },
  view(model, { editor, completedOpen }) {
    const checklist = model.checklist(completedOpen);
    const parts: TabPart<Action>[] = [];
    if (checklist !== undefined) {
      parts.push(ADD, checklist.part);
    } else if (!model.source.ok) {
      parts.push({
        kind: "row",
        key: "error",
        role: "failed-outcome",
        runs: [{ text: model.source.error.message, token: "failed-outcome" }],
      });
    }
    if (editor !== undefined) {
      parts.push({
        kind: "field",
        key: "editor",
        prompt: " Task: ",
        value: editor.text,
        caret: editor.caret,
        submit: "save",
        cancel: "cancel",
      });
    }
    return parts;
  },
  update(state, event, model) {
    const { editor, completedOpen } = state;
    if (event.kind === "completed") {
      if (!event.result.ok) {
        return { state, refusal: event.result.error.message };
      }
      return {
        state: { completedOpen },
        clearRefusal: true,
        reveal: savedReveal(event.result.value, completedOpen),
      };
    }
    if (event.kind === "field") {
      return {
        state:
          editor === undefined
            ? state
            : { ...state, editor: { ...editor, text: event.caret.value, caret: event.caret } },
      };
    }
    if (event.action === "cancel") {
      return { state: { completedOpen }, reveal: HEADER };
    }
    if (event.action === "completed") {
      // A click acts on a row without focusing it, and the next Enter has to
      // reach the row that was clicked.
      return { state: { ...state, completedOpen: !completedOpen }, reveal: COUNT };
    }
    try {
      if (event.action === "save") {
        if (editor === undefined) {
          return { state };
        }
        return {
          state,
          intent: {
            opening: editor.source,
            index: editor.index,
            replacement: editTodo(editor.source, editor.index, "rename", editor.text),
          },
        };
      }
      if (!model.source.ok) {
        return { state };
      }
      const document = model.source.value;
      if (event.action === "add") {
        return {
          state: {
            completedOpen,
            editor: { source: document.source, index: document.items.length, text: "" },
          },
          reveal: EDITOR,
        };
      }
      const index =
        event.item === undefined
          ? undefined
          : model.checklist(completedOpen)?.positions.get(event.item);
      if (index === undefined) {
        return { state };
      }
      if (event.action === "edit") {
        return {
          state: {
            completedOpen,
            editor: { source: document.source, index, text: document.items[index].text },
          },
          reveal: EDITOR,
        };
      }
      return {
        state,
        intent: {
          opening: document.source,
          replacement: editTodo(document.source, index, event.action),
          index:
            event.action === "up" || event.action === "down"
              ? (todoNeighbour(document.items, index, event.action === "up" ? -1 : 1) ?? index)
              : event.action === "remove"
                ? removedIndex(document.items, index)
                : index,
        },
      };
    } catch (error) {
      if (!(error instanceof TodoEditError)) {
        throw error;
      }
      return { state, refusal: error.message };
    }
  },
});
