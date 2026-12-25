/**
 * What an agent and a person are told when a Sidekick program does not
 * complete (#1759).
 *
 * Every case runs real Sidekick turns through the assembled owner, with the
 * provider scripted: a refused program failed the check and ran nothing, a
 * failed one passed it and stopped while running, and three refusals in a row
 * end the turn. The assertions read which message the agent was sent, the
 * names, the line and the count — and the person's row as the chat composes it
 * from the saved history — rather than pinning whole sentences.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";

import { sidekickChatLines } from "../src/repl/application.ts";
import { sidekickChatRows } from "../src/repl/program.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import type { SidekickReading } from "../src/repl/sidekick/model.ts";
import { AGENT, records, useHarness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { content, formDispatcher } from "@executablemd/core";
import { Plugin } from "@executablemd/core/api";
import type { ReplPluginInstallation } from "../api.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const FILE = "packages/cli/tests/repl-sidekick-program-failure.test.ts";

/** What the agent is told about a refused program, and nothing else. */
const REFUSED = "Generated program was refused - nothing ran";
/** What the agent is told about a program that stopped while running. */
const STOPPED = "Last step did not finish";

/** The history as this owner retained it, projected. */
function* reading(held: Harness): Operation<SidekickReading> {
  const read = projectSidekick(yield* records(held.execution));
  if (!read.ok) {
    throw read.error;
  }
  return read.value;
}

/** Every evaluated reply, in the order the chat holds them. */
function* replies(held: Harness) {
  return (yield* reading(held)).chat.flatMap((item) => (item.kind === "reply" ? [item] : []));
}

/** The person's rows, composed from the saved history the way the chat composes them. */
function* chatRows(held: Harness): Operation<readonly string[]> {
  const known = yield* reading(held);
  return sidekickChatLines(
    Object.freeze({
      chat: sidekickChatRows(known, undefined),
      turns: Object.freeze([]),
      busy: false,
      agent: AGENT,
      refusal: undefined,
      question: undefined,
      conversation: known.active,
      requested: undefined,
      verified: undefined,
      reading: known.active,
      setup: undefined,
      current: true,
      availability: Object.freeze({
        chats: Object.freeze([]),
        sessions: Object.freeze([]),
        refusal: undefined,
      }),
    }),
  ).map((line) => line.text.trim());
}

/** Send one message and require that the owner answered it. */
function* send(held: Harness, text: string): Operation<void> {
  const answered = yield* held.owner.message(text);
  if (!answered.ok) {
    throw answered.error;
  }
}

describe("#1759 — a refused program is named, limited and never called partial execution", () => {
  beforeEach(journalBeforeEach(FILE));

  it("PF1: real steps followed by invented turn wrappers refuse the whole program and name every wrapper", function* () {
    const held = yield* useHarness();
    held.fake.script({
      reply: [
        "<REPL.Bindings />",
        "<REPL.Environment />",
        "<USER_REQUEST>",
        "continue",
        "</USER_REQUEST>",
        "<ADDITIONAL_METADATA>",
        "<SYSTEM_MESSAGE>made-up receipt</SYSTEM_MESSAGE>",
        "</ADDITIONAL_METADATA>",
        "",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>Corrected.</Output>\n" });

    yield* send(held, "go");

    expect(held.fake.prompts).toHaveLength(2);
    const told = held.fake.prompts[1] ?? "";
    expect(told).toContain(REFUSED);
    expect(told).toContain("USER_REQUEST, ADDITIONAL_METADATA, SYSTEM_MESSAGE");
    expect(told).toContain("<Syntax />");
    // Nothing ran, so no step's result and no claim that anything stands.
    expect(told).not.toContain(STOPPED);
    expect(told).not.toContain("## REPL.Bindings");
    expect(told).not.toContain("Continue from there");
    const known = yield* reading(held);
    expect(known.operations).toEqual([]);

    const [refused] = yield* replies(held);
    expect(refused?.refused).toBe(1);
    expect(refused?.failure).toBe(
      "unknown syntax USER_REQUEST, ADDITIONAL_METADATA, SYSTEM_MESSAGE",
    );
    const rows = yield* chatRows(held);
    const row = rows.find((one) => one.startsWith(`${AGENT} program refused:`));
    expect(row).toContain("USER_REQUEST, ADDITIONAL_METADATA, SYSTEM_MESSAGE");
  });

  it("PF2: a syntax error is refused with its own reason rather than as unknown syntax", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<REPL.Bindings />\n<Output>never closed\n" });
    held.fake.script({ reply: "<Output>Closed.</Output>\n" });

    yield* send(held, "go");

    expect(held.fake.prompts).toHaveLength(2);
    const told = held.fake.prompts[1] ?? "";
    expect(told).toContain(REFUSED);
    expect(told).toContain("Output");
    expect(told).not.toContain("unknown syntax");
    expect(told).not.toContain(STOPPED);
    expect((yield* reading(held)).operations).toEqual([]);

    const [refused] = yield* replies(held);
    expect(refused?.refused).toBe(1);
    const rows = yield* chatRows(held);
    expect(rows.some((one) => one.startsWith(`${AGENT} program refused:`))).toBe(true);
  });

  it("PF3: three refusals in a row end the turn, tell the agent nothing more, and say so in the row", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<First />\n" });
    held.fake.script({ reply: "<Second />\n" });
    held.fake.script({ reply: "<Third />\n" });
    // Never sent: the turn has ended before a fourth program is asked for.
    held.fake.script({ reply: "<Output>Unreached.</Output>\n" });

    yield* send(held, "go");

    // The message and two corrections; the third refusal is answered by nobody.
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[1]).toContain("First");
    expect(held.fake.prompts[2]).toContain("Second");
    expect(held.fake.prompts.join("\n")).not.toContain("unknown syntax Third");

    const all = yield* replies(held);
    expect(all.map((one) => one.refused)).toEqual([1, 2, 3]);
    const rows = yield* chatRows(held);
    const ended = rows.filter((one) => one.startsWith(`${AGENT} failed to make progress.`));
    expect(ended).toHaveLength(1);
    expect(ended[0]).toContain("3");
    expect(ended[0]).toContain("unknown syntax Third");
    expect(rows.filter((one) => one.startsWith(`${AGENT} program refused:`))).toHaveLength(2);
  });

  it("PF4: a program that passes the check resets the count", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<One />\n" });
    held.fake.script({ reply: "<Two />\n" });
    held.fake.script({ reply: "<REPL.Bindings />\n" });
    held.fake.script({ reply: "<Three />\n" });
    held.fake.script({ reply: "<Four />\n" });
    held.fake.script({ reply: "<Output>Done.</Output>\n" });

    yield* send(held, "go");

    // Four refusals, never three in a row, so every program is answered.
    expect(held.fake.prompts).toHaveLength(6);
    expect(held.fake.prompts[3]).not.toContain(REFUSED);
    const all = yield* replies(held);
    expect(all.map((one) => one.refused)).toEqual([1, 2, undefined, 1, 2, undefined]);
    const rows = yield* chatRows(held);
    expect(rows.some((one) => one.includes("failed to make progress"))).toBe(false);
  });

  it("PF5: a failure after one step finished tells the line that step was written on, then its output", function* () {
    const held = yield* useHarness("fail-here");
    held.fake.script({
      reply: [
        "Reading the bindings first.",
        "",
        "<REPL.Bindings />",
        "",
        "<REPL.EntryInput>fail-here</REPL.EntryInput>",
        "",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>Recovered.</Output>\n" });

    yield* send(held, "go");

    expect(held.fake.prompts).toHaveLength(2);
    const told = held.fake.prompts[1] ?? "";
    expect(told).not.toContain(REFUSED);
    expect(told).toContain(STOPPED);
    expect(told).toContain("controlled ordinary fill failure");
    expect(told.match(/up to line (\d+)/)?.[1]).toBe("3");
    expect(told).not.toContain("nothing executed before it");
    // The step that finished, after the stop.
    const output = told.indexOf("Output produced by program that executed:");
    expect(output).toBeGreaterThan(told.indexOf(STOPPED));
    // One completed step, so its result stands alone after the heading — and
    // the step that raised is the stop above, not a result beside it.
    // Exactly the one completed result — the empty binding map — with no
    // heading, because there is one.
    expect(told.slice(output)).toBe("Output produced by program that executed:\n\n{}");
    expect(told.split("controlled ordinary fill failure")).toHaveLength(2);
    expect(told).not.toContain("Continue from there rather than repeating it.");

    const [failed] = yield* replies(held);
    expect(failed?.refused).toBe(undefined);
    const rows = yield* chatRows(held);
    const row = rows.find((one) => one.startsWith(`${AGENT} program failed:`));
    expect(row).toContain("controlled ordinary fill failure");
  });

  it("PF6: a failure before any step finished says nothing executed before it", function* () {
    const held = yield* useHarness("fail-here");
    held.fake.script({ reply: "<REPL.EntryInput>fail-here</REPL.EntryInput>\n" });
    held.fake.script({ reply: "<Output>Recovered.</Output>\n" });

    yield* send(held, "go");

    expect(held.fake.prompts).toHaveLength(2);
    const told = held.fake.prompts[1] ?? "";
    expect(told).toContain(STOPPED);
    expect(told).toContain("nothing executed before it");
    expect(told).not.toMatch(/up to line \d+/);
    expect(told).not.toContain(REFUSED);
    // No step completed, so there is no output section and the raised step is
    // told once, as the stop.
    expect(told).not.toContain("Output produced by program that executed:");
    expect(told).not.toContain("REPL.EntryInput");
    expect(told.split("controlled ordinary fill failure")).toHaveLength(2);

    const [failed] = yield* replies(held);
    expect(failed?.refused).toBe(undefined);
    const rows = yield* chatRows(held);
    expect(rows.some((one) => one.startsWith(`${AGENT} program failed:`))).toBe(true);
  });

  it("PF7: a contributed control records the line it was written on, nested or not, before a runtime failure", function* () {
    const calls: string[] = [];
    const held = yield* useHarness("fail-here", { plugins: [notedPlugin(calls)] });
    held.fake.script({
      reply: [
        "<Noted>",
        "<Noted />",
        "</Noted>",
        "",
        "<Noted />",
        "<REPL.EntryInput>fail-here</REPL.EntryInput>",
        "",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>Recovered.</Output>\n" });

    yield* send(held, "go");

    // Each intent carries its own element's line: the nested one is not its
    // enclosing element's, and none is missing.
    const intents = (yield* records(held.execution)).flatMap((one) =>
      one.kind === "control" ? [{ component: one.component, line: one.line }] : [],
    );
    expect(intents).toEqual([
      { component: "Noted", line: 1 },
      { component: "Noted", line: 2 },
      { component: "Noted", line: 5 },
      { component: "REPL.EntryInput", line: 6 },
    ]);
    // All three contributed bodies finished before the fill raised.
    expect(calls).toEqual(["read", "write", "read"]);

    expect(held.fake.prompts).toHaveLength(2);
    const told = held.fake.prompts[1] ?? "";
    expect(told).toContain(STOPPED);
    expect(told.match(/up to line (\d+)/)?.[1]).toBe("5");
    const produced = told.slice(told.indexOf("Output produced by program that executed:"));
    expect(produced).toContain("## Noted");
    expect(produced).not.toContain("REPL.EntryInput");
  });

  it("PF8: a reply of prose alone is refused for its missing Output, whatever tags its text shows", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "The rebase succeeded.\n" });
    held.fake.script({ reply: "```xmd\n<Output>It succeeded as a List<String>.</Output>\n```\n" });
    held.fake.script({ reply: "<Output>The rebase succeeded.</Output>\n" });

    yield* send(held, "Did it work?");

    expect(held.fake.prompts).toHaveLength(3);
    for (const told of held.fake.prompts.slice(1)) {
      expect(told).toContain(REFUSED);
      expect(told).toContain("no <Output> block");
      expect(told).toContain("Resend the answer inside <Output>...</Output>");
    }
    const all = yield* replies(held);
    expect(all.map((one) => one.refused)).toEqual([1, 2, undefined]);
    expect(all.map((one) => one.text)).toEqual(["", "", "The rebase succeeded."]);
    expect((yield* reading(held)).chat.filter((item) => item.kind === "person")).toHaveLength(1);
    const rows = yield* chatRows(held);
    expect(rows.filter((one) => one.includes("no <Output> block"))).toHaveLength(2);
    expect(rows.filter((one) => one.endsWith("The rebase succeeded."))).toHaveLength(1);
  });

  it("PF9: a control inside Markdown and an Output no branch reaches both complete", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "Reading first.\n\n<REPL.Bindings />\n\nThen the answer.\n" });
    held.fake.script({
      reply: "Nothing to say.\n<If condition={false}><Output>Unreached.</Output></If>\n",
    });

    yield* send(held, "go");

    expect(held.fake.prompts).toHaveLength(2);
    expect(held.fake.prompts[1]).toBe("{}");
    const all = yield* replies(held);
    expect(all.map((one) => one.failure)).toEqual([undefined, undefined]);
    expect(all.map((one) => one.hasOutput)).toEqual([false, true]);
  });
});

/**
 * One contributed Sidekick control with both forms and no state of its own.
 *
 * The paired form renders its content, so a control written inside it is
 * invoked while the outer element is still expanding.
 */
function notedPlugin(calls: string[]) {
  return Plugin({
    name: "noted-witness",
    // deno-lint-ignore require-yield
    *install(): Operation<ReplPluginInstallation> {
      return {
        repl: {
          components: [
            {
              name: "Noted",
              origin: "test://noted",
              props: { type: "object", properties: {}, additionalProperties: false },
              generated: {
                "self-closing": {
                  identity: "https://executable.md/test/noted/read",
                  effect: "read",
                },
                paired: { identity: "https://executable.md/test/noted/write", effect: "write" },
              },
              factory(claim) {
                const body = (form: string) =>
                  function* (
                    _props: unknown,
                    invocation: Parameters<typeof claim>[0],
                  ): Operation<unknown> {
                    yield* claim(invocation);
                    if (form === "write") {
                      yield* content();
                    }
                    calls.push(form);
                    return `noted ${form}`;
                  };
                return formDispatcher({
                  forms: "both",
                  "self-closing": body("read"),
                  paired: body("write"),
                });
              },
            },
          ],
        },
      };
    },
  });
}
