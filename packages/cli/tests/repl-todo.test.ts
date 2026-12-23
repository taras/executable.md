import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";

import { expect } from "@executablemd/test-support/expect";
import {
  call,
  ensure,
  race,
  resource,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation, Stream, Subscription } from "effection";
import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { TodoDirectoryWatch, TodoWatchError, useTodoWatch } from "../src/repl/todo/watch.ts";
import { API, useHostFiles } from "@executablemd/runtime";
import { Permissions } from "@executablemd/runtime/api";
import { installTodoSource } from "../src/node-todo-source.ts";
import { captureTodoSource, TodoSource } from "../src/repl/todo/source.ts";
import { SidekickOrigin } from "../src/repl/sidekick/dispatch.ts";
import { TODO_WAKE } from "../src/repl/todo/wake.ts";
import { useTodo } from "../src/repl/todo/service.ts";
import { applyTodoDiff, editTodo, parseTodo, todoDiff } from "../src/repl/todo/document.ts";
import { todoDeclaration } from "../src/repl/todo/component.ts";
import { Component, retainedSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import type { ComponentInvocationHooks } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { forEach } from "@effectionx/stream-helpers";

const OWNER = "packages/cli/tests/repl-todo.test.ts";

function invokeTodo(
  source: string,
  history = new InMemoryStream(),
  componentInvocations?: ComponentInvocationHooks,
) {
  return scoped(function* () {
    const execution = yield* executeInstalled(
      { ...retainedSource("todo-entry.md", source), stream: history },
      [
        {
          components: [todoDeclaration()],
          ...(componentInvocations === undefined ? {} : { componentInvocations }),
        },
      ],
    );
    yield* forEach(function* (_chunk: string) {}, execution.output);
    return yield* execution;
  });
}

function* fixture(): Operation<string> {
  yield* useHostFiles();
  yield* installTodoSource();
  const root = yield* API.Files.operations.temporaryDirectory();
  if (!root.ok) {
    throw root.error;
  }
  return root.value;
}

function* failure(work: () => Operation<unknown>): Operation<Error> {
  try {
    yield* work();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error("expected refusal");
}

describe("TODO strict source and serialized edits", () => {
  it("loads startup-only Todo and still reads and writes the current source explicitly", function* () {
    const root = yield* fixture();
    const path = `${root}/todo.md`;
    yield* writeTextFile(path, "- [ ] initial\n");
    const todo = yield* useTodo(root, "startup-only");
    expect(todo.current).toMatchObject({ ok: true, value: { source: "- [ ] initial\n" } });

    yield* writeTextFile(path, "- [ ] outside\n");
    const current = yield* todo.read();
    expect(current.source).toBe("- [ ] outside\n");
    yield* todo.save(current.source, "- [x] outside\n");
    expect(yield* readTextFile(path)).toBe("- [x] outside\n");

    yield* until(writeFile(path, new Uint8Array([0xff])));
    expect((yield* failure(() => todo.read())).message).toContain("Repair its UTF-8");
  });

  it("reads absence without creation and retains inline source through a real replacement", function* () {
    const root = yield* fixture();
    const todo = yield* useTodo(root);
    expect((yield* todo.read()).items).toEqual([]);
    expect(yield* exists(`${root}/todo.md`)).toBe(false);
    const source =
      "\n- [ ] **first** `code` [link](https://example.com)  \r\n\r\n- [X] duplicate\r\n- [ ] duplicate";
    const items = yield* todo.save("", source);
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(source);
    expect(items).toEqual(parseTodo(source).items);
    expect(todo.pending).toHaveLength(1);
    expect(todo.pending[0].origin).toBe("human");
    const next = source.replace("[X] duplicate", "[ ] duplicate");
    const result = yield* todo.apply(todoDiff(source, next));
    expect(result).toEqual(parseTodo(next).items);
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(next);
    expect(todo.pending.map((change) => change.origin)).toEqual(["human", "sidekick"]);
  });

  it("refuses FF and FE source before read/edit without normalizing either fixture", function* () {
    const root = yield* fixture();
    const encoder = new TextEncoder();
    for (const byte of [0xff, 0xfe]) {
      const bytes = new Uint8Array([
        ...encoder.encode("- [ ] before "),
        byte,
        ...encoder.encode("\n- [ ] keep\n"),
      ]);
      yield* until(writeFile(`${root}/todo.md`, bytes));
      yield* scoped(function* () {
        const todo = yield* useTodo(root);
        expect(todo.current.ok).toBe(false);
        expect((yield* failure(() => todo.read())).message).toContain("Repair its UTF-8");
        expect(
          (yield* failure(() => todo.apply("@@ -2 +2 @@\n-- [ ] keep\n+- [x] keep\n"))).message,
        ).toContain("UTF-8");
        expect(todo.pending).toEqual([]);
        expect([...(yield* until(readFile(`${root}/todo.md`)))]).toEqual([...bytes]);
      });
    }
  });

  it("accepts literal U+FFFD and preserves it when the second task changes", function* () {
    const root = yield* fixture();
    const source = "- [ ] before \ufffd\n- [ ] keep\n";
    yield* writeTextFile(`${root}/todo.md`, source);
    const todo = yield* useTodo(root);
    expect((yield* todo.read()).items[0].text).toBe("before \ufffd");
    yield* todo.apply("@@ -2 +2 @@\n-- [ ] keep\n+- [x] keep\n");
    expect([...(yield* until(readFile(`${root}/todo.md`)))]).toEqual([
      ...new TextEncoder().encode(source.replace("[ ] keep", "[x] keep")),
    ]);
  });

  it("refreshes outside writes without pending changes and clears stale valid items on malformed source", function* () {
    const root = yield* fixture();
    yield* writeTextFile(`${root}/todo.md`, "- [ ] initial\n");
    const todo = yield* useTodo(root);
    yield* writeTextFile(`${root}/todo.md`, "- [ ] outside\n");
    yield* todo.refresh();
    expect((yield* todo.read()).items[0].text).toBe("outside");
    yield* until(writeFile(`${root}/todo.md`, new Uint8Array([0xff])));
    yield* todo.refresh();
    expect(todo.current.ok).toBe(false);
    expect(todo.pending).toEqual([]);
    yield* writeTextFile(`${root}/todo.md`, "- [ ] repaired");
    expect((yield* todo.read()).items[0].text).toBe("repaired");
  });

  it("keeps ordinary decoding outside the scope and checks permissions before native access", function* () {
    const root = yield* fixture();
    yield* until(writeFile(`${root}/todo.md`, new Uint8Array([0xff])));
    const source = yield* captureTodoSource();
    expect((yield* source.read(root)).ok).toBe(false);
    const ordinary = yield* API.Files.operations.readTextFile({ cwd: root, path: "todo.md" });
    expect(ordinary).toEqual({ ok: true, value: "\ufffd" });
    const denied = yield* scoped(function* () {
      yield* Permissions.around({ files: () => false });
      return yield* source.read(root);
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.message).not.toContain("UTF-8");
    }
  });

  it("refuses a stale two-hunk edit and a stale duplicate-label editor atomically", function* () {
    const root = yield* fixture();
    const source = "- [ ] same\n- [ ] same\n- [ ] third\n";
    yield* writeTextFile(`${root}/todo.md`, source);
    const todo = yield* useTodo(root);
    yield* todo.save(source, source.replace("third", "changed"));
    const committed = yield* readTextFile(`${root}/todo.md`);
    const before = todo.pending.length;
    yield* failure(() =>
      todo.apply(
        "@@ -1 +1 @@\n-- [ ] same\n+- [x] same\n@@ -3 +3 @@\n-- [ ] third\n+- [x] third\n",
      ),
    );
    yield* failure(() => todo.save(source, source.replace("same", "renamed")));
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(committed);
    expect(todo.pending).toHaveLength(before);
    yield* todo.save(committed, committed);
    expect(todo.pending).toHaveLength(before);
  });

  it("requests a wake from the acknowledged human replacement only", function* () {
    const root = yield* fixture();
    const file = root + "/todo.md";
    const outside = "- [ ] outside\n";
    const human = "- [x] outside\n";
    const component = "- [ ] component\n";
    const todo = yield* useTodo(root);
    const requests: { text: string; origin: unknown; source: string }[] = [];
    function* sendWhenIdle(text: string) {
      requests.push({
        text,
        origin: yield* SidekickOrigin.expect(),
        source: yield* readTextFile(file),
      });
    }

    yield* writeTextFile(file, outside);
    yield* todo.refresh();
    yield* todo.save(outside, outside, sendWhenIdle);
    yield* failure(() => todo.save("", human, sendWhenIdle));
    expect(requests).toEqual([]);

    yield* todo.save(outside, human, sendWhenIdle);
    yield* todo.apply(todoDiff(human, component));
    yield* todo.save(component, component, sendWhenIdle);
    expect(requests).toEqual([{ text: TODO_WAKE, origin: { kind: "todo" }, source: human }]);
    expect(todo.pending.map((one) => one.origin)).toEqual(["human", "sidekick"]);
    expect(yield* SidekickOrigin.expect()).toEqual({ kind: "ui" });
  });

  it("holds a competing mutation behind the owned replacement before checking its opening source", function* () {
    const root = yield* fixture();
    const source = "- [ ] same\n- [ ] same\n";
    yield* writeTextFile(`${root}/todo.md`, source);
    const todo = yield* useTodo(root);
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    const first = yield* spawn(function* () {
      yield* API.Fs.around(
        {
          *rename([from, to], next) {
            entered.resolve();
            yield* release.operation;
            return yield* next(from, to);
          },
        },
        { at: "min" },
      );
      return yield* todo.save(source, source.replace("same", "first"));
    });
    yield* entered.operation;
    let finished = false;
    const competing = yield* spawn(function* () {
      const result = yield* failure(() => todo.save(source, source.replace("same", "second")));
      finished = true;
      return result;
    });
    expect(finished).toBe(false);
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(source);
    release.resolve();
    yield* first;
    expect((yield* competing).message).toContain("changed while this editor was open");
    expect(todo.pending).toHaveLength(1);
    const fresh = yield* todo.read();
    yield* todo.apply(todoDiff(fresh.source, fresh.source.replace("first", "corrected")));
    expect((yield* todo.read()).items[0].text).toBe("corrected");
    expect(todo.pending).toHaveLength(2);
  });

  it("joins an issued replacement before releasing a cancelled mutation", function* () {
    const root = yield* fixture();
    yield* writeTextFile(`${root}/todo.md`, "- [ ] original\n");
    const todo = yield* useTodo(root);
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    let joined = false;
    const writer = yield* spawn(function* () {
      yield* API.Fs.around(
        {
          *rename([from, to], next) {
            entered.resolve();
            yield* release.operation;
            return yield* next(from, to);
          },
        },
        { at: "min" },
      );
      yield* todo.save("- [ ] original\n", "- [ ] committed\n");
    });
    yield* entered.operation;
    const halt = yield* spawn(function* () {
      yield* writer.halt();
      joined = true;
    });
    expect(joined).toBe(false);
    release.resolve();
    yield* halt;
    expect(joined).toBe(true);
    expect(yield* readTextFile(`${root}/todo.md`)).toBe("- [ ] committed\n");
    expect(todo.pending).toEqual([]);
  });
  it("cancels before replacement without changing the file and retains unknown acknowledgement honestly", function* () {
    const root = yield* fixture();
    const source = "- [ ] original\n";
    yield* writeTextFile(`${root}/todo.md`, source);
    const todo = yield* useTodo(root);
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    const writer = yield* spawn(function* () {
      yield* API.Fs.around(
        {
          *writeTextFile([path, text], next) {
            entered.resolve();
            yield* release.operation;
            return yield* next(path, text);
          },
        },
        { at: "min" },
      );
      yield* todo.save(source, "- [x] original\n");
    });
    yield* entered.operation;
    const stoppingStarted = withResolvers<void>();
    const stopping = yield* spawn(function* () {
      stoppingStarted.resolve();
      yield* writer.halt();
    });
    yield* stoppingStarted.operation;
    release.resolve();
    yield* stopping;
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(source);
    expect(todo.pending).toEqual([]);
    const uncertain = yield* scoped(function* () {
      yield* API.Fs.around(
        {
          *rename([from, to], next) {
            yield* next(from, to);
            throw new Error("acknowledgement lost");
          },
        },
        { at: "min" },
      );
      return yield* failure(() => todo.save(source, "- [x] original\n"));
    });
    expect(uncertain.message).toContain("unknown");
    expect(yield* readTextFile(`${root}/todo.md`)).toBe("- [x] original\n");
    expect(todo.pending).toEqual([]);
    expect((yield* todo.read()).items).toEqual([{ text: "original", completed: true }]);
    expect(todo.pending).toEqual([]);
  });
});

describe("TODO exact source grammar and patches", () => {
  it("describes separated changes without deleting and adding unchanged task lines", function* () {
    const before = "- [ ] first\n- [ ] unchanged\n- [ ] last\n";
    const after = "- [x] first\n- [ ] unchanged\n- [x] last\n";
    const diff = todoDiff(before, after);
    expect(diff).not.toContain("unchanged");
    expect(applyTodoDiff(parseTodo(before), diff).source).toBe(after);
  });

  it("preserves CRLF, blanks, trailing spaces, headers and final-newline markers", function* () {
    const source = "\r\n- [X] first  \r\n\r\n- [ ] last";
    const patch = "--- a/todo.md\n+++ b/todo.md\n@@ -2 +2 @@\n-- [X] first  \n+- [ ] first  \n";
    expect(applyTodoDiff(parseTodo(source), patch).source).toBe(source.replace("[X]", "[ ]"));
    const next = source + " changed";
    expect(applyTodoDiff(parseTodo(source), todoDiff(source, next)).source).toBe(next);
  });

  it("moves exact mixed-ending lines and keeps the final newline disposition", function* () {
    const source = "- [X] first  \r\n\n- [ ] second\n- [ ] last";
    // An open item has no open one above it here, so it stays where it is.
    expect(editTodo(source, 1, "up")).toBe(source);
    expect(editTodo(source, 2, "up")).toBe("- [X] first  \r\n\n- [ ] last\n- [ ] second");
    const parted = "- [ ] first\r\n- [x] done\n\n- [ ] last";
    expect(editTodo(parted, 2, "up")).toBe("- [ ] last\r\n- [x] done\n\n- [ ] first");
    expect(editTodo(parted, 0, "down")).toBe("- [ ] last\r\n- [x] done\n\n- [ ] first");
    expect(editTodo(source, 0, "toggle")).toBe(source.replace("[X]", "[ ]"));
    expect(editTodo(source, 1, "toggle")).toBe(source.replace("[ ] second", "[x] second"));
  });

  it("refuses unsupported source and malformed or multi-file patches", function* () {
    for (const source of [
      "\ufeff- [ ] task\n",
      "  - [ ] nested\n",
      "# heading\n",
      "- [ ] ![image](a.png)\n",
    ]) {
      expect(() => parseTodo(source)).toThrow("todo.md:1");
    }
    for (const patch of [
      "diff --git a/todo.md b/other.md\n",
      "@@ -1,2 +1 @@\n-- [ ] old\n+- [ ] new\n",
      "--- a/other.md\n+++ b/other.md\n@@ -1 +1 @@\n-- [ ] old\n+- [ ] new\n",
    ]) {
      expect(() => applyTodoDiff(parseTodo("- [ ] old\n"), patch)).toThrow();
    }
  });
});

describe("TODO typed component and historical result", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("requires as before write effects, shares checklist state, and replays an edit without repeating it", function* () {
    const root = yield* fixture();
    const todo = yield* useTodo(root);
    const edit = "\n```diff\n@@ -0,0 +1 @@\n+- [ ] shared\n```\n</Sidekick.Todo>";
    const missing = yield* invokeTodo("<Sidekick.Todo>" + edit);
    expect(missing.ok).toBe(false);
    expect(yield* exists(`${root}/todo.md`)).toBe(false);
    const history = new InMemoryStream();
    const source = '<Sidekick.Todo as="items">' + edit + "\n<Json value={items} />";
    const first = yield* invokeTodo(source, history);
    if (!first.ok) {
      throw first.error;
    }
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.value).toContain('"text": "shared"');
    }
    expect((yield* todo.read()).items).toEqual([{ text: "shared", completed: false }]);
    const readHistory = new InMemoryStream();
    const other = yield* invokeTodo(
      '<Sidekick.Todo as="items" />\n<Json value={items} />',
      readHistory,
    );
    expect(other).toEqual(first);
    const external = "- [X] <Sidekick.Todo />\n\n- [ ] {unbound}\n";
    yield* writeTextFile(`${root}/todo.md`, external);
    const bare = yield* invokeTodo("<Sidekick.Todo />");
    if (!bare.ok) {
      throw bare.error;
    }
    expect(bare.value).toBe(external);
    const before = todo.pending.length;
    expect(yield* invokeTodo(source, history)).toEqual(first);
    expect(
      yield* invokeTodo('<Sidekick.Todo as="items" />\n<Json value={items} />', readHistory),
    ).toEqual(other);
    expect(yield* readTextFile(`${root}/todo.md`)).toBe(external);
    expect(todo.pending).toHaveLength(before);
  });

  it("returns its own committed items while result delivery is held across a newer mutation", function* () {
    const stream = yield* useJournalStream("todo-entry.md");
    const root = yield* fixture();
    const todo = yield* useTodo(root);
    const delivering = withResolvers<void>();
    const release = withResolvers<void>();
    // Held in the host's own invocation observation, which is what records a
    // contributed control now: the body has committed and produced its value,
    // and a newer mutation arriving before that value is delivered must not
    // change the items this invocation answers with.
    const observing: ComponentInvocationHooks = {
      *after(_observation, outcome) {
        if (outcome.ok) {
          delivering.resolve();
          yield* release.operation;
        }
      },
    };
    const running = yield* spawn(() =>
      invokeTodo(
        '<Sidekick.Todo as="items">\n```diff\n@@ -0,0 +1 @@\n+- [ ] earlier\n```\n</Sidekick.Todo>\n<Json value={items} />',
        stream,
        observing,
      ),
    );
    yield* delivering.operation;
    yield* todo.save("- [ ] earlier\n", "- [x] newer\n");
    release.resolve();
    const result = yield* running;
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toContain('"text": "earlier"');
      expect(result.value).not.toContain("newer");
    }
    expect((yield* todo.read()).items[0].text).toBe("newer");
  });

  it("admits both forms from one captured definition and refuses writes under read-only admission", function* () {
    const stream = yield* useJournalStream("todo-host.md");
    const root = yield* fixture();
    const todo = yield* useTodo(root);
    const ready = withResolvers<void>();
    const execution = yield* executeInstalled(
      {
        ...retainedSource("todo-host.md", "<TodoHost />"),
        stream,
      },
      [
        {
          components: [
            todoDeclaration(),
            {
              name: "TodoHost",
              origin: "test://todo-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              factory: () =>
                function* () {
                  ready.resolve();
                  yield* suspend();
                  return "";
                },
            },
          ],
          *install() {
            yield* Component.around({
              generated: () => ({ "Sidekick.Todo": ["self-closing", "paired"] }),
            });
          },
        },
      ],
    );
    yield* ready.operation;
    const write =
      '<Sidekick.Todo as="items">\n```diff\n@@ -0,0 +1 @@\n+- [ ] generated\n```\n</Sidekick.Todo>';
    const refused = yield* execution.evaluateGeneratedXmdRoot({
      id: "refused",
      source: write,
      allow: ["read"],
    });
    expect(refused.ok).toBe(false);
    expect(todo.pending).toEqual([]);
    const written = yield* execution.evaluateGeneratedXmdRoot({
      id: "write",
      source: write,
      allow: ["read", "write"],
    });
    if (!written.ok) {
      throw written.error;
    }
    expect(written.ok).toBe(true);
    if (written.ok) {
      expect(written.value.output).toBe("");
    }
    const read = yield* execution.evaluateGeneratedXmdRoot({
      id: "read",
      source: '<Sidekick.Todo as="items" />\n<Json value={items} />',
      allow: ["read"],
    });
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.value.output).toContain('"text": "generated"');
    }
  });
});

describe("TODO change notifications", () => {
  function* noticed(
    todo: { readonly changes: Stream<void, never>; read(): Operation<{ source: string }> },
    change: () => Operation<void>,
  ): Operation<string> {
    const changes = yield* todo.changes;
    yield* change();
    yield* race([
      changes.next(),
      call(function* () {
        yield* sleep(5000);
        throw new Error("todo.md changed without a notification");
      }),
    ]);
    return (yield* todo.read()).source;
  }

  it("notices a missing file appear, an atomic save, removal and recreation without refresh", function* () {
    const root = yield* fixture();
    const todo = yield* useTodo(root);
    const path = `${root}/todo.md`;
    expect(yield* noticed(todo, () => writeTextFile(path, "- [ ] created\n"))).toBe(
      "- [ ] created\n",
    );
    expect(
      yield* noticed(todo, function* () {
        yield* writeTextFile(`${root}/todo.md.tmp`, "- [ ] atomic\n");
        yield* until(rename(`${root}/todo.md.tmp`, path));
      }),
    ).toBe("- [ ] atomic\n");
    expect(yield* noticed(todo, () => until(rm(path)))).toBe("");
    expect(yield* noticed(todo, () => writeTextFile(path, "- [ ] recreated\n"))).toBe(
      "- [ ] recreated\n",
    );
    expect(todo.pending).toEqual([]);
  });

  function* settles(
    todo: { readonly current: { ok: boolean; value?: { source: string } } },
    expected: string,
  ): Operation<string | undefined> {
    for (let waited = 0; waited < 1500; waited += 25) {
      const current = todo.current;
      if (current.ok && current.value?.source === expected) {
        return expected;
      }
      yield* sleep(25);
    }
    return todo.current.ok ? todo.current.value?.source : undefined;
  }

  for (const [name, save] of [
    [
      "two in-place writes",
      (path: string, root: string, text: string) => writeTextFile(path, text),
    ],
    [
      "two rename saves",
      function* (path: string, root: string, text: string) {
        yield* writeTextFile(`${root}/todo.md.tmp`, text);
        yield* until(rename(`${root}/todo.md.tmp`, path));
      },
    ],
    [
      "a truncate then a write",
      function* (path: string, _root: string, text: string) {
        yield* writeTextFile(path, "");
        yield* sleep(20);
        yield* writeTextFile(path, text);
      },
    ],
  ] as const) {
    it(`observes the last of ${name} 20 ms apart`, function* () {
      const root = yield* fixture();
      const path = `${root}/todo.md`;
      yield* writeTextFile(path, "- [ ] initial\n");
      const todo = yield* useTodo(root);
      yield* save(path, root, "- [ ] first\n");
      yield* sleep(20);
      yield* save(path, root, "- [ ] second\n");
      expect(yield* settles(todo, "- [ ] second\n")).toBe("- [ ] second\n");
    });
  }

  for (const [name, establish] of [
    ["at once", (root: string) => until(mkdir(`${root}/missing/ws`, { recursive: true }))],
    [
      "one level at a time",
      function* (root: string) {
        yield* until(mkdir(`${root}/missing`));
        yield* sleep(20);
        yield* until(mkdir(`${root}/missing/ws`));
      },
    ],
  ] as const) {
    it(`follows a nested missing workspace created ${name} without creating it`, function* () {
      const root = yield* fixture();
      const workspace = `${root}/missing/ws`;
      const todo = yield* useTodo(workspace);
      expect(yield* exists(`${root}/missing`)).toBe(false);
      yield* establish(root);
      yield* writeTextFile(`${workspace}/todo.md`, "- [ ] arrived\n");
      expect(yield* settles(todo, "- [ ] arrived\n")).toBe("- [ ] arrived\n");
    });
  }

  for (const [name, workspace] of [
    ["an existing workspace", (root: string) => root],
    ["a missing workspace", (root: string) => `${root}/missing/ws`],
  ] as const) {
    it(`ends its notifications when the watch of ${name} closes`, function* () {
      const root = yield* fixture();
      const watched = withResolvers<Subscription<void, void>>();
      const owner = yield* spawn(function* () {
        watched.resolve(yield* useTodoWatch(workspace(root)));
        yield* suspend();
      });
      const notifications = yield* watched.operation;
      const ended = yield* spawn(() => notifications.next());
      yield* owner.halt();
      const result = yield* race([
        ended,
        call(function* () {
          yield* sleep(2000);
          return "still open" as const;
        }),
      ]);
      expect(result).toEqual({ done: true, value: undefined });
    });
  }

  it("keeps the handed-off watch subscribed for subsequent edits", function* () {
    const root = yield* fixture();
    const staged = `${root}/staged`;
    const workspace = `${root}/workspace`;
    yield* until(mkdir(staged));
    yield* writeTextFile(`${staged}/todo.md`, "- [ ] first\n");

    const notifications = yield* useTodoWatch(workspace);
    function* nextChange(): Operation<IteratorResult<void, void>> {
      return yield* race([
        notifications.next(),
        call(function* () {
          yield* sleep(2000);
          throw new Error("TODO watcher did not announce the edit");
        }),
      ]);
    }
    yield* until(rename(staged, workspace));
    expect(yield* nextChange()).toMatchObject({ done: false });

    yield* writeTextFile(`${workspace}/todo.md`, "- [ ] other\n");
    expect(yield* nextChange()).toMatchObject({ done: false });
  });

  it("queues a change delivered before the watcher reports ready", function* () {
    const root = yield* fixture();
    const registered = withResolvers<() => void>();
    const ready = withResolvers<void>();
    let closes = 0;
    yield* TodoDirectoryWatch.set((watch) =>
      resource(function* (provide) {
        yield* ensure(() => {
          closes++;
        });
        if (watch.name === "todo.md") {
          registered.resolve(watch.changed);
          yield* ready.operation;
        }
        yield* provide(undefined);
      }),
    );
    yield* scoped(function* () {
      const received = withResolvers<IteratorResult<void, void>>();
      yield* spawn(function* () {
        const notifications = yield* useTodoWatch(root);
        received.resolve(yield* notifications.next());
      });
      const changed = yield* registered.operation;
      changed();
      ready.resolve();
      expect(yield* received.operation).toEqual({
        done: false,
        value: undefined,
      });
    });
    expect(closes).toBe(2);
  });

  it("follows an external edit by default and not when startup-only", function* () {
    const root = yield* fixture();
    yield* until(mkdir(`${root}/default`));
    yield* until(mkdir(`${root}/startup`));
    yield* writeTextFile(`${root}/default/todo.md`, "- [ ] initial\n");
    yield* writeTextFile(`${root}/startup/todo.md`, "- [ ] initial\n");
    const followed = yield* useTodo(`${root}/default`);
    const fixed = yield* useTodo(`${root}/startup`, "startup-only");
    yield* writeTextFile(`${root}/default/todo.md`, "- [ ] edited\n");
    yield* writeTextFile(`${root}/startup/todo.md`, "- [ ] edited\n");
    expect(yield* settles(followed, "- [ ] edited\n")).toBe("- [ ] edited\n");
    expect(fixed.current).toMatchObject({ ok: true, value: { source: "- [ ] initial\n" } });
  });

  it("ignores other files in the workspace", function* () {
    const root = yield* fixture();
    yield* writeTextFile(`${root}/todo.md`, "- [ ] mine\n");
    const todo = yield* useTodo(root);
    let sent = 0;
    const changes = yield* todo.changes;
    yield* spawn(function* () {
      while (true) {
        yield* changes.next();
        sent++;
      }
    });
    yield* writeTextFile(`${root}/notes.md`, "other\n");
    yield* writeTextFile(`${root}/todo.md.bak`, "- [ ] other\n");
    yield* sleep(300);
    expect(sent).toBe(0);
    expect((yield* todo.read()).source).toBe("- [ ] mine\n");
  });

  it("reattaches when the workspace is renamed away and recreated", function* () {
    const root = yield* fixture();
    const workspace = `${root}/workspace`;
    const path = `${workspace}/todo.md`;
    yield* until(mkdir(workspace));
    yield* writeTextFile(path, "- [ ] first\n");
    const todo = yield* useTodo(workspace);

    yield* until(rename(workspace, `${root}/previous`));
    expect(yield* settles(todo, "")).toBe("");
    yield* until(mkdir(workspace));
    yield* writeTextFile(path, "- [ ] other\n");
    expect(yield* settles(todo, "- [ ] other\n")).toBe("- [ ] other\n");
    const staged = `${root}/staged`;
    yield* until(mkdir(staged));
    yield* writeTextFile(`${staged}/todo.md`, "- [ ] third\n");
    yield* until(rename(workspace, `${root}/previous-again`));
    yield* until(rename(staged, workspace));
    expect(yield* settles(todo, "- [ ] third\n")).toBe("- [ ] third\n");
    yield* writeTextFile(path, "- [ ] final\n");
    expect(yield* settles(todo, "- [ ] final\n")).toBe("- [ ] final\n");
  });

  it("notifies a surviving subscription after a sibling closes", function* () {
    const root = yield* fixture();
    const sibling = `${root}/sibling`;
    yield* until(mkdir(sibling));
    yield* TodoDirectoryWatch.set(() => resource((provide) => provide(undefined)));
    const notifications = yield* useTodoWatch(root);
    yield* scoped(function* () {
      yield* useTodoWatch(sibling);
      yield* notifications.next();
      yield* writeTextFile(`${root}/todo.md`, "- [ ] outside\n");
    });
    const result = yield* race([
      notifications.next(),
      call(function* () {
        yield* sleep(2000);
        throw new Error("The surviving watcher received no registration notification");
      }),
    ]);
    expect(result.done).toBe(false);
  });

  for (const writeFirst of [true, false]) {
    it(`adopts a real sibling write ${writeFirst ? "before" : "after"} a watcher closes`, function* () {
      const root = yield* fixture();
      const workspace = `${root}/workspace`;
      const sibling = `${root}/sibling`;
      yield* until(mkdir(workspace));
      yield* until(mkdir(sibling));
      const todo = yield* useTodo(workspace);
      const path = `${workspace}/todo.md`;
      yield* scoped(function* () {
        yield* useTodoWatch(sibling);
        if (writeFirst) {
          yield* writeTextFile(path, "- [ ] outside\n");
        }
      });
      if (!writeFirst) {
        yield* writeTextFile(path, "- [ ] outside\n");
      }
      expect(yield* settles(todo, "- [ ] outside\n")).toBe("- [ ] outside\n");
    });
  }

  it("releases the first watch when acquisition of its parent fails", function* () {
    const root = yield* fixture();
    const cause = new Error("parent watch refused");
    let released = false;
    yield* TodoDirectoryWatch.set(({ name }) =>
      resource(function* (provide) {
        if (name !== "todo.md") {
          throw cause;
        }
        yield* ensure(() => {
          released = true;
        });
        yield* provide(undefined);
      }),
    );
    const error = yield* failure(() => useTodoWatch(root));
    expect(error).toBeInstanceOf(TodoWatchError);
    expect(error.cause).toBe(cause);
    expect(released).toBe(true);
  });

  it("reports a watcher error and closes its owner", function* () {
    const root = yield* fixture();
    const registered = withResolvers<(error: unknown) => void>();
    let closed = false;
    yield* TodoDirectoryWatch.set(({ failed }) =>
      resource(function* (provide) {
        yield* ensure(() => {
          closed = true;
        });
        registered.resolve(failed);
        yield* provide(undefined);
      }),
    );
    yield* scoped(function* () {
      const notifications = yield* useTodoWatch(root);
      const report = yield* registered.operation;
      const cause = new Error("watch degraded");
      report(cause);
      const error = yield* failure(() => notifications.next());
      expect(error).toBeInstanceOf(TodoWatchError);
      expect(error.cause).toBe(cause);
    });
    expect(closed).toBe(true);
  });

  it("stays idle with no change and releases the watch with its session", function* () {
    const root = yield* fixture();
    yield* writeTextFile(`${root}/todo.md`, "- [ ] idle\n");
    const source = yield* captureTodoSource();
    let reads = 0;
    let settledReads = 0;
    let sent = 0;
    yield* TodoSource.set({
      *read(workspace) {
        reads++;
        return yield* source.read(workspace);
      },
    });
    yield* scoped(function* () {
      const todo = yield* useTodo(root);
      const changes = yield* todo.changes;
      yield* spawn(function* () {
        while (true) {
          yield* changes.next();
          sent++;
        }
      });
      yield* sleep(500);
      settledReads = reads;
      yield* sleep(500);
    });
    expect(reads).toBe(settledReads);
    expect(sent).toBe(0);
    yield* writeTextFile(`${root}/todo.md`, "- [ ] after close\n");
    yield* sleep(200);
    expect(reads).toBe(settledReads);
    expect(sent).toBe(0);
  });
});
