import { withWorkspace, workspaceOf, type ReplView } from "../../../src/repl/application.ts";
import { runText, type ReplViewData } from "../../../src/repl/description.ts";
import { createTabListFit } from "../../../src/repl/tab-fitting.ts";
import { tabItem, type TabPart } from "../../../src/repl/tabs.ts";
import { parseTodo, type TodoDocument } from "../../../src/repl/todo/document.ts";
import { todoInline } from "../../../src/repl/todo/inline.ts";

export function checklistView(view: ReplView, document: TodoDocument): ReplView {
  const counts = new Map<string, number>();
  const list: Extract<TabPart<ReplViewData>, { kind: "list" }> = {
    kind: "list",
    key: "tasks",
    controls: [
      { name: "up", label: "↑" },
      { name: "down", label: "↓" },
      { name: "remove", label: "x" },
    ],
    items: document.items.map((item) => {
      const occurrence = counts.get(item.text) ?? 0;
      counts.set(item.text, occurrence + 1);
      return {
        key: JSON.stringify([item.text, occurrence]),
        runs: [{ text: item.completed ? "☑ " : "☐ ", token: "source" }, ...todoInline(item.text)],
        role: item.completed ? "subdued-strikethrough" : "source",
        on: { activate: "edit" },
        trailing: { up: "up", down: "down", remove: "remove" },
      };
    }),
  };
  const add: TabPart<ReplViewData> = {
    kind: "row",
    key: "add",
    runs: [{ text: "+", token: "action" }],
    on: { activate: "add" },
  };
  return {
    ...withWorkspace(view, workspaceOf(view.model)),
    sidekickTabs: [{ id: "todo", label: "TODO" }],
    tabBody: { id: "todo", revision: 1, parts: [add, list], list },
    fitTabList: createTabListFit(),
  };
}

export function taskKey(text: string): string {
  return tabItem("todo", "tasks", JSON.stringify([text, 0]));
}

export function checklistLines(view: ReplView) {
  return (
    view.tabBody?.list?.items.map(({ key, runs }) => ({
      key: tabItem("todo", "tasks", key),
      runs,
      text: runText(runs),
    })) ?? []
  );
}

export function checklistSource(view: ReplView, source: string): ReplView {
  return checklistView(view, parseTodo(source));
}
