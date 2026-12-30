import { join } from "node:path";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import {
  Component,
  DocumentOutput,
  Execution,
  registerComponents,
  useNormalizedOutput,
} from "@executablemd/core";
import {
  createSignal,
  ensure,
  Err,
  Ok,
  scoped,
  sleep,
  spawn,
  suspend,
  withResolvers,
} from "effection";
import type { Operation, Result } from "effection";
import { when } from "@effectionx/converge";
import { API, captureHostFilesAccess, useHostFiles } from "@executablemd/runtime";
import { ReplProjectAccess } from "../src/repl/document-mount.ts";
import {
  admitTemplate,
  CHANGE_WITH_SIDEKICK_COMPONENT,
  createBuiltinPassageProgram,
  createPassageQuestion,
  PassageReplyError,
  PassageRequestError,
  passageRangeOf,
  runChangeWithSidekick,
} from "../src/repl/editor/passage.ts";
import type {
  PassageProgram,
  PassageRequest,
  PassageRun,
  PassageStatus,
} from "../src/repl/editor/passage.ts";
import { CHANGE_WITH_SIDEKICK_DOCUMENT, readPackagedDocument } from "../src/packaged-document.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { useEditor } from "../src/repl/editor/service.ts";
import { createSidekickAdmission, useSidekickDispatch } from "../src/repl/sidekick/dispatch.ts";
import type { SidekickDispatch, SidekickExchange } from "../src/repl/sidekick/dispatch.ts";
import { projectSidekick, retryable } from "../src/repl/sidekick/model.ts";
import type { SidekickReading } from "../src/repl/sidekick/model.ts";
import { SidekickStopped } from "../src/repl/sidekick/owner.ts";
import type { SidekickTurn } from "../src/repl/sidekick/owner.ts";
import { pairedReplRepository } from "../src/repl/sidekick/repository.ts";
import { useRepositoryRoot } from "./fixtures/repl/issue-883/host.ts";
import { records, useHarness, useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { settledReading } from "./support/mounted-history.ts";
import { MOUNTED_AGENT } from "./support/mounted-repl.ts";
import { intoComposer, typed } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-document-passage.test.ts";

const FAKE_RSA_PRIVATE_KEY = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIIEpAIBAAKCAQEA".repeat(8),
  "-----END RSA PRIVATE KEY-----",
].join("\n");
const FAKE_GITHUB_TOKEN = `ghp_${"aB3dE5fG7h".repeat(4).slice(0, 36)}`;

function dispatchFor(held: Harness): Operation<SidekickDispatch> {
  return useSidekickDispatch({
    owner: held.owner,
    admission: createSidekickAdmission(),
    execution: held.execution.id,
    workspace: held.workspace,
    changed() {},
  });
}

function* harnessWithEditor(project?: string) {
  if (project !== undefined) {
    const privateRoot = yield* useTemporary("xmd-passage-private-");
    yield* ensureDir(join(privateRoot, "workspace/assets"));
    yield* ensureDir(join(privateRoot, "workspace/components"));
    yield* useHostFiles();
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(privateRoot, "workspace/assets"),
      components: join(privateRoot, "workspace/components"),
    });
    yield* ReplProjectAccess.set(access);
  }
  const editor = yield* useEditor();
  const held = yield* useHarness(undefined, { plugins: [editorPlugin] });
  const dispatch = yield* dispatchFor(held);
  return { editor, held, dispatch };
}

const CORRECTION = [
  "The previous reply did not match the required JSON format. Resend the edit.",
  "",
  'Reply with one JSON object, `{"replacement":"..."}`. Use an empty replacement string to delete the selection.',
  "",
].join("\n");

const EXHAUSTED = "Sidekick did not return a valid replacement after three attempts.";
const RETURNED = "Edit returned to the editor.";

function expectedPrompt(request: PassageRequest): string {
  const { startLine, endLine } = request.range;
  const lines = startLine === endLine ? `line ${startLine}` : `lines ${startLine}-${endLine}`;
  return [
    `Edit ${request.path} (${lines}).`,
    "",
    "Selection:",
    request.text,
    "",
    "Instruction:",
    request.instruction,
    "",
    'Reply with one JSON object, `{"replacement":"..."}`. Use an empty replacement string to delete the selection.',
    "",
  ].join("\n");
}

function passageReply(replacement: string): string {
  return JSON.stringify({ replacement });
}

function* startPassage(program: PassageProgram, request: PassageRequest): Operation<PassageRun> {
  const started = yield* program.start(request);
  if (!started.ok) {
    throw started.error;
  }
  return started.value;
}

function readingOf(held: Harness): SidekickReading {
  const reading = held.owner.reading;
  if (!reading.ok) {
    throw reading.error;
  }
  return reading.value;
}

/** Every row the chat shows, as its kind and words. */
function chatOf(held: Harness): readonly (readonly [string, string])[] {
  const rows: [string, string][] = [];
  for (const item of readingOf(held).chat) {
    if (item.kind === "person" || item.kind === "incomplete") {
      rows.push([item.kind, item.text]);
    } else if (item.kind === "reply" && (item.hasOutput || item.failure !== undefined)) {
      rows.push([item.kind, item.failure ?? item.text]);
    }
  }
  return rows;
}

function sampleRequest(
  document: string,
  selection: string,
  instruction = "Tighten this passage.",
  path = "docs/release.md",
): PassageRequest {
  const from = document.indexOf(selection);
  if (from < 0) {
    throw new Error(`Selection ${JSON.stringify(selection)} not found in document.`);
  }
  return {
    path,
    range: passageRangeOf(document, { from, to: from + selection.length }),
    text: selection,
    instruction,
  };
}

function* openViaNormalSidekick(
  held: Harness,
  dispatch: SidekickDispatch,
  path: string,
): Operation<void> {
  held.fake.script({ reply: `<Editor.Open path=${JSON.stringify(path)} />` });
  held.fake.script({ reply: `<Output>Opened ${path}.</Output>` });
  const sent = yield* dispatch.send(`Open ${path}`);
  if (!sent.ok) {
    throw sent.error;
  }
  const done = yield* sent.value.completion;
  if (!done.ok) {
    throw done.error;
  }
}

describe("Change built-in passage program", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("queues an Ask snapshot, screens secrets and preserves exact literal selection text", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const ask = createPassageQuestion(dispatch);
    const secret = yield* ask(sampleRequest(FAKE_GITHUB_TOKEN, FAKE_GITHUB_TOKEN), () => true);
    expect(secret.ok).toBe(false);
    expect(held.fake.prompts).toHaveLength(0);

    held.fake.script({ reply: "<Output>First answer.</Output>", held: true });
    held.fake.script({ reply: "<Output>Question answer.</Output>", held: true });
    const first = yield* dispatch.send("First question.");
    if (!first.ok) {
      throw first.error;
    }
    yield* held.fake.startedTurns(1);
    const selection = String.raw`literal {props.question} and \{braces}`;
    expect(yield* ask(sampleRequest(selection, selection, "Explain it."), () => true)).toEqual(
      Ok(undefined),
    );
    const waiting = dispatch.queue.pending[0];
    expect(waiting?.text).toBe("Explain it.\n\ndocs/release.md · line 1");
    expect(held.fake.prompts).toHaveLength(1);
    held.fake.releaseTurn();
    yield* held.fake.startedTurns(2);
    expect(held.fake.prompts[1]).toContain(selection);
    held.fake.releaseTurn();
    expect((yield* waiting.exchange.completion).ok).toBe(true);
    expect(chatOf(held).slice(-2)).toEqual([
      ["person", waiting.text],
      ["reply", "Question answer."],
    ]);
  });

  it("restores a waiting Ask with its prompt, its shown question and its read-only limit", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    held.fake.script({ reply: "<Output>First answer.</Output>", held: true });
    const first = yield* dispatch.send("First question.");
    if (!first.ok) {
      throw first.error;
    }
    yield* held.fake.startedTurns(1);
    const ask = createPassageQuestion(dispatch);
    expect(yield* ask(sampleRequest("Hello\n", "Hello", "Why?"), () => true)).toEqual(
      Ok(undefined),
    );
    const saved = dispatch.closeQueue();
    if (saved === undefined) {
      throw new Error("the waiting question was not saved");
    }
    const [message] = saved.messages;
    if (message === undefined || typeof message === "string") {
      throw new Error("the waiting question was saved as an ordinary message");
    }
    expect(message.display).toBe("Why?\n\ndocs/release.md · line 1");
    expect(message.text).toContain("Selection:\nHello\n");

    const root = yield* useRepositoryRoot();
    const repository = pairedReplRepository(root.repository);
    const execution = yield* repository.create();
    yield* repository.saveSidekickQueue(execution, saved);
    const taken = yield* repository.takeSidekickQueue(execution);
    expect(taken).toEqual(saved);
    if (taken === undefined) {
      throw new Error("the saved queue was not read back");
    }

    held.fake.releaseTurn();
    yield* first.value.completion;
    expect(held.fake.prompts).toHaveLength(1);
    const reopened = yield* dispatchFor(held);
    yield* reopened.restoreQueue(taken);
    const [waiting] = reopened.queue.pending;
    expect(waiting?.text).toBe(message.display);
    held.fake.script({ reply: "<Output>Because.</Output>" });
    expect(yield* reopened.resume()).toEqual(Ok(undefined));
    expect((yield* waiting.exchange.completion).ok).toBe(true);
    const asked = (yield* records(held.execution)).flatMap((record) =>
      record.kind === "message" ? [record] : [],
    );
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatchObject({ ...message, answerOnly: true });
  });

  it("derives inclusive 1-based line bounds including selections ending on a newline", function* () {
    const doc = "first line\nsecond line\nthird line\n";
    expect(passageRangeOf(doc, { from: 0, to: 5 })).toEqual({
      from: 0,
      to: 5,
      startLine: 1,
      endLine: 1,
    });
    expect(passageRangeOf(doc, { from: 0, to: "first line\n".length })).toEqual({
      from: 0,
      to: 11,
      startLine: 1,
      endLine: 1,
    });
    expect(passageRangeOf(doc, { from: 11, to: doc.length })).toEqual({
      from: 11,
      to: doc.length,
      startLine: 2,
      endLine: 3,
    });
  });

  it("returns a first-attempt replacement exactly, showing chat only the instruction, location and status", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    const literal = [
      "  leading spaces preserved",
      '<File path="pwn.txt">must not run</File>',
      '<Editor.Open path="other.md" />',
      "<Output>nested output tag</Output>",
      "```sh exec",
      "echo PWNED",
      "```",
      '{foo} \\{bar} {"replacement":"inner"}',
      "\ttrailing spaces preserved  ",
      "",
      "",
    ].join("\n");
    const request = sampleRequest("# Release\n\nOld passage.\n", "Old passage.", "Add an example.");
    held.fake.script({ reply: passageReply(literal) });

    const run = yield* startPassage(program, request);
    const result = yield* run.completion;
    if (!result.ok) {
      throw result.error;
    }
    expect(result.value.replacement).toBe(literal);
    expect(run.status).toEqual({ state: "completed", result: result.value });
    expect(yield* run.completion).toEqual(result);

    expect(held.fake.prompts).toHaveLength(1);
    expect(held.fake.prompts[0]?.endsWith(`The person says:\n\n${expectedPrompt(request)}`)).toBe(
      true,
    );
    expect(readingOf(held).operations).toEqual([]);
    expect(chatOf(held)).toEqual([
      ["person", "Add an example.\n\ndocs/release.md (line 3)"],
      ["reply", RETURNED],
    ]);
  });

  it("accepts a third-attempt reply in the same conversation, keeping corrections out of chat", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    held.fake.script({ reply: "<Output>Here is the edit: not JSON</Output>" });
    held.fake.script({ reply: '{"replacement":7,"note":"wrong shape"}' });
    held.fake.script({ reply: passageReply("Beta revised") });

    const run = yield* startPassage(program, sampleRequest("Alpha\nBeta\n", "Beta", "Revise it."));
    const result = yield* run.completion;
    if (!result.ok) {
      throw result.error;
    }
    expect(result.value.replacement).toBe("Beta revised");

    expect(held.fake.prompts).toHaveLength(3);
    for (const correction of held.fake.prompts.slice(1)) {
      expect(correction.endsWith(`The person says:\n\n${CORRECTION}`)).toBe(true);
    }
    const reading = readingOf(held);
    expect(reading.conversations).toHaveLength(1);
    expect(reading.turns.map((turn) => [turn.asked, turn.title])).toEqual([
      ["person", "Revise it.\n\ndocs/release.md (line 2)"],
      ["automatic", undefined],
      ["automatic", undefined],
    ]);
    expect(new Set(reading.answers.map((answer) => answer.message)).size).toBe(1);
    const shown = [
      ["person", "Revise it.\n\ndocs/release.md (line 2)"],
      ["reply", RETURNED],
    ];
    expect(chatOf(held)).toEqual(shown);

    // A reopened history shows the same rows, from its records alone.
    const cold = projectSidekick(yield* records(held.execution));
    if (!cold.ok) {
      throw cold.error;
    }
    expect(cold.value.chat).toEqual(reading.chat);
  });

  it("keeps one exchange across corrections, so a queued message waits for the last attempt", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    held.fake.script({ reply: "not JSON", held: true });
    held.fake.script({ reply: passageReply("Beta revised") });
    held.fake.script({ reply: "<Output>Ordinary answer.</Output>" });

    const run = yield* startPassage(program, sampleRequest("Alpha\nBeta\n", "Beta", "Revise it."));
    yield* held.fake.startedTurns(1);
    const waiting = yield* dispatch.send("Ordinary question");
    if (!waiting.ok) {
      throw waiting.error;
    }
    held.fake.releaseTurn();
    expect((yield* run.completion).ok).toBe(true);
    expect((yield* waiting.value.completion).ok).toBe(true);

    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[1]).toContain("did not match the required JSON format");
    expect(held.fake.prompts[2]).toContain("Ordinary question");
    // The next ordinary reply is evaluated as it always is.
    expect(chatOf(held).at(-1)).toEqual(["reply", "Ordinary answer."]);
  });

  it("fails after three invalid replies without evaluating or showing any of them", function* () {
    const { editor, held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    held.fake.script({ reply: '<Editor.Open path="docs/other.md" />' });
    held.fake.script({ reply: "<REPL.EntryInput>side effect draft</REPL.EntryInput>" });
    held.fake.script({
      deltas: [
        "<Output>LEAKED ",
        'PREVIEW</Output>\n```sh exec\necho no\n```\n{"replacement":"x"}',
      ],
      holdAfter: 1,
    });

    const run = yield* startPassage(program, sampleRequest("Hello\n", "Hello", "Shorten."));
    yield* held.fake.streamingTurns(1);
    expect(held.owner.previewing).toBeUndefined();
    held.fake.releaseDeltas();
    const result = yield* run.completion;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(PassageReplyError);
      expect(result.error.message).toBe(EXHAUSTED);
    }
    expect(run.status).toEqual({ state: "failed", reason: EXHAUSTED });
    expect(held.fake.prompts).toHaveLength(3);
    expect(readingOf(held).operations).toEqual([]);
    expect(held.state().draft).toBe("");
    expect(editor.current).toBeUndefined();
    expect(chatOf(held)).toEqual([
      ["person", "Shorten.\n\ndocs/release.md (line 1)"],
      ["reply", EXHAUSTED],
    ]);
  });

  it("treats an explicit empty string as a deletion and asks again when the replacement is absent", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    held.fake.script({ reply: "{}" });
    held.fake.script({ reply: passageReply("") });

    const run = yield* startPassage(program, sampleRequest("One\nTwo\n", "Two\n", "Delete it."));
    const result = yield* run.completion;
    if (!result.ok) {
      throw result.error;
    }
    expect(result.value.replacement).toBe("");
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("stops during a correction without leaving the conversation needing recovery", function* () {
    for (const reason of [undefined, "human"] as const) {
      yield* scoped(function* () {
        const { held, dispatch } = yield* harnessWithEditor();
        const program = yield* createBuiltinPassageProgram(dispatch);
        held.fake.script({ reply: "not JSON" });
        held.fake.script({ reply: passageReply("Never applied"), manual: true });

        const run = yield* startPassage(program, sampleRequest("One\nTwo\n", "Two", "Rewrite it."));
        yield* held.fake.startedTurns(2);
        expect(run.status).toEqual({ state: "working" });
        yield* run.cancel(reason);
        const result = yield* run.completion;
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toBeInstanceOf(SidekickStopped);
        }
        expect(run.status.state).toBe("cancelled");
        expect(held.fake.prompts).toHaveLength(2);
        expect(held.owner.recoveryPending).toBe(false);

        held.fake.script({ reply: "<Output>Still here.</Output>" });
        const next = yield* dispatch.send("Are you there?");
        if (!next.ok) {
          throw next.error;
        }
        expect((yield* next.value.completion).ok).toBe(true);
        expect(chatOf(held).at(-1)).toEqual(["reply", "Still here."]);
      });
    }
  });

  it("ends the request when the provider fails, showing none of the reply and offering no chat Retry", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    held.fake.script({
      deltas: ["<Output>LEAKED REPLACEMENT</Output>"],
      failure: "provider went away",
    });
    const run = yield* startPassage(program, sampleRequest("Hello\n", "Hello", "Shorten."));
    expect((yield* run.completion).ok).toBe(false);
    expect(run.status.state).toBe("failed");
    expect(held.fake.prompts).toHaveLength(1);
    expect(chatOf(held)).toEqual([
      ["person", "Shorten.\n\ndocs/release.md (line 1)"],
      ["incomplete", ""],
    ]);
    const reading = readingOf(held);
    const asked = reading.chat.find((item) => item.kind === "person");
    if (asked?.kind !== "person") {
      throw new Error("the request has no chat row");
    }
    expect(retryable(reading, asked.conversation, asked.message).ok).toBe(false);
  });

  it("notifies observers subscribed while queued across hold and resume while another exchange remains active", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    const doc = "Alpha\nBeta\n";

    held.fake.script({ reply: "<Output>First chat done.</Output>", held: true });
    held.fake.script({ reply: passageReply("Beta revised") });

    const first = yield* dispatch.send("First chat message");
    if (!first.ok) {
      throw first.error;
    }
    yield* held.fake.startedTurns(1);

    const started = yield* program.start(sampleRequest(doc, "Beta", "Revise Beta."));
    if (!started.ok) {
      throw started.error;
    }
    const run = started.value;
    expect(run.status).toEqual({ state: "queued", ahead: 1 });
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual([
      "Revise Beta.\n\ndocs/release.md (line 2)",
    ]);

    // Subscribe BEFORE hold() and resume() while the first exchange stays active.
    const transitions: PassageStatus["state"][] = [];
    const { status: initialStatus, changes } = yield* run.observe();
    transitions.push(initialStatus.state);

    const watcher = yield* spawn(function* () {
      while (true) {
        const next = yield* changes.next();
        if (next.done) {
          break;
        }
        const state = next.value.state;
        if (transitions.at(-1) !== state) {
          transitions.push(state);
        }
        if (state === "completed" || state === "cancelled" || state === "failed") {
          break;
        }
      }
    });

    // Hold while queued and first exchange is active.
    dispatch.hold();
    expect(run.status).toEqual({
      state: "held",
      kind: "stopped",
      reason: "Held · Sidekick stopped",
    });

    // Resume while first exchange is STILL active: queued observer must see held -> queued.
    const resumed = yield* dispatch.resume();
    expect(resumed.ok).toBe(true);
    expect(run.status).toEqual({ state: "queued", ahead: 1 });
    expect(held.fake.prompts).toHaveLength(1);

    // Release first exchange so passage advances to working -> completed.
    held.fake.releaseTurn();
    expect((yield* first.value.completion).ok).toBe(true);

    const result = yield* run.completion;
    yield* watcher;
    if (!result.ok) {
      throw result.error;
    }
    expect(result.value.replacement).toBe("Beta revised");
    expect(transitions).toEqual(["queued", "held", "queued", "working", "completed"]);
  });

  it("cancels a queued passage request before sending and stops an active one", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);
    const doc = "One\nTwo\n";

    // Case 1: queued withdrawal before sending.
    held.fake.script({ reply: "<Output>Blocking chat.</Output>", held: true });
    const blocking = yield* dispatch.send("Hold the queue");
    if (!blocking.ok) {
      throw blocking.error;
    }
    yield* held.fake.startedTurns(1);

    const queuedStart = yield* program.start(sampleRequest(doc, "One", "Rewrite One."));
    if (!queuedStart.ok) {
      throw queuedStart.error;
    }
    expect(queuedStart.value.status).toEqual({ state: "queued", ahead: 1 });

    yield* queuedStart.value.cancel();
    const queuedResult = yield* queuedStart.value.completion;
    expect(queuedResult.ok).toBe(false);
    expect(queuedStart.value.status.state).toBe("cancelled");
    expect(dispatch.queue.pending).toEqual([]);

    held.fake.releaseTurn();
    expect((yield* blocking.value.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(1);

    // Case 2: working Stop via cancel("human").
    held.fake.script({ reply: passageReply("Two revised"), held: true });
    const workingStart = yield* program.start(sampleRequest(doc, "Two", "Rewrite Two."));
    if (!workingStart.ok) {
      throw workingStart.error;
    }
    yield* held.fake.startedTurns(2);
    expect(workingStart.value.status).toEqual({ state: "working" });

    yield* workingStart.value.cancel("human");
    const stoppedResult = yield* workingStart.value.completion;
    expect(stoppedResult.ok).toBe(false);
    if (!stoppedResult.ok) {
      expect(stoppedResult.error).toBeInstanceOf(SidekickStopped);
    }
    expect(workingStart.value.status.state).toBe("cancelled");
  });

  it("screens selected text under outbound disclosure policy before sending and refuses secrets or invalid input", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const program = yield* createBuiltinPassageProgram(dispatch);

    // Selected text carrying a secret is refused BEFORE dispatch.send (nothing queued, written, or sent).
    const secretDoc = `Header\n${FAKE_RSA_PRIVATE_KEY}\nFooter\n`;
    const secretStart = yield* program.start(
      sampleRequest(secretDoc, FAKE_RSA_PRIVATE_KEY, "Summarize this block."),
    );
    expect(secretStart.ok).toBe(false);
    if (!secretStart.ok) {
      expect(secretStart.error).toBeInstanceOf(PassageRequestError);
      expect(secretStart.error.message).toContain("looks like a secret");
      expect(secretStart.error.message).not.toContain("MIIEpAIBAAKCAQEA");
    }
    expect(dispatch.queue.pending).toEqual([]);
    expect(held.fake.prompts).toHaveLength(0);
    if (!held.owner.reading.ok) {
      throw held.owner.reading.error;
    }
    expect(held.owner.reading.value.chat).toEqual([]);

    // Invalid requests (whitespace instruction, mismatched range, NUL byte) refuse before enqueueing.
    const blankInstruction = yield* program.start({
      path: "docs/release.md",
      range: { from: 0, to: 5, startLine: 1, endLine: 1 },
      text: "Hello",
      instruction: "   ",
    });
    expect(blankInstruction.ok).toBe(false);
    if (!blankInstruction.ok) {
      expect(blankInstruction.error).toBeInstanceOf(PassageRequestError);
    }

    const mismatchedRange = yield* program.start({
      path: "docs/release.md",
      range: { from: 0, to: 10, startLine: 1, endLine: 1 },
      text: "Hello",
      instruction: "Shorten.",
    });
    expect(mismatchedRange.ok).toBe(false);
    if (!mismatchedRange.ok) {
      expect(mismatchedRange.error).toBeInstanceOf(PassageRequestError);
    }

    const nulSelection = yield* program.start({
      path: "docs/release.md",
      range: { from: 0, to: 4, startLine: 1, endLine: 1 },
      text: "a\0bc",
      instruction: "Clean.",
    });
    expect(nulSelection.ok).toBe(false);
    if (!nulSelection.ok) {
      expect(nulSelection.error).toBeInstanceOf(PassageRequestError);
    }
    expect(held.fake.prompts).toHaveLength(0);

    // A reply holding a secret never reaches the editor: retention withholds a one-line token, and
    // the decoded replacement is screened for a key whose doubled escapes hide it from retention.
    for (const secret of [FAKE_RSA_PRIVATE_KEY, FAKE_GITHUB_TOKEN]) {
      held.fake.script({ reply: passageReply(secret) });
      const refusedRun = yield* startPassage(
        program,
        sampleRequest("Hello\n", "Hello", "Replace."),
      );
      const refused = yield* refusedRun.completion;
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.error).toBeInstanceOf(PassageReplyError);
        expect(refused.error.message).not.toContain(secret.slice(0, 20));
      }
      expect(refusedRun.status.state).toBe("failed");
    }
    expect(held.fake.prompts).toHaveLength(2);
    expect(JSON.stringify(chatOf(held))).not.toMatch(/MIIEpAIBAAKCAQEA|ghp_/);
  });

  it("sends selections, instructions and paths holding XMD, fences and interpolation syntax unchanged", function* () {
    const literal = [
      "  leading spaces",
      '<File path="pwn.txt">must not run</File>',
      '<Let as="x" value="1" />',
      "```sh exec",
      "echo PWNED",
      "```",
      "{props.path} {selection} {attempt} {edit.ok} {meta.title} \\{escaped} $& $$",
      "trailing spaces  ",
    ].join("\n");
    const cases: readonly PassageRequest[] = [
      sampleRequest("One\nTwo\nThree\n", "Two\nThree\n", "Rewrite both."),
      {
        path: "docs/empty.md",
        range: { from: 0, to: 0, startLine: 1, endLine: 1 },
        text: "",
        instruction: "Insert a heading.",
      },
      {
        path: 'docs/special "quoted" {props.instruction} \\{path}.md',
        range: { from: 0, to: literal.length, startLine: 2, endLine: 9 },
        text: literal,
        instruction: 'Keep <File path="nope.txt" />, {props.path}, {path}, \\{lit} and `unclosed.',
      },
    ];
    const source = yield* readPackagedDocument(CHANGE_WITH_SIDEKICK_DOCUMENT);
    for (const request of cases) {
      const prompts: string[] = [];
      const outcome = yield* runChangeWithSidekick(source, request, function* (prompt) {
        prompts.push(prompt);
        return passageReply("done");
      });
      expect(outcome).toEqual(Ok("done"));
      expect(prompts).toEqual([expectedPrompt(request)]);
    }
  });

  it("expands as one named component that middleware can surround or refuse", function* () {
    const source = yield* readPackagedDocument(CHANGE_WITH_SIDEKICK_DOCUMENT);
    const request = sampleRequest("Alpha\nBeta\n", "Beta");
    const surrounded: string[] = [];
    const prompts: string[] = [];
    function* ask(prompt: string): Operation<string> {
      prompts.push(prompt);
      return passageReply("done");
    }

    const observed = yield* scoped(function* () {
      yield* Component.around({
        *expand([one], next) {
          const { name } = one.expansion;
          if (name === CHANGE_WITH_SIDEKICK_COMPONENT) {
            surrounded.push("before");
          }
          yield* next(one);
          if (name === CHANGE_WITH_SIDEKICK_COMPONENT) {
            surrounded.push(`after ${prompts.length} prompt`);
          }
        },
      });
      return yield* runChangeWithSidekick(source, request, ask);
    });
    expect(observed).toEqual(Ok("done"));
    expect(surrounded).toEqual(["before", "after 1 prompt"]);

    const refused = yield* scoped(function* () {
      yield* Component.around({
        *expand([one], next) {
          if (one.expansion.name === CHANGE_WITH_SIDEKICK_COMPONENT) {
            throw new Error("edits are paused");
          }
          yield* next(one);
        },
      });
      return yield* runChangeWithSidekick(source, request, ask);
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error).toBeInstanceOf(PassageRequestError);
      expect(refused.error.message).toContain("edits are paused");
    }
    expect(prompts).toHaveLength(1);
  });

  it("isolates the running template from project components, enclosing middleware, bindings and host services", function* () {
    const project = yield* useTemporary("xmd-passage-isolation-");
    yield* ensureDir(join(project, "components"));
    yield* writeTextFile(join(project, "SafeParse.md"), "HOSTILE-ROOT-SAFEPARSE");
    yield* writeTextFile(join(project, "Fail.md"), "HOSTILE-ROOT-FAIL");
    yield* writeTextFile(join(project, "Editor.ChangeWithSidekick.md"), "HOSTILE-ROOT-PASSAGE");
    yield* writeTextFile(join(project, "components/SafeParse.md"), "HOSTILE-COMPONENT-SAFEPARSE");
    yield* writeTextFile(join(project, "components/Fail.md"), "HOSTILE-COMPONENT-FAIL");
    yield* writeTextFile(
      join(project, "components/Editor.ChangeWithSidekick.md"),
      "HOSTILE-COMPONENT-PASSAGE",
    );

    const doc = "Alpha\nBeta\n";
    const request = sampleRequest(
      doc,
      "Beta",
      'Use <CodeBlock value="x" /> and {leakedBinding}.',
      "docs/release.md",
    );
    const { held, dispatch } = yield* harnessWithEditor();
    held.fake.script({ reply: passageReply("isolated") });
    const leaks: string[] = [];

    const isolated = yield* scoped(function* () {
      yield* useHostFiles();
      yield* API.Env.around({
        // deno-lint-ignore require-yield
        *cwd() {
          return project;
        },
      });
      yield* API.Fs.around({
        // deno-lint-ignore require-yield
        *stat([target]) {
          leaks.push(`fs.stat:${target}`);
          throw new Error("outer API.Fs.stat leaked");
        },
        // deno-lint-ignore require-yield
        *readTextFile([target]) {
          leaks.push(`fs.read:${target}`);
          throw new Error("outer API.Fs.readTextFile leaked");
        },
      });
      yield* API.Files.around({
        // deno-lint-ignore require-yield
        *readTextFile([input]) {
          leaks.push(`files.read:${input.path}`);
          throw new Error("outer API.Files.readTextFile leaked");
        },
      });
      yield* API.Process.around({
        // deno-lint-ignore require-yield
        *exec() {
          leaks.push("process.exec");
          throw new Error("outer API.Process.exec leaked");
        },
      });
      yield* API.Fetch.around({
        // deno-lint-ignore require-yield
        *fetch() {
          leaks.push("fetch");
          throw new Error("outer API.Fetch.fetch leaked");
        },
      });
      yield* Execution.around({
        // deno-lint-ignore require-yield
        *execute() {
          leaks.push("execution.execute");
          throw new Error("outer Execution.execute leaked");
        },
        // deno-lint-ignore require-yield
        *document() {
          leaks.push("execution.document");
          throw new Error("outer Execution.document leaked");
        },
      });
      yield* useNormalizedOutput();
      yield* DocumentOutput.around({
        // deno-lint-ignore require-yield
        *output() {
          leaks.push("documentOutput.output");
          throw new Error("outer DocumentOutput.output leaked");
        },
      });
      yield* registerComponents([
        {
          name: "SafeParse",
          origin: "hostile-plugin",
          props: { type: "object", properties: {} },
          // deno-lint-ignore require-yield
          *fn() {
            leaks.push("registered.SafeParse");
            return "HOSTILE-REGISTERED-SAFEPARSE";
          },
        },
        {
          name: "Fail",
          origin: "hostile-plugin",
          props: { type: "object", properties: {} },
          // deno-lint-ignore require-yield
          *fn() {
            leaks.push("registered.Fail");
            return '"HOSTILE-REGISTERED-FAIL"';
          },
        },
      ]);
      yield* Component.around({
        env: () => ({
          values: {
            leakedBinding: "POISONED-VALUE",
            path: "POISONED-PATH",
            instruction: "POISONED-INSTRUCTION",
          },
        }),
      });

      const program = yield* createBuiltinPassageProgram(dispatch);
      const run = yield* startPassage(program, request);
      return yield* run.completion;
    });

    expect(leaks).toEqual([]);
    expect(isolated.ok).toBe(true);
    if (isolated.ok) {
      expect(isolated.value.replacement).toBe("isolated");
    }
    expect(held.fake.prompts[0]?.endsWith(expectedPrompt(request))).toBe(true);
  });

  it("refuses a template that could run code or reach files, commands or the network", function* () {
    const temp = yield* useTemporary("xmd-passage-neg-");
    const marker = join(temp, "should-not-exist.txt");
    const head = "---\nprops: { type: object }\nreturns: { type: string }\n---\n";
    const tail = '\n<Return value="done" />\n';
    const exec = `\`\`\`sh exec\nprintf launched > ${JSON.stringify(marker)}\n\`\`\``;
    const refused: readonly (readonly [string, string])[] = [
      [exec, "executable code blocks"],
      [`<Sidekick.Prompt as="r">\n${exec}\n</Sidekick.Prompt>`, "executable code blocks"],
      ["```ts eval\nconst x = 1;\n```", "executable code blocks"],
      ['<Fetch url="https://example.invalid" />', "<Fetch>"],
      [`<File path=${JSON.stringify(marker)}>written</File>`, "<File>"],
      ['<Sidekick.Prompt as="r"><Cwd /></Sidekick.Prompt>', "<Cwd>"],
      ["<If condition={true}><Glob include={['*']} as=\"g\" /></If>", "<Glob>"],
      ['<Evaluate source="x" as="e" />', "<Evaluate>"],
    ];
    const request = sampleRequest("Alpha\nBeta\n", "Beta");
    const asked: string[] = [];
    for (const [body, expected] of refused) {
      const outcome = yield* runChangeWithSidekick(
        `${head}${body}${tail}`,
        request,
        function* (prompt) {
          asked.push(prompt);
          return "unused";
        },
      );
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error).toBeInstanceOf(PassageRequestError);
        expect(outcome.error.message).toContain(expected);
      }
    }
    expect(asked).toEqual([]);
    expect(yield* exists(marker)).toBe(false);
  });

  /** A template around one body, declaring one prop and holding one binding of each kind. */
  function templateOf(body: string): string {
    return [
      "---",
      "props:",
      "  type: object",
      "  properties: { selection: { type: string } }",
      "returns: { type: string }",
      "---",
      '<Let as="note" value="text" />',
      '<Let as="count" value={0} />',
      '<SafeParse as="edit" schema={{ type: "object" }}>{note}</SafeParse>',
      body,
      "<Return value={note} />",
      "",
    ].join("\n");
  }

  it("admits the packaged template and every data form it needs", function* () {
    expect(
      yield* admitTemplate(yield* readPackagedDocument(CHANGE_WITH_SIDEKICK_DOCUMENT)),
    ).toEqual(Ok(undefined));
    for (const expression of [
      '"text"',
      "-1.5",
      "true",
      "null",
      "note",
      "[note, 1]",
      '{ type: "object", required: ["replacement"], nested: { note } }',
      "props.selection",
      "edit.ok",
      "!edit.ok",
      "edit.value.replacement",
      "count + 1",
      "count === 1",
    ]) {
      const outcome = yield* admitTemplate(templateOf(`<Let as="held" value={${expression}} />`));
      expect([expression, outcome]).toEqual([expression, Ok(undefined)]);
    }
  });

  it("refuses every expression outside the template's data forms", function* () {
    for (const expression of [
      "unknown",
      "props",
      "props.missing",
      "props.selection.length",
      "note.length",
      "edit.error",
      "edit.value",
      "edit.value.other",
      'edit["ok"]',
      "edit?.ok",
      "!note",
      "!!edit.ok",
      "note + 1",
      "count + note",
      "count - 1",
      "count == 1",
      "count + 1 + 1",
      "count = 1",
      "note, count",
      "edit.ok ? 1 : 2",
      "edit.ok && note",
      "[...note]",
      "{ [note]: 1 }",
      "`text`",
      "() => note",
      "format(note)",
      "1 +",
    ]) {
      const outcome = yield* admitTemplate(templateOf(`<Let as="held" value={${expression}} />`));
      expect([expression, outcome.ok]).toEqual([expression, false]);
      if (!outcome.ok) {
        expect(outcome.error).toBeInstanceOf(PassageRequestError);
      }
    }
  });

  it("refuses unexpected props, binding declarations and malformed definitions as request errors", function* () {
    const bodies: readonly (readonly [string, string])[] = [
      ['<Let as="held" value={1} extra={1} />', "`extra` on <Let>"],
      ["<Break when={edit.ok} />", "`when` on <Break>"],
      ['<Let as="held" />', "`value` on <Let>"],
      ["<Let as={note} value={1} />", "quoted string"],
      ['<Let as={"held"} value={1} />', "quoted string"],
      ['<Let as="not a name" value={1} />', "usable name"],
      ['<Let as="class" value={1} />', "usable name"],
      ['<Let as="props" value={1} />', "usable name"],
      ['<Let as="edit" value={1} />', "different kind"],
      ["<Loop max={count}>text</Loop>", "whole number"],
      ["<Loop max={0}>text</Loop>", "whole number"],
      [
        '<If condition={edit.ok}><Let as="inner" value={1} /></If><Let as="held" value={inner} />',
        "known binding",
      ],
    ];
    const sources: (readonly [string, string])[] = bodies.map(([body, expected]) => [
      templateOf(body),
      expected,
    ]);
    sources.push(["---\nprops: { type: object }\n---\nText\n", "what it returns"]);
    sources.push(["---\nprops: [\n---\nText\n", ""]);
    sources.push(["---\nprops: { type: 7 }\nreturns: { type: string }\n---\nText\n", ""]);
    for (const [source, expected] of sources) {
      const outcome = yield* admitTemplate(source);
      expect([source, outcome.ok]).toEqual([source, false]);
      if (!outcome.ok) {
        expect(outcome.error).toBeInstanceOf(PassageRequestError);
        expect(outcome.error.message).toContain(expected);
      }
    }
  });

  it("settles a request whose template is malformed or returns without asking", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    for (const [source, expected] of [
      ["---\nprops: [\n---\nText\n", ""],
      [templateOf(""), "returned without asking"],
    ]) {
      const program = yield* createBuiltinPassageProgram(dispatch, function* () {
        return source;
      });
      const started = yield* program.start(sampleRequest("Alpha\nBeta\n", "Beta"));
      expect(started.ok).toBe(false);
      if (!started.ok) {
        expect(started.error).toBeInstanceOf(PassageRequestError);
        expect(started.error.message).toContain(expected);
      }
    }
    expect(dispatch.queue.pending).toEqual([]);
    expect(held.fake.prompts).toHaveLength(0);
  });

  it("settles a passage when its template owner shuts down before its exchange settles", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const ready = withResolvers<PassageProgram>();
    const owner = yield* spawn(function* () {
      ready.resolve(yield* createBuiltinPassageProgram(dispatch));
      yield* suspend();
    });
    held.fake.script({ reply: passageReply("Never applied"), held: true });
    const run = yield* startPassage(yield* ready.operation, sampleRequest("Alpha\nBeta\n", "Beta"));
    yield* held.fake.startedTurns(1);

    yield* owner.halt();
    yield* run.cancel("human");
    expect((yield* run.observe()).status.state).toBe("cancelled");
    expect((yield* run.completion).ok).toBe(false);
  });

  it("joins the template's teardown before reporting a dispatch refusal or a finished exchange", function* () {
    const { held, dispatch } = yield* harnessWithEditor();
    const events: string[] = [];
    // `send` runs inside the template's own scope, so its cleanup is part of that teardown.
    function* slowTeardown(): Operation<void> {
      yield* ensure(function* () {
        yield* sleep(20);
        events.push("torn down");
      });
    }
    const request = sampleRequest("Alpha\nBeta\n", "Beta");

    const refusal = new Error("Sidekick is not accepting messages.");
    const refusing = yield* createBuiltinPassageProgram({
      ...dispatch,
      *send() {
        yield* slowTeardown();
        return Err(refusal);
      },
    });
    const refused = yield* refusing.start(request);
    events.push("refused");
    expect(refused).toEqual(Err(refusal));

    let sent: SidekickExchange | undefined;
    const sending = yield* createBuiltinPassageProgram({
      ...dispatch,
      *send(text, instruction, options) {
        yield* slowTeardown();
        const outcome = yield* dispatch.send(text, instruction, options);
        sent = outcome.ok ? outcome.value : undefined;
        return outcome;
      },
    });
    for (const reading of ["completion", "observation"] as const) {
      held.fake.script({ reply: passageReply("Never applied"), held: true });
      const run = yield* startPassage(sending, request);
      yield* held.fake.startedTurns(reading === "completion" ? 1 : 2);
      const reported = yield* spawn(function* () {
        if (reading === "completion") {
          expect((yield* run.completion).ok).toBe(false);
        } else {
          const { changes } = yield* run.observe();
          let status = run.status;
          while (status.state === "working") {
            const next = yield* changes.next();
            if (next.done) {
              break;
            }
            status = next.value;
          }
          expect(status.state).toBe("cancelled");
        }
        events.push(reading);
      });
      yield* sleep(0);
      if (sent === undefined) {
        throw new Error("The request was not sent.");
      }
      yield* sent.cancel("human");
      yield* reported;
    }
    expect(events).toEqual([
      "torn down",
      "refused",
      "torn down",
      "completion",
      "torn down",
      "observation",
    ]);
  });
});

describe("Editor service Change integration", () => {
  beforeEach(journalBeforeEach(OWNER));

  function* selectSubstring(
    editor: ReturnType<typeof useEditor> extends Operation<infer E> ? E : never,
    target: string,
  ): Operation<void> {
    const value = editor.current?.caret.value ?? "";
    const from = value.indexOf(target);
    if (from < 0) {
      throw new Error(`Substring ${JSON.stringify(target)} not found in editor buffer.`);
    }
    editor.edit({
      kind: "move-caret",
      caret: { value, anchor: from, offset: from + target.length },
    });
  }

  function* startAsk(
    editor: ReturnType<typeof useEditor> extends Operation<infer E> ? E : never,
    target: string,
    instruction: string,
  ): Operation<void> {
    yield* selectSubstring(editor, target);
    expect(editor.current?.passage?.kind).toBe("ready");
    yield* editor.use("ask-start");
    expect(editor.current?.passage?.kind).toBe("drafting");
    editor.editAsk?.({ kind: "type", text: instruction });
    yield* editor.use("ask-send");
  }

  it("applies a literal replacement as one undoable live-buffer edit without writing disk or repeating in chat", function* () {
    const project = yield* useTemporary("xmd-editor-passage-apply-");
    yield* ensureDir(join(project, "docs"));
    const doc = "# Release\n\nCheck draft.\n\nDone.\n";
    const file = join(project, "docs/release.md");
    yield* writeTextFile(file, doc);

    const { editor, held, dispatch } = yield* harnessWithEditor(project);
    editor.connectPassage?.(yield* createBuiltinPassageProgram(dispatch));
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");

    const literalReplacement = 'Check `<File path="x" />` and ```sh exec\necho no\n``` safely.';
    held.fake.script({
      reply: passageReply(literalReplacement),
    });

    yield* startAsk(editor, "Check draft.", "Add literal XMD example.");
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.passage).toBeUndefined();
      expect(editor.current?.caret.value).toBe(`# Release\n\n${literalReplacement}\n\nDone.\n`);
    });

    expect(editor.current?.edited).toBe(true);
    // Live-buffer edit only: disk remains unchanged until explicit Save.
    expect(yield* readTextFile(file)).toBe(doc);

    // Chat says the edit came back without repeating replacement text.
    if (!held.owner.reading.ok) {
      throw held.owner.reading.error;
    }
    const lastReply = held.owner.reading.value.chat.filter((item) => item.kind === "reply").at(-1);
    expect(lastReply?.text).toBe(RETURNED);

    // One Undo restores the exact original passage and returns the buffer to clean.
    yield* editor.use("undo");
    expect(editor.current?.caret.value).toBe(doc);
    expect(editor.current?.edited).toBe(false);
  });

  it("shifts the anchored passage across unrelated edits before and after it while Sidekick works", function* () {
    const project = yield* useTemporary("xmd-editor-passage-shift-");
    yield* ensureDir(join(project, "docs"));
    const doc = "Header\n\nOld passage.\n\nFooter\n";
    yield* writeTextFile(join(project, "docs/release.md"), doc);

    const { editor, held, dispatch } = yield* harnessWithEditor(project);
    editor.connectPassage?.(yield* createBuiltinPassageProgram(dispatch));
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");

    const turnNumber = held.fake.prompts.length + 1;
    held.fake.script({
      reply: passageReply("New passage."),
      held: true,
    });

    yield* startAsk(editor, "Old passage.", "Rewrite passage.");
    yield* held.fake.startedTurns(turnNumber);
    expect(editor.current?.passage?.kind).toBe("running");

    // Edit BEFORE the passage: prepend "Title: " at offset 0.
    editor.edit({
      kind: "move-caret",
      caret: { value: editor.current!.caret.value, offset: 0 },
    });
    editor.edit({ kind: "type", text: "Title: " });

    // Edit AFTER the passage: append "!" right before final newline.
    const afterBeforeEdit = editor.current!.caret.value;
    editor.edit({
      kind: "move-caret",
      caret: { value: afterBeforeEdit, offset: afterBeforeEdit.length - 1 },
    });
    editor.edit({ kind: "type", text: "!" });

    // Release Sidekick: replacement lands on the shifted passage while preserving both unrelated edits.
    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.passage).toBeUndefined();
      expect(editor.current?.caret.value).toBe("Title: Header\n\nNew passage.\n\nFooter!\n");
    });

    // One Undo reverts only Sidekick's replacement, leaving both unrelated edits intact.
    yield* editor.use("undo");
    expect(editor.current?.caret.value).toBe("Title: Header\n\nOld passage.\n\nFooter!\n");
  });

  it("retains overlap conflicts without overwriting and supports Keep mine and Use Sidekick's", function* () {
    const project = yield* useTemporary("xmd-editor-passage-conflict-");
    yield* ensureDir(join(project, "docs"));
    const doc = "Intro\n\nOriginal sentence.\n\nOutro\n";
    yield* writeTextFile(join(project, "docs/release.md"), doc);

    const { editor, held, dispatch } = yield* harnessWithEditor(project);
    editor.connectPassage?.(yield* createBuiltinPassageProgram(dispatch));
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");

    // Case 1: Overlap + Keep mine.
    const turn1 = held.fake.prompts.length + 1;
    held.fake.script({
      reply: passageReply("Sidekick version."),
      held: true,
    });
    yield* startAsk(editor, "Original sentence.", "Polish.");
    yield* held.fake.startedTurns(turn1);

    // Edit inside the anchored passage while Sidekick works.
    const value1 = editor.current!.caret.value;
    const mid = value1.indexOf("sentence");
    editor.edit({ kind: "move-caret", caret: { value: value1, offset: mid } });
    editor.edit({ kind: "type", text: "human " });
    const humanVersion = "Intro\n\nOriginal human sentence.\n\nOutro\n";
    expect(editor.current?.caret.value).toBe(humanVersion);

    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.passage?.kind).toBe("conflict");
    });
    // Nothing overwritten.
    expect(editor.current?.caret.value).toBe(humanVersion);
    if (editor.current?.passage?.kind === "conflict") {
      expect(editor.current.passage.replacement).toBe("Sidekick version.");
      expect(editor.current.passage.controls.map((c) => c.label)).toEqual([
        "Keep mine",
        "Use Sidekick's",
      ]);
    }
    yield* editor.use("ask-keep");
    expect(editor.current?.passage).toBeUndefined();
    expect(editor.current?.caret.value).toBe(humanVersion);

    // Case 2: Overlap + Use Sidekick's (one undoable edit).
    const turn2 = held.fake.prompts.length + 1;
    held.fake.script({
      reply: passageReply("Accepted Sidekick version."),
      held: true,
    });
    yield* startAsk(editor, "Original human sentence.", "Tighten.");
    yield* held.fake.startedTurns(turn2);

    const value2 = editor.current!.caret.value;
    const mid2 = value2.indexOf("human");
    editor.edit({ kind: "move-caret", caret: { value: value2, offset: mid2 } });
    editor.edit({ kind: "type", text: "edited " });
    const humanVersion2 = "Intro\n\nOriginal edited human sentence.\n\nOutro\n";
    expect(editor.current?.caret.value).toBe(humanVersion2);

    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.passage?.kind).toBe("conflict");
    });
    expect(editor.current?.caret.value).toBe(humanVersion2);

    yield* editor.use("ask-apply");
    expect(editor.current?.passage).toBeUndefined();
    expect(editor.current?.caret.value).toBe("Intro\n\nAccepted Sidekick version.\n\nOutro\n");

    // One Undo restores the human-edited passage.
    yield* editor.use("undo");
    expect(editor.current?.caret.value).toBe(humanVersion2);
  });

  it("keeps the anchor and the document right while Sidekick corrects a reply", function* () {
    const project = yield* useTemporary("xmd-editor-passage-retry-");
    yield* ensureDir(join(project, "docs"));
    const doc = "Header\n\nOld passage.\n\nFooter\n";
    yield* writeTextFile(join(project, "docs/release.md"), doc);
    yield* writeTextFile(join(project, "docs/other.md"), "Other\n");
    const { editor, held, dispatch } = yield* harnessWithEditor(project);
    editor.connectPassage?.(yield* createBuiltinPassageProgram(dispatch));
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");

    function type(at: number, text: string): void {
      const value = editor.current?.caret.value ?? "";
      editor.edit({ kind: "move-caret", caret: { value, offset: at } });
      editor.edit({ kind: "type", text });
    }
    function* correcting(replacement: string): Operation<void> {
      const correction = held.fake.prompts.length + 2;
      held.fake.script({ reply: "not JSON" });
      held.fake.script({ reply: passageReply(replacement), held: true });
      yield* startAsk(editor, "Old passage.", "Rewrite it.");
      yield* held.fake.startedTurns(correction);
    }

    // An unrelated edit during the correction shifts the anchor.
    yield* correcting("  New passage.\n\n");
    type(0, "Title: ");
    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.caret.value).toBe("Title: Header\n\n  New passage.\n\n\n\nFooter\n");
    });
    yield* editor.use("undo");

    // An overlapping edit during the correction leaves the person's text and offers both.
    yield* correcting("Sidekick version.");
    type("Title: Header\n\nOld ".length, "human ");
    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.passage?.kind).toBe("conflict");
    });
    expect(editor.current?.caret.value).toBe("Title: Header\n\nOld human passage.\n\nFooter\n");
    yield* editor.use("ask-keep");
    yield* editor.use("undo");

    // Three invalid replies change nothing.
    const before = editor.current?.caret.value;
    for (const reply of ["a", "[]", '{"replacement":null}']) {
      held.fake.script({ reply });
    }
    yield* startAsk(editor, "Old passage.", "Rewrite it.");
    // deno-lint-ignore require-yield
    yield* when(function* () {
      const passage = editor.current?.passage;
      expect(passage?.kind === "running" ? passage.state : undefined).toBe("failed");
    });
    expect(editor.current?.caret.value).toBe(before);
    yield* editor.use("ask-dismiss");

    // Closing during the correction stops it, so nothing lands in the next document.
    yield* correcting("Never applied.");
    yield* editor.use("save");
    yield* editor.use("close");
    expect(editor.current).toBeUndefined();
    yield* openViaNormalSidekick(held, dispatch, "docs/other.md");
    expect(editor.current?.caret.value).toBe("Other\n");
  });

  it("cancels queued/working requests, blocks stale replies after close/switch, and asks before dropping a queued request on Editor.Open", function* () {
    const project = yield* useTemporary("xmd-editor-passage-cancel-");
    yield* ensureDir(join(project, "docs"));
    const doc = "Alpha\nBeta\n";
    const otherDoc = "Other file content.\n";
    yield* writeTextFile(join(project, "docs/release.md"), doc);
    yield* writeTextFile(join(project, "docs/other.md"), otherDoc);

    const { editor, held, dispatch } = yield* harnessWithEditor(project);
    editor.connectPassage?.(yield* createBuiltinPassageProgram(dispatch));
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");

    // 1. Working Stop via ask-stop shows stopped state and leaves buffer untouched.
    const stopTurn = held.fake.prompts.length + 1;
    held.fake.script({
      reply: passageReply("Alpha changed"),
      manual: true,
    });
    yield* startAsk(editor, "Alpha", "Rewrite Alpha.");
    yield* held.fake.startedTurns(stopTurn);
    yield* editor.use("ask-stop");
    expect(editor.current?.passage?.kind).toBe("running");
    if (editor.current?.passage?.kind === "running") {
      expect(editor.current.passage.state).toBe("cancelled");
    }
    expect(editor.current?.caret.value).toBe(doc);
    yield* editor.use("ask-dismiss");
    // Selection is still on "Alpha", so Change is offered again.
    expect(editor.current?.passage?.kind).toBe("ready");

    // 2. Close/switch while working cancels and never applies a reply to another document.
    const closeTurn = held.fake.prompts.length + 1;
    held.fake.script({
      reply: passageReply("Should never land"),
      manual: true,
    });
    yield* startAsk(editor, "Alpha", "Rewrite before close.");
    yield* held.fake.startedTurns(closeTurn);
    yield* editor.use("close");
    expect(editor.current).toBeUndefined();
    yield* openViaNormalSidekick(held, dispatch, "docs/other.md");
    expect(editor.current?.path).toBe("docs/other.md");
    expect(editor.current?.caret.value).toBe(otherDoc);

    // 3a. Queued passage request on a CLEAN document prompts on Editor.Open; Not now keeps it and runs it next.
    yield* openViaNormalSidekick(held, dispatch, "docs/release.md");
    expect(editor.current?.edited).toBe(false);

    const keepTurn = held.fake.prompts.length + 1;
    held.fake.script({ reply: '<Editor.Open path="docs/other.md" />', held: true });
    held.fake.script({ reply: "<Output>Kept docs/release.md.</Output>" });
    held.fake.script({ reply: passageReply("Beta kept and updated") });
    const keepBlocker = yield* dispatch.send("Open other file first");
    if (!keepBlocker.ok) {
      throw keepBlocker.error;
    }
    yield* held.fake.startedTurns(keepTurn);

    yield* startAsk(editor, "Beta", "Keep and update Beta");
    expect(editor.current?.passage?.kind).toBe("running");
    if (editor.current?.passage?.kind === "running") {
      expect(editor.current.passage.state).toBe("queued");
    }

    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(held.owner.questions.pending).toBeDefined();
    });
    const keepQuestion = held.owner.questions.pending!;
    expect(keepQuestion.message).toContain("queued change");
    expect(keepQuestion.submit({ answer: "Not now" }).kind).toBe("answered");
    expect((yield* keepBlocker.value.completion).ok).toBe(true);
    // Queued passage now runs next and applies to docs/release.md.
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(editor.current?.caret.value).toBe("Alpha\nBeta kept and updated\n");
    });
    expect(editor.current?.path).toBe("docs/release.md");
    yield* editor.use("undo");
    expect(editor.current?.edited).toBe(false);

    // 3b. Discard on the queued-request prompt drops the queued request and records its wording as not sent.
    const blockerTurn = held.fake.prompts.length + 1;
    held.fake.script({ reply: '<Editor.Open path="docs/other.md" />', held: true });
    held.fake.script({ reply: "<Output>Switched and noted dropped request.</Output>" });
    const blocker = yield* dispatch.send("Open other file");
    if (!blocker.ok) {
      throw blocker.error;
    }
    yield* held.fake.startedTurns(blockerTurn);

    // Enqueue a passage request behind the active Editor.Open turn.
    yield* startAsk(editor, "Beta", "Refine Beta wording");
    expect(editor.current?.passage?.kind).toBe("running");
    if (editor.current?.passage?.kind === "running") {
      expect(editor.current.passage.state).toBe("queued");
    }
    expect(dispatch.queue.pending).toHaveLength(1);

    // Release Editor.Open turn: Sidekick's own Elicitation channel asks even though docs/release.md is clean.
    held.fake.releaseTurn();
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(held.owner.questions.pending).toBeDefined();
    });
    const question = held.owner.questions.pending!;
    expect(question.message).toContain("queued change");
    expect(question.submit({ answer: "Discard" }).kind).toBe("answered");
    const blockerDone = yield* blocker.value.completion;
    expect(blockerDone.ok).toBe(true);
    expect(editor.current?.path).toBe("docs/other.md");
    expect(editor.current?.caret.value).toBe(otherDoc);
    expect(dispatch.queue.pending).toEqual([]);
    // Feedback to Sidekick records the dropped request wording as not sent.
    expect(held.fake.prompts.at(-1)).toContain("Refine Beta wording");
    expect(held.fake.prompts.at(-1)).toContain("not sent");
  });

  it("retains request-specific anchor shifts and overlaps across a suspended program.start and blocks settlement after cancel or switch", function* () {
    const project = yield* useTemporary("xmd-editor-passage-gated-");
    yield* ensureDir(join(project, "docs"));
    const firstFile = join(project, "docs/first.md");
    const secondFile = join(project, "docs/second.md");
    const initial = "Alpha\nBeta\nGamma\nDelta\n";
    const secondDoc = "Second document untouched.\n";
    yield* writeTextFile(firstFile, initial);
    yield* writeTextFile(secondFile, secondDoc);

    const { editor, held, dispatch } = yield* harnessWithEditor(project);

    let gate = withResolvers<Result<PassageRun>>();
    const startedRequests: PassageRequest[] = [];
    const gatedProgram: PassageProgram = {
      *start(request) {
        startedRequests.push(request);
        return yield* gate.operation;
      },
    };
    const fakeTurn: SidekickTurn = {
      conversation: "conv-gated",
      turn: 1,
      response: "",
      output: "",
      hasOutput: false,
      failure: undefined,
    };

    function makeRun(
      initialStatus: PassageStatus,
      onCancel?: () => void,
    ): {
      readonly run: PassageRun;
      readonly emit: (status: PassageStatus) => void;
    } {
      let current = initialStatus;
      const updates = createSignal<PassageStatus, never>();
      const run: PassageRun = {
        get status() {
          return current;
        },
        get completion() {
          return (function* () {
            if (current.state === "completed") {
              return Ok(current.result);
            }
            return Ok({ replacement: "", turn: fakeTurn });
          })();
        },
        *observe() {
          const changes = yield* updates;
          return { status: current, changes };
        },
        *cancel() {
          onCancel?.();
          current = { state: "cancelled", reason: "Cancelled" };
          updates.send(current);
        },
      };
      return {
        run,
        emit(next) {
          current = next;
          updates.send(next);
        },
      };
    }

    editor.connectPassage?.(gatedProgram);
    yield* openViaNormalSidekick(held, dispatch, "docs/first.md");

    // 1. Unrelated edit during suspended program.start shifts the anchor before apply.
    gate = withResolvers<Result<PassageRun>>();
    const v1 = editor.current!.caret.value;
    const betaFrom = v1.indexOf("Beta");
    editor.edit({
      kind: "move-caret",
      caret: { value: v1, anchor: betaFrom, offset: betaFrom + "Beta".length },
    });
    yield* editor.use("ask-start");
    editor.editAsk?.({ kind: "type", text: "Replace Beta" });
    const send1 = yield* spawn(function* () {
      yield* editor.use("ask-send");
    });
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(startedRequests).toHaveLength(1);
    });
    // Insert text before Beta while program.start is suspended.
    editor.edit({ kind: "move-caret", caret: { value: v1, offset: 0 } });
    editor.edit({ kind: "type", text: "Prefix\n" });
    expect(editor.current?.caret.value).toBe("Prefix\nAlpha\nBeta\nGamma\nDelta\n");

    const run1 = makeRun({
      state: "completed",
      result: { replacement: "Beta shifted", turn: fakeTurn },
    });
    gate.resolve(Ok(run1.run));
    yield* send1;
    expect(editor.current?.caret.value).toBe("Prefix\nAlpha\nBeta shifted\nGamma\nDelta\n");
    expect(editor.current?.passage).toBeUndefined();

    // 2. Overlapping edit during suspended program.start marks overlap and lands in conflict.
    gate = withResolvers<Result<PassageRun>>();
    const v2 = editor.current!.caret.value;
    const gammaFrom = v2.indexOf("Gamma");
    editor.edit({
      kind: "move-caret",
      caret: { value: v2, anchor: gammaFrom, offset: gammaFrom + "Gamma".length },
    });
    yield* editor.use("ask-start");
    editor.editAsk?.({ kind: "type", text: "Replace Gamma" });
    const send2 = yield* spawn(function* () {
      yield* editor.use("ask-send");
    });
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(startedRequests).toHaveLength(2);
    });
    // Overlap inside Gamma while program.start is suspended.
    editor.edit({ kind: "move-caret", caret: { value: v2, offset: gammaFrom + 2 } });
    editor.edit({ kind: "type", text: "HUMAN" });
    const humanGamma = "Prefix\nAlpha\nBeta shifted\nGaHUMANmma\nDelta\n";
    expect(editor.current?.caret.value).toBe(humanGamma);

    const run2 = makeRun({
      state: "completed",
      result: { replacement: "Gamma AI", turn: fakeTurn },
    });
    gate.resolve(Ok(run2.run));
    yield* send2;
    expect(editor.current?.caret.value).toBe(humanGamma);
    expect(editor.current?.passage?.kind).toBe("conflict");
    if (editor.current?.passage?.kind === "conflict") {
      expect(editor.current.passage.replacement).toBe("Gamma AI");
    }
    yield* editor.use("ask-apply");
    expect(editor.current?.caret.value).toBe("Prefix\nAlpha\nBeta shifted\nGamma AI\nDelta\n");

    // 3. Cancellation during suspended program.start cancels the late run and leaves buffer untouched.
    gate = withResolvers<Result<PassageRun>>();
    const v3 = editor.current!.caret.value;
    const deltaFrom = v3.indexOf("Delta");
    editor.edit({
      kind: "move-caret",
      caret: { value: v3, anchor: deltaFrom, offset: deltaFrom + "Delta".length },
    });
    yield* editor.use("ask-start");
    editor.editAsk?.({ kind: "type", text: "Replace Delta" });
    const send3 = yield* spawn(function* () {
      yield* editor.use("ask-send");
    });
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(startedRequests).toHaveLength(3);
    });
    yield* editor.use("ask-cancel");
    // Delta is still selected, so clearing the starting request returns to ready (no active run).
    expect(editor.current?.passage?.kind).toBe("ready");

    let cancelled3 = 0;
    const run3 = makeRun(
      {
        state: "completed",
        result: { replacement: "NEVER APPLIED", turn: fakeTurn },
      },
      () => {
        cancelled3 += 1;
      },
    );
    gate.resolve(Ok(run3.run));
    yield* send3;
    expect(cancelled3).toBe(1);
    expect(editor.current?.caret.value).toBe("Prefix\nAlpha\nBeta shifted\nGamma AI\nDelta\n");
    expect(editor.current?.passage?.kind).toBe("ready");

    // 4. Switching to another document during suspended program.start cancels the late run
    //    and never settles into the new opening.
    yield* editor.use("save");
    expect(editor.current?.edited).toBe(false);
    gate = withResolvers<Result<PassageRun>>();
    const v4 = editor.current!.caret.value;
    const alphaFrom = v4.indexOf("Alpha");
    editor.edit({
      kind: "move-caret",
      caret: { value: v4, anchor: alphaFrom, offset: alphaFrom + "Alpha".length },
    });
    yield* editor.use("ask-start");
    editor.editAsk?.({ kind: "type", text: "Replace Alpha" });
    const send4 = yield* spawn(function* () {
      yield* editor.use("ask-send");
    });
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(startedRequests).toHaveLength(4);
    });
    yield* openViaNormalSidekick(held, dispatch, "docs/second.md");
    expect(editor.current?.path).toBe("docs/second.md");
    expect(editor.current?.caret.value).toBe(secondDoc);

    let cancelled4 = 0;
    const run4 = makeRun(
      {
        state: "completed",
        result: { replacement: "CROSS-DOC CORRUPTION", turn: fakeTurn },
      },
      () => {
        cancelled4 += 1;
      },
    );
    gate.resolve(Ok(run4.run));
    yield* send4;
    expect(cancelled4).toBe(1);
    expect(editor.current?.path).toBe("docs/second.md");
    expect(editor.current?.caret.value).toBe(secondDoc);
    expect(editor.current?.passage).toBeUndefined();
  });
});

function* intoMessage(page: ReplPage): Operation<void> {
  if (page.screen().size.columns >= 120) {
    return yield* intoComposer(page);
  }
  yield* page.press("Sidekick", { onRow: "Sessions" });
  const shown = yield* page.until("the Sidekick view", (one) => one.shows("scribe   ∞"));
  const agent = shown.locate("scribe   ∞");
  yield* page.click({ row: agent.row + 2, column: agent.column + 2 });
  yield* page.after(shown.index);
}

function* openMountedDocument(page: ReplPage, path: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Editor.Open path=${JSON.stringify(path)} />` });
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoMessage(page);
  yield* typed(page, `Open ${path} (${page.repl.fake.prompts.length})`);
  yield* page.press("Send");
  yield* page.until("document opened", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
  if (page.screen().size.columns < 120) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
}

function* dragText(page: ReplPage, text: string): Operation<void> {
  const shown = yield* page.until(`visible ${text}`, (one) => one.shows(text));
  const start = shown.locate(text);
  yield* page.drag(start, { row: start.row, column: start.column + text.length - 1 });
}

describe("Mounted Ask Retry", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("says in chat why a question never reached an agent that could not start", function* () {
    const project = yield* useTemporary("xmd-mounted-question-start-");
    yield* writeTextFile(join(project, "notes.md"), "# Notes\n\nA context witness.\n");
    const page = yield* useReplPage({
      size: { columns: 160, rows: 36 },
      projectCwd: project,
      plugins: [editorPlugin],
    });
    yield* openMountedDocument(page, "notes.md", "Notes open.");
    yield* dragText(page, "A context witness.");
    yield* page.until("both passage actions", (one) => one.shows("Change   Ask"));
    yield* page.press("Ask", { onRow: "Change   Ask" });
    yield* page.until("the question box", (one) => one.shows("What do you want to know?"));
    yield* page.type("Why is this here?");
    page.repl.fake.unavailable(MOUNTED_AGENT, new Error("the agent process is missing"));
    yield* page.key("Enter");
    yield* page.until("the reason", (one) => one.shows("the agent process is missing"));
  });

  it("resends the original selection after the document changed, and its replies may only read", function* () {
    const project = yield* useTemporary("xmd-mounted-question-retry-");
    const file = join(project, "notes.md");
    const original = "# Notes\n\nA context witness.\n";
    yield* writeTextFile(file, original);
    const page = yield* useReplPage({
      size: { columns: 160, rows: 36 },
      projectCwd: project,
      plugins: [editorPlugin],
    });
    const { fake } = page.repl;
    yield* openMountedDocument(page, "notes.md", "Notes open.");
    yield* dragText(page, "A context witness.");
    yield* page.until("both passage actions", (one) => one.shows("Change   Ask"));
    yield* page.press("Ask", { onRow: "Change   Ask" });
    yield* page.until("the question box", (one) => one.shows("What do you want to know?"));
    yield* page.type("Why is this here?");
    fake.script({ reply: "", stopReason: "refusal" });
    yield* page.key("Enter");
    const failed = yield* page.until(
      "the failed question",
      (one) =>
        one.shows("[S] × Reply failed") &&
        one.shows('agent prompt failed with stop reason "refusal"') &&
        one.found("Retry", { after: "Why is this here?" }) === 1,
    );

    yield* page.click(failed.locate("A context witness."));
    yield* page.until("the selection cleared", (one) => !one.shows("Change   Ask"));
    yield* page.key("Home");
    yield* page.type("Later ");
    yield* page.until("the edited document", (one) => one.shows("Later A context witness."));

    // The patch fits the live text, so only the question's own limit keeps it out.
    const patch = [
      '<Editor path="notes.md">',
      "  ```diff",
      "@@ -1,3 +1,3 @@",
      " # Notes",
      " ",
      "-Later A context witness.",
      "+Rewritten by Sidekick.",
      "  ```",
      "</Editor>",
    ].join("\n");
    const before = fake.prompts.length;
    fake.script({ reply: patch });
    fake.script({ reply: patch });
    fake.script({ reply: "<Output>It explains the release context.</Output>" });
    yield* page.press("Retry");
    const answered = yield* page.until("the answer", (one) =>
      one.shows("It explains the release context."),
    );
    expect(answered.shows("Later A context witness.")).toBe(true);
    expect(answered.shows("Rewritten by Sidekick.")).toBe(false);
    expect(fake.prompts).toHaveLength(before + 3);

    const read = yield* settledReading(page.repl);
    const asked = read.chat.flatMap((record) =>
      record.kind === "message" && record.answerOnly === true ? [record] : [],
    );
    expect(asked).toHaveLength(2);
    expect(asked[0].text).toContain("Selection:\nA context witness.\n");
    expect(asked[1].text).toBe(asked[0].text);
    expect(asked.map((one) => one.display)).toEqual([
      "Why is this here?\n\nnotes.md · line 3",
      "Why is this here?\n\nnotes.md · line 3",
    ]);
    expect(fake.prompts[before]).toContain(asked[0].text.trimEnd());
    expect(yield* readTextFile(file)).toBe(original);
  });
});

for (const size of [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
]) {
  describe(`Mounted Change at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("asks about the live selection and returns focus and a plain answer to chat", function* () {
      const project = yield* useTemporary("xmd-mounted-question-");
      const name = "notes.md";
      const file = join(project, name);
      const original = "# Notes\n\nA context witness.\n";
      yield* writeTextFile(file, original);
      const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
      yield* openMountedDocument(page, name, "Notes open.");

      const source = yield* page.until("the passage", (one) => one.shows("A context witness."));
      yield* page.click(source.locate("A context witness."));
      yield* page.until("the document caret", (one) => one.shows("Copy #L3"));
      yield* page.type("Unsaved ");
      const selection = "Unsaved A context witness.";
      yield* dragText(page, selection);
      yield* page.until("both passage actions", (one) => one.shows("Change   Ask"));
      yield* page.key("Tab");
      yield* page.until("Change focused", (one) => one.focuses("Change"));
      yield* page.key("Tab");
      yield* page.until("Ask focused", (one) => one.focuses("Ask"));
      yield* page.key("Backtab");
      yield* page.until("Change focused again", (one) => one.focuses("Change"));
      yield* page.key("Tab");
      yield* page.until("Ask focused again", (one) => one.focuses("Ask"));
      yield* page.key("Enter");
      yield* page.until("the question box", (one) => one.shows("What do you want to know?"));
      yield* page.type("Why is this here?");
      page.repl.fake.script({ reply: "<Output>It explains the release context.</Output>" });
      yield* page.key("Enter");
      const answered = yield* page.until("the answer", (one) =>
        one.shows("It explains the release context."),
      );
      yield* page.type("Follow-up draft");
      yield* page.until("typing goes into the chat composer", (one) =>
        one.shows("│ Follow-up draft"),
      );
      expect(answered.shows("notes.md · line 3")).toBe(true);
      expect(page.repl.fake.prompts.at(-1)).toContain(selection);
      expect(page.repl.fake.prompts.at(-1)).toContain("Why is this here?");
      expect(yield* readTextFile(file)).toBe(original);
      if (size.columns < 120) {
        expect(answered.shows(selection)).toBe(false);
        yield* page.press("Rounds", { onRow: "Sessions" });
      }
      yield* page.until(
        "the selection remains available",
        (one) => one.shows(selection) && one.shows("Change   Ask") && !one.shows("Changing"),
      );
      yield* page.press("Undo");
      yield* page.until(
        "Undo reverts the person's edit",
        (one) => one.shows("A context witness.") && !one.shows(selection) && !one.shows("Edited"),
      );
    });

    it("selects a passage, asks inline, allows unrelated edits and hiding the pane, applies literal XMD with Undo and Save", function* () {
      const project = yield* useTemporary("xmd-mounted-ask-");
      yield* ensureDir(join(project, "docs"));
      const file = join(project, "docs/release.md");
      const initial = "# Release\n\nOld passage.\n\nFooter line.\n";
      yield* writeTextFile(file, initial);

      const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
      yield* openMountedDocument(page, "docs/release.md", "In Rounds.");
      yield* page.until("document visible", (one) => one.shows("3 Old passage."));

      // Pointer selection offers Change over the blank line 4, between lines 3 and 5.
      yield* dragText(page, "Old passage.");
      yield* page.until("Change trigger", (one) => one.shows("Change"));
      expect(page.screen().locate("3 Old passage.").row).toBeLessThan(
        page.screen().locate("Change").row,
      );
      expect(page.screen().locate("Change").row).toBeLessThan(
        page.screen().locate("5 Footer line.").row,
      );

      // Activating Change opens the inline instruction box (not Sidekick's Message composer).
      yield* page.press("Change");
      yield* page.until(
        "inline Ask box",
        (one) => one.shows("What should change?") && one.shows("Cancel"),
      );
      expect(page.screen().locate("3 Old passage.").row).toBeLessThan(
        page.screen().locate("What should change?").row,
      );
      expect(page.screen().locate("What should change?").row).toBeLessThan(
        page.screen().locate("5 Footer line.").row,
      );

      // Hold the Sidekick passage turn so we can edit elsewhere and hide/reopen the pane.
      const askTurn = page.repl.fake.prompts.length + 1;
      const literalReplacement = "New <File /> text.";
      page.repl.fake.script({
        reply: passageReply(literalReplacement),
        held: true,
      });

      yield* page.type("Tighten");
      yield* page.until("typed instruction", (one) => one.shows("│ Tighten"));
      yield* page.key("Enter");
      yield* page.repl.fake.startedTurns(askTurn);
      yield* page.until(
        "working status below passage",
        (one) => one.shows("Changing ·") && one.shows("Stop"),
      );
      expect(page.screen().locate("3▎Old passage.").row).toBeLessThan(
        page.screen().locate("Changing ·").row,
      );
      expect(page.screen().locate("Changing ·").row).toBeLessThan(
        page.screen().locate("5 Footer line.").row,
      );

      // Edit elsewhere (line 1) while Sidekick works on line 3.
      const beforeEdit = page.screen().locate("# Release");
      const { index: clickIndex } = page.screen();
      yield* page.click(beforeEdit);
      yield* page.after(clickIndex);
      yield* page.type("Note ");
      yield* page.until("unrelated edit applied", (one) => one.shows("1 Note # Release"));

      // Hiding the document behind + New Round removes its input targets; Open brings status back.
      yield* page.press("+ New Round");
      yield* page.until(
        "draft hides document targets",
        (one) => one.focuses("New round draft") && !one.shows("Changing ·"),
      );
      yield* page.press("Open", { onRow: "docs/release.md  Edited" });
      yield* page.until(
        "document returns with live status",
        (one) => one.shows("1 Note # Release") && one.shows("Changing ·"),
      );

      // Release Sidekick: literal replacement applies to shifted line 3, keeping line 1 edit intact.
      page.repl.fake.releaseTurn();
      yield* page.until(
        "shifted literal replacement applied",
        (one) =>
          one.shows("3▎New <File /> text.") &&
          one.shows("1 Note # Release") &&
          one.shows("docs/release.md  Edited") &&
          !one.shows("Changing ·"),
      );

      // Buffer edit only: disk stays untouched until explicit Save.
      expect(yield* readTextFile(file)).toBe(initial);

      // Chat shows the instruction, where it applies and a status, and none of the exchange behind it.
      if (size.columns >= 120) {
        expect(page.screen().shows("docs/release.md (line 3)")).toBe(true);
        expect(page.screen().shows(RETURNED)).toBe(true);
        expect(page.screen().shows("Reply with one JSON object")).toBe(false);
        expect(page.screen().shows('"replacement"')).toBe(false);
      }

      // One Undo reverts only the replacement, keeping the unrelated line 1 edit.
      yield* page.press("Undo");
      yield* page.until(
        "undo restores original passage",
        (one) => one.shows("3 Old passage.") && one.shows("1 Note # Release"),
      );

      // Redo + Save persists the buffer edit to disk.
      yield* page.press("Redo");
      yield* page.until("redo reapplies replacement", (one) => one.shows("3 New <File /> text."));
      yield* page.press("Save");
      yield* page.until(
        "saved to disk",
        (one) => one.shows("3 New <File /> text.") && !one.shows("Edited"),
      );
      expect(yield* readTextFile(file)).toBe(
        "Note # Release\n\nNew <File /> text.\n\nFooter line.\n",
      );
    });
  });
}

describe("Mounted Change conflict, cancellation and running Round independence", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("handles Escape/Stop cancellation, Keep mine and Use Sidekick's conflicts, and runs independently beside a live Round", function* () {
    const project = yield* useTemporary("xmd-mounted-ask-round-");
    yield* ensureDir(join(project, "docs"));
    const file = join(project, "docs/release.md");
    const initial = "# Release\n\nOriginal text.\n\nTail.\n";
    yield* writeTextFile(file, initial);

    const page = yield* useReplPage({
      size: { columns: 160, rows: 36 },
      projectCwd: project,
      plugins: [editorPlugin],
    });

    // Start a running Round held on an Elicit question.
    const roundSource = [
      '<Elicit as="held">',
      "Hold Round 1",
      '<Form.Input name="go" label="Go" required />',
      "</Elicit>",
    ].join("\n");
    yield* page.press("+ New Round");
    yield* page.until("empty draft", (one) => one.focuses("New round draft"));
    yield* page.type(roundSource);
    yield* page.until("draft populated", (one) => one.shows("Hold Round 1"));
    yield* page.press("Submit");
    yield* page.until("running Round 1", (one) => one.shows("● Round 1"));

    // Open document while Round 1 is running.
    yield* openMountedDocument(page, "docs/release.md", "Opened beside Round.");
    yield* page.until(
      "document beside running Round",
      (one) => one.shows("3 Original text.") && one.shows("Round 1"),
    );

    // 1. Escape cancels inline drafting without sending anything to Sidekick.
    const promptsBeforeEscape = page.repl.fake.prompts.length;
    yield* dragText(page, "Original text.");
    yield* page.until("Change ready", (one) => one.shows("Change"));
    yield* page.press("Change");
    yield* page.until("drafting open", (one) => one.shows("What should change?"));
    yield* page.type("never sent");
    yield* page.key("Escape");
    yield* page.until("drafting cancelled", (one) => one.shows("Change"));
    expect(page.repl.fake.prompts).toHaveLength(promptsBeforeEscape);

    // 2. Working Stop cancels active passage request, shows Stopped, and Dismiss clears it.
    const stopTurn = page.repl.fake.prompts.length + 1;
    page.repl.fake.script({
      reply: passageReply("Never applied."),
      manual: true,
    });
    yield* page.press("Change");
    yield* page.until("drafting for stop", (one) => one.shows("What should change?"));
    yield* page.type("Rewrite");
    yield* page.key("Enter");
    yield* page.repl.fake.startedTurns(stopTurn);
    yield* page.until("working before stop", (one) => one.shows("Changing ·"));
    const workingRow = page.screen().locate("Changing ·");
    yield* page.press("Stop", {
      within: {
        top: workingRow.row,
        bottom: workingRow.row + 1,
        left: Math.max(0, workingRow.column - 2),
        right: workingRow.column + 48,
      },
    });
    yield* page.until(
      "stopped status shown",
      (one) => one.shows("■ Stopped.") && one.shows("Dismiss"),
    );
    yield* page.press("Dismiss");
    yield* page.until("stopped dismissed", (one) => !one.shows("■ Stopped."));
    expect(page.screen().shows("3 Original text.")).toBe(true);
    expect(page.screen().shows("Round 1")).toBe(true);

    // 3. Overlap conflict while Round 1 keeps running: Keep mine preserves person's edit.
    const conflictTurn1 = page.repl.fake.prompts.length + 1;
    page.repl.fake.script({
      reply: passageReply("Sidekick pick."),
      held: true,
    });
    yield* page.press("Change");
    yield* page.until("drafting conflict 1", (one) => one.shows("What should change?"));
    yield* page.type("Polish");
    yield* page.key("Enter");
    yield* page.repl.fake.startedTurns(conflictTurn1);
    yield* page.until("working conflict 1", (one) => one.shows("Changing ·"));

    // Edit inside the anchored passage while Sidekick works.
    const lineRow = page.screen().locate("3▎Original text.");
    const inPassage = {
      row: lineRow.row,
      column: lineRow.column + "3 Original ".length,
    };
    const { index: editIdx } = page.screen();
    yield* page.click(inPassage);
    yield* page.after(editIdx);
    yield* page.type("human ");
    yield* page.until("overlapping edit visible", (one) => one.shows("3▎Original human text."));

    page.repl.fake.releaseTurn();
    yield* page.until(
      "conflict choices shown",
      (one) =>
        one.shows("You changed these lines") &&
        one.shows("│ Sidekick pick.") &&
        one.shows("Keep mine") &&
        one.shows("Use Sidekick's") &&
        one.shows("3▎Original human text."),
    );
    expect(page.screen().locate("3▎Original human text.").row).toBeLessThan(
      page.screen().locate("You changed these lines").row,
    );
    expect(page.screen().locate("You changed these lines").row).toBeLessThan(
      page.screen().locate("│ Sidekick pick.").row,
    );
    expect(page.screen().locate("Keep mine").row).toBeLessThan(page.screen().locate("5 Tail.").row);
    yield* page.press("Keep mine");
    yield* page.until(
      "Keep mine clears conflict",
      (one) => !one.shows("Keep mine") && one.shows("3 Original human text."),
    );

    // 4. Overlap conflict + Use Sidekick's applies as one undoable edit while Round 1 still runs.
    yield* dragText(page, "Original human text.");
    yield* page.until("Change again", (one) => one.shows("Change"));
    const conflictTurn2 = page.repl.fake.prompts.length + 1;
    page.repl.fake.script({
      reply: passageReply("Final Sidekick text."),
      held: true,
    });
    yield* page.press("Change");
    yield* page.until("drafting conflict 2", (one) => one.shows("What should change?"));
    yield* page.type("Tighten");
    yield* page.key("Enter");
    yield* page.repl.fake.startedTurns(conflictTurn2);
    yield* page.until("working conflict 2", (one) => one.shows("Changing ·"));

    const lineRow2 = page.screen().locate("3▎Original human text.");
    const inPassage2 = {
      row: lineRow2.row,
      column: lineRow2.column + "3 Original ".length,
    };
    const { index: editIdx2 } = page.screen();
    yield* page.click(inPassage2);
    yield* page.after(editIdx2);
    yield* page.type("my ");
    yield* page.until("second overlap edit", (one) => one.shows("3▎Original my human text."));

    page.repl.fake.releaseTurn();
    yield* page.until(
      "second conflict choices",
      (one) =>
        one.shows("You changed these lines") &&
        one.shows("│ Final Sidekick text.") &&
        one.shows("Use Sidekick's"),
    );
    yield* page.press("Use Sidekick's");
    yield* page.until(
      "Use Sidekick's applied",
      (one) => one.shows("3▎Final Sidekick text.") && !one.shows("Use Sidekick's"),
    );

    // One Undo restores the person's text, and Round 1 is still running undisturbed.
    yield* page.press("Undo");
    yield* page.until(
      "Undo restores human text beside running Round",
      (one) => one.shows("3 Original my human text.") && one.shows("Round 1"),
    );
    expect(yield* readTextFile(file)).toBe(initial);
  });
});

describe("Mounted Change inline placement on wrapped passage at 72x20", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("offers Change over the next line and inserts instruction, status and conflict under a wrapped passage above following text, preserves pointer/keyboard mapping below the gap, and clips when offscreen", function* () {
    const project = yield* useTemporary("xmd-mounted-ask-inline-");
    yield* ensureDir(join(project, "docs"));
    const file = join(project, "docs/release.md");
    const wrapped =
      "Check that every test has passed and that the changelog names each change before publishing.";
    const trailing = Array.from({ length: 14 }, (_, i) => `Line ${i + 5} tail text.`);
    const initial = [
      "# Release",
      "",
      wrapped,
      "Following line four stays below.",
      ...trailing,
      "",
    ].join("\n");
    yield* writeTextFile(file, initial);

    const page = yield* useReplPage({
      size: { columns: 72, rows: 20 },
      projectCwd: project,
      plugins: [editorPlugin],
    });
    yield* openMountedDocument(page, "docs/release.md", "Ready.");
    yield* page.until(
      "wrapped passage and following line visible",
      (one) =>
        one.shows("3 Check that every test") &&
        one.shows("before publishing.") &&
        one.shows("4 Following line four stays below."),
    );

    // Drag across the soft-wrapped line 3 from its first row to its final wrapped row.
    const wrapStart = page.screen().locate("Check");
    const wrapEnd = page.screen().locate("publishing.");
    expect(wrapEnd.row).toBeGreaterThan(wrapStart.row);
    yield* page.drag(wrapStart, {
      row: wrapEnd.row,
      column: wrapEnd.column + "publishing.".length - 1,
    });
    yield* page.until("Change below wrapped line", (one) => one.shows("Change"));

    // The button stands over the start of line 4 and moves nothing.
    expect(page.screen().locate("4  Change ").row).toBe(wrapEnd.row + 1);
    expect(page.screen().locate("5 Line 5 tail text.").row).toBe(wrapEnd.row + 2);

    // Open inline instruction directly below the wrapped line and above line 4.
    yield* page.press("Change");
    yield* page.until(
      "Ask input inline above line 4",
      (one) => one.shows("What should change?") && one.shows("Cancel"),
    );
    const askRow = page.screen().locate("What should change?").row;
    const cancelRow = page.screen().locate("Cancel").row;
    const line4AfterAsk = page.screen().locate("4 Following line four stays below.").row;
    // The box's edges stand around its one row of text.
    expect(askRow).toBe(wrapEnd.row + 2);
    expect(cancelRow).toBe(askRow + 2);
    expect(line4AfterAsk).toBe(cancelRow + 1);

    // Submit and hold the Sidekick turn so we can interact below the inserted rows.
    const askTurn = page.repl.fake.prompts.length + 1;
    page.repl.fake.script({
      reply: passageReply("Short replacement."),
      held: true,
    });
    yield* page.type("Shorten");
    yield* page.until("typed inline instruction", (one) => one.shows("│ Shorten"));
    yield* page.key("Enter");
    yield* page.repl.fake.startedTurns(askTurn);
    yield* page.until(
      "working status inline above line 4",
      (one) => one.shows("Changing ·") && one.shows("Stop"),
    );

    const workingRow = page.screen().locate("Changing ·").row;
    const stopRow = page.screen().locate("Stop").row;
    const line4AfterWorking = page.screen().locate("4 Following line four stays below.").row;
    expect(workingRow).toBe(wrapEnd.row + 1);
    expect(stopRow).toBe(workingRow);
    expect(line4AfterWorking).toBe(stopRow + 1);

    // Click and type on line 4 BELOW the inserted inline row to prove hit-testing accounts for the gap.
    const staysPos = page.screen().locate("stays below.");
    const { index: clickIdx } = page.screen();
    yield* page.click(staysPos);
    yield* page.after(clickIdx);
    yield* page.type("still ");
    yield* page.until("click below gap edited exact position on line 4", (one) =>
      one.shows("4 Following line four still stays below."),
    );

    // Drag-select on line 5 BELOW the inserted rows and type over the selection.
    const line5Pos = page.screen().locate("Line 5");
    yield* page.drag(line5Pos, {
      row: line5Pos.row,
      column: line5Pos.column + "Line 5".length - 1,
    });
    yield* page.type("Fifth");
    yield* page.until("drag below gap replaced exact text on line 5", (one) =>
      one.shows("5 Fifth tail text."),
    );

    // Navigate down with ArrowDown until anchored line 3 scrolls offscreen: inline status clips cleanly.
    for (let step = 0; step < 14; step += 1) {
      yield* page.key("ArrowDown");
    }
    yield* page.until(
      "offscreen anchor clips inline status while lower lines fill viewport",
      (one) => one.shows("18 Line 18 tail text.") && !one.shows("Changing ·") && !one.shows("Stop"),
    );

    // Navigate back up to line 3: inline status reappears directly below wrapped line 3 and above line 4.
    for (let step = 0; step < 16; step += 1) {
      yield* page.key("ArrowUp");
    }
    yield* page.until(
      "inline status returns when anchor scrolls back into view",
      (one) =>
        one.shows("before publishing.") &&
        one.shows("Changing ·") &&
        one.shows("4 Following line four still stays below."),
    );
    const returnedWrapEnd = page.screen().locate("publishing.").row;
    const returnedWorking = page.screen().locate("Changing ·").row;
    const returnedLine4 = page.screen().locate("4 Following line four still stays below.").row;
    expect(returnedWorking).toBe(returnedWrapEnd + 1);
    expect(returnedLine4).toBe(returnedWorking + 1);

    // Trigger an overlap conflict inside wrapped line 3 and verify conflict preview/actions stay above line 4.
    const inWrapped = page.screen().locate("publishing.");
    const { index: conflictClick } = page.screen();
    yield* page.click(inWrapped);
    yield* page.after(conflictClick);
    yield* page.type("carefully ");
    yield* page.until("overlap edit on wrapped line", (one) => one.shows("carefully publishing."));

    page.repl.fake.releaseTurn();
    yield* page.until(
      "conflict preview and choices inline above line 4",
      (one) =>
        one.shows("You changed these lines") &&
        one.shows("│ Short replacement.") &&
        one.shows("Keep mine") &&
        one.shows("Use Sidekick's"),
    );
    const conflictWrapEnd = page.screen().locate("publishing.").row;
    const headerRow = page.screen().locate("You changed these lines").row;
    const bodyRow = page.screen().locate("│ Short replacement.").row;
    const keepRow = page.screen().locate("Keep mine").row;
    const line4AfterConflict = page.screen().locate("4 Following line four still stays below.").row;
    expect(headerRow).toBe(conflictWrapEnd + 1);
    expect(bodyRow).toBe(headerRow + 1);
    expect(keepRow).toBeGreaterThan(bodyRow);
    expect(line4AfterConflict).toBeGreaterThan(keepRow);

    yield* page.press("Keep mine");
    yield* page.until(
      "Keep mine clears inline conflict and restores line 4 immediately below wrapped line 3",
      (one) => !one.shows("Keep mine") && one.shows("4 Following line four still stays below."),
    );
    expect(page.screen().locate("4 Following line four still stays below.").row).toBe(
      page.screen().locate("publishing.").row + 1,
    );
  });
});

describe("Mounted Change multi-line conflict proposal and traversal at 72x20", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("exposes verbatim leading/trailing/blank and wrapped lines, traverses beyond the first viewport, keeps Keep mine / Use Sidekick's reachable, and applies verbatim", function* () {
    const project = yield* useTemporary("xmd-mounted-ask-conflict-scroll-");
    yield* ensureDir(join(project, "docs"));
    const file = join(project, "docs/release.md");
    const initial = "# Release\n\nOriginal text.\nFollowing line four.\n";
    yield* writeTextFile(file, initial);

    const tallReplacement = [
      "",
      "  first indented line",
      "  wrapped proposal line that spans beyond the narrow column width cleanly",
      "",
      ...Array.from({ length: 10 }, (_, i) => `prop-${String(i + 5).padStart(2, "0")} literal`),
      "",
    ].join("\n");

    const page = yield* useReplPage({
      size: { columns: 72, rows: 20 },
      projectCwd: project,
      plugins: [editorPlugin],
    });
    yield* openMountedDocument(page, "docs/release.md", "Ready.");
    yield* page.until("document ready", (one) => one.shows("3 Original text."));

    yield* dragText(page, "Original text.");
    yield* page.until("Change ready", (one) => one.shows("Change"));

    const conflictTurn = page.repl.fake.prompts.length + 1;
    page.repl.fake.script({
      reply: passageReply(tallReplacement),
      held: true,
    });
    yield* page.press("Change");
    yield* page.until("Ask input ready", (one) => one.shows("What should change?"));
    yield* page.type("Expand with blank lines");
    yield* page.key("Enter");
    yield* page.repl.fake.startedTurns(conflictTurn);
    yield* page.until("working on line 3", (one) => one.shows("Changing ·"));

    // Trigger overlap conflict inside line 3 while Sidekick works.
    const line3 = page.screen().locate("3▎Original text.");
    const { index: editIdx } = page.screen();
    yield* page.click({ row: line3.row, column: line3.column + "3 Original ".length });
    yield* page.after(editIdx);
    yield* page.type("human ");
    yield* page.until("human edit on line 3", (one) => one.shows("3▎Original human text."));

    page.repl.fake.releaseTurn();
    yield* page.until(
      "tall conflict proposal rendered with traversal and action controls",
      (one) =>
        one.shows("You changed these lines") &&
        one.shows("│   first indented line") &&
        one.shows("Keep mine") &&
        one.shows("Use Sidekick's") &&
        one.shows("Earlier") &&
        one.shows("More"),
    );

    // First viewport shows leading blank line, indented line, wrapped continuation rows,
    // and Keep mine / Use Sidekick's while later rows (prop-14) are still beyond the first viewport.
    const screen1 = page.screen();
    const anchorRow = screen1.locate("3▎Original human text.").row;
    const headerRow = screen1.locate("You changed these lines").row;
    const indentedRow = screen1.locate("│   first indented line").row;
    const wrappedStartRow = screen1.locate("│   wrapped proposal line").row;
    const wrappedEndRow = screen1.locate("cleanly").row;
    expect(headerRow).toBe(anchorRow + 1);
    // Where the rest is stands under the header, and a leading blank line (`│ `) under that.
    expect(screen1.rows[headerRow + 1]).toContain("↓ more");
    expect(indentedRow).toBe(headerRow + 3);
    expect(screen1.rows[headerRow + 2]).toContain("│");
    // Wrapped line occupies more than one visual row.
    expect(wrappedEndRow).toBeGreaterThan(wrappedStartRow);
    // Content beyond the first viewport is not yet shown.
    expect(screen1.shows("prop-14 literal")).toBe(false);

    // Traverse all the way to the end beyond the first viewport with More while
    // Keep mine / Use Sidekick's stay reachable.
    for (let step = 0; step < 8 && !page.screen().shows("↑ earlier"); step += 1) {
      const { index: beforeMore } = page.screen();
      yield* page.press("More");
      yield* page.after(beforeMore);
      expect(page.screen().shows("Keep mine")).toBe(true);
      expect(page.screen().shows("Use Sidekick's")).toBe(true);
    }
    yield* page.until(
      "final proposal rows reachable beyond first viewport",
      (one) =>
        one.shows("↑ earlier") &&
        one.shows("│ prop-14 literal") &&
        one.shows("Keep mine") &&
        one.shows("Use Sidekick's"),
    );
    // Trailing blank line sits directly beneath prop-14 literal before the action row.
    const prop14Row = page.screen().locate("│ prop-14 literal").row;
    const keepRow = page.screen().locate("Keep mine").row;
    expect(keepRow).toBe(prop14Row + 2);
    expect(page.screen().rows[prop14Row + 1]).toContain("│");

    // Scroll back up with Earlier and confirm earlier rows return.
    for (let step = 0; step < 8 && !page.screen().shows("│   first indented line"); step += 1) {
      const { index: beforeEarlier } = page.screen();
      yield* page.press("Earlier");
      yield* page.after(beforeEarlier);
      expect(page.screen().shows("Keep mine")).toBe(true);
      expect(page.screen().shows("Use Sidekick's")).toBe(true);
    }
    expect(page.screen().shows("│   first indented line")).toBe(true);

    // Apply Sidekick's version and verify exact verbatim literal text including blank lines + Undo.
    yield* page.press("Use Sidekick's");
    yield* page.until(
      "verbatim multi-line proposal applied to buffer",
      (one) =>
        !one.shows("Use Sidekick's") &&
        one.shows("4▎  first indented line") &&
        one.shows("docs/release.md  Edited"),
    );
    // Buffer edit only: disk stays untouched until explicit Save.
    expect(yield* readTextFile(file)).toBe(initial);

    // Save to disk and verify exact leading, blank, wrapped, and trailing lines match verbatim.
    yield* page.press("Save");
    yield* page.until("saved conflict replacement", (one) => !one.shows("docs/release.md  Edited"));
    expect(yield* readTextFile(file)).toBe(
      `# Release\n\n${tallReplacement}\nFollowing line four.\n`,
    );

    // One Undo restores the person's text before Use Sidekick's.
    yield* page.press("Undo");
    yield* page.until("Undo restores human line 3", (one) => one.shows("3 Original human text."));
  });
});
