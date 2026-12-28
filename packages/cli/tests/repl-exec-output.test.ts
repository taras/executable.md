import { SIDEKICK_TABS } from "./support/screen-journeys.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { exists, writeTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import { join } from "node:path";
import { ensure, scoped, sleep, spawn, suspend, withResolvers } from "effection";
import type { Operation } from "effection";
import { API } from "@executablemd/runtime";
import { useTempFileCompiler, Elicitation } from "@executablemd/core";
import { InMemoryStream } from "@executablemd/durable-streams";
import { ReplTerminal } from "../src/repl/terminal.ts";
import type { ReplCommandChunk } from "../src/repl/command-output.ts";
import { commandStreams } from "../src/repl/command-output.ts";
import { outputParts } from "../src/repl/round-output.ts";
import { createSourceInspectionStore } from "../src/repl/source-reading.ts";
import { styleOf } from "../src/repl/presentation-style.ts";
import { openReplSession } from "../src/repl/session.ts";
import { decodeLocation } from "../src/repl/route.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { useMountedHost } from "./support/mounted-repl.ts";

import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { awaitedFact, mountedReading } from "./support/mounted-repl.ts";
import {
  chooseInlineRound,
  intoComposer,
  intoDraft,
  newestNumber,
  pasteDraft,
  pressLive,
  RAIL,
  railMark,
  ROUND_RUNNING,
  sidekickIdle,
  sidekickStopShown,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-exec-output.test.ts";
const WIDE = { columns: 160, rows: 36 };
const NARROW = { columns: 72, rows: 20 };

describe("E3 retained command output", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("retains captured control bytes in output, bindings, and command records", function* () {
    const received = "PROBE\x1b[2JTAIL\rEND";
    yield* API.Process.around({
      *exec() {
        yield* Stdio.operations.stdout(new TextEncoder().encode(received));
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: { columns: 160, rows: 44 } });
    const program = '```sh exec as="result"\ncontrolled-bound\n```\n{result.stdout}';
    page.repl.fake.script({
      reply:
        '<Let as="code" select="code">\n````xmd\n' +
        program +
        "\n````\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n<REPL.Submit />",
    });
    page.repl.fake.script({ reply: "<Output>Probe completed.</Output>" });
    yield* intoComposer(page);
    yield* page.type("Run the probe");
    yield* page.key("Enter");
    yield* page.until(
      "the completed associated entry",
      (one) => railMark(one, 1) === RAIL.ok && sidekickIdle(one) && one.shows("Probe completed."),
    );
    const saved = yield* mountedReading(page.repl);
    const entry = saved.model.entries[0];
    expect(entry.terminal?.output).toContain(received);
    expect(entry.bindings.find((one) => one.name === "result")?.value).toEqual({
      stdout: received,
      stderr: "",
      exitCode: 0,
    });
    expect(entry.records.flatMap((one) => (one.exec === undefined ? [] : [one.exec]))).toEqual([
      { stdout: received, stderr: "", exitCode: 0 },
    ]);
  });
});

/** Each chunk's channel and text, apart from the command it is credited to. */
function written(chunks: readonly ReplCommandChunk[]) {
  return chunks.map(({ channel, text }) => ({ channel, text }));
}

function* submit(page: ReplPage, source: string, order = 1): Operation<void> {
  yield* pasteDraft(page, source);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* page.until(`entry ${order} admitted`, (one) => railMark(one, order) !== undefined);
}

describe("reopening a REPL with silent work", () => {
  beforeEach(journalBeforeEach(OWNER));
  const held = "```sh exec\nwait-for-release\n```";
  const recorded = "```sh exec\nalready-recorded\n```";
  function parallel(first: string, second: string): string {
    return ["<All>", "<Spawn>", first, "</Spawn>", "<Spawn>", second, "</Spawn>", "</All>"].join(
      "\n",
    );
  }
  const cases = [
    { name: "foreground command", source: held, recordedCalls: 0, stop: false },
    {
      name: "bound command",
      source: recorded + '\n\n```sh exec as="result"\nwait-for-release\n```',
      recordedCalls: 1,
      stop: true,
    },
    {
      name: "first parallel branch",
      source: parallel(held, recorded),
      recordedCalls: 1,
      stop: true,
      sibling: true,
    },
    {
      name: "last parallel branch",
      source: parallel(recorded, held),
      recordedCalls: 1,
      stop: true,
      sibling: true,
    },
    {
      name: "fetch",
      source: '<Fetch url="https://example.test/wait" as="result" />',
      recordedCalls: 0,
      stop: true,
    },
  ];
  for (const scenario of cases) {
    it(`opens the selected entry while a silent ${scenario.name} resumes`, function* () {
      let reopening = false;
      let selectedFrameWritten = false;
      let selectedBeforeReplay: boolean | undefined;
      const host = yield* useMountedHost({
        *entryInstallation() {
          if (reopening) {
            selectedBeforeReplay = selectedFrameWritten;
          }
          return { *install() {} };
        },
      });
      const size = { columns: 160, rows: 44 };
      const release = withResolvers<void>();
      let recordedCalls = 0;
      let runningCalls = 0;
      function* waitForRelease(): Operation<void> {
        runningCalls += 1;
        yield* release.operation;
      }
      yield* API.Process.around({
        *exec([options]) {
          if (options.command.at(-1)?.trim() === "already-recorded") {
            recordedCalls += 1;
          } else {
            yield* waitForRelease();
          }
          return { exitCode: 0, stdout: undefined, stderr: undefined };
        },
      });
      yield* API.Fetch.around({
        *fetch() {
          yield* waitForRelease();
          throw new Error("the held fetch should have been stopped");
        },
      });
      const before = yield* scoped(function* () {
        const page = yield* useReplPage({ host, size });
        yield* submit(page, "Saved entry");
        yield* page.until("the completed first entry", (one) => railMark(one, 1) === RAIL.ok);
        yield* submit(page, scenario.source, 2);
        yield* awaitedFact("the first operation started", function* () {
          return runningCalls === 1;
        });
        const { execution } = yield* mountedReading(page.repl);
        const entry = yield* host.repository.open(execution);
        if (scenario.sibling) {
          yield* awaitedFact("the completed sibling was recorded", function* () {
            return (yield* entry.stream.readAll()).some(
              (event) =>
                event.type === "close" &&
                event.coroutineId !== "root" &&
                event.result.status === "ok",
            );
          });
        }
        return { execution, events: yield* entry.stream.readAll() };
      });
      reopening = true;
      yield* ReplTerminal.around({
        *write([bytes], next) {
          yield* next(bytes);
          if (new TextDecoder().decode(bytes).includes("Saved entry")) {
            selectedFrameWritten = true;
          }
        },
      });
      const page = yield* useReplPage({
        host,
        size,
        location: `xmd://repl/${before.execution}/entries/entry-1?view=sidekick&right=sidekick`,
      });
      yield* page.until(
        "the selected entry beside the running entry",
        (one) =>
          one.shows("Saved entry") &&
          railMark(one, 2) === RAIL.unfinished &&
          one.shows("● Round 2  "),
      );
      yield* awaitedFact("the operation resumed", function* () {
        return runningCalls === 2;
      });
      const entry = yield* host.repository.open(before.execution);
      expect(yield* entry.stream.readAll()).toEqual(before.events);
      if (scenario.stop) {
        yield* page.press("Stop", ROUND_RUNNING);
        yield* page.until("the stopped entry is joined", (one) => one.readyFor(3));
        expect((yield* mountedReading(page.repl)).model.entries[1].terminal?.status).toBe(
          "cancelled",
        );
      } else {
        release.resolve();
        yield* page.until("the resumed command completed", (one) => railMark(one, 2) === RAIL.ok);
      }
      expect(selectedBeforeReplay).toBe(true);
      expect(recordedCalls).toBe(scenario.recordedCalls);
      expect(runningCalls).toBe(2);
    });
  }
});

describe("REPL foreground command presentation E1", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("E1: contains both real child streams in the producing entry before exit", function* () {
    const directory = yield* useTempDirectory("repl-output-");
    const release = join(directory, "release");
    const ready = join(directory, "ready");
    const leaks: { channel: string; text: string }[] = [];
    yield* ensure(() => {
      if (leaks.length > 0) {
        console.error(`foreground bypass evidence: ${JSON.stringify(leaks)}`);
      }
    });
    yield* Stdio.around(
      {
        *stdout([bytes]) {
          leaks.push({ channel: "stdout", text: new TextDecoder().decode(bytes) });
        },
        *stderr([bytes]) {
          leaks.push({ channel: "stderr", text: new TextDecoder().decode(bytes) });
        },
      },
      { at: "min" },
    );
    const page = yield* useReplPage({ size: { columns: 160, rows: 44 } });
    yield* submit(
      page,
      [
        "```sh exec",
        "printf 'live-%s\\n' stdout",
        "printf 'live-%s\\n' stderr >&2",
        `touch '${ready}'`,
        `while [ ! -f '${release}' ]; do sleep 0.02; done`,
        "```",
      ].join("\n"),
    );
    yield* awaitedFact("the child holding after both writes", () => exists(ready));
    expect(yield* exists(release)).toBe(false);
    yield* page.until("the admitted editor closes", (one) => !one.shows("New round draft"));
    yield* pasteDraft(page, "unsent entry draft");
    yield* page.until("the unsent draft", (one) => one.shows("unsent entry draft"));
    yield* page.type("\x073");
    yield* page.type("\x075");
    const during = yield* page.until(
      "both command channels inside the owning reading",
      (one) =>
        one.shows("live-stdout") &&
        one.shows("live-stderr") &&
        one.shows("Command stdout") &&
        one.shows("Command stderr"),
    );
    expect(leaks).toEqual([]);
    expect(during.shows("unsent entry draft")).toBe(false);
    expect(during.shows("No messages yet")).toBe(true);
    yield* intoDraft(page);
    yield* page.type(" still focused");
    yield* page.until("the draft retaining focus", (one) =>
      one.shows("unsent entry draft still focused"),
    );
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* writeTextFile(release, "release");
    yield* page.until("entry 1 settling", (one) => railMark(one, 1) === RAIL.ok);
    expect(page.screen().shows("live-stdout")).toBe(true);
    expect(page.screen().shows("live-stderr")).toBe(true);
    const saved = yield* mountedReading(page.repl);
    expect(saved.model.entries[0].terminal?.output.trim()).toBe("");
    expect(
      saved.model.entries[0].records.flatMap((one) => (one.exec === undefined ? [] : [one.exec])),
    ).toEqual([{ stdout: "live-stdout\n", stderr: "live-stderr\n", exitCode: 0 }]);
  });
});

describe("REPL command routing, containment and history E2–E5", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("E2: retains bound, captured, and silent command results", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 52 } });
    yield* submit(
      page,
      [
        '```sh exec as="result"',
        "printf 'bound-%s\\n' stdout",
        "printf 'bound-%s\\n' stderr >&2",
        "exit 7",
        "```",
        "{result.stdout}",
        '<Let as="captured">',
        "```sh exec",
        "printf 'capture-%s\\n' stdout",
        "printf 'capture-%s\\n' stderr >&2",
        "```",
        "</Let>",
        "```sh silent exec",
        "printf 'hidden-%s\\n' stdout",
        "printf 'hidden-%s\\n' stderr >&2",
        "```",
      ].join("\n"),
    );
    yield* page.until("the routing comparison settling", (one) => railMark(one, 1) === RAIL.ok);
    const saved = yield* mountedReading(page.repl);
    const entry = saved.model.entries[0];
    expect(entry.terminal?.output.trim()).toBe("bound-stdout");
    expect(entry.bindings.find((one) => one.name === "result")?.value).toEqual({
      stdout: "bound-stdout\n",
      stderr: "bound-stderr\n",
      exitCode: 7,
    });
    expect(String(entry.bindings.find((one) => one.name === "captured")?.value)).toContain(
      "capture-stdout",
    );
    expect(entry.records.flatMap((one) => (one.exec === undefined ? [] : [one.exec]))).toEqual([
      { stdout: "bound-stdout\n", stderr: "bound-stderr\n", exitCode: 7 },
      { stdout: "capture-stdout\n", stderr: "capture-stderr\n", exitCode: 0 },
      { stdout: "hidden-stdout\n", stderr: "hidden-stderr\n", exitCode: 0 },
    ]);
  });

  it("E3: fits inert controls and independently decoded Unicode across resize", function* () {
    let emitted = false;
    const release = withResolvers<void>();
    const start = withResolvers<void>();
    const encoder = new TextEncoder();
    const controls = "\r\t\x1b[2J\x1b[H\x1b]0;owned\x07\x1b[?1049l\x9b";
    const tailMarker = "§";
    const long = "LONG".repeat(90) + tailMarker;
    let calls = 0;
    yield* API.Process.around({
      *exec() {
        calls += 1;
        if (calls === 2) {
          yield* Stdio.operations.stdout(encoder.encode("captured\x1b[2J\r\tEND"));
          return { exitCode: 0, stdout: undefined, stderr: undefined };
        }
        yield* start.operation;
        const wide = encoder.encode("unicode-🦊-end\n");
        yield* Stdio.operations.stdout(wide.subarray(0, 10));
        yield* Stdio.operations.stderr(encoder.encode("interleaved-stderr\n"));
        yield* Stdio.operations.stdout(wide.subarray(10));
        for (const text of [controls.slice(0, 3), controls.slice(3), "\n", long, "\n"]) {
          yield* Stdio.operations.stdout(encoder.encode(text));
        }
        emitted = true;
        yield* release.operation;
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: { columns: 160, rows: 44 } });
    yield* ensure(() => {
      start.resolve();
      release.resolve();
    });
    yield* submit(
      page,
      '```sh exec\ncontrolled-output\n```\n\n```sh exec as="captured"\ncontrolled-bound\n```\n{captured.stdout}',
    );
    yield* page.until("the admitted draft clearing", (one) => !one.shows("New round draft"));
    yield* pasteDraft(page, "draft stays");
    yield* page.until("the preserved draft", (one) => one.shows("draft stays"));
    yield* intoComposer(page);
    yield* page.type("message stays");
    yield* page.until("the preserved message", (one) => one.shows("message stays"));
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* intoComposer(page);
    const paneColumn = page.screen().locate("Sidekick", SIDEKICK_TABS).column;
    const neighbor = page.screen().rows.map((row) => row.slice(paneColumn));
    start.resolve();
    yield* page.until("the controlled process emitting its chunks", () => emitted);
    const shown = yield* page.until(
      "inert controls and split Unicode",
      (one) => one.shows("🦊-end") && one.shows("interleaved-stderr") && one.shows("\\x1b[2J"),
    );
    expect(shown.shows("�")).toBe(false);
    // The escaped controls are one unbroken run, which Output wraps by cell, so
    // they are read as the column's rows joined.
    const title = shown.rows.find((row) => row.includes("Round 1")) ?? "";
    const left = title.indexOf("Round 1");
    const right = title.indexOf("│", left);
    const column = shown.rows.map((row) => row.slice(left, right).trim()).join("");
    expect(column).toContain("\\x0d\\x09");
    expect(column).toContain("\\x07");
    expect(column).toContain("\\x9b");
    expect(shown.shows("draft stays")).toBe(false);
    expect(shown.rows.map((row) => row.slice(paneColumn))).toEqual(neighbor);
    yield* page.type(" focused");
    yield* page.until("the message retaining focus", (one) => one.shows("message stays focused"));
    yield* page.resize({ columns: 72, rows: 24 });
    yield* page.resize({ columns: 160, rows: 44 });
    yield* intoDraft(page);
    yield* page.until(
      "the restored drafts",
      (one) => one.shows("draft stays") && one.shows("message stays focused"),
    );
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* intoComposer(page);
    // Wheel movement reads the whole fitted line without moving the composer.
    const at = page.screen().locate("interleaved-stderr");
    let tail = false;
    for (let step = 0; step < 24 && !tail; step += 1) {
      const before = page.screen().index;
      yield* page.wheel("down", at);
      const scrolled = yield* page.until("the reading scrolling", (one) => one.index > before);
      tail = scrolled.shows(tailMarker);
    }
    expect(tail).toBe(true);
    release.resolve();
    yield* page.until("the controlled entry settling", (one) => railMark(one, 1) === RAIL.ok);
    const saved = yield* mountedReading(page.repl);
    const entry = saved.model.entries[0];
    const execs = entry.records.flatMap((one) => (one.exec === undefined ? [] : [one.exec]));
    expect(execs[0]).toEqual({
      stdout: `unicode-🦊-end\n${controls}\n${long}\n`,
      stderr: "interleaved-stderr\n",
      exitCode: 0,
    });
    expect(entry.terminal?.output).toContain("captured\x1b[2J\r\tEND");
    // The output reading starts above the command sections and escapes the copy.
    for (
      let step = 0;
      step < 24 && !page.screen().shows("captured\\x1b[2J\\x0d\\x09END");
      step += 1
    ) {
      const before = page.screen().index;
      yield* page.wheel("up", at);
      yield* page.until("returning to rendered output", (one) => one.index > before);
    }
    expect(page.screen().shows("captured\\x1b[2J\\x0d\\x09END")).toBe(true);
  });

  it("#1861: draws a failed test run's colours and keeps the log it recorded", function* () {
    const summary = (red: string, reset: string, gray: string) =>
      `${red}FAILED${reset} | 52 passed (244 steps) | 1 failed (1 step) ${gray}(3m12s)${reset}`;
    const actual = summary("\x1b[31m", "\x1b[0m", "\x1b[38;5;245m");
    const spelled = summary("\\x1b[31m", "\\x1b[0m", "\\x1b[38;5;245m");
    const bold = "\x1b[1m\x1b[31merror\x1b[0m: cart.test.ts:12:3 \x1b[2J";
    const example = 'const RED = "\\x1b[31m";';
    const print = (text: string) => `printf '%b\\n' '${text.replaceAll("\x1b", "\\0033")}'`;
    // Output holds about half the Round pane's rows below the Round's Source,
    // so the terminal is tall enough for the whole failed log to stay in view.
    const page = yield* useReplPage({ size: { columns: 160, rows: 80 } });
    yield* submit(
      page,
      [
        '```sh exec as="log"',
        print(actual),
        "```",
        "{log.stdout}",
        "",
        '```sh exec as="saved"',
        `printf '%s\\n' '${spelled}'`,
        "```",
        "{saved.stdout}",
        "",
        "```ts",
        example,
        "```",
        "",
        "```sh exec",
        print(actual),
        `${print(bold)} >&2`,
        "exit 1",
        "```",
      ].join("\n"),
    );
    yield* page.until("the failed run settling", (one) => railMark(one, 1) === RAIL.err);
    const shown = yield* page.until(
      "the failed run's output",
      (one) => one.shows("Command stderr") && one.shows("cart.test.ts:12:3"),
    );
    // Source shows the commands as written, so only Output's rows are read.
    const heading = shown.rows.findIndex((row) => /│ {2}Output ─/.test(row));
    expect(heading).toBeGreaterThan(0);
    const rowsOf = (text: string) =>
      shown.rows.flatMap((row, at) => (at > heading && row.includes(text) ? [at] : []));
    // The rendered log, its escaped spelling, and the command's own stdout.
    const summaries = rowsOf("FAILED | 52 passed (244 steps) | 1");
    const times = rowsOf("(3m12s)");
    expect([summaries.length, times.length]).toEqual([3, 3]);
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("this terminal drew no screen");
    }
    const inkAt = (row: number, text: string) => {
      const column = shown.rows[row].indexOf(text);
      const { foreground, attrs } = screen.styleAt(column, row);
      return { foreground, bold: attrs.includes(1) };
    };
    for (const row of summaries) {
      expect(inkAt(row, "FAILED")).toEqual({ foreground: REPL_PALETTE.failure, bold: false });
      expect(inkAt(row, "| 52")).toEqual({ foreground: REPL_PALETTE.output, bold: false });
    }
    for (const row of times) {
      expect(inkAt(row, "(3m12s)")).toEqual({ foreground: REPL_PALETTE.muted, bold: false });
    }
    // The command's stderr, then the failure's reason, which quotes it.
    const errors = rowsOf("error:");
    const places = rowsOf("cart.test.ts:12:3 \\x1b[2J");
    expect([errors.length, places.length]).toEqual([2, 2]);
    for (const row of errors) {
      expect(inkAt(row, "error:")).toEqual({ foreground: REPL_PALETTE.failure, bold: true });
    }
    expect(places.map((row) => inkAt(row, "cart"))).toEqual([
      { foreground: REPL_PALETTE.output, bold: false },
      { foreground: REPL_PALETTE.failure, bold: false },
    ]);
    expect(shown.shows(example)).toBe(true);
    expect(rowsOf("\\x1b[")).toHaveLength(3);

    const saved = yield* mountedReading(page.repl);
    const entry = saved.model.entries[0];
    expect(entry.records.flatMap((one) => (one.exec === undefined ? [] : [one.exec]))).toEqual([
      { stdout: `${actual}\n`, stderr: "", exitCode: 0 },
      { stdout: `${spelled}\n`, stderr: "", exitCode: 0 },
      { stdout: `${actual}\n`, stderr: `${bold}\n`, exitCode: 1 },
    ]);
    expect(entry.terminal?.output).toContain(actual);
    expect(entry.terminal?.output).toContain(spelled);
  });

  for (const cancel of [false, true]) {
    it(`E4: owns diagnostics through held ${cancel ? "cancelled" : "failed"} cleanup and join`, function* () {
      yield* useTempFileCompiler();
      const release = withResolvers<void>();
      let cleaning = false;
      let working = false;
      let installs = 0;
      let secret = "";
      let retained = "";
      const encoder = new TextEncoder();
      const opened = yield* openReplSession({
        execution: { id: "cleanup-output", stream: new InMemoryStream() },
        installations: [
          {
            *install() {
              installs += 1;
              const first = installs === 1;
              yield* Elicitation.around({
                *elicit() {
                  secret = String(Math.floor(100000 + Math.random() * 900000));
                  return { code: secret };
                },
              });
              if (first) {
                yield* ensure(function* () {
                  yield* Stdio.operations.stderr(
                    encoder.encode("cleanup-diagnostic " + retained.slice(0, 3)),
                  );
                  cleaning = true;
                  yield* release.operation;
                  yield* Stdio.operations.stderr(
                    encoder.encode(retained.slice(3) + "\ncleanup-joined\n"),
                  );
                });
              }
              yield* API.Process.around({
                *exec([options]) {
                  if (first) {
                    retained = options.command[2].trim().slice("controlled-cleanup ".length);
                    expect(retained === secret).toBe(true);
                  }
                  yield* Stdio.operations.stdout(
                    encoder.encode(first ? "producer-output\n" : "successor-output\n"),
                  );
                  working = true;
                  if (first && cancel) {
                    yield* suspend();
                  }
                  return { exitCode: first ? 3 : 0, stdout: undefined, stderr: undefined };
                },
              });
            },
          },
        ],
      });
      if (!opened.ok) {
        throw opened.error;
      }
      const session = opened.value;
      yield* ensure(() => {
        release.resolve();
      });
      const admitted = yield* session.submit(
        [
          '<Elicit as="answer"><Form.Secret name="code" label="code" required />Code</Elicit>',
          "```sh exec",
          "controlled-cleanup {answer.code}",
          "```",
        ].join("\n\n"),
      );
      expect(admitted.ok).toBe(true);
      yield* awaitedFact("the process starting", function* () {
        return working;
      });
      const finished = yield* spawn(() => (cancel ? session.stopEntry("entry-1") : session.join()));
      yield* awaitedFact("cleanup holding after emitting diagnostics", function* () {
        return cleaning;
      });
      const during = session.commandOutput;
      expect(during[0].entry).toBe("entry-1");
      expect(written(during[0].chunks)).toEqual([
        { channel: "stdout", text: "producer-output\n" },
        { channel: "stderr", text: "cleanup-diagnostic " },
      ]);
      // The command's text is its block run's; cleanup after it belongs to no command.
      expect(during[0].chunks[0].command).toMatch(/^entry-1#\d+$/);
      expect(during[0].chunks[1].command).toBeUndefined();
      expect(JSON.stringify(session.commandOutput).includes(secret)).toBe(false);
      expect(session.live).toBe(true);
      const refused = yield* session.submit("must not start");
      expect(refused.ok).toBe(false);
      expect(session.model.entries).toHaveLength(1);
      release.resolve();
      const outcome = yield* finished;
      expect(JSON.stringify(session.commandOutput).includes(secret)).toBe(false);
      expect(outcome.ok).toBe(cancel);
      expect(session.model.entries[0].terminal?.status).toBe(cancel ? "cancelled" : "err");
      expect(session.commandOutput[0].chunks[1].text).toBe(
        "cleanup-diagnostic [redacted]\ncleanup-joined\n",
      );
      expect(during[0].chunks[1].text).toBe("cleanup-diagnostic ");
      expect(Object.isFrozen(during[0].chunks)).toBe(true);
      expect((yield* session.submit("```sh exec\nsuccessor\n```")).ok).toBe(true);
      expect((yield* session.join()).ok).toBe(true);
      expect(session.commandOutput.map((one) => [one.entry, written(one.chunks)])).toEqual([
        [
          "entry-1",
          [
            { channel: "stdout", text: "producer-output\n" },
            { channel: "stderr", text: "cleanup-diagnostic [redacted]\ncleanup-joined\n" },
          ],
        ],
        ["entry-2", [{ channel: "stdout", text: "successor-output\n" }]],
      ]);
    });
  }

  it("E4: keeps late output with its producer while history and Sidekick are selected", function* () {
    const more = withResolvers<void>();
    const release = withResolvers<void>();
    let entries = 0;
    let cleaning = false;
    let laterWritten = false;
    const page = yield* useReplPage({
      size: { columns: 160, rows: 44 },
      entryInstallation: function* () {
        entries += 1;
        if (entries === 2) {
          yield* ensure(function* () {
            yield* Stdio.operations.stderr(new TextEncoder().encode("cleanup-before-history\n"));
            cleaning = true;
            yield* more.operation;
            yield* Stdio.operations.stderr(new TextEncoder().encode("cleanup-after-history\n"));
            laterWritten = true;
            yield* release.operation;
          });
        }
        return {};
      },
    });
    yield* ensure(() => {
      more.resolve();
      release.resolve();
    });
    yield* submit(page, "older answer");
    yield* page.until("the earlier entry settling", (one) => railMark(one, 1) === RAIL.ok);
    yield* submit(page, "```sh exec\nprintf 'producer-%s\\n' diagnostic >&2\nexit 3\n```", 2);
    yield* awaitedFact("the provider holding cleanup", function* () {
      return cleaning;
    });
    yield* page.until("cleanup displayed after root Close", (one) =>
      one.shows("cleanup-before-history"),
    );
    yield* pasteDraft(page, "entry draft remains");
    yield* page.until("the entry draft", (one) => one.shows("entry draft remains"));
    yield* chooseInlineRound(page, 1);
    yield* page.type("\x073");
    yield* page.until(
      "the earlier reading",
      (one) => one.shows("Round 1") && !one.shows("New round draft"),
    );
    page.repl.fake.script({ reply: "<Output>background-answer</Output>" });
    yield* intoComposer(page);
    yield* page.type("background-request");
    yield* page.until("the background request", (one) => one.shows("background-request"));
    yield* page.key("Enter");
    yield* page.until(
      "the scripted Sidekick exchange",
      (one) => one.shows("background-answer") && sidekickIdle(one),
    );
    yield* page.type("message draft");
    yield* page.until("the message draft", (one) => one.shows("message draft"));
    more.resolve();
    yield* awaitedFact("late diagnostics arriving at the earlier selection", function* () {
      return laterWritten;
    });
    yield* page.type(" focused");
    const frozen = yield* page.until("focus and selection surviving late output", (one) =>
      one.shows("message draft focused"),
    );
    expect(newestNumber(frozen)).toBe(2);
    expect(frozen.shows("Round 1")).toBe(true);
    yield* intoDraft(page);
    expect(page.screen().shows("entry draft remains")).toBe(true);
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* page.until("the retained reading resumes", (one) => !one.shows("New round draft"));
    expect(frozen.shows("cleanup-after-history")).toBe(false);
    expect(frozen.shows("Command stderr")).toBe(false);
    yield* pressLive(page);
    yield* page.until(
      "the producer reading",
      (one) => !readsHistoryPosition(one) && one.shows("cleanup-after-history"),
    );
    release.resolve();
    yield* page.until(
      "the failed entry finishing cleanup",
      (one) => railMark(one, 2) === RAIL.err && !sidekickStopShown(one),
    );
    const saved = yield* mountedReading(page.repl);
    expect(saved.model.entries).toHaveLength(2);
    expect(saved.model.entries[1].terminal?.status).toBe("err");
  });

  it("E5: cold inspection retains exact per-entry diagnostics without starting commands", function* () {
    let starts = 0;
    let asks = 0;
    let secret = "";
    yield* Elicitation.around({
      *elicit() {
        asks++;
        secret = String(Math.floor(100000 + Math.random() * 900000));
        return { code: secret };
      },
    });
    yield* API.Process.around({
      *exec([options], next) {
        starts += 1;
        return yield* next(options);
      },
    });
    const host = yield* useMountedHost();
    const before = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: { columns: 160, rows: 44 } });
      yield* submit(
        page,
        '<Elicit as="answer"><Form.Secret name="code" label="code" required />Code</Elicit>\n\n' +
          "```sh exec\nprintf 'first-%s\\n' output\nprintf 'first-%s\\n' diagnostic >&2\n# {answer.code}\n```",
      );
      yield* page.until("the first retained entry", (one) => railMark(one, 1) === RAIL.ok);
      yield* submit(
        page,
        "```ts eval\nconst priorSafe = String(answer.code);\n```\n<Json value={priorSafe} />\n```sh silent exec\nprintf 'hidden-%s\\n' output\n```\n```sh exec as=\"result\"\nprintf 'bound-%s\\n' output\nprintf 'bound-%s\\n' diagnostic >&2\nexit 7\n```",
        2,
      );
      yield* page.until("the second retained entry", (one) => railMark(one, 2) === RAIL.ok);
      const saved = yield* mountedReading(page.repl);
      const opened = yield* host.repository.open(saved.execution);
      return { ...saved, events: yield* opened.stream.readAll() };
    });
    expect(starts).toBe(3);
    expect(asks).toBe(1);
    expect(JSON.stringify(before.events).includes(secret)).toBe(false);
    const at = before.model.entries[0].checkpoints.at(-1)?.marker;
    if (at === undefined) {
      throw new Error("the first entry retained no completed position");
    }
    yield* scoped(function* () {
      const page = yield* useReplPage({
        host,
        location: `xmd://repl/${before.execution}/entries/entry-1?at=${encodeURIComponent(at)}`,
      });
      expect(page.screen().shows("Command stdout")).toBe(false);
      expect(page.screen().shows("hidden-output")).toBe(false);
      expect(page.screen().shows("bound-output")).toBe(false);
      yield* pressLive(page);
      yield* page.until("the live head of saved history", (one) => !readsHistoryPosition(one));
      const after = yield* mountedReading(page.repl);
      expect(after.model.entries.map((entry) => entry.records)).toEqual(
        before.model.entries.map((entry) => entry.records),
      );
      expect(
        after.model.entries[0].records.flatMap((one) => (one.exec === undefined ? [] : [one.exec])),
      ).toEqual([{ stdout: "first-output\n", stderr: "first-diagnostic\n", exitCode: 0 }]);
      expect(
        after.model.entries[1].records.flatMap((one) => (one.exec === undefined ? [] : [one.exec])),
      ).toEqual([
        { stdout: "hidden-output\n", stderr: "", exitCode: 0 },
        { stdout: "bound-output\n", stderr: "bound-diagnostic\n", exitCode: 7 },
      ]);
      const opened = yield* host.repository.open(before.execution);
      expect(yield* opened.stream.readAll()).toEqual(before.events);
      expect(starts).toBe(3);
      expect(asks).toBe(1);
      expect(JSON.stringify(after.model).includes(secret)).toBe(false);
      expect(host.fake.prompts).toEqual([]);
    });
  });
});

describe("a frozen cold reopen of an unfinished tail", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("starts nothing at the earlier position and continues the tail once on Live", function* () {
    const performed = { starts: 0, asks: 0, reads: 0, compiles: 0 };
    let answering = false;
    yield* Elicitation.around({
      *elicit() {
        performed.asks++;
        if (!answering) {
          yield* suspend();
        }
        return { code: "resumed" };
      },
    });
    yield* API.Process.around({
      *exec([options], next) {
        performed.starts += 1;
        return yield* next(options);
      },
    });
    const host = yield* useMountedHost();
    const before = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE });
      yield* submit(page, "```sh exec\nprintf 'settled-%s\\n' first\n```");
      yield* page.until("the settled first Round", (one) => railMark(one, 1) === RAIL.ok);
      yield* submit(
        page,
        "```sh exec\nprintf 'tail-%s\\n' before\n```\n\n" +
          '<Elicit as="answer"><Form.Input name="code" label="code" required />Code</Elicit>\n\nTail answered {answer.code}',
        2,
      );
      yield* awaitedFact("the tail waiting on its question", function* () {
        return performed.asks === 1 && performed.starts === 2;
      });
      const saved = yield* mountedReading(page.repl);
      yield* leave(page);
      const opened = yield* host.repository.open(saved.execution);
      return { ...saved, events: yield* opened.stream.readAll() };
    });
    expect(before.model.entries.map((entry) => entry.settled)).toEqual([true, false]);
    const at = before.model.entries[0].checkpoints.at(-1)?.marker;
    if (at === undefined) {
      throw new Error("the first entry retained no completed position");
    }
    answering = true;
    yield* API.Fs.around({
      *readTextFile([file], next) {
        if (file.endsWith(".md")) {
          performed.reads += 1;
        }
        return yield* next(file);
      },
    });
    yield* API.Env.around({
      *compile([source, options], next) {
        performed.compiles += 1;
        return yield* next(source, options);
      },
    });
    const query = `?at=${encodeURIComponent(at)}&inspect`;
    const base = `xmd://repl/${before.execution}/entries/entry-1`;
    function* passive(page: ReplPage): Operation<void> {
      yield* page.until("the frozen reading", (one) => readsHistoryPosition(one));
      for (const size of [{ columns: 120, rows: 30 }, NARROW, WIDE]) {
        yield* page.resize(size);
        yield* page.key("Tab");
        const shown = page.screen();
        expect(readsHistoryPosition(shown)).toBe(true);
        expect(shown.shows("Positions")).toBe(false);
        expect(shown.shows("tail-before")).toBe(false);
      }
      // Nothing the reopen could start would be visible to the screen, so the
      // effects are watched for a while rather than inferred from a frame.
      yield* quietFor("a passive reopen", 750, function* () {
        return performed.asks > 1;
      });
      const opened = yield* host.repository.open(before.execution);
      expect(yield* opened.stream.readAll()).toEqual(before.events);
      expect(performed).toEqual({ starts: 2, asks: 1, reads: 0, compiles: 0 });
      expect(page.repl.fake.prompts).toEqual([]);
    }
    yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE, location: `${base}/+history${query}` });
      yield* passive(page);
      const left = decodeLocation(yield* leave(page));
      if (!left.ok) {
        throw left.error;
      }
      expect(left.value.drawers).toEqual([]);
      expect([left.value.scopes, left.value.at, left.value.inspect]).toEqual([
        ["entry-1"],
        at,
        true,
      ]);
    });
    // The segment excuses nothing else the location names.
    for (const [refused, reason] of [
      [
        `${base}/+history?at=${encodeURIComponent(at + ":absent")}&inspect`,
        "the selected history position is not in this journal.",
      ],
      [`xmd://repl/${before.execution}/entries/entry-9/+history${query}`, "has no entry-9."],
    ]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ host, size: WIDE, location: refused });
        const shown = yield* page.until(
          "the refused location",
          (one) =>
            one.shows("Session could not be opened") &&
            one.rows
              .map((row) => row.trim())
              .join(" ")
              .includes(reason),
        );
        expect(shown.shows("settled-first")).toBe(false);
        yield* quietFor("a refused reopen", 300, function* () {
          return performed.asks > 1;
        });
        const opened = yield* host.repository.open(before.execution);
        expect(yield* opened.stream.readAll()).toEqual(before.events);
      });
    }
    yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE, location: base + query });
      yield* passive(page);
      yield* pressLive(page);
      yield* page.until(
        "the continued tail",
        (one) => !readsHistoryPosition(one) && one.shows("Tail answered resumed"),
      );
      yield* page.until("the continued tail settling", (one) => railMark(one, 2) === RAIL.ok);
      yield* page.resize(NARROW);
      yield* page.resize(WIDE);
      expect({ starts: performed.starts, asks: performed.asks }).toEqual({ starts: 2, asks: 2 });
      const after = yield* mountedReading(page.repl);
      expect(after.model.entries.map((entry) => entry.terminal?.status)).toEqual(["ok", "ok"]);
    });
  });

  it("keeps the position through Round dividers, turn inspection and Back", function* () {
    const performed = { starts: 0, asks: 0 };
    let answering = false;
    yield* Elicitation.around({
      *elicit() {
        performed.asks++;
        if (!answering) {
          yield* suspend();
        }
        return { code: "resumed" };
      },
    });
    yield* API.Process.around({
      *exec([options], next) {
        performed.starts += 1;
        return yield* next(options);
      },
    });
    const host = yield* useMountedHost();
    host.fake.script({ reply: "First reply.\n" });
    host.fake.script({ reply: "Second reply.\n" });
    const before = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE });
      yield* submit(page, '<Session name="notes"><Prompt text="first-ask" /></Session>');
      yield* page.until("the first Round settled", (one) => railMark(one, 1) === RAIL.ok);
      yield* submit(page, '<Session name="notes"><Prompt text="second-ask" /></Session>', 2);
      yield* page.until("the second Round settled", (one) => railMark(one, 2) === RAIL.ok);
      yield* submit(
        page,
        "```sh exec\nprintf 'tail-%s\\n' later\n```\n\n" +
          '<Elicit as="answer"><Form.Input name="code" label="code" required />Code</Elicit>\n\nTail answered {answer.code}',
        3,
      );
      yield* awaitedFact("the tail waiting on its question", function* () {
        return performed.asks === 1 && performed.starts === 1;
      });
      const saved = yield* mountedReading(page.repl);
      yield* leave(page);
      const opened = yield* host.repository.open(saved.execution);
      return { ...saved, events: yield* opened.stream.readAll() };
    });
    expect(before.model.entries.map((entry) => entry.settled)).toEqual([true, true, false]);
    const at = before.model.entries[1].checkpoints.at(-1)?.marker;
    if (at === undefined) {
      throw new Error("the second Round retained no completed position");
    }
    const prompts = host.fake.prompts.length;
    answering = true;
    const location = `xmd://repl/${before.execution}/entries/entry-2?at=${encodeURIComponent(at)}&inspect`;

    // Still the same position, with nothing after it shown and nothing started.
    function* held(page: ReplPage, after: string): Operation<void> {
      const shown = page.screen();
      expect([after, readsHistoryPosition(shown)]).toEqual([after, true]);
      expect([after, shown.shows("tail-later")]).toEqual([after, false]);
      expect([after, shown.shows("Round 3")]).toEqual([after, false]);
      yield* quietFor(after, 300, function* () {
        return performed.asks > 1 || performed.starts > 1;
      });
    }
    function* roundHeading(page: ReplPage, order: number): Operation<void> {
      const row = page
        .screen()
        .rows.findIndex((one) => (one.split("│", 1)[0] ?? "").trim() === String(order));
      expect(row).toBeGreaterThan(0);
      yield* page.click({ row, column: 3 });
    }
    function* transcriptRow(page: ReplPage, label: string): Operation<void> {
      const screen = page.screen();
      const row = screen.rows.findIndex((one) => (one.split("│", 1)[0] ?? "").includes(label));
      if (row < 0) {
        throw new Error(`no ${label} row:\n${screen.rows.join("\n")}`);
      }
      yield* page.press(label, { within: { top: row, bottom: row + 1, left: 0, right: 36 } });
    }

    yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE, location });
      yield* page.until(
        "the frozen second Round",
        (one) => readsHistoryPosition(one) && one.shows("[A] second-ask"),
      );
      yield* held(page, "the reopen");

      // A Transcript divider opens that Round's Output at this position.
      yield* roundHeading(page, 1);
      yield* page.until("Round 1's Output", (one) => one.rows[2].includes("Round 1"));
      yield* held(page, "a Transcript divider");

      // A recorded turn opens its inspector at this position.
      yield* transcriptRow(page, "[A] first-ask");
      yield* page.until("the turn inspector", (one) => one.shows("Open Round 1 Output ›"));
      yield* held(page, "an inspected turn");

      // The inspector's own way to the Round's Output keeps it too.
      yield* page.press("Open Round 1 Output ›");
      yield* page.until(
        "Round 1's Output from the inspector",
        (one) => one.rows[2].includes("Round 1") && !one.shows("Open Round 1 Output ›"),
      );
      yield* held(page, "Open Round Output");

      // Back from an inspected turn returns to the Transcript, still here.
      yield* transcriptRow(page, "[A] second-ask");
      yield* page.until("the second turn inspector", (one) => one.shows("Open Round 2 Output ›"));
      yield* page.press("‹ Back");
      yield* page.until("the Transcript again", (one) => !one.shows("Open Round 2 Output ›"));
      yield* held(page, "Back");

      // A Sessions divider is the same action from the other tab.
      yield* page.press("Sessions", { onRow: "Transcript" });
      yield* page.until("the Sessions tab", (one) => !one.shows("[A] second-ask"));
      yield* roundHeading(page, 1);
      yield* page.until("Round 1's Output from Sessions", (one) => one.rows[2].includes("Round 1"));
      yield* held(page, "a Sessions divider");

      const opened = yield* host.repository.open(before.execution);
      expect(yield* opened.stream.readAll()).toEqual(before.events);
      expect(host.fake.prompts).toHaveLength(prompts);
      const left = decodeLocation(yield* leave(page));
      if (!left.ok) {
        throw left.error;
      }
      expect([left.value.scopes, left.value.at, left.value.inspect]).toEqual([
        ["entry-1"],
        at,
        true,
      ]);
    });

    // After a divider and an inspection, Live still opens the newest Round and
    // continues the unfinished tail once.
    yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: WIDE, location });
      yield* page.until(
        "the frozen second Round",
        (one) => readsHistoryPosition(one) && one.shows("[A] second-ask"),
      );
      yield* roundHeading(page, 1);
      yield* page.until("Round 1's Output", (one) => one.rows[2].includes("Round 1"));
      yield* transcriptRow(page, "[A] first-ask");
      yield* page.until("the turn inspector", (one) => one.shows("Open Round 1 Output ›"));
      yield* held(page, "an inspected turn before Live");
      yield* pressLive(page);
      yield* page.until(
        "the newest Round at the head",
        (one) =>
          !readsHistoryPosition(one) &&
          one.rows[2].includes("Round 3") &&
          one.shows("Tail answered resumed"),
      );
      expect({ starts: performed.starts, asks: performed.asks }).toEqual({ starts: 1, asks: 2 });
      expect(host.fake.prompts).toHaveLength(prompts);
      yield* page.until("the tail settled", (one) => railMark(one, 3) === RAIL.ok);
      yield* submit(page, "```sh exec\nprintf 'next-%s\\n' round\n```", 4);
      yield* page.until(
        "the next Round read at the head",
        (one) =>
          !readsHistoryPosition(one) && railMark(one, 4) === RAIL.ok && one.shows("next-round"),
      );
    });
  });
});

function* leave(page: ReplPage): Operation<string> {
  page.repl.terminal.end();
  yield* awaitedFact("the command leaving", function* () {
    return page.repl.outcome() !== undefined;
  });
  const result = page.repl.outcome();
  if (result === undefined || !result.ok) {
    throw result?.error ?? new Error("the command returned no outcome");
  }
  return result.value.location;
}

function* quietFor(what: string, ms: number, happened: () => Operation<boolean>): Operation<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (yield* happened()) {
      throw new Error(`${what} started work it was never asked for`);
    }
    yield* sleep(10);
  }
}

describe("protected command tails join their producing host", () => {
  it("joins held prefixes and the newline control without crossing command routing", function* () {
    for (const newline of [false, true]) {
      yield* scoped(function* () {
        yield* useTempFileCompiler();
        let secret = "";
        let commands = 0;
        const encoder = new TextEncoder();
        const opened = yield* openReplSession({
          execution: { id: "protected-tail-" + String(newline), stream: new InMemoryStream() },
          installations: [
            {
              *install() {
                yield* Elicitation.around({
                  *elicit() {
                    secret = String(Math.floor(100000 + Math.random() * 900000));
                    return { code: secret };
                  },
                });
                yield* API.Process.around({
                  *exec([options]) {
                    commands++;
                    const program = options.command[2].trim();
                    const label = program.split(" ")[0];
                    expect(program.includes(secret)).toBe(true);
                    if (label === "first" || label === "hidden") {
                      yield* Stdio.operations.stdout(
                        encoder.encode(
                          label + "-out " + secret.slice(0, 5) + (newline ? "\n" : ""),
                        ),
                      );
                    } else {
                      yield* Stdio.operations.stderr(
                        encoder.encode(
                          label + "-err " + secret.slice(0, 5) + (newline ? "\n" : ""),
                        ),
                      );
                    }
                    return { exitCode: 0, stdout: undefined, stderr: undefined };
                  },
                });
              },
            },
          ],
        });
        if (!opened.ok) {
          throw opened.error;
        }
        const session = opened.value;
        const admitted = yield* session.submit(
          [
            '<Elicit as="answer"><Form.Secret name="code" label="code" required />Code.</Elicit>',
            "```sh exec",
            "first {answer.code}",
            "```",
            "```sh silent exec",
            "hidden {answer.code}",
            "```",
            '```sh exec as="bound"',
            "bound {answer.code}",
            "```",
            "```sh exec",
            "last {answer.code}",
            "```",
          ].join("\n\n"),
        );
        expect(admitted.ok).toBe(true);
        expect((yield* session.join()).ok).toBe(true);
        expect(session.live).toBe(false);
        expect(commands).toBe(4);
        const output = session.commandOutput;
        expect(output.length).toBe(1);
        expect(output[0].entry).toBe("entry-1");
        expect(JSON.stringify(output).includes(secret)).toBe(false);
        const tail = newline ? secret.slice(0, 5) + "\n" : "[redacted]";
        const expected = [
          { channel: "stdout", text: "first-out " + tail },
          { channel: "stderr", text: "last-err " + tail },
        ];
        expect(JSON.stringify(written(output[0].chunks)) === JSON.stringify(expected)).toBe(true);
        // Each command's text, its held tail included, is credited to that command.
        const [first, last] = output[0].chunks.map((chunk) => chunk.command);
        expect(first).toMatch(/^entry-1#\d+$/);
        expect(last).toMatch(/^entry-1#\d+$/);
        expect(first).not.toBe(last);
      });
    }
  });
});

describe("command streams keep their prepared lines", () => {
  it("reuses a command's lines after another command writes and on an idle read", function* () {
    yield* useTempFileCompiler();
    const encoder = new TextEncoder();
    const upperFirst = withResolvers<void>();
    const lowerFirst = withResolvers<void>();
    const upperSecond = withResolvers<void>();
    const lowerAgain = withResolvers<void>();
    const lowerSecond = withResolvers<void>();
    const finish = withResolvers<void>();
    const opened = yield* openReplSession({
      execution: { id: "command-streams", stream: new InMemoryStream() },
      installations: [
        {
          *install() {
            yield* API.Process.around({
              *exec([options]) {
                const program = options.command[2].trim();
                const write = (text: string) => Stdio.operations.stdout(encoder.encode(text));
                if (program === "upper") {
                  yield* write("u-1\n");
                  upperFirst.resolve();
                  yield* lowerFirst.operation;
                  yield* write("u-2\n");
                  upperSecond.resolve();
                } else {
                  yield* upperFirst.operation;
                  yield* write("l-1\n");
                  lowerFirst.resolve();
                  yield* lowerAgain.operation;
                  yield* write("l-2\n");
                  lowerSecond.resolve();
                }
                yield* finish.operation;
                return { exitCode: 0, stdout: undefined, stderr: undefined };
              },
            });
          },
        },
      ],
    });
    if (!opened.ok) {
      throw opened.error;
    }
    const session = opened.value;
    const admitted = yield* session.submit(
      [
        "<All>",
        "<Spawn>",
        "```sh exec",
        "upper",
        "```",
        "</Spawn>",
        "<Spawn>",
        "```sh exec",
        "lower",
        "```",
        "</Spawn>",
        "</All>",
      ].join("\n"),
    );
    expect(admitted.ok).toBe(true);
    const store = createSourceInspectionStore();
    // What Output reads of the upper command: its parts, and the lines each
    // was prepared as.
    const upper = () => {
      const output = session.commandOutput.find((one) => one.entry === "entry-1");
      const parts = outputParts({
        text: "",
        base: "output:live",
        steps: session.lifecycle,
        chunks: commandStreams(output),
        settled: false,
      }).flatMap((part) =>
        part.kind === "command" && part.chunk.text.startsWith("u-") ? [part] : [],
      );
      const style = styleOf("output");
      const lines = parts.map((part) =>
        store.commandLines(part.chunk, part.chunk.text, part.key, style),
      );
      store.settle();
      return { text: parts.map((part) => part.chunk.text).join(""), lines };
    };
    yield* upperSecond.operation;
    const before = upper();
    expect(before.text).toBe("u-1\nu-2\n");
    // An idle frame reads the same streams again.
    const idle = upper();
    expect(idle.lines.length).toBe(before.lines.length);
    idle.lines.forEach((lines, index) => expect(lines).toBe(before.lines[index]));
    // Another command writes; the upper command's text has not changed.
    lowerAgain.resolve();
    yield* lowerSecond.operation;
    const after = upper();
    expect(after.text).toBe("u-1\nu-2\n");
    after.lines.forEach((lines, index) => expect(lines).toBe(before.lines[index]));
    // The plain record still holds every chunk in the order it was received.
    const output = session.commandOutput.find((one) => one.entry === "entry-1");
    expect(output?.chunks.map((chunk) => chunk.text)).toEqual(["u-1\n", "l-1\n", "u-2\n", "l-2\n"]);
    finish.resolve();
    expect((yield* session.join()).ok).toBe(true);
  });
});
