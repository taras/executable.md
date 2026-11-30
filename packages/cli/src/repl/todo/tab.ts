import { Err, Ok, type Result } from "effection";
import { parseFilesFailure } from "@executablemd/runtime";
import { defineReplTab, type ReplCaret, type TabPart, type TabReveal } from "../../repl-api.ts";
import { SidekickIdleSend } from "../sidekick/dispatch.ts";
import { editTodo, TodoEditError, type TodoDocument, type TodoItem } from "./document.ts";
import { Todo } from "./service.ts";
import { TodoSourceError } from "./source.ts";
import { todoInline } from "./inline.ts";

type Action = "add" | "edit" | "toggle" | "up" | "down" | "remove" | "save" | "cancel";
type Editor = {
  readonly source: string;
  readonly index: number;
  readonly text: string;
  readonly caret?: ReplCaret;
};
type Save = { readonly opening: string; readonly replacement: string; readonly index: number };
type Checklist = {
  readonly part: Extract<TabPart<Action>, { kind: "list" }>;
  readonly positions: ReadonlyMap<string, number>;
};

const HEADER: TabReveal = { kind: "header" };
const EDITOR: TabReveal = { kind: "part", key: "editor" };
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

function checklistOf(document: TodoDocument): Checklist {
  const keys = taskKeys(document.items);
  const positions = new Map(keys.map((key, index) => [key, index]));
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
      items: document.items.map((item, index) => ({
        key: keys[index],
        runs: [{ text: item.completed ? "☑ " : "☐ ", token: "source" }, ...todoInline(item.text)],
        role: item.completed ? "subdued-strikethrough" : "source",
        on: { activate: "edit", space: "toggle" },
        trailing: { up: "up", down: "down", remove: "remove" },
      })),
    },
  };
}

function todoModel(source: Result<TodoDocument>) {
  let checklist: Checklist | undefined;
  return {
    source,
    checklist: () => (source.ok ? (checklist ??= checklistOf(source.value)) : undefined),
  };
}

export const todoTab = defineReplTab<
  ReturnType<typeof todoModel>,
  Editor | undefined,
  Action,
  Save,
  string | undefined
>({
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
      initial: undefined,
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
          const keys = taskKeys(items);
          return Ok(keys[Math.max(0, Math.min(intent.index, keys.length - 1))]);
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
  view(model, editor) {
    const checklist = model.checklist();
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
  update(editor, event, model) {
    if (event.kind === "completed") {
      if (!event.result.ok) {
        return { state: editor, refusal: event.result.error.message };
      }
      const key = event.result.value;
      return {
        state: undefined,
        clearRefusal: true,
        reveal: key === undefined ? HEADER : { kind: "item", list: "tasks", key },
      };
    }
    if (event.kind === "field") {
      return {
        state:
          editor === undefined
            ? editor
            : { ...editor, text: event.caret.value, caret: event.caret },
      };
    }
    if (event.action === "cancel") {
      return { state: undefined, reveal: HEADER };
    }
    try {
      if (event.action === "save") {
        if (editor === undefined) {
          return { state: editor };
        }
        return {
          state: editor,
          intent: {
            opening: editor.source,
            index: editor.index,
            replacement: editTodo(editor.source, editor.index, "rename", editor.text),
          },
        };
      }
      if (!model.source.ok) {
        return { state: editor };
      }
      const document = model.source.value;
      if (event.action === "add") {
        return {
          state: { source: document.source, index: document.items.length, text: "" },
          reveal: EDITOR,
        };
      }
      const index =
        event.item === undefined ? undefined : model.checklist()?.positions.get(event.item);
      if (index === undefined) {
        return { state: editor };
      }
      if (event.action === "edit") {
        return {
          state: { source: document.source, index, text: document.items[index].text },
          reveal: EDITOR,
        };
      }
      return {
        state: editor,
        intent: {
          opening: document.source,
          replacement: editTodo(document.source, index, event.action),
          index: index + (event.action === "up" ? -1 : event.action === "down" ? 1 : 0),
        },
      };
    } catch (error) {
      if (!(error instanceof TodoEditError)) {
        throw error;
      }
      return { state: editor, refusal: error.message };
    }
  },
});
