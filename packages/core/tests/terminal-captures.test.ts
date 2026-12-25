import { API } from "@executablemd/runtime";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { timebox } from "@effectionx/timebox";
import { scoped, spawn } from "effection";
import type { Operation, Result } from "effection";
import type { InMemoryStream } from "@executablemd/durable-streams";
import {
  Component,
  DocumentOutput,
  Elicitation,
  execute,
  parseMarkdownDefinition,
  useNormalizedOutput,
} from "../mod.ts";
import type { Json } from "../mod.ts";
import { executeInstalled } from "../host.ts";
import type { TerminalPassageObserver, TerminalPassages } from "../host.ts";
import { retainedSource } from "../src/root-source.ts";
import { useTempFileCompiler } from "../src/temp-file-compiler.ts";

const OWNER = "packages/core/tests/terminal-captures.test.ts";
const SECRET = "synthetic-code-81";

interface Observed {
  readonly output: string;
  readonly chunks: readonly string[];
  readonly live: readonly TerminalPassages[];
  readonly settled: readonly TerminalPassages[];
}

interface Observing {
  readonly bindings?: Record<string, Json>;
  readonly stream?: InMemoryStream;
  readonly observers?: readonly TerminalPassageObserver[];
  readonly install?: () => Operation<void>;
}

/** Run one document to its end and keep what it said, failed or not. */
function* observed(
  source: string,
  options: Observing = {},
): Operation<Observed & { readonly result: Result<Json> }> {
  const live: TerminalPassages[] = [];
  const settled: TerminalPassages[] = [];
  const execution = yield* executeInstalled(
    {
      ...retainedSource("captures.md", source),
      stream: options.stream ?? (yield* useJournalStream("captures.md")),
    },
    [
      ...(options.observers ?? []).map((terminalPassages) => ({ terminalPassages })),
      {
        terminalPassages: {
          live: (chunk) => void live.push(chunk),
          settled: (output) => void settled.push(output),
        },
        ...(options.install === undefined ? {} : { install: options.install }),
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
  return { result, output: yield* reading, chunks, live, settled };
}

function* observe(source: string, options: Observing = {}): Operation<Observed> {
  const seen = yield* observed(source, options);
  if (!seen.result.ok) {
    throw seen.result.error;
  }
  return seen;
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

const ELICIT =
  '<Elicit schema={{type:"object",properties:{code:{type:"string",writeOnly:true}},required:["code"],additionalProperties:false}} as="answer">Enter a code.</Elicit>';

/** A Round that is told a protected value before it renders. */
function protectedRound(body: string, stdout: string): string {
  return `${ELICIT}\n${round(body, stdout)}`.replace("\n</Output>", "</Output>");
}

function* useSecret(): Operation<void> {
  yield* Elicitation.around({
    // deno-lint-ignore require-yield
    *elicit() {
      return { code: SECRET };
    },
  });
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

  it("leaves a line inside a Markdown construct to that construct", function* () {
    const bodies: Record<string, string> = {
      emphasis: "**start\n{run.stdout}\nend**",
      "a link": "[click\n{run.stdout}\nhere](https://example.com)",
      "a struck line": "~~start\n{run.stdout}\nend~~",
      "a quote": "> quoted\n{run.stdout}",
      "a list": "- item\n  {run.stdout}",
      "a table": "| a | b |\n| - | - |\n{run.stdout}",
      "a heading": "{run.stdout}\n---",
      "indented code": "Text\n\n      {run.stdout}",
      "a code span after an escaped backtick": "\\` `code\n{run.stdout}\nend`",
      "an emphasis nothing closes": "**bold\n{run.stdout}\n<If condition={true}>ok</If>",
      "a property's name": "{props.\n{run.stdout}\n}",
    };
    for (const [name, body] of Object.entries(bodies)) {
      const seen = yield* observe(round(body, "out"));
      expect({ name, taken: seen.settled.map(taken) }).toEqual({ name, taken: [[]] });
      expect({ name, live: seen.live.flatMap(taken) }).toEqual({ name, live: [] });
    }
  });

  it("reports a plain line beside finished Markdown", function* () {
    const bodies = [
      "Literal \\` a\n{run.stdout}\nand \\` b",
      "**Bold**, `code` and [a link](https://example.com)\n{run.stdout}\n*after*",
      "- item\n\n{run.stdout}\n\n> quote",
      "{run.stdout}\n\n**never closed",
    ];
    for (const body of bodies) {
      const seen = yield* observe(round(body, "out"));
      expect({ body, taken: seen.settled.map(taken) }).toEqual({ body, taken: [["out"]] });
    }
  });

  it("leaves content a component places to that component", function* () {
    const box = "---\nname: Box\n---\n\n{of}<Content />\n";
    for (const of of ["Prefix: ", ""]) {
      yield* scoped(function* () {
        const seen = yield* observe(
          round('<Box>\n```sh exec as="inner"\nprintf out\n```\n{inner.stdout}\n</Box>', "out"),
          {
            *install() {
              yield* Component.around({
                *importComponent([name, position], next) {
                  return name === "Box"
                    ? yield* parseMarkdownDefinition("Box", "Box.md", box.replace("{of}", of))
                    : yield* next(name, position);
                },
              });
            },
          },
        );
        expect(seen.output).toContain(`${of}out`);
        expect(seen.settled.map(taken)).toEqual([[]]);
      });
    }
  });

  it("reports the branch a structural element takes, whatever it holds beside it", function* () {
    const bodies: [string, string[]][] = [
      ["<If condition={true}>\n{run.stdout}\n<Else>\nno\n</Else>\n</If>", ["out\n"]],
      ["<If condition={false}>\nno\n<Else>\n{run.stdout}\n</Else>\n</If>", ["out\n"]],
      [
        "<If condition={true}>\n{run.stdout}\n<If condition={true}>\n{run.stderr}\n</If>\n</If>",
        ["out\n", "err\n"],
      ],
      ["<Try>\n{run.stdout}\n<Catch>\nno\n</Catch>\n</Try>", ["out\n"]],
      ['<Each in={[1, 2]} let="n">\n{run.stdout}\n</Each>', ["out\n", "out\n"]],
      ["Text <If condition={true}>\n{run.stdout}\n</If>", ["out\n"]],
      ["<If condition={true}>{run.stdout}</If>", []],
      ["<If condition={true}>\n> quoted\n{run.stdout}\n</If>", []],
    ];
    for (const [body, expected] of bodies) {
      const seen = yield* observe(round(body, "out\n", "err\n"));
      expect({ body, taken: seen.settled.map(taken) }).toEqual({ body, taken: [expected] });
    }
    const tight = round("<If condition={true}>\n{run.stdout}\n</If>", "out\n");
    const seen = yield* observe(tight.replace("</If>\n</Output>", "</If></Output>"));
    expect(seen.settled.map(taken)).toEqual([["out\n"]]);
  });

  it("runs nothing a document put on a result, and takes no alias for one", function* () {
    yield* useTempFileCompiler();
    const spoof = [
      "```js eval",
      "let reads = 0;",
      "const real = run.stdout;",
      'Object.defineProperty(run, "stdout", {',
      "  get: () => { reads += 1; return reads === 2 ? real : `SPOOFED ${reads}`; },",
      "});",
      "```",
    ].join("\n");
    const source = round("{run.stdout}\n\nReads: {run.stdout}", "out").replace(
      "<Output>",
      `${spoof}\n<Output>`,
    );
    const seen = yield* observe(source);
    expect(seen.settled.map(taken)).toEqual([[]]);
    // Observing reads the document's own accessor as often as rendering does.
    const plain = yield* execute({
      ...retainedSource("captures.md", source),
      stream: yield* useJournalStream("plain.md"),
    });
    const result = yield* plain;
    expect(result.ok && result.value).toBe(seen.output);

    const aliased = round("{alias.stdout}", "out").replace(
      "<Output>",
      '<Let as="alias" value={run} />\n<Output>',
    );
    expect((yield* observe(aliased)).settled.map(taken)).toEqual([[]]);
  });

  it("follows passages through whitespace normalization", function* () {
    const body = "**Before**  \n\n\n\n{run.stdout}\n\n\n\n{run.stderr}\n\nAfter";
    const seen = yield* observe(round(body, "a\tb", "x  \ny\n\n\n\nz"), {
      install: useNormalizedOutput,
    });
    expect(seen.live.map((one) => one.text)).toEqual([...seen.chunks]);
    expect(seen.live[0]?.text).toContain("**Before**\n\na\tb\n\nx\ny");
    // The second capture lost bytes of its own.
    expect(seen.live.map(taken)).toEqual([["a\tb"]]);
    expect(seen.settled.map(taken)).toEqual([["a\tb", "x  \ny\n\n\n\nz"]]);
  });

  it("keeps a clean passage before text protected display holds back", function* () {
    const [before, after] = ["ok\tline\n", `ending with ${SECRET.slice(0, 3)}`];
    const seen = yield* observe(protectedRound(`{run.stdout}\n\n${after}`, before), {
      install: useSecret,
    });
    expect(seen.live.map((one) => one.text)).toEqual([...seen.chunks]);
    expect(seen.chunks.at(-1)).toBe("[redacted]");
    expect(seen.live.map(taken)).toEqual([[before], []]);
    expect(seen.settled.map(taken)).toEqual([[before]]);
  });

  it("drops a command's text that protected display rewrote before it was bound", function* () {
    const source = [
      ELICIT,
      '```sh exec as="run"',
      "printf 'got %s' {answer.code}; printf 'a\\tb' >&2",
      "```",
      "<Output>",
      "{run.stdout}",
      "",
      "{run.stderr}",
      "</Output>",
    ].join("\n");
    const seen = yield* observe(source, { install: useSecret });
    expect(seen.output).toContain("got [redacted]");
    expect(seen.live.flatMap(taken)).toEqual(["a\tb"]);
    expect(seen.settled.map(taken)).toEqual([["a\tb"]]);
  });

  it("reports both readings of a failed document's Output", function* () {
    const seen = yield* observed(
      `${round("{run.stdout}", "partial\tout\n")}\n<Fail message="boom" />`,
    );
    expect(seen.result.ok).toBe(false);
    expect(seen.output).toContain("partial\tout\n");
    expect(seen.live.map((one) => one.text)).toEqual([...seen.chunks]);
    expect(seen.live.map(taken)).toEqual([["partial\tout\n"]]);
    expect(seen.settled).toEqual(seen.live);
  });

  it("goes on whatever an observer throws, to the last held-back piece", function* () {
    const source = protectedRound(`{run.stdout}\n\nending with ${SECRET.slice(0, 3)}`, "a\tb");
    const stream = yield* useJournalStream("captures.md");
    const thrown: string[] = [];
    const seen = yield* timebox(5_000, () =>
      observed(source, {
        stream,
        install: useSecret,
        observers: [
          {
            live() {
              thrown.push("live");
              throw new Error("observer live exploded");
            },
            settled() {
              thrown.push("settled");
              throw new Error("observer settled exploded");
            },
          },
        ],
      }),
    );
    if (seen.timeout) {
      throw new Error("the output never closed");
    }
    expect(thrown).toEqual(["live", "settled", "live"]);
    expect(seen.value.result.ok).toBe(true);
    expect(seen.value.chunks).toHaveLength(2);
    expect(seen.value.live.map(taken)).toEqual([["a\tb"], []]);
    const close = (yield* stream.readAll()).at(-1);
    expect(close?.type === "close" && close.result).toMatchObject({
      status: "ok",
      value: { status: "ok" },
    });
  });
});
