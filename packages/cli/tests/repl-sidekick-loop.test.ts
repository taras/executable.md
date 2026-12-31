/**
 * Sidekick's conversation as one running document: what it sends, what it
 * evaluates, when it asks for another message, and how it continues.
 */

import { join } from "node:path";
import { when } from "@effectionx/converge";
import { exists, readTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { Ok, scoped, spawn } from "effection";
import type { Operation, Result } from "effection";

import { readPackagedDocument, SIDEKICK_LOOP_DOCUMENT } from "../src/packaged-document.ts";
import { continuableRun, isLoopRecord } from "../src/repl/sidekick/loop-record.ts";
import { createSidekickAdmission, useSidekickDispatch } from "../src/repl/sidekick/dispatch.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import type { SidekickMessageOptions } from "../src/repl/sidekick/owner.ts";
import { createFakeAcp, makeStore } from "./support/fake-acp.ts";
import {
  AGENT,
  records,
  useHarness,
  useTemporary,
} from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const DONE = "<Output>Done.</Output>\n";

/** A term only this file holds, and one no file does: a search reads the checkout. */
const FOUND = "loop-search-marker";
const ABSENT = ["loop", "search", "absent"].join("-");

const PERSON: SidekickMessageOptions["origin"] = { kind: "ui" };

/** A reply that puts this source in the draft and submits it. */
function submitting(source: string): string {
  return [
    '<Let as="code" select="code">',
    "````xmd",
    source,
    "````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
    "",
  ].join("\n");
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function* kept<K extends SidekickRecord["kind"]>(
  held: Harness,
  kind: K,
): Operation<Extract<SidekickRecord, { kind: K }>[]> {
  return (yield* records(held.execution)).filter(
    (one): one is Extract<SidekickRecord, { kind: K }> => one.kind === kind,
  );
}

/** What the person's own message said, without the orientation around it. */
function said(prompt: string | undefined): string | undefined {
  return prompt?.split("The person says:\n\n")[1]?.trim();
}

/** One provider that two openings of the same history both reach. */
function machine() {
  const fake = createFakeAcp();
  return { fake, acp: { createRuntime: fake.create, sessionStore: makeStore() } };
}

describe("Sidekick's conversation loop", () => {
  it("answers two searches of one response together, in the order it asked", function* () {
    const held = yield* useHarness();
    held.fake.script({
      reply: `<REPL.Search query="${FOUND}" />\n<REPL.Search query="${ABSENT}" />\n`,
    });
    held.fake.script({ reply: DONE });
    const answered = valueOf(yield* held.owner.message("look for both"));

    expect(answered).toMatchObject({ turn: 2, output: "Done.", hasOutput: true });
    expect(held.fake.prompts).toHaveLength(2);
    const found = [
      ...(held.fake.prompts[1] ?? "").matchAll(/## REPL\.Search\n\n```json\n([^]*?)\n```/g),
    ];
    expect(found.map((one) => JSON.parse(one[1] ?? "").matches.length > 0)).toEqual([true, false]);
  });

  it("answers a search that matched nothing", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: `<REPL.Search query="${ABSENT}" />\n` });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("look"));
    expect(held.fake.prompts).toHaveLength(2);
    expect(JSON.parse(held.fake.prompts[1] ?? "")).toEqual({ matches: [], next: null });
  });

  it("ends an exchange at Output alone, and one execution takes every message", function* () {
    const held = yield* useHarness();
    for (const text of ["one", "two", "three"]) {
      held.fake.script({ reply: `<Output>Answered ${text}.</Output>\n` });
      expect(valueOf(yield* held.owner.message(text)).output).toBe(`Answered ${text}.`);
    }
    expect(held.fake.prompts.map(said)).toEqual(["one", "two", "three"]);
    const runs = yield* kept(held, "loop-run");
    expect(runs).toHaveLength(1);
    expect(runs[0]?.source).toBe(yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT));
    expect(yield* kept(held, "loop-waiting")).toHaveLength(4);
  });

  it("sends an admitted Round's result, and a failed Round's", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: submitting("Ran the work.") });
    held.fake.script({
      reply: submitting('```js eval\nthrow new Error("entry failed on purpose");\n```'),
    });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("run it"));

    expect(held.session.model.entries.map((one) => one.terminal?.status)).toEqual(["ok", "err"]);
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[1]).toContain("Entry entry-1");
    expect(held.fake.prompts[2]).toContain("Entry entry-2 failed");
    expect(held.fake.prompts[2]).toContain("entry failed on purpose");
  });

  it("gives a waiting message the finished Round's result, in one turn", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: submitting("Ran the work.") });
    held.fake.script({ reply: DONE });
    let waiting = true;
    const answered = valueOf(
      yield* held.owner.message("run it", {
        origin: PERSON,
        // deno-lint-ignore require-yield
        *advance() {
          const first = waiting;
          waiting = false;
          return Ok(first ? { text: "and then this", options: { origin: PERSON } } : undefined);
        },
      }),
    );
    expect(answered.output).toBe("Done.");
    expect(held.fake.prompts).toHaveLength(2);
    expect(held.fake.prompts[1]).toContain("Entry entry-1");
    expect(said(held.fake.prompts[1])).toBe("and then this");
    expect((yield* kept(held, "message")).map((one) => one.text)).toEqual([
      "run it",
      "and then this",
    ]);
  });

  it("says what already ran in a correction, and runs it once", function* () {
    const filled: string[] = [];
    const held = yield* useHarness(undefined, {
      // deno-lint-ignore require-yield
      *fill(source) {
        filled.push(source);
        if (source === "fail-here") {
          throw new Error("controlled ordinary fill failure");
        }
        return Ok(undefined);
      },
    });
    held.fake.script({
      reply:
        "<REPL.EntryInput>kept</REPL.EntryInput>\n<REPL.EntryInput>fail-here</REPL.EntryInput>\n",
    });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("prepare"));

    expect(filled).toEqual(["kept", "fail-here"]);
    expect(held.fake.prompts).toHaveLength(2);
    expect(held.fake.prompts[1]).toContain("controlled ordinary fill failure");
    expect(held.fake.prompts[1]).toContain("it executed up to line 1.");
    expect(held.fake.prompts[1]).toContain("Output produced by program that executed:");
  });

  it("stops correcting at the refusal limit, and takes the next message", function* () {
    const held = yield* useHarness();
    for (let count = 0; count < 5; count += 1) {
      held.fake.script({ reply: "<NoSuchComponent />\n" });
    }
    const answered = valueOf(yield* held.owner.message("try"));
    const tried = held.fake.prompts.length;
    expect(answered.failure).toContain("NoSuchComponent");
    expect(tried).toBeGreaterThan(1);
    expect(tried).toBeLessThan(5);
    expect((yield* kept(held, "response")).map((one) => one.refused)).toEqual(
      Array.from({ length: tried }, (_, index) => index + 1),
    );
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("runs nothing of a reply the provider did not finish, then continues", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    held.fake.script({ reply: submitting("Never."), stopReason: "max_tokens" });
    const failed = valueOf(yield* held.owner.message("two"));
    expect(failed.failure).toContain("max_tokens");
    expect(held.session.model.entries).toHaveLength(0);
    expect(yield* kept(held, "control")).toHaveLength(0);
    expect(yield* kept(held, "response")).toHaveLength(1);

    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("three"));
    expect(held.fake.prompts.map(said)).toEqual(["one", "two", "three"]);
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("stops during a turn, and the next message is the next turn", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    held.fake.script({ reply: "", manual: true });
    const sent = yield* spawn(() => held.owner.message("two"));
    yield* held.fake.startedTurns(2);
    yield* held.owner.stop();
    expect((yield* sent).ok).toBe(false);

    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("three"));
    expect(held.fake.prompts.map(said)).toEqual(["one", "two", "three"]);
    expect((yield* kept(held, "response")).length).toBe(2);
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("continues where it waited after reopening, without repeating its setup", function* () {
    const count = join(yield* useTemporary("xmd-loop-setup-"), "setup");
    const loop = `\`\`\`bash exec
printf x >> ${count}
\`\`\`

${yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT)}`;
    const dataRoot = yield* useTemporary("xmd-loop-reopened-");
    const { fake, acp } = machine();
    const first = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, loop, acp });
      fake.script({ reply: `<REPL.Search query="${ABSENT}" />\n` });
      fake.script({ reply: DONE });
      valueOf(yield* held.owner.message("one"));
      return { id: held.execution.id, records: yield* records(held.execution) };
    });

    const held = yield* useHarness(undefined, { dataRoot, loop, acp, reopen: first.id });
    expect(yield* records(held.execution)).toEqual(first.records);
    expect(fake.prompts).toHaveLength(2);
    fake.script({ reply: DONE });
    expect(valueOf(yield* held.owner.message("two")).output).toBe("Done.");

    expect(fake.prompts).toHaveLength(3);
    expect(said(fake.prompts[2])).toBe("two");
    expect(yield* readTextFile(count)).toBe("x");
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
    expect((yield* kept(held, "message")).map((one) => one.text)).toEqual(["one", "two"]);
  });

  it("starts a new run when the saved one ran different source", function* () {
    const dataRoot = yield* useTemporary("xmd-loop-changed-");
    const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
    const { fake, acp } = machine();
    const reopen = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp });
      fake.script({ reply: DONE });
      valueOf(yield* held.owner.message("one"));
      return held.execution.id;
    });
    const loop = `Mine.\n\n${packaged}`;
    const held = yield* useHarness(undefined, { dataRoot, loop, acp, reopen });
    fake.script({ reply: DONE });
    expect(valueOf(yield* held.owner.message("two")).output).toBe("Done.");
    expect((yield* kept(held, "loop-run")).map((one) => one.source)).toEqual([packaged, loop]);
    expect(fake.prompts.map(said)).toEqual(["one", "two"]);
  });

  it("runs a supplied copy exactly as it runs the packaged document", function* () {
    const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
    const seen: unknown[] = [];
    for (const extra of [{}, { loop: packaged }]) {
      yield* scoped(function* () {
        const held = yield* useHarness(undefined, extra);
        held.fake.script({ reply: `<REPL.Search query="${ABSENT}" />\n` });
        held.fake.script({ reply: submitting("Ran the work.") });
        held.fake.script({ reply: DONE });
        valueOf(yield* held.owner.message("go"));
        seen.push({
          kinds: (yield* records(held.execution)).map((one) => one.kind),
          prompts: held.fake.prompts.length,
          source: (yield* kept(held, "loop-run")).map((one) => one.source),
        });
      });
    }
    expect(seen[1]).toEqual(seen[0]);
  });

  it("prompts another agent when the document names one, and evaluates its reply", function* () {
    const loop = `<Loop>
  <Sidekick.NextMessage as="input" />

  <Agent name="${AGENT}">
    <Session name="Reviewer">
      <Prompt as="code">{input}</Prompt>
    </Session>
  </Agent>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`;
    const held = yield* useHarness(undefined, { loop });
    held.fake.script({ reply: "<Output>From the reviewer.</Output>\n" });
    held.fake.script({ reply: "<Output>Again.</Output>\n" });
    const answered = valueOf(yield* held.owner.message("review it"));
    expect(answered).toMatchObject({ turn: null, output: "From the reviewer." });
    expect(held.fake.prompts[0]?.trim()).toBe("review it");
    valueOf(yield* held.owner.message("and again"));

    const reading = valueOf(held.owner.reading);
    expect(reading.chat.map((one) => [one.kind, "text" in one && one.text])).toEqual([
      ["person", "review it"],
      ["reply", "From the reviewer."],
      ["person", "and again"],
      ["reply", "Again."],
    ]);
  });

  it("uses the active conversation again after a turn in another session", function* () {
    const loop = `<Loop>
  <Sidekick.NextMessage as="input" />

  <Session name="Drafts">
    <Prompt as="draft">Draft: {input}</Prompt>
  </Session>
  <Prompt as="code">Send this: {draft}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`;
    const held = yield* useHarness(undefined, { loop });
    held.fake.script({ reply: "a draft" });
    held.fake.script({ reply: DONE });
    const answered = valueOf(yield* held.owner.message("write"));
    expect(answered).toMatchObject({ turn: 1, output: "Done." });
    expect(held.fake.prompts[0]?.trim()).toBe("Draft: write");
    expect(said(held.fake.prompts[1])).toBe("Send this: a draft");
    expect(new Set(held.fake.turns.map((one) => one.handle.sessionKey)).size).toBe(2);
    expect((yield* kept(held, "message")).map((one) => one.text)).toEqual(["write"]);
  });

  it("continues the same run in a new conversation with another agent", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: DONE });
    const first = valueOf(yield* held.owner.message("one"));
    valueOf(yield* held.owner.select("scripted-other"));
    held.fake.script({ reply: DONE });
    const second = valueOf(yield* held.owner.message("two"));
    expect(second).toMatchObject({ turn: 1, output: "Done." });
    expect(second.conversation).not.toBe(first.conversation);
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("answers the editor's request without the document", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "Not this." });
    held.fake.script({ reply: "This." });
    const answered = valueOf(
      yield* held.owner.message("change it", {
        origin: PERSON,
        replyPolicy: {
          // deno-lint-ignore require-yield
          *decide(source) {
            return source === "This."
              ? { kind: "accept", output: source }
              : { kind: "correct", text: "Try again." };
          },
        },
      }),
    );
    expect(answered.output).toBe("This.");
    expect(held.fake.prompts.map(said)).toEqual(["change it", "Try again."]);
    expect((yield* records(held.execution)).filter(isLoopRecord)).toEqual([]);
  });

  it("evaluates each response once, whichever session gave it", function* () {
    const loop = `<Loop>
  <Sidekick.NextMessage as="input" />

  <Session name="Drafts">
    <Prompt as="draft">Draft: {input}</Prompt>
  </Session>
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="first" />
  <Sidekick.Evaluate code={draft} as="second" />
  <Sidekick.Evaluate code={code} as="third" />
</Loop>
`;
    const held = yield* useHarness(undefined, { loop });
    held.fake.script({ reply: "<Output>From the draft.</Output>\n" });
    held.fake.script({ reply: submitting("Ran the work.") });
    const answered = yield* held.owner.message("run it");
    expect(answered).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("runs each response once") },
    });
    expect((yield* kept(held, "response")).map((one) => [one.turn, one.output])).toEqual([
      [1, ""],
      [null, "From the draft."],
    ]);
    expect(held.session.model.entries).toHaveLength(1);
  });

  for (const [name, repeated, other] of [
    ["the active response", "code", "draft"],
    ["another session's response", "draft", "code"],
  ] as const) {
    it(`does not run ${name} again on the strength of another waiting reply`, function* () {
      const filled: string[] = [];
      const loop = `<Loop>
  <Sidekick.NextMessage as="input" />

  <Session name="Drafts">
    <Prompt as="draft">Draft: {input}</Prompt>
  </Session>
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={${repeated}} as="first" />
  <Sidekick.Evaluate code={${repeated}} as="second" />
  <Sidekick.Evaluate code={${other}} as="third" />
</Loop>
`;
      const held = yield* useHarness(undefined, {
        loop,
        // deno-lint-ignore require-yield
        *fill(source) {
          filled.push(source);
          return Ok(undefined);
        },
      });
      held.fake.script({ reply: "<REPL.EntryInput>draft</REPL.EntryInput>\n" });
      held.fake.script({ reply: "<REPL.EntryInput>code</REPL.EntryInput>\n" });
      const answered = yield* held.owner.message("run it");
      expect(filled).toEqual([repeated]);
      expect(answered).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("runs each response once") },
      });
      expect(yield* kept(held, "response")).toHaveLength(1);
    });
  }

  it("keeps the document and what it holds when a message is refused", function* () {
    const directory = yield* useTemporary("xmd-loop-held-");
    const started = join(directory, "started");
    const stopped = join(directory, "stopped");
    const loop = `\`\`\`bash daemon exec
trap 'printf x >> ${stopped}; exit 0' TERM INT
printf x >> ${started}
while :; do sleep 0.05; done
\`\`\`

${yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT)}`;
    const secret = ["ghp_", "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5"].join("");
    yield* scoped(function* () {
      const held = yield* useHarness(undefined, { loop });
      held.fake.script({ reply: DONE });
      valueOf(yield* held.owner.message("one"));
      yield* when(function* () {
        expect(yield* readTextFile(started)).toBe("x");
      });
      const before = (yield* records(held.execution)).filter(isLoopRecord);

      const refused = yield* held.owner.message(`use ${secret}`);
      expect(refused).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("secret detection rejected") },
      });
      expect(yield* exists(stopped)).toBe(false);
      expect((yield* records(held.execution)).filter(isLoopRecord)).toEqual(before);

      held.fake.script({ reply: DONE });
      expect(valueOf(yield* held.owner.message("two")).output).toBe("Done.");
      expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
      expect(yield* readTextFile(started)).toBe("x");
      expect(yield* exists(stopped)).toBe(false);
      expect(yield* kept(held, "loop-run")).toHaveLength(1);
      expect(yield* kept(held, "loop-waiting")).toHaveLength(3);
    });
    yield* when(function* () {
      expect(yield* exists(stopped)).toBe(true);
    });
  });

  it("comes down with Stop, and Start gives the same run the next waiting message", function* () {
    const directory = yield* useTemporary("xmd-loop-start-");
    const started = join(directory, "started");
    const stopped = join(directory, "stopped");
    const loop = `\`\`\`bash daemon exec
trap 'printf x >> ${stopped}; exit 0' TERM INT
printf x >> ${started}
while :; do sleep 0.05; done
\`\`\`

${yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT)}`;
    const held = yield* useHarness(undefined, { loop });
    const dispatch = yield* useSidekickDispatch({
      owner: held.owner,
      admission: createSidekickAdmission(),
      execution: held.execution.id,
      workspace: held.workspace,
      changed() {},
    });
    held.fake.script({ deltas: ["<Output>Half", " done.</Output>"], holdAfter: 1 });
    const first = valueOf(yield* dispatch.send("one"));
    yield* held.fake.streamingTurns(1);
    yield* when(function* () {
      expect(yield* readTextFile(started)).toBe("x");
    });
    const second = valueOf(yield* dispatch.send("two"));
    const third = valueOf(yield* dispatch.send("three"));

    dispatch.stop();
    yield* first.cancel("human");
    expect(yield* readTextFile(stopped)).toBe("x");
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual(["two", "three"]);
    expect(held.fake.prompts).toHaveLength(1);

    held.fake.script({ reply: DONE });
    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    expect(valueOf(yield* second.completion).output).toBe("Done.");
    expect(valueOf(yield* third.completion).output).toBe("Done.");
    expect(held.fake.prompts.map(said)).toEqual(["one", "two", "three"]);
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("neither saves nor sends a message that holds a credential", function* () {
    let acknowledged = 0;
    const held = yield* useHarness(undefined, {
      // deno-lint-ignore require-yield
      *acknowledge() {
        acknowledged += 1;
      },
    });
    const secret = ["ghp_", "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5"].join("");
    const refused = yield* held.owner.message(`use ${secret}`);
    expect(refused).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("secret detection rejected") },
    });
    expect(acknowledged).toBe(0);
    expect(held.fake.prompts).toHaveLength(0);
    expect(JSON.stringify(yield* records(held.execution))).not.toContain(secret);
    expect((yield* records(held.execution)).filter(isLoopRecord)).toEqual([]);

    held.fake.script({ reply: DONE });
    expect(valueOf(yield* held.owner.message("plain")).output).toBe("Done.");
  });

  it("says why when the document stops before it answers", function* () {
    const held = yield* useHarness(undefined, {
      loop: '<Sidekick.NextMessage as="input" />\n\n<Fail message="Not today." />\n',
    });
    const answered = yield* held.owner.message("hello");
    expect(answered).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("Not today.") },
    });
    expect(held.fake.prompts).toHaveLength(0);
  });

  it("keeps a run up to where it last waited", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    const own = yield* records(held.execution);
    const run = continuableRun(own);
    expect(run?.events).toHaveLength((yield* kept(held, "loop-event")).length);
    const second = own.findLastIndex((one) => one.kind === "loop-waiting");
    expect(continuableRun(own.slice(0, second))?.events.length).toBeLessThan(
      run?.events.length ?? 0,
    );
    expect(continuableRun(own.filter((one) => one.kind !== "loop-waiting"))).toBeUndefined();
  });
});
