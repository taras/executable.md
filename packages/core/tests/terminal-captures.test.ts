import { API } from "@executablemd/runtime";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { spawn } from "effection";
import type { Operation } from "effection";
import type { InMemoryStream } from "@executablemd/durable-streams";
import { DocumentOutput, Elicitation, execute } from "../mod.ts";
import type { Json } from "../mod.ts";
import { executeInstalled } from "../host.ts";
import type { TerminalPassages } from "../host.ts";
import { retainedSource } from "../src/root-source.ts";

const OWNER = "packages/core/tests/terminal-captures.test.ts";
const SECRET = "synthetic-code-81";

interface Observed {
  readonly output: string;
  readonly chunks: readonly string[];
  readonly live: readonly TerminalPassages[];
  readonly settled: readonly TerminalPassages[];
}

function* observe(
  source: string,
  options: { bindings?: Record<string, Json>; stream?: InMemoryStream } = {},
): Operation<Observed> {
  const live: TerminalPassages[] = [];
  const settled: TerminalPassages[] = [];
  const execution = yield* executeInstalled(
    {
      ...retainedSource("captures.md", source),
      stream: options.stream ?? (yield* useJournalStream("captures.md")),
    },
    [
      {
        terminalPassages: {
          live: (chunk) => void live.push(chunk),
          settled: (output) => void settled.push(output),
        },
      },
    ],
    { initialBindings: options.bindings ?? {} },
  );
  const chunks: string[] = [];
  const reading = yield* spawn(function* () {
    const output = yield* execution.output;
    let next = yield* output.next();
    while (!next.done) {
      chunks.push(next.value);
      next = yield* output.next();
    }
    return next.value;
  });
  const result = yield* execution;
  if (!result.ok) {
    throw result.error;
  }
  return { output: yield* reading, chunks, live, settled };
}

function taken({ text, passages }: TerminalPassages): string[] {
  return passages.map(({ start, end }) => text.slice(start, end));
}

/** A Round whose command writes these bytes and whose Output is `body`. */
function round(body: string, stdout: string, stderr = ""): string {
  const write = (text: string) =>
    `printf '${[...new TextEncoder().encode(text)].map((byte) => `\\${byte.toString(8).padStart(3, "0")}`).join("")}'`;
  return [
    '```sh exec as="run"',
    `${write(stdout)}; ${write(stderr)} >&2`,
    "```",
    "<Output>",
    body,
    "</Output>",
  ].join("\n");
}

describe("command text in a rendered Output", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("reports whole lines of direct references and changes nothing it renders", function* () {
    const source = round(
      "**Before**\n\n  {run.stdout}{run.stderr}  \n\n`\\x1b[31m`\n\n**After**",
      "界\tone\nto\r10%\n",
      "\x1b[31merr\x1b[0m\n",
    );
    const seen = yield* observe(source);
    const passage = "界\tone\nto\r10%\n\x1b[31merr\x1b[0m\n";
    expect(seen.settled.map(taken)).toEqual([[passage]]);
    expect(seen.live.flatMap(taken)).toEqual([passage]);
    expect(seen.live.map((one) => one.text)).toEqual([...seen.chunks]);
    expect(seen.settled[0]?.text).toBe(seen.output);

    const plain = yield* execute({
      ...retainedSource("captures.md", source),
      stream: yield* useJournalStream("plain.md"),
    });
    const result = yield* plain;
    expect(result.ok && result.value).toBe(seen.output);
  });

  it("reports a body of two adjacent references as one passage", function* () {
    const seen = yield* observe(
      round("{run.stdout}{run.stderr}", "out", "err").replaceAll(/\n(?=\{|<\/Output)/g, ""),
    );
    expect(seen.settled.map(taken)).toEqual([["outerr"]]);
  });

  it("reports the lines of an element written on lines of its own", function* () {
    const seen = yield* observe(
      round(
        "<If condition={true}>\n{run.stdout}\n</If>\n\nText <If condition={true}>{run.stdout}</If>",
        "out",
      ),
    );
    expect(seen.settled.map(taken)).toEqual([["out"]]);
  });

  it("claims no prose, example, computed, assigned or inherited text", function* () {
    const body = [
      "Value: {run.stdout}",
      "",
      "{run.stdout} trailing",
      "",
      "```text",
      "{run.stdout}",
      "```",
      "",
      "`a",
      "{run.stdout}",
      "b`",
      "",
      "\\{run.stdout}",
      "",
      "{run.exitCode}",
      "",
      "{copy}",
      "",
      "{old.stdout}",
      "",
      "{run.stdout}{old.stdout}",
      "",
      "{props.stdout}",
      "",
      "same",
    ].join("\n");
    const seen = yield* observe(
      `\`\`\`sh exec as="run"\nprintf same\n\`\`\`\n<Let as="copy">{run.stdout}</Let>\n<Output>\n${body}\n</Output>`,
      { bindings: { old: { exitCode: 0, stdout: "same", stderr: "" } } },
    );
    expect(seen.settled.map(taken)).toEqual([[]]);
    expect(seen.live.flatMap(taken)).toEqual([]);
  });

  it("reports the same passages when an unfinished run is replayed", function* () {
    const stream = yield* useJournalStream("captures.md");
    const source = round("{run.stdout}", "first\tline\n");
    const first = yield* observe(source, { stream });
    const unfinished = yield* useJournalStream("unfinished.md");
    for (const event of (yield* stream.readAll()).slice(0, -1)) {
      yield* unfinished.append(event);
    }
    yield* API.Process.around({
      // deno-lint-ignore require-yield
      *exec(): Operation<never> {
        throw new Error("a replayed command ran");
      },
    });
    const again = yield* observe(source, { stream: unfinished });
    expect(again.live).toEqual(first.live);
    expect(again.settled).toEqual(first.settled);
    expect(taken(again.settled[0]!)).toEqual(["first\tline\n"]);
  });

  it("drops live coordinates a filter moved and keeps the recorded ones", function* () {
    yield* DocumentOutput.around({
      *output([text, exact], next) {
        yield* next(text.replace("Before", "Earlier"), exact);
      },
    });
    const seen = yield* observe(round("Before\n\n{run.stdout}", "a\tb"));
    expect(seen.live.map((one) => one.text)).toEqual([...seen.chunks]);
    expect(seen.live.flatMap(taken)).toEqual([]);
    expect(seen.settled.map(taken)).toEqual([["a\tb"]]);
  });

  it("follows protected text and drops only the passage it rewrote", function* () {
    yield* Elicitation.around({
      // deno-lint-ignore require-yield
      *elicit() {
        return { code: SECRET };
      },
    });
    const seen = yield* observe(
      [
        '```sh exec as="early"',
        `printf 'has ${SECRET}'`,
        "```",
        '<Elicit schema={{type:"object",properties:{code:{type:"string",writeOnly:true}},required:["code"],additionalProperties:false}} as="answer">Enter a code.</Elicit>',
        '```sh exec as="three"',
        "printf 'clean\\tline'",
        "```",
        "<Output>",
        `Prose holding ${SECRET}.`,
        "",
        "{early.stdout}",
        "",
        "{three.stdout}",
        "</Output>",
      ].join("\n"),
    );
    expect(seen.output).not.toContain(SECRET);
    expect(seen.settled[0]?.text).toBe(seen.output);
    expect(seen.settled.map(taken)).toEqual([["clean\tline"]]);
    expect(seen.live.flatMap(taken)).toEqual(["clean\tline"]);
  });
});
