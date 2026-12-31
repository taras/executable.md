import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { todoPlugin } from "../src/repl/todo/plugin.ts";
import { Plugin } from "@executablemd/core/api";
import { defineReplTab, type ReplPluginInstallation } from "../api.ts";
import { readTextFile } from "@effectionx/fs";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { createSignal, ensure, Ok, race, scoped, sleep, spawn } from "effection";
import type { Operation, Scope } from "effection";
import { api } from "effection/experimental";
import { attachChildUi } from "../src/headless/ui.ts";
import { ReplClipboard, type ReplClipboardWrite } from "../src/repl/clipboard.ts";
import { ReplTerminal } from "../src/repl/terminal.ts";
import { useReplScreen } from "../src/repl/screen.ts";
import { Reply, SidekickTransport } from "../src/sidekick-acp/protocol.ts";
import { applied, physical, presentation } from "../src/headless/ui-schema.ts";
import { attachmentDescriptor, requestAttachment } from "../src/sidekick-acp/client.ts";
import { FORM_SUBMIT } from "./support/screen-journeys.ts";
import { hostQuestion } from "./support/host-question.ts";
import { useHeadlessFixture, START_CHILD, promptChild } from "./support/headless-repl.ts";
import { awaited, recordingTerminal } from "./support/mounted-repl.ts";
import type { Terminal } from "./support/mounted-repl.ts";
import { z } from "zod";
import { useTerminalScreen } from "./support/terminal-screen.ts";
import { composerOnScreen } from "./support/composer-input.ts";
import { withResolvers } from "effection";
import { XmdResponse } from "@executablemd/acp";
import { childAddressPath } from "../src/headless/host.ts";
import { pairedLocation, readSidekickRecords } from "../src/repl/sidekick/history.ts";
import { focusedOn, openTab } from "./support/focused-control.ts";

const OWNER = "packages/cli/tests/repl-headless-attach.test.ts";

type AppliedFrames = WeakMap<Terminal, () => Operation<void>>;

describe("987 — fresh child recovery reference", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps host readiness pending while an applied acknowledgement is held", function* () {
    const held = yield* useHeadlessFixture();
    const gate = held.input.holdNextAcknowledgement();
    yield* ensure(() => gate.release());
    const terminal = recordingTerminal();
    const ui = yield* spawn(function* () {
      yield* terminal.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* gate.reached;
    expect(terminal.terminal.presented.length).toBeGreaterThan(1);
    let completed = false;
    const waiting = withResolvers<void>();
    const readiness = yield* spawn(function* () {
      waiting.resolve();
      yield* held.input.ready(terminal.terminal);
      completed = true;
    });
    yield* waiting.operation;
    expect(completed).toBe(false);
    gate.release();
    yield* readiness;
    yield* held.input.input(terminal.terminal, "\t");
    expect(held.host.fake.prompts).toHaveLength(0);
    terminal.terminal.end();
    yield* ui;
  });
  for (const branch of ["continue", "lose UI and cancel"]) {
    it(`keeps the original selected until semantic acknowledgement: ${branch}`, function* () {
      const held = yield* useHeadlessFixture();
      held.host.fake.script({
        reply:
          '<Let as="code" select="code">\n```xmd\n<Output>Established child entry.</Output>\n```\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />',
      });
      held.host.fake.script({ reply: "<REPL.Submit />", failure: "Internal error" });
      const submitted = yield* held.root.session.submit(promptChild("Inspect established work."));
      if (!submitted.ok) {
        throw submitted.error;
      }
      const joined = yield* submitted.value.join();
      const admissible = held.root.session.admits();
      if (!admissible.ok) {
        const entry = held.root.session.model.entries.find(
          (one) => one.key === submitted.value.entry,
        );
        const summary = [
          submitted.value.entry,
          `joined=${joined.ok ? "ok" : "err"}`,
          `settled=${entry?.settled ?? "missing"}`,
          `records=${entry?.records.length ?? 0}`,
          `live=${held.root.session.live}`,
        ].join(" ");
        throw new AggregateError(
          joined.ok ? [admissible.error] : [joined.error, admissible.error],
          `Parent session refused admission after ${summary}`,
        );
      }
      const terminal = recordingTerminal();
      const frames: AppliedFrames = new WeakMap();
      const click = function* (terminal: Terminal, label: string) {
        yield* held.input.ready(terminal);
        const at = yield* locate(terminal, label, frames);
        yield* held.input.input(terminal, `\x1b[<0;${at.column + 1};${at.row + 1}M`);
      };
      const ui = yield* spawn(function* () {
        yield* terminal.install();
        yield* observeAppliedFrames(terminal.terminal, frames);
        try {
          yield* attachChildUi(held.reference.sessionId);
        } catch (error) {
          return error instanceof Error ? error : new Error(String(error));
        }
        return undefined;
      });
      // The failed automatic turn, said under its Round with nothing over it.
      yield* visible(terminal.terminal, "↳ × Sidekick reply failed", frames);
      expect(shownOn(terminal.terminal, "Click X or press Esc")).toBe(false);
      yield* visible(terminal.terminal, "Feedback receipt unknown", frames);
      yield* visible(terminal.terminal, "Start new chat", frames);
      terminal.terminal.resized({ columns: 72, rows: 20 });
      yield* visible(terminal.terminal, "Rounds", frames);
      if (openTab(terminal.terminal.screen?.rows() ?? [], "Rounds")) {
        yield* click(terminal.terminal, "Sidekick");
      }
      yield* visible(terminal.terminal, "Start new chat", frames);
      for (let step = 0; step < 8 && !shownOn(terminal.terminal, FOCUSED_COMPOSER); step++) {
        yield* held.input.input(terminal.terminal, "\t");
        yield* held.input.ready(terminal.terminal);
      }
      yield* visible(terminal.terminal, FOCUSED_COMPOSER, frames);
      const instruction = "Inspect the established result and propose the next step.";
      yield* held.input.input(terminal.terminal, instruction);
      yield* visible(terminal.terminal, "propose the next step.", frames);
      yield* click(terminal.terminal, "Start new chat");
      yield* visible(terminal.terminal, "Continue", frames);
      yield* held.input.ready(terminal.terminal);
      const text = terminal.terminal.screen?.rows().join("\n") ?? "";
      const fresh = z
        .string()
        .uuid()
        .parse(/xmd repl --attach ([0-9a-f-]+)/.exec(text)?.[1]);
      expect(fresh).not.toBe(held.reference.sessionId);
      expect(text).toContain(`{sessionId: "${fresh}"}`);
      for (const size of [
        { columns: 160, rows: 36 },
        { columns: 72, rows: 20 },
      ]) {
        terminal.terminal.resized(size);
        yield* visible(terminal.terminal, size.columns === 160 ? "Transcript" : "━━━━━━━━", frames);
        const marker = yield* locate(terminal.terminal, "[S] Saved instruction:", frames);
        for (const label of [
          "A saved recovery decision needs your confirmation.",
          `xmd repl --attach ${fresh}`,
          `{sessionId: "${fresh}"}`,
          "Save this reference before you continue.",
        ]) {
          const at = yield* locate(terminal.terminal, label, frames);
          expect(at.column).toBe(marker.column + 4);
        }
        // Filled buttons side by side after a blank row, their fill from the text's column.
        const note = yield* locate(
          terminal.terminal,
          "Save this reference before you continue.",
          frames,
        );
        const proceed = yield* locate(terminal.terminal, "Continue", frames);
        const cancel = yield* locate(terminal.terminal, "Cancel", frames);
        expect(proceed.column).toBe(marker.column + 5);
        expect(proceed.row).toBe(note.row + 2);
        expect(cancel.row).toBe(proceed.row);
        expect(terminal.terminal.screen?.rows()[note.row + 1]?.slice(marker.column).trim()).toBe(
          "",
        );
        expect(terminal.terminal.screen?.styleAt(proceed.column - 1, proceed.row)?.background).toBe(
          REPL_PALETTE.buttonSurface,
        );
      }
      if (branch === "continue") {
        console.log(
          JSON.stringify({
            kind: "recovery-reference-receipt",
            sessionId: fresh,
            rows: terminal.terminal.screen?.rows(),
          }),
        );
      }
      const path = yield* childAddressPath(fresh);
      const descriptor = yield* scoped(function* () {
        return (yield* (yield* SidekickTransport.expect()).connect(path)).descriptor;
      });
      expect(descriptor.execution).toBe(held.descriptor.execution);
      expect(descriptor.cwd).toBe(held.descriptor.cwd);
      expect(descriptor.conversation).not.toBe(held.descriptor.conversation);
      let dormant: Error | undefined;
      try {
        yield* requestAttachment(path, { method: "status" });
      } catch (error) {
        dormant = error instanceof Error ? error : new Error(String(error));
      }
      expect(dormant).toBeDefined();
      expect(held.host.fake.prompts).toHaveLength(2);
      const location = pairedLocation(held.host.root, held.descriptor.execution);
      const entriesBefore = yield* readTextFile(location.entries);
      expect(entriesBefore).toContain("Established child entry.");
      const before = yield* readSidekickRecords(location.sidekick);
      expect(
        before.filter((one) => one.kind === "recovery-reference" && one.phase === "acknowledged"),
      ).toHaveLength(0);
      if (branch === "lose UI and cancel") {
        terminal.terminal.end();
        expect(yield* ui).toBeUndefined();
        const restored = recordingTerminal();
        const restoredUi = yield* spawn(function* () {
          yield* restored.install();
          yield* observeAppliedFrames(restored.terminal, frames);
          yield* attachChildUi(held.reference.sessionId);
        });
        yield* visible(restored.terminal, fresh, frames);
        expect(held.host.fake.prompts).toHaveLength(2);
        expect(
          (yield* readSidekickRecords(location.sidekick)).filter(
            (one) => one.kind === "recovery-reference" && one.phase === "offered",
          ),
        ).toHaveLength(1);
        yield* click(restored.terminal, "Cancel");
        yield* visible(restored.terminal, "switch was cancelled", frames);
        let withdrawn: Error | undefined;
        try {
          yield* attachmentDescriptor(path);
        } catch (error) {
          withdrawn = error instanceof Error ? error : new Error(String(error));
        }
        expect(withdrawn).toBeDefined();
        expect((yield* attachmentDescriptor(held.path)).conversation).toBe(
          held.descriptor.conversation,
        );
        restored.terminal.end();
        yield* restoredUi;
        expect(held.host.fake.prompts).toHaveLength(2);
      } else {
        held.host.fake.script({ reply: "<Output>The fresh conversation answered.</Output>" });
        const releasing = held.input.holdUiRelease();
        yield* ensure(() => releasing.release());
        yield* held.input.ready(terminal.terminal);
        yield* press(terminal.terminal, "Continue", frames);
        yield* releasing.reached;
        expect(held.host.fake.prompts).toHaveLength(2);
        let premature: Error | undefined;
        try {
          yield* attachmentDescriptor(path);
        } catch (error) {
          premature = error instanceof Error ? error : new Error(String(error));
        }
        expect(premature).toBeDefined();
        releasing.release();
        const disconnected = yield* ui;
        expect(disconnected).toBeDefined();
        yield* held.host.fake.startedTurns(3);
        const freshTerminal = recordingTerminal();
        const freshUi = yield* spawn(function* () {
          yield* freshTerminal.install();
          yield* attachChildUi(fresh);
        });
        yield* visible(freshTerminal.terminal, "The fresh conversation answered.");
        expect(held.host.fake.prompts).toHaveLength(3);
        expect(yield* readTextFile(location.entries)).toBe(entriesBefore);
        const after = yield* readSidekickRecords(location.sidekick);
        expect(
          after.filter((one) => one.kind === "recovery-reference" && one.phase === "acknowledged"),
        ).toHaveLength(1);
        freshTerminal.terminal.end();
        yield* freshUi;
        const selected = yield* held.root.session.submit(
          `<Agent name="xmd"><XMD.Session sessionId="${fresh}" /></Agent>`,
        );
        if (!selected.ok) {
          throw selected.error;
        }
        const selection = yield* selected.value.join();
        if (!selection.ok) {
          throw selection.error;
        }
        expect(held.host.fake.prompts).toHaveLength(3);
        const old = yield* held.root.session.submit(
          `<Agent name="xmd"><XMD.Session sessionId="${held.reference.sessionId}" /></Agent>`,
        );
        if (!old.ok) {
          throw old.error;
        }
        expect((yield* old.value.join()).ok).toBe(false);
      }
      const shutdown = yield* held.root.session.submit(
        '<Agent name="xmd"><XMD.Session.Shutdown sessionId={child.sessionId} /></Agent>',
      );
      if (!shutdown.ok) {
        throw shutdown.error;
      }
      expect((yield* shutdown.value.join()).ok).toBe(true);
      let ended: Error | undefined;
      try {
        yield* attachmentDescriptor(path);
      } catch (error) {
        ended = error instanceof Error ? error : new Error(String(error));
      }
      expect(ended).toBeDefined();
    });
  }
});

function* observeAppliedFrames(terminal: Terminal, appliedFrames: AppliedFrames): Operation<void> {
  const transport = yield* SidekickTransport.expect();
  const applied = createSignal<void, void>();
  const changes = yield* applied;
  let acknowledged = 0;
  appliedFrames.set(terminal, function* () {
    while (acknowledged < terminal.drawn) {
      yield* changes.next();
    }
  });
  yield* SidekickTransport.set({
    ...transport,
    *connect(path) {
      const connected = yield* transport.connect(path);
      const wire = connected.wire;
      return {
        ...connected,
        wire: {
          ...wire,
          *send(value) {
            const frame = appliedAcknowledgement(value);
            const drawn = terminal.drawn;
            yield* wire.send(value);
            if (frame) {
              acknowledged = drawn;
              applied.send();
            }
          },
        },
      };
    },
  });
}

function appliedAcknowledgement(value: unknown): boolean {
  const parsed = applied.safeParse(value);
  return parsed.success && parsed.data.applied;
}

/** Something a screen can show: text, or a named reading of its cells. */
type Shown = string | { readonly name: string; readonly on: (terminal: Terminal) => boolean };

function shownOn(terminal: Terminal, shown: Shown): boolean {
  return typeof shown === "string"
    ? terminal.screen?.rows().join("\n").includes(shown) === true
    : shown.on(terminal);
}

function nameOf(shown: Shown): string {
  return typeof shown === "string" ? JSON.stringify(shown) : shown.name;
}

const COMPOSER: Shown = {
  name: "the Sidekick composer",
  on: (terminal) => composerOnScreen(terminal.screen) !== undefined,
};

/** Focus on a control whose label starts with this text. */
function focusOn(label: string): Shown {
  return { name: `focus on ${label}`, on: (terminal) => focusedOn(terminal.screen, label) };
}

const FOCUSED_COMPOSER: Shown = {
  name: "the focused Sidekick composer",
  on: (terminal) => composerOnScreen(terminal.screen)?.focused === true,
};

function visible(terminal: Terminal, text: Shown, appliedFrames?: AppliedFrames): Operation<void> {
  return race([
    (function* () {
      while (true) {
        const applied = appliedFrames?.get(terminal);
        if (applied !== undefined) {
          yield* applied();
        }
        if (shownOn(terminal, text)) {
          return;
        }
        yield* terminal.after(terminal.drawn);
      }
    })(),
    (function* (): Operation<never> {
      yield* sleep(10000);
      throw new Error(
        `The attached screen did not show ${nameOf(text)}: ${terminal.screen?.rows().join("\n")}`,
      );
    })(),
  ]);
}

function gone(terminal: Terminal, text: Shown): Operation<void> {
  return race([
    (function* () {
      while (shownOn(terminal, text)) {
        yield* terminal.after(terminal.drawn);
      }
    })(),
    (function* (): Operation<never> {
      yield* sleep(10000);
      throw new Error(
        `The attached screen still showed ${nameOf(text)}: ${terminal.screen?.rows().join("\n")}`,
      );
    })(),
  ]);
}

function* locate(
  terminal: Terminal,
  label: string,
  appliedFrames?: AppliedFrames,
  below = -1,
): Operation<{ row: number; column: number }> {
  const applied = appliedFrames?.get(terminal);
  if (applied !== undefined) {
    yield* applied();
  }
  const rows = terminal.screen?.rows() ?? [];
  const matches = rows.flatMap((text, row) => {
    const column = text.indexOf(label);
    return column < 0 || row <= below ? [] : [{ row, column }];
  });
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Expected one ${label}: ${rows.join("\n")}`);
  }
  return matches[0];
}

/**
 * A label in the Round's Output, below its heading: the Round's Source above
 * it shows the same text as it was written.
 */
function* locateInOutput(
  terminal: Terminal,
  label: string,
): Operation<{ row: number; column: number }> {
  const rows = terminal.screen?.rows() ?? [];
  const heading = rows.findIndex((text) => /│ {2}Output ─/.test(text));
  if (heading < 0) {
    throw new Error(`No Round Output heading: ${rows.join("\n")}`);
  }
  return yield* locate(terminal, label, undefined, heading);
}

function pointerPress(at: { row: number; column: number }): string {
  return `\x1b[<0;${at.column + 1};${at.row + 1}M`;
}

function pointerMove(at: { row: number; column: number }): string {
  return `\x1b[<32;${at.column + 1};${at.row + 1}M`;
}

function pointerRelease(at: { row: number; column: number }): string {
  return `\x1b[<0;${at.column + 1};${at.row + 1}m`;
}

function pointerClick(at: { row: number; column: number }): string {
  return pointerPress(at) + pointerRelease(at);
}

function pointerDrag(
  from: { row: number; column: number },
  to: { row: number; column: number },
): string {
  return pointerPress(from) + pointerMove(to) + pointerRelease(to);
}

function pressAt(terminal: Terminal, at: { row: number; column: number }): void {
  terminal.feed(pointerPress(at));
}

function* press(terminal: Terminal, label: string, appliedFrames: AppliedFrames): Operation<void> {
  pressAt(terminal, yield* locate(terminal, label, appliedFrames));
}

function locateInBindings(terminal: Terminal, label: string): { row: number; column: number } {
  const rows = terminal.screen?.rows() ?? [];
  const header = rows.findIndex((text) => text.includes("Bindings"));
  const divider = header < 0 ? -1 : rows[header].lastIndexOf("│", rows[header].indexOf("Bindings"));
  const matches = rows.flatMap((text, row) => {
    const column = row > header && divider >= 0 ? text.indexOf(label, divider + 1) : -1;
    return column < 0 ? [] : [{ row, column }];
  });
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Expected one ${label} in the Bindings pane: ${rows.join("\n")}`);
  }
  return matches[0];
}

describe("headless renderer lifetime", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("releases every detached renderer scope while the exact child remains live", function* () {
    const live = new Set<Scope>();
    const parents = new WeakMap<Scope, Scope>();
    const changed = createSignal<void, void>();
    yield* api.Scope.around({
      create([parent], next) {
        const result = next(parent);
        live.add(result[0]);
        parents.set(result[0], parent);
        changed.send();
        return result;
      },
      *destroy([scope], next) {
        try {
          yield* next(scope);
        } finally {
          // Parent teardown also joins children whose destructor bypasses Scope.destroy.
          for (const held of live) {
            let ancestor: Scope | undefined = held;
            while (ancestor !== undefined && ancestor !== scope) {
              ancestor = parents.get(ancestor);
            }
            if (ancestor === scope) {
              live.delete(held);
            }
          }
          changed.send();
        }
      },
    });
    const held = yield* useHeadlessFixture();
    for (let cycle = 0; cycle < 4; cycle++) {
      const baseline = new Set(live);
      const terminal = recordingTerminal();
      const ui = yield* spawn(function* () {
        yield* terminal.install();
        yield* attachChildUi(held.reference.sessionId);
      });
      yield* visible(terminal.terminal, "XMD REPL");
      if (cycle > 0) {
        const first = yield* scoped(function* () {
          const screen = yield* useTerminalScreen(terminal.terminal.size);
          // Opening ReplScreen writes terminal modes before the first frame.
          screen.feed(terminal.terminal.presented[1] ?? new Uint8Array());
          return screen.rows().join("\n");
        });
        expect(first).toContain("retained renderer draft");
      }
      if (cycle === 0) {
        yield* held.input.ready(terminal.terminal);
        yield* held.input.input(
          terminal.terminal,
          pointerPress(yield* locate(terminal.terminal, "+ New Round")),
        );
        yield* visible(terminal.terminal, "New round draft");
        yield* held.input.input(terminal.terminal, "retained renderer draft");
      }
      yield* visible(terminal.terminal, "retained renderer draft");
      const attached = [...live].filter((scope) => !baseline.has(scope));
      expect(attached.length).toBeGreaterThan(0);
      terminal.terminal.end();
      yield* ui;
      // The first frame mounts the root-owned tree; later generations reuse it.
      if (cycle > 0) {
        yield* race([
          (function* () {
            const changes = yield* changed;
            while (attached.some((scope) => live.has(scope))) {
              yield* changes.next();
            }
          })(),
          (function* () {
            yield* sleep(5000);
            throw new Error(
              `Detached UI retained ${attached.filter((scope) => live.has(scope)).length} scopes`,
            );
          })(),
        ]);
      }
      expect(terminal.terminal.readers).toBe(0);
      expect(terminal.terminal.listeners).toBe(0);
      expect(yield* attachmentDescriptor(held.path)).toEqual(held.descriptor);
    }
    yield* held.task.halt();
  });
});

describe("headless live UI", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("focuses the selected contributed tab by shortcut and keeps its child source across reattachment", function* () {
    const opened: string[] = [];
    const released: string[] = [];
    const tab = defineReplTab<null, null, never, never, never>({
      id: "probe",
      decodeAction: () => undefined,
      *open({ workspace }) {
        opened.push(workspace);
        yield* ensure(() => {
          released.push(workspace);
        });
        return {
          initial: null,
          current: () => null,
          changes: createSignal<void, never>(),
          *perform(intent) {
            yield* sleep(0);
            return Ok(intent);
          },
        };
      },
      label: () => "PROBE",
      view: () => [
        { kind: "row", key: "marker", runs: [{ token: "source", text: "tab on child" }] },
      ],
      update: (state) => ({ state }),
    });
    const plugin = Plugin({
      name: "probe",
      // deno-lint-ignore require-yield
      *install(): Operation<ReplPluginInstallation> {
        return { repl: { tabs: [tab] } };
      },
    });
    const held = yield* useHeadlessFixture(undefined, undefined, undefined, undefined, {}, [
      plugin,
    ]);
    expect(opened).toEqual([held.root.workspace, held.children[0].workspace]);
    expect(opened[0]).not.toBe(opened[1]);
    for (const first of [true, false]) {
      const recording = recordingTerminal();
      const ui = yield* spawn(function* () {
        yield* recording.install();
        yield* attachChildUi(held.reference.sessionId);
      });
      const terminal = recording.terminal;
      if (first) {
        yield* visible(terminal, "PROBE");
        yield* held.input.input(terminal, pointerClick(yield* locate(terminal, "PROBE")));
        yield* visible(terminal, "tab on child");
        yield* held.input.input(terminal, "\x074");
        yield* visible(terminal, focusOn("Sessions"));
        yield* held.input.input(terminal, "\x07");
        yield* visible(terminal, "move focus");
        yield* held.input.input(terminal, "6");
        yield* gone(terminal, "move focus");
        yield* visible(terminal, focusOn("PROBE"));
      }
      yield* visible(terminal, "tab on child");
      expect(opened).toHaveLength(2);
      expect(released).toEqual([]);
      terminal.end();
      yield* ui;
    }
    yield* held.task.halt();
    expect(released.toSorted()).toEqual(opened.toSorted());
  });

  it("edits the registered Todo tab through an attached child terminal", function* () {
    const held = yield* useHeadlessFixture(undefined, undefined, undefined, undefined, {}, [
      todoPlugin,
    ]);
    const recording = recordingTerminal();
    const ui = yield* spawn(function* () {
      yield* recording.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    const terminal = recording.terminal;
    yield* visible(terminal, "Todo");
    yield* held.input.input(terminal, pointerClick(yield* locate(terminal, "Todo")));
    yield* held.input.input(terminal, "\x1b[B");
    yield* held.input.input(terminal, "\r");
    yield* visible(terminal, "Task:");
    yield* held.input.input(terminal, "discarded");
    yield* held.input.input(terminal, "\x1b");
    yield* gone(terminal, "discarded");
    expect(held.host.fake.prompts).toHaveLength(0);
    yield* held.input.input(terminal, "\x1b[B");
    yield* held.input.input(terminal, "\r");
    yield* visible(terminal, "Task:");
    yield* held.input.input(terminal, "attached checklist");
    held.host.fake.script({ reply: "<Output>attached change reviewed</Output>" });
    yield* held.input.input(terminal, "\r");
    yield* visible(terminal, "☐ attached checklist");
    expect(yield* readTextFile(`${held.children[0].workspace}/todo.md`)).toBe(
      "- [ ] attached checklist\n",
    );
    yield* awaited(
      "the attached save's idle wake reaches the provider",
      () => held.host.fake.prompts.length === 1,
    );
    terminal.end();
    yield* ui;
    yield* held.task.halt();
  });

  it("C3: Control-C typed while the attached first frame is still being written detaches", function* () {
    const held = yield* useHeadlessFixture();
    const prompts = held.host.fake.prompts.length;
    const recording = recordingTerminal();
    const terminal = recording.terminal;
    const reached = withResolvers<void>();
    const release = withResolvers<void>();
    yield* ensure(() => {
      release.resolve();
    });
    let gated = false;
    let detached = false;
    const ui = yield* spawn(function* () {
      yield* recording.install();
      yield* ReplTerminal.around({
        *write([bytes], next) {
          if (!gated && new TextDecoder().decode(bytes).includes("XMD REPL")) {
            gated = true;
            reached.resolve();
            yield* release.operation;
          }
          yield* next(bytes);
        },
      });
      yield* attachChildUi(held.reference.sessionId);
      detached = true;
    });
    yield* reached.operation;
    // Reaching the held write says nothing about the input subscription, which
    // the UI takes on its own schedule; wait for it while the write stays held.
    yield* awaited("the attached UI reading its terminal", () => terminal.readers > 0);
    // Nothing is on the screen yet, so no message box is in front of anybody.
    expect(terminal.screen?.rows().join("").trim() ?? "").toBe("");
    expect(terminal.readers).toBe(1);
    terminal.feed("\t\t\tfirst\x03");
    yield* sleep(100);
    release.resolve();
    yield* race([
      ui,
      (function* (): Operation<never> {
        yield* sleep(10000);
        throw new Error(`The attached UI did not detach: ${terminal.screen?.rows().join("\n")}`);
      })(),
    ]);
    expect(detached).toBe(true);
    expect(held.host.fake.prompts).toHaveLength(prompts);
    expect(terminal.resets).toBe(1);
    expect(terminal.readers).toBe(0);
    expect(terminal.listeners).toBe(0);
    // The child kept running, and the next attachment can use it.
    const second = recordingTerminal();
    const reattached = yield* spawn(function* () {
      yield* second.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(second.terminal, "XMD REPL");
    yield* held.input.ready(second.terminal);
    yield* held.input.input(
      second.terminal,
      pointerPress(yield* locate(second.terminal, "+ New Round")),
    );
    yield* visible(second.terminal, "New round draft");
    yield* held.input.input(second.terminal, "usable");
    yield* visible(second.terminal, "usable");
    second.terminal.end();
    yield* reattached;
    yield* held.task.halt();
  });

  it("C3: Control-C clears the attached message box, and detaches only from an empty one", function* () {
    const held = yield* useHeadlessFixture();
    const frames: AppliedFrames = new WeakMap();
    const prompts = held.host.fake.prompts.length;
    const first = recordingTerminal();
    const terminal = first.terminal;
    const click = function* (label: string) {
      yield* held.input.ready(terminal);
      const at = yield* locate(terminal, label, frames);
      yield* held.input.input(terminal, `\x1b[<0;${at.column + 1};${at.row + 1}M`);
    };
    const ui = yield* spawn(function* () {
      yield* first.install();
      yield* observeAppliedFrames(terminal, frames);
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(terminal, "XMD REPL", frames);
    yield* click("Bindings");
    yield* gone(terminal, COMPOSER);
    yield* click("Sidekick");
    yield* visible(terminal, COMPOSER, frames);
    yield* held.input.input(terminal, "child message");
    yield* visible(terminal, "child message", frames);
    yield* held.input.input(terminal, "\x03");
    yield* gone(terminal, "child message");
    // Still attached, and the box still takes the keystrokes.
    yield* held.input.input(terminal, "still attached");
    yield* visible(terminal, "still attached", frames);
    expect(terminal.readers).toBe(1);
    yield* held.input.input(terminal, "\x03");
    yield* gone(terminal, "still attached");
    terminal.feed("\x03");
    yield* ui;
    expect(terminal.readers).toBe(0);
    expect(terminal.listeners).toBe(0);
    expect(held.host.fake.prompts).toHaveLength(prompts);
    // Detaching left the child running, and it accepts the next attachment.
    const second = recordingTerminal();
    const reattached = yield* spawn(function* () {
      yield* second.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(second.terminal, "XMD REPL");
    second.terminal.end();
    yield* reattached;
    yield* held.task.halt();
  });

  it("waits for frame send completion after the terminal acknowledges it", function* () {
    const held = yield* useHeadlessFixture();
    const terminal = recordingTerminal();
    const screen = terminal.terminal;
    const gate = held.input.holdNextFrameSend();
    yield* ensure(() => gate.release());
    const ui = yield* spawn(function* () {
      yield* terminal.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    const sequence = yield* race([
      gate.acknowledged,
      (function* (): Operation<never> {
        yield* sleep(10000);
        throw new Error("The host did not receive the held frame's acknowledgement.");
      })(),
    ]);
    expect(sequence).toBe(1);

    yield* held.input.ready(screen, (ready) => {
      if (ready) {
        throw new Error(`Frame ${sequence} became ready before its send completed.`);
      }
      gate.release();
    });
    const at = yield* locate(screen, "Bindings");
    yield* held.input.input(screen, pointerPress(at));
    yield* gone(screen, COMPOSER);
    screen.end();
    yield* ui;
    yield* held.task.halt();
  });

  it("H4/H5/J3: attached UI and capable ACP share the actual conditional question and permission owners", function* () {
    const conditional = {
      type: "object",
      additionalProperties: false,
      properties: {
        decision: { type: "string", enum: ["approve", "reject"] },
        reason: { type: "string" },
      },
      required: ["decision"],
      if: {
        properties: { decision: { type: "string", const: "approve" } },
        required: ["decision"],
      },
      then: { required: ["reason"], properties: { reason: { type: "string", minLength: 8 } } },
    };
    const questionAddress = withResolvers<{ requestId: string; presentationId: string }>();
    const permissionAddress = withResolvers<{ requestId: string; presentationId: string }>();
    const held = yield* useHeadlessFixture(
      (input) => {
        const original = input.onElicitation;
        if (original === undefined) {
          throw new Error("The capable embedded callback is absent.");
        }
        return {
          ...input,
          onElicitation(request, context) {
            questionAddress.resolve(
              z
                .object({ requestId: z.string(), presentationId: z.string() })
                .passthrough()
                .parse(request._meta?.["executablemd.xmd-question/v1"]),
            );
            return original(request, context);
          },
        };
      },
      undefined,
      undefined,
      {
        permission(request) {
          permissionAddress.resolve(
            z
              .object({ requestId: z.string(), presentationId: z.string() })
              .strict()
              .parse(request.raw._meta?.["executablemd.xmd-permission/v1"]),
          );
        },
      },
      {},
      [hostQuestion("Shared conditional question.", conditional)],
    );
    const bindingEntry =
      '<Let as="sharedToken" value="same-live-child-binding" /><Output>{sharedToken}</Output>';
    held.host.fake.script({
      reply: `<Let as="code" select="code">\n\x60\x60\x60xmd\n${bindingEntry}\n\x60\x60\x60\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`,
    });
    held.host.fake.script({
      reply: `<HostQuestion as="answer" />`,
    });
    held.host.fake.script({ reply: "<Output>Shared question completed.</Output>" });
    const questions = yield* held.root.session.elicitation.changes;
    const asking = yield* held.root.session.submit(
      promptChild("Ask the shared conditional question."),
    );
    if (!asking.ok) {
      throw asking.error;
    }
    let pending = held.root.session.elicitation.pending;
    while (pending === undefined) {
      pending = (yield* questions.next()).value;
    }
    const address = yield* questionAddress.operation;
    const old = z
      .object({ presentationId: z.string() })
      .passthrough()
      .parse(
        yield* requestAttachment(held.path, {
          method: "child-offer",
          requestId: address.requestId,
        }),
      );
    const terminal = recordingTerminal();
    const click = function* (label: string) {
      yield* held.input.ready(terminal.terminal);
      const at = yield* locate(terminal.terminal, label);
      yield* held.input.input(terminal.terminal, pointerPress(at));
    };
    let holdSubmit: { row: number; column: number } | undefined;
    const interceptedSubmit = withResolvers<z.infer<typeof physical>>();
    const releaseSubmit = withResolvers<void>();
    const deliveredSubmit = withResolvers<void>();
    const ui = yield* spawn(function* () {
      yield* terminal.install();
      const transport = yield* SidekickTransport.expect();
      yield* SidekickTransport.set({
        ...transport,
        *connect(path) {
          const connected = yield* transport.connect(path);
          const wire = connected.wire;
          return {
            ...connected,
            wire: {
              ...wire,
              *send(value) {
                const packet = physical.safeParse(value);
                if (
                  holdSubmit !== undefined &&
                  packet.success &&
                  packet.data.kind === "pointer" &&
                  packet.data.at.row === holdSubmit.row &&
                  packet.data.at.column === holdSubmit.column
                ) {
                  holdSubmit = undefined;
                  interceptedSubmit.resolve(packet.data);
                  console.log(JSON.stringify({ observation: "late-ui-press-held", packet: value }));
                  yield* releaseSubmit.operation;
                  yield* wire.send(value);
                  deliveredSubmit.resolve();
                } else {
                  yield* wire.send(value);
                }
              },
            },
          };
        },
      });
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(terminal.terminal, "Answer Sidekick");
    const retainedOutput = yield* requestAttachment(held.path, {
      method: "entry",
      entry: 1,
      view: "output",
    });
    const retainedSource = yield* requestAttachment(held.path, {
      method: "entry",
      entry: 1,
      view: "source",
    });
    expect(JSON.stringify(retainedOutput)).toContain("same-live-child-binding");
    const sourcePage = z
      .object({
        text: z.string(),
        execution: z.string(),
        conversation: z.string(),
        entry: z.number(),
        status: z.string(),
      })
      .passthrough()
      .parse(retainedSource);
    expect(sourcePage.text).toBe(bindingEntry);
    expect(sourcePage).toMatchObject({
      execution: held.descriptor.execution,
      conversation: held.descriptor.conversation,
      entry: 1,
      status: "completed",
    });
    yield* click("1 ✓");
    yield* visible(terminal.terminal, {
      name: "Round 1 in the Round pane",
      on: (shown) => shown.screen?.rows()[2]?.includes("Round 1") === true,
    });
    yield* click("Bindings");
    // The entry's own result is its Output; the pane opens on its Input.
    yield* visible(terminal.terminal, "Round 1 input");
    yield* held.input.ready(terminal.terminal);
    const outputTab = locateInBindings(terminal.terminal, "Output");
    yield* held.input.input(terminal.terminal, pointerPress(outputTab));
    yield* visible(terminal.terminal, "sharedToken =");
    yield* visible(terminal.terminal, "same-live-child-binding");
    yield* click("Sidekick");
    yield* visible(terminal.terminal, "Answer Sidekick");

    expect((yield* attachmentDescriptor(held.path)).conversation).toBe(
      held.descriptor.conversation,
    );
    yield* click("Answer Sidekick");
    yield* visible(terminal.terminal, FORM_SUBMIT);
    yield* visible(terminal.terminal, "Shared conditional question.");
    yield* click("○ approve");
    yield* visible(terminal.terminal, "◉ approve");
    yield* click(" Submit");
    yield* visible(terminal.terminal, "must have required property 'reason'");
    yield* visible(terminal.terminal, "Shared conditional question.");
    expect(held.root.session.elicitation.pending).toBe(pending);
    yield* held.input.ready(terminal.terminal);
    const retainedSubmit = yield* locate(terminal.terminal, " Submit");
    holdSubmit = retainedSubmit;
    pressAt(terminal.terminal, retainedSubmit);
    const lateUiPacket = yield* interceptedSubmit.operation;
    expect(lateUiPacket).toEqual({ kind: "pointer", at: retainedSubmit });
    expect(held.root.session.elicitation.pending).toBe(pending);
    expect(pending.submit({ decision: "approve", reason: "reviewed" }).kind).toBe("answered");
    const answered = yield* asking.value.join();
    if (!answered.ok) {
      throw answered.error;
    }
    expect(held.root.session.elicitation.pending).toBeUndefined();
    yield* visible(terminal.terminal, "Shared question completed.");
    const joinedOutput = z.string().parse(answered.value);
    const promptsBeforeLateUi = held.host.fake.prompts.length;
    const questionsBeforeLateUi = held.root.session.elicitation.asked;
    yield* held.input.ready(terminal.terminal);
    const afterLate = terminal.terminal.drawn;
    releaseSubmit.resolve();
    yield* deliveredSubmit.operation;
    yield* terminal.terminal.after(afterLate);
    expect(held.root.session.elicitation.pending).toBeUndefined();
    expect(held.root.session.elicitation.asked).toBe(questionsBeforeLateUi);
    expect(held.host.fake.prompts).toHaveLength(promptsBeforeLateUi);
    expect(yield* asking.value.join()).toEqual(answered);
    expect(joinedOutput).toContain("Shared question completed.");
    expect(held.host.fake.prompts.at(-1)).toContain('"reason": "reviewed"');
    yield* held.input.ready(terminal.terminal);
    const afterStaleTarget = terminal.terminal.drawn;
    pressAt(terminal.terminal, retainedSubmit);
    yield* terminal.terminal.after(afterStaleTarget);
    yield* visible(terminal.terminal, "Shared question completed.");
    expect(terminal.terminal.screen?.rows().join("\n")).not.toContain(FORM_SUBMIT);
    expect(held.root.session.elicitation.pending).toBeUndefined();
    const stale = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "question",
        requestId: address.requestId,
        presentationId: old.presentationId,
        value: { action: "accept", content: { decision: "reject" } },
      }),
    );
    expect(stale).toMatchObject({ event: "response", outcome: "stale" });
    const source =
      '<Agent name="scribe"><Session name="tool"><Prompt>Use the native tool.</Prompt></Session></Agent>';
    held.host.fake.script({
      reply: `<Let as="code" select="code">\n\x60\x60\x60xmd\n${source}\n\x60\x60\x60\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`,
    });
    held.host.fake.script({ requestsTool: "Write", reply: "Synthetic native work completed." });
    // Sidekick is asked first and names no choice, which leaves the request to the person.
    held.host.fake.script({ reply: "The person decides this one." });
    held.host.fake.script({ reply: "<Output>Permission round completed.</Output>" });
    const working = yield* held.root.session.submit(promptChild("Run the permission entry."));
    if (!working.ok) {
      throw working.error;
    }
    const permission = yield* permissionAddress.operation;
    const stalePermission = z
      .object({ presentationId: z.string() })
      .passthrough()
      .parse(
        yield* requestAttachment(held.path, {
          method: "child-offer",
          requestId: permission.requestId,
        }),
      );
    expect(stalePermission.presentationId).not.toBe(permission.presentationId);
    // The live request opened its own drawer on the attached screen.
    yield* visible(terminal.terminal, "Sidekick could not decide");
    const actionRow = " Allow   Reject   Let Sidekick decide ";
    yield* visible(terminal.terminal, actionRow);
    const buttons = yield* locate(terminal.terminal, actionRow);
    let column = buttons.column;
    for (const label of ["Allow", "Reject", "Let Sidekick decide"]) {
      for (let offset = 0; offset < label.length + 2; offset += 1) {
        expect(terminal.terminal.screen?.styleAt(column + offset, buttons.row).background).toBe(
          REPL_PALETTE.buttonSurface,
        );
      }
      column += label.length + 3;
    }
    // Arrival focuses the request's reading, where Enter decides nothing; the
    // person chooses on purpose. The drawer carries no key instructions.
    expect(shownOn(terminal.terminal, "Tab regions")).toBe(false);
    yield* click("Allow");
    const completed = yield* working.value.join();
    if (!completed.ok) {
      throw completed.error;
    }
    const late = XmdResponse.parse(
      yield* requestAttachment(held.path, {
        method: "child-response",
        kind: "permission",
        requestId: permission.requestId,
        presentationId: stalePermission.presentationId,
        value: { outcome: { outcome: "selected", optionId: "allow" } },
      }),
    );
    expect(late).toMatchObject({ event: "response", outcome: "stale" });
    expect(held.host.fake.decisions).toEqual(["allow_once"]);
    console.log(
      JSON.stringify({
        journey: "J3",
        sessionId: held.reference.sessionId,
        execution: held.descriptor.execution,
        conversation: held.descriptor.conversation,
        selectedEntry: 1,
        sharedBinding: "same-live-child-binding",
        historyComparedThroughAcp: true,
        question: {
          requestId: address.requestId,
          invalidUiStayedPending: true,
          correctedEmbedded: true,
          lateUiPacket,
          lateUiDeliveredAfterJoin: true,
          lateUiChangedAnswerOrSuccessor: false,
          stale: stale.event === "response" ? stale.outcome : stale.event,
        },
        permission: {
          requestId: permission.requestId,
          uiChoice: "allow_once",
          stale: late.event === "response" ? late.outcome : late.event,
        },
      }),
    );
    terminal.terminal.end();
    yield* ui;
    yield* held.task.halt();
  });
  it("H2/J2: an active parent keeps every draft frame, input owner and terminal mode through child startup, work, failure and Shutdown", function* () {
    const held = yield* useHeadlessFixture();
    const parent = recordingTerminal();
    const attached = yield* spawn(function* () {
      yield* parent.install();
      yield* held.view.connect(yield* useReplScreen());
    });
    yield* visible(parent.terminal, "XMD REPL");
    parent.terminal.feed("\x072\r");
    yield* visible(parent.terminal, "New round draft");
    parent.terminal.feed("parent draft remains");
    yield* visible(parent.terminal, "parent draft remains");
    const baseline = parent.terminal.drawn;
    const readers = parent.terminal.readers;
    const listeners = parent.terminal.listeners;
    const start = yield* held.root.session.submit(
      START_CHILD.replace('as="child"', 'as="another"'),
    );
    if (!start.ok) {
      throw start.error;
    }
    const started = yield* start.value.join();
    if (!started.ok) {
      throw started.error;
    }
    held.host.fake.script({ reply: "<Output>Child completed work.</Output>" });
    const work = yield* held.root.session.submit(
      promptChild("Perform child work.").replaceAll("child.sessionId", "another.sessionId"),
    );
    if (!work.ok) {
      throw work.error;
    }
    const worked = yield* work.value.join();
    if (!worked.ok) {
      throw worked.error;
    }
    held.host.fake.script({ reply: "partial child failure", stopReason: "max_tokens" });
    const failure = yield* held.root.session.submit(
      promptChild("Exercise child failure.").replaceAll("child.sessionId", "another.sessionId"),
    );
    if (!failure.ok) {
      throw failure.error;
    }
    expect((yield* failure.value.join()).ok).toBe(false);
    const shutdown = yield* held.root.session.submit(
      "<XMD.Session.Shutdown sessionId={another.sessionId} />",
    );
    if (!shutdown.ok) {
      throw shutdown.error;
    }
    const stopped = yield* shutdown.value.join();
    if (!stopped.ok) {
      throw stopped.error;
    }
    expect(parent.terminal.raw).toEqual([true]);
    expect(parent.terminal.readers).toBe(readers);
    expect(parent.terminal.listeners).toBe(listeners);
    const observed = yield* useTerminalScreen(parent.terminal.size);
    for (const [index, bytes] of parent.terminal.presented.entries()) {
      observed.feed(bytes);
      if (index >= baseline) {
        expect(observed.rows().join("\n")).toContain("parent draft remains");
        expect(focusedOn(observed, "New round draft")).toBe(true);
      }
    }
    parent.terminal.feed(" editable");
    yield* visible(parent.terminal, "parent draft remains editable");
    console.log(
      JSON.stringify({
        journey: "J2",
        terminal: "real ReplScreen over owned recording terminal and xterm emulator",
        observedFrames: parent.terminal.presented.length - baseline,
        raw: parent.terminal.raw,
        readers,
        listeners,
        draftAndFocusPreserved: true,
      }),
    );
    parent.terminal.end();
    yield* attached;
    expect(parent.terminal.readers).toBe(0);
    expect(parent.terminal.listeners).toBe(0);
    yield* held.task.halt();
  });
  it("H4: refuses takeover, retains the draft and advances once across EOF and reattachment", function* () {
    const held = yield* useHeadlessFixture();
    const first = recordingTerminal();
    const ui = yield* spawn(function* () {
      yield* first.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(first.terminal, "XMD REPL");
    yield* held.input.ready(first.terminal);
    yield* held.input.input(
      first.terminal,
      pointerPress(yield* locate(first.terminal, "+ New Round")),
    );
    yield* visible(first.terminal, "New round draft");
    yield* held.input.input(first.terminal, "draft retained");
    yield* visible(first.terminal, "draft retained");
    const second = recordingTerminal();
    const refused = yield* scoped(function* () {
      yield* second.install();
      try {
        yield* attachChildUi(held.reference.sessionId);
      } catch (error) {
        return String(error);
      }
      throw new Error("A second UI took over the live child.");
    });
    expect(refused).toContain("already has an interactive UI");
    expect(second.terminal.raw).toEqual([]);
    expect(first.terminal.raw).toEqual([true]);
    first.terminal.end();
    yield* ui;
    expect(first.terminal.readers).toBe(0);
    expect(first.terminal.listeners).toBe(0);
    expect(first.terminal.raw).toEqual([true, false]);
    held.host.fake.script({ reply: "<Output>effect happened once</Output>" });
    held.host.fake.script({ reply: "<Output>Detached work finished.</Output>" });
    const mapping = z
      .object({ attachment: z.string() })
      .strict()
      .parse(yield* requestAttachment(held.path, { method: "attach", cwd: held.descriptor.cwd }));
    yield* requestAttachment(held.path, {
      method: "prompt",
      attachment: mapping.attachment,
      text: "Complete detached work.",
    });
    const third = recordingTerminal();
    const reattached = yield* spawn(function* () {
      yield* third.install();
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* visible(third.terminal, "draft retained");
    expect(held.host.fake.prompts).toHaveLength(1);
    const beforeWheel = third.terminal.drawn;
    third.terminal.feed("\x1b[<65;110;15M");
    yield* third.terminal.after(beforeWheel);
    yield* visible(third.terminal, "draft retained");
    const rows = third.terminal.screen?.rows() ?? [];
    const row = rows.findIndex((one) => one.includes("XMD REPL"));
    const column = rows[row]?.indexOf("XMD REPL") ?? -1;
    expect(row).toBeGreaterThanOrEqual(0);
    expect(column).toBeGreaterThanOrEqual(0);
    third.terminal.feed(`\x1b[<0;${column + 2};${row + 1}M`);
    yield* visible(third.terminal, "Detach REPL");
    yield* held.input.ready(third.terminal);
    third.terminal.feed(pointerPress(yield* locate(third.terminal, "Detach REPL")));
    yield* reattached;
    expect(third.terminal.readers).toBe(0);
    expect(third.terminal.listeners).toBe(0);
    yield* held.task.halt();
  });
});

describe("numbered attached frames", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("H4: applies numbered frames only at matching dimensions and releases an outstanding frame on loss", function* () {
    const held = yield* useHeadlessFixture();
    yield* scoped(function* () {
      const terminal = recordingTerminal();
      const ui = yield* spawn(function* () {
        yield* terminal.install();
        yield* attachChildUi(held.reference.sessionId);
      });
      yield* visible(terminal.terminal, "XMD REPL");
      yield* held.input.ready(terminal.terminal);
      yield* held.input.input(
        terminal.terminal,
        pointerPress(yield* locate(terminal.terminal, "+ New Round")),
      );
      yield* visible(terminal.terminal, focusOn("New round draft"));
      terminal.terminal.end();
      yield* ui;
    });
    yield* scoped(function* () {
      const { wire, descriptor } = yield* (yield* SidekickTransport.expect()).connect(held.path);
      yield* wire.send({ id: 0, request: { method: "hello", descriptor } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      yield* wire.send({ id: 1, request: { method: "ui", size: { columns: 160, rows: 36 } } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      let frame = presentation.parse(yield* wire.receive());
      const projected = yield* useTerminalScreen(frame.size);
      projected.feed(Uint8Array.from(frame.bytes));
      const row = projected.rows().findIndex((one) => one.includes("XMD REPL"));
      const column = projected.rows()[row]?.indexOf("XMD REPL") ?? -1;
      expect(row).toBeGreaterThanOrEqual(0);
      expect(column).toBeGreaterThanOrEqual(0);
      yield* wire.send({ kind: "pointer", at: { column, row } });
      yield* wire.send({ kind: "wheel", at: { column: 90, row: 12 }, direction: "down" });
      yield* wire.send({
        kind: "input",
        event: { kind: "text", text: "same-size input survived" },
      });
      yield* wire.send({
        kind: "applied",
        sequence: frame.sequence,
        size: frame.size,
        applied: true,
      });
      do {
        frame = presentation.parse(yield* wire.receive());
        projected.feed(Uint8Array.from(frame.bytes));
        yield* wire.send({
          kind: "applied",
          sequence: frame.sequence,
          size: frame.size,
          applied: true,
        });
      } while (!projected.rows().join("\n").includes("same-size input survived"));
      expect(projected.rows().join("\n")).toContain("XMD REPL");
      expect(projected.rows().join("\n")).not.toContain("Detach REPL");
      expect((yield* attachmentDescriptor(held.path)).execution).toBe(held.descriptor.execution);
      yield* wire.send({ kind: "eof" });
      let end = Reply.safeParse(yield* wire.receive());
      while (!end.success) {
        end = Reply.safeParse(yield* wire.receive());
      }
      expect(end.data).toMatchObject({ kind: "value", value: { detached: true } });
    });
    yield* scoped(function* () {
      const { wire, descriptor } = yield* (yield* SidekickTransport.expect()).connect(held.path);
      yield* wire.send({ id: 0, request: { method: "hello", descriptor } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      yield* wire.send({ id: 1, request: { method: "ui", size: { columns: 160, rows: 36 } } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      const old = presentation.parse(yield* wire.receive());
      expect(old.sequence).toBe(1);
      const unapplied = yield* useTerminalScreen(old.size);
      unapplied.feed(Uint8Array.from(old.bytes));
      const row = unapplied.rows().findIndex((one) => one.includes("XMD REPL"));
      const column = unapplied.rows()[row]?.indexOf("XMD REPL") ?? -1;
      expect(row).toBeGreaterThanOrEqual(0);
      expect(column).toBeGreaterThanOrEqual(0);
      yield* wire.send({ kind: "pointer", at: { column, row } });
      yield* wire.send({ kind: "wheel", at: { column: 90, row: 12 }, direction: "down" });
      yield* wire.send({ kind: "resize", size: { columns: 100, rows: 26 } });
      yield* wire.send({
        kind: "applied",
        sequence: old.sequence,
        size: { columns: 100, rows: 26 },
        applied: false,
      });
      const resized = presentation.parse(yield* wire.receive());
      expect(resized.sequence).toBe(2);
      expect(resized.size).toEqual({ columns: 100, rows: 26 });
      const second = yield* useTerminalScreen(resized.size);
      second.feed(Uint8Array.from(resized.bytes));
      expect(second.rows().join("\n")).toContain("XMD REPL");
      expect(second.rows().join("\n")).not.toContain("Detach REPL");
      const released = Reply.parse(yield* wire.receive());
      expect(released).toMatchObject({ kind: "value", value: { detached: true } });
      expect((yield* attachmentDescriptor(held.path)).execution).toBe(held.descriptor.execution);
    });
    const recovered = recordingTerminal();
    const applying = withResolvers<void>();
    const release = withResolvers<void>();
    const refused = withResolvers<void>();
    const acknowledged = withResolvers<void>();
    const acknowledgements: z.infer<typeof applied>[] = [];
    const transport = yield* SidekickTransport.expect();
    const next = yield* spawn(function* () {
      yield* recovered.install();
      yield* SidekickTransport.set({
        ...transport,
        *connect(path) {
          const connected = yield* transport.connect(path);
          const wire = connected.wire;
          return {
            ...connected,
            wire: {
              ...wire,
              *send(value) {
                const parsed = applied.safeParse(value);
                if (parsed.success) {
                  acknowledgements.push(parsed.data);
                  if (parsed.data.applied) {
                    acknowledged.resolve();
                  } else {
                    refused.resolve();
                  }
                }
                yield* wire.send(value);
              },
            },
          };
        },
      });
      let writes = 0;
      yield* ReplTerminal.around({
        *write([bytes], next) {
          if (writes === 1) {
            applying.resolve();
            yield* release.operation;
          }
          writes += 1;
          yield* next(bytes);
        },
      });
      yield* attachChildUi(held.reference.sessionId);
    });
    yield* applying.operation;
    expect(acknowledgements).toEqual([]);
    recovered.terminal.resized({ columns: 100, rows: 26 });
    release.resolve();
    yield* refused.operation;
    expect(acknowledgements[0]).toMatchObject({
      sequence: 1,
      size: { columns: 100, rows: 26 },
      applied: false,
    });
    yield* acknowledged.operation;
    expect(acknowledgements.at(-1)).toMatchObject({
      size: { columns: 100, rows: 26 },
      applied: true,
    });
    yield* visible(recovered.terminal, "XMD REPL");
    recovered.terminal.end();
    yield* next;
    yield* held.task.halt();
  });
});

describe("protected input through capable ACP pipes", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("preserves the marker in the embedded callback and returns only a safe child result", function* () {
    let marked = false;
    const held = yield* useHeadlessFixture((input) => {
      const original = input.onElicitation;
      if (original === undefined) {
        throw new Error("No embedded elicitation callback.");
      }
      return {
        ...input,
        onElicitation(request, context) {
          marked = JSON.stringify(request._meta?.["executablemd.xmd-question/v1"]).includes(
            '"writeOnly":true',
          );
          return original(request, context);
        },
      };
    });
    held.host.fake.script({
      reply:
        '<Elicit as="answer"><Form.Secret name="code" label="code" required />Enter protected input.</Elicit>',
    });
    held.host.fake.script({ reply: "<Output>Protected question completed.</Output>" });
    const changes = yield* held.root.session.elicitation.changes;
    const asking = yield* held.root.session.submit(promptChild("Ask for protected input."));
    if (!asking.ok) {
      throw asking.error;
    }
    let question = held.root.session.elicitation.pending;
    while (question === undefined) {
      question = (yield* changes.next()).value;
    }
    expect(marked).toBe(true);
    expect(question.form.fields[0].secret).toBe(true);
    const value = String(Math.floor(100000 + Math.random() * 900000));
    const submitted = question.submit({ code: value });
    expect(JSON.stringify(submitted).includes(value)).toBe(false);
    const joined = yield* asking.value.join();
    expect(joined.ok).toBe(true);
    expect(JSON.stringify(joined).includes(value)).toBe(false);
  });
});

describe("fields through capable ACP pipes", () => {
  beforeEach(journalBeforeEach(OWNER));
  const FIELDS = [
    '<Elicit as="answer">',
    "Which release ships?",
    "",
    '<Form.Input name="version" label="Version" help="As tagged." required />',
    '<Form.Input name="rollout" label="Rollout" type="number" required />',
    '<Form.Input name="note" label="Note" />',
    '<Form.Select1 name="gate" label="Gate" required>',
    '<Form.Item label="East gate" value="e" />',
    '<Form.Item label="West gate" value="w" />',
    "</Form.Select1>",
    '<Form.Input name="announce" label="Announce it" type="boolean" />',
    '<Form.Input name="notify" label="Notify them" type="boolean" />',
    '<Form.Secret name="code" label="Door code" required />',
    "</Elicit>",
  ].join("\n");
  const RELEASE = {
    version: "2.4.0",
    rollout: 25,
    gate: "w",
    announce: true,
    notify: false,
    code: "[redacted]",
  };

  for (const asker of ["Sidekick", "entry"]) {
    it(`answers with typed values the fields a child's ${asker} asks with`, function* () {
      const offers: unknown[] = [];
      const held = yield* useHeadlessFixture((input) => {
        const original = input.onElicitation;
        if (original === undefined) {
          throw new Error("No embedded elicitation callback.");
        }
        return {
          ...input,
          onElicitation(request, context) {
            offers.push(request);
            return original(request, context);
          },
        };
      });
      held.host.fake.script({
        reply:
          asker === "Sidekick"
            ? FIELDS
            : `<Let as="code" select="code">\n\`\`\`xmd\n${FIELDS}\n\n<Json value={answer} />\n\`\`\`\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`,
      });
      held.host.fake.script({ reply: "<Output>Release noted.</Output>" });
      const changes = yield* held.root.session.elicitation.changes;
      const asking = yield* held.root.session.submit(promptChild("Ask about the release."));
      if (!asking.ok) {
        throw asking.error;
      }
      const joining = yield* spawn(() => asking.value.join());
      const question = yield* race([
        (function* () {
          let pending = held.root.session.elicitation.pending;
          while (pending === undefined) {
            pending = (yield* changes.next()).value;
          }
          return pending;
        })(),
        (function* (): Operation<never> {
          const ended = yield* joining;
          throw new Error(
            `The child was not asked: ${JSON.stringify([ended.ok ? ended.value : ended.error.message, held.host.fake.prompts.slice(1)])}`,
          );
        })(),
      ]);

      // The parent shows the fields the child's author wrote.
      expect(question.form.authored).toBe(true);
      expect(
        question.form.fields.map(({ title, required, secret, labels, choices, checkbox }) => ({
          title,
          required,
          ...(secret === undefined ? {} : { secret }),
          ...(labels === undefined ? {} : { labels, choices }),
          ...(checkbox === undefined ? {} : { checkbox }),
        })),
      ).toEqual([
        { title: "Version", required: true },
        { title: "Rollout", required: true },
        { title: "Note", required: false },
        { title: "Gate", required: true, labels: ["East gate", "West gate"], choices: ["e", "w"] },
        { title: "Announce it", required: false, checkbox: true },
        { title: "Notify them", required: false, checkbox: true },
        { title: "Door code", required: true, secret: true },
      ]);
      // A client that reads only the standard form is told the same.
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({
        requestedSchema: {
          properties: {
            version: { type: "string", title: "Version", description: "As tagged." },
            rollout: { type: "number", title: "Rollout" },
            gate: {
              type: "string",
              oneOf: [
                { const: "e", title: "East gate" },
                { const: "w", title: "West gate" },
              ],
            },
            announce: { type: "boolean", title: "Announce it" },
          },
          required: ["version", "rollout", "gate", "code"],
        },
      });

      const value = String(Math.floor(100000 + Math.random() * 900000));
      const entered = { version: "2.4.0", gate: "w", announce: "true", code: value };
      expect(question.submit({ ...entered, rollout: "most" })).toMatchObject({
        kind: "invalid",
        fields: [{ name: "rollout" }],
      });
      expect(question.submit({ ...entered, rollout: "25" })).toEqual({
        kind: "answered",
        answer: RELEASE,
      });
      const joined = yield* joining;
      if (!joined.ok) {
        throw joined.error;
      }
      expect(JSON.stringify(joined)).toContain("Release noted.");
      expect(JSON.stringify([joined, offers, held.host.fake.prompts]).includes(value)).toBe(false);
      const heard = held.host.fake.prompts.at(-1) ?? "";
      expect(heard).toContain(asker === "Sidekick" ? '"rollout": 25' : "completed");
      yield* held.task.halt();
    });
  }
});

describe("marked ACP absence", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const [asked, question] of [
    [
      "a schema",
      '<Elicit as="answer"><Form.Secret name="code" label="code" required />Enter protected input.</Elicit>',
    ],
    [
      "fields",
      '<Elicit as="answer">\nEnter protected input.\n\n<Form.Secret name="code" label="Code" required />\n</Elicit>',
    ],
  ]) {
    it(`withdraws a protected question asked with ${asked} through the current no-form branch without opening a parent form`, function* () {
      let callbacks = 0;
      const held = yield* useHeadlessFixture(
        (input) => {
          const original = input.onElicitation;
          return {
            ...input,
            onElicitation(request, context) {
              callbacks++;
              if (original === undefined) {
                throw new Error("No callback.");
              }
              return original(request, context);
            },
          };
        },
        undefined,
        undefined,
        { formCapable: false },
      );
      held.host.fake.script({ reply: question });
      held.host.fake.script({ reply: "<Output>Live input refusal acknowledged.</Output>" });
      const started = yield* held.root.session.submit(promptChild("Ask for protected input."));
      if (!started.ok) {
        throw started.error;
      }
      const joined = yield* started.value.join();
      expect(joined.ok).toBe(true);
      expect(callbacks).toBe(0);
      expect(held.root.session.elicitation.asked).toBe(0);
      expect(held.root.session.elicitation.pending).toBeUndefined();
      expect(
        held.host.fake.prompts.some((prompt) => prompt.includes("live form-capable responder")),
      ).toBe(true);
    });
  }
});

function bounded<T>(what: string, operation: Operation<T>): Operation<T> {
  return race([
    operation,
    (function* (): Operation<never> {
      yield* sleep(10000);
      throw new Error(`Timed out waiting for ${what}.`);
    })(),
  ]);
}

type HeadlessFixture = ReturnType<typeof useHeadlessFixture> extends Operation<infer T> ? T : never;

function* submitChildOutput(held: HeadlessFixture, output: string): Operation<void> {
  held.host.fake.script({
    reply: `<Let as="code" select="code">\n\`\`\`xmd\n<Output>${output}</Output>\n\`\`\`\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit />`,
  });
  held.host.fake.script({ reply: "<Output>Readable output ready.</Output>" });
  const submitted = yield* held.root.session.submit(promptChild(`Produce ${output}.`));
  if (!submitted.ok) {
    throw submitted.error;
  }
  const joined = yield* submitted.value.join();
  if (!joined.ok) {
    throw joined.error;
  }
}

function* interceptWireSend(onSend: (value: unknown) => void): Operation<void> {
  const transport = yield* SidekickTransport.expect();
  yield* SidekickTransport.set({
    ...transport,
    *connect(path) {
      const connected = yield* transport.connect(path);
      const wire = connected.wire;
      return {
        ...connected,
        wire: {
          ...wire,
          *send(value) {
            yield* wire.send(value);
            onSend(value);
          },
        },
      };
    },
  });
}

function* recordClipboard(): Operation<string[]> {
  const writes: string[] = [];
  yield* ReplClipboard.around(
    {
      // deno-lint-ignore require-yield
      *write([text]) {
        writes.push(text);
        const confirmed: ReplClipboardWrite = { kind: "confirmed" };
        return Ok(confirmed);
      },
    },
    { at: "min" },
  );
  return writes;
}

describe("attached child mouse press, drag motion and release", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("delivers SGR press, drag motion and release in order, copies a valid readable drag once, and survives one-feed clicks and bursts", function* () {
    const clipboardWrites = yield* recordClipboard();
    const held = yield* useHeadlessFixture();
    yield* submitChildOutput(held, "ATTACH_DRAG_TEXT");

    const recording = recordingTerminal();
    const terminal = recording.terminal;
    const delivered: unknown[] = [];
    const ui = yield* spawn(function* () {
      yield* recording.install();
      yield* interceptWireSend((value) => {
        const candidate = z
          .object({
            kind: z.enum(["pointer", "pointer-move", "pointer-up"]),
            at: z.object({ column: z.number(), row: z.number() }).strict(),
          })
          .strict()
          .safeParse(value);
        if (candidate.success) {
          delivered.push(candidate.data);
        }
      });
      yield* attachChildUi(held.reference.sessionId);
    });

    yield* visible(terminal, "ATTACH_DRAG_TEXT");
    yield* held.input.ready(terminal);

    // Ordinary press + release in one terminal feed on a real control (BINDINGS tab).
    const bindings = yield* locate(terminal, "Bindings");
    terminal.feed(pointerClick(bindings));
    yield* gone(terminal, COMPOSER);
    yield* held.input.ready(terminal);

    // Ordinary press + release in one terminal feed on a real linked Transcript row.
    const linkedRow = yield* locate(terminal, "[X] Round 1 result");
    terminal.feed(pointerClick(linkedRow));
    yield* visible(terminal, "Sidekick’s work  Round 1");
    yield* visible(terminal, "Entry entry-1 completed.");
    yield* held.input.ready(terminal);
    terminal.feed(pointerClick(yield* locate(terminal, "Round 1 ›")));
    yield* visible(terminal, "ATTACH_DRAG_TEXT");
    yield* held.input.ready(terminal);

    // Valid paced readable-pane drag delivers exact ordered events and copies once.
    const readable = yield* locateInOutput(terminal, "ATTACH_DRAG_TEXT");
    const readStart = { row: readable.row, column: readable.column };
    const readMid = { row: readable.row, column: readable.column + 6 };
    const readEnd = { row: readable.row, column: readable.column + "ATTACH_DRAG_TEXT".length - 1 };
    const beforeDragCount = delivered.length;
    yield* held.input.input(terminal, pointerPress(readStart));
    yield* held.input.input(terminal, pointerMove(readMid));
    yield* held.input.input(terminal, pointerMove(readEnd));
    yield* held.input.input(terminal, pointerRelease(readEnd));
    yield* visible(terminal, "Copied 16 characters");
    expect(clipboardWrites).toEqual(["ATTACH_DRAG_TEXT"]);
    expect(delivered.slice(beforeDragCount, beforeDragCount + 4)).toEqual([
      { kind: "pointer", at: readStart },
      { kind: "pointer-move", at: readMid },
      { kind: "pointer-move", at: readEnd },
      { kind: "pointer-up", at: readEnd },
    ]);

    // Burst press + move + release in one terminal feed with no intervening readiness waits.
    const connection = yield* held.input.ready(terminal);
    const burstIndex = connection.inputs.length;
    terminal.feed(pointerDrag(readStart, readEnd));
    yield* awaited("burst pointer-up processed by host", () => {
      const release = connection.inputs
        .slice(burstIndex)
        .find(
          (one) =>
            one.event.kind === "pointer-up" &&
            one.event.at.column === readEnd.column &&
            one.event.at.row === readEnd.row,
        );
      return release !== undefined && connection.completed.has(release.index);
    });
    yield* held.input.ready(terminal);
    expect(terminal.screen?.styleAt(readStart.column, readStart.row).background).not.toBe(
      REPL_PALETTE.selectionSurface,
    );

    // Continued interaction: open New Round via one-feed click, drag-select in draft, replace, detach.
    const newRound = yield* locate(terminal, "+ New Round");
    terminal.feed(pointerClick(newRound));
    yield* visible(terminal, "New round draft");
    yield* held.input.input(terminal, "alpha beta gamma");
    yield* visible(terminal, "alpha beta gamma");
    yield* held.input.ready(terminal);

    const beta = yield* locate(terminal, "beta");
    const dragStart = { row: beta.row, column: beta.column };
    const dragEnd = { row: beta.row, column: beta.column + 3 };
    yield* held.input.input(terminal, pointerPress(dragStart));
    yield* held.input.input(terminal, pointerMove(dragEnd));
    yield* held.input.input(terminal, pointerRelease(dragEnd));
    yield* held.input.input(terminal, "BETA");
    yield* visible(terminal, "alpha BETA gamma");

    yield* held.input.ready(terminal);
    terminal.feed(pointerClick(yield* locate(terminal, "XMD REPL")));
    yield* visible(terminal, "Detach REPL");
    yield* held.input.ready(terminal);
    terminal.feed(pointerClick(yield* locate(terminal, "Detach REPL")));
    yield* ui;

    expect(terminal.readers).toBe(0);
    expect(terminal.listeners).toBe(0);
    expect(terminal.raw).toEqual([true, false]);
    yield* held.task.halt();
  });

  it("validates pointer-move and pointer-up strictly and ignores unapplied or resized coordinate events", function* () {
    expect(physical.safeParse({ kind: "pointer-move", at: { column: 0, row: 0 } }).success).toBe(
      true,
    );
    expect(physical.safeParse({ kind: "pointer-up", at: { column: 12, row: 4 } }).success).toBe(
      true,
    );
    for (const invalid of [
      { kind: "pointer-move", at: { column: -1, row: 0 } },
      { kind: "pointer-up", at: { column: 0, row: -1 } },
      { kind: "pointer-move", at: { column: 1.5, row: 2 } },
      { kind: "pointer-up", at: { column: 1, row: 2.5 } },
      { kind: "pointer-move" },
      { kind: "pointer-up" },
      { kind: "pointer-move", at: { column: 1, row: 2 }, extra: true },
      { kind: "pointer-up", at: { column: 1, row: 2, extra: true } },
    ]) {
      expect(physical.safeParse(invalid).success).toBe(false);
    }

    const held = yield* useHeadlessFixture();
    yield* scoped(function* () {
      const terminal = recordingTerminal();
      const ui = yield* spawn(function* () {
        yield* terminal.install();
        yield* attachChildUi(held.reference.sessionId);
      });
      yield* visible(terminal.terminal, "XMD REPL");
      yield* held.input.ready(terminal.terminal);
      terminal.terminal.feed(pointerClick(yield* locate(terminal.terminal, "+ New Round")));
      yield* visible(terminal.terminal, focusOn("New round draft"));
      terminal.terminal.end();
      yield* ui;
    });

    yield* scoped(function* () {
      const { wire, descriptor } = yield* (yield* SidekickTransport.expect()).connect(held.path);
      yield* wire.send({ id: 0, request: { method: "hello", descriptor } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      yield* wire.send({ id: 1, request: { method: "ui", size: { columns: 160, rows: 36 } } });
      expect(Reply.parse(yield* wire.receive()).kind).toBe("value");
      let frame = presentation.parse(yield* wire.receive());
      const projected = yield* useTerminalScreen(frame.size);
      projected.feed(Uint8Array.from(frame.bytes));
      const row = projected.rows().findIndex((one) => one.includes("XMD REPL"));
      const column = projected.rows()[row]?.indexOf("XMD REPL") ?? -1;
      expect(row).toBeGreaterThanOrEqual(0);
      expect(column).toBeGreaterThanOrEqual(0);
      yield* wire.send({ kind: "pointer", at: { column, row } });
      yield* wire.send({ kind: "pointer-move", at: { column: column + 2, row } });
      yield* wire.send({ kind: "pointer-up", at: { column: column + 2, row } });
      yield* wire.send({ kind: "input", event: { kind: "text", text: "after unapplied drag" } });
      yield* wire.send({
        kind: "applied",
        sequence: frame.sequence,
        size: frame.size,
        applied: true,
      });
      do {
        frame = presentation.parse(yield* wire.receive());
        projected.feed(Uint8Array.from(frame.bytes));
        yield* wire.send({
          kind: "applied",
          sequence: frame.sequence,
          size: frame.size,
          applied: true,
        });
      } while (!projected.rows().join("\n").includes("after unapplied drag"));
      expect(projected.rows().join("\n")).not.toContain("Detach REPL");

      yield* wire.send({ kind: "resize", size: { columns: 100, rows: 26 } });
      yield* wire.send({ kind: "pointer", at: { column, row } });
      yield* wire.send({ kind: "pointer-move", at: { column: column + 2, row } });
      yield* wire.send({ kind: "pointer-up", at: { column: column + 2, row } });
      let resized = presentation.parse(yield* wire.receive());
      while (resized.size.columns !== 100 || resized.size.rows !== 26) {
        yield* wire.send({
          kind: "applied",
          sequence: resized.sequence,
          size: { columns: 100, rows: 26 },
          applied: false,
        });
        resized = presentation.parse(yield* wire.receive());
      }
      const smaller = yield* useTerminalScreen(resized.size);
      smaller.feed(Uint8Array.from(resized.bytes));
      yield* wire.send({
        kind: "applied",
        sequence: resized.sequence,
        size: resized.size,
        applied: true,
      });
      expect(smaller.rows().join("\n")).toContain("XMD REPL");
      expect(smaller.rows().join("\n")).not.toContain("Detach REPL");
      yield* wire.send({ kind: "eof" });
      let end = Reply.safeParse(yield* wire.receive());
      while (!end.success) {
        end = Reply.safeParse(yield* wire.receive());
      }
      expect(end.data).toMatchObject({ kind: "value", value: { detached: true } });
    });
    yield* held.task.halt();
  });

  it("cancels an active readable drag without copying when pointer-up arrives against an unapplied frame", function* () {
    const clipboardWrites = yield* recordClipboard();
    const held = yield* useHeadlessFixture();
    yield* submitChildOutput(held, "DRAG_CANCEL_WITNESS");

    const recording = recordingTerminal();
    const terminal = recording.terminal;
    let holdNextWrite = false;
    let sawHighlight = false;
    let expectedRelease: { readonly row: number; readonly column: number } | undefined;
    const writeHeld = withResolvers<void>();
    const highlightDrawn = withResolvers<void>();
    const releaseWrite = withResolvers<void>();
    yield* ensure(() => {
      releaseWrite.resolve();
    });
    const releaseSent = withResolvers<void>();
    const ui = yield* spawn(function* () {
      yield* recording.install();
      yield* interceptWireSend((value) => {
        if (expectedRelease === undefined) {
          return;
        }
        const parsed = physical.safeParse(value);
        if (
          parsed.success &&
          parsed.data.kind === "pointer-up" &&
          parsed.data.at.column === expectedRelease.column &&
          parsed.data.at.row === expectedRelease.row
        ) {
          expectedRelease = undefined;
          releaseSent.resolve();
        }
      });
      yield* ReplTerminal.around({
        *write([bytes], next) {
          let heldThisWrite = false;
          if (holdNextWrite) {
            holdNextWrite = false;
            heldThisWrite = true;
            writeHeld.resolve();
            yield* releaseWrite.operation;
          }
          yield* next(bytes);
          if (heldThisWrite) {
            sawHighlight =
              terminal.screen?.styleAt(dragStart.column, dragStart.row).background ===
              REPL_PALETTE.selectionSurface;
            highlightDrawn.resolve();
          }
        },
      });
      yield* attachChildUi(held.reference.sessionId);
    });

    yield* visible(terminal, "DRAG_CANCEL_WITNESS");
    yield* held.input.ready(terminal);
    terminal.feed(pointerClick(yield* locate(terminal, "Bindings")));
    yield* gone(terminal, COMPOSER);
    yield* held.input.ready(terminal);
    const witness = yield* locateInOutput(terminal, "DRAG_CANCEL_WITNESS");
    const dragStart = { row: witness.row, column: witness.column };
    const dragEnd = { row: witness.row, column: witness.column + "DRAG_CANCEL_WITNESS".length - 1 };

    yield* held.input.input(terminal, pointerPress(dragStart));
    yield* held.input.ready(terminal);
    holdNextWrite = true;
    terminal.feed(pointerMove(dragEnd));
    yield* bounded("held highlight frame write", writeHeld.operation);

    // Arm only after writeHeld so earlier pointer-up events cannot satisfy this barrier.
    expectedRelease = dragEnd;
    terminal.feed(pointerRelease(dragEnd));
    yield* bounded("stale pointer-up transmitted over wire", releaseSent.operation);
    const ackGate = held.input.holdNextAcknowledgement();
    yield* ensure(() => ackGate.release());
    releaseWrite.resolve();
    yield* bounded("highlight frame drawn", highlightDrawn.operation);
    expect(sawHighlight).toBe(true);
    yield* bounded("highlight frame acknowledgement reached server", ackGate.reached);
    ackGate.release();

    yield* visible(terminal, {
      name: "cleared selection highlight on DRAG_CANCEL_WITNESS",
      on: (shown) =>
        shown.screen?.styleAt(dragStart.column, dragStart.row).background !==
        REPL_PALETTE.selectionSurface,
    });
    yield* held.input.ready(terminal);
    expect(clipboardWrites).toEqual([]);

    terminal.feed(pointerClick(yield* locate(terminal, "+ New Round")));
    yield* visible(terminal, "New round draft");

    terminal.end();
    yield* ui;
    yield* held.task.halt();
  });
});
