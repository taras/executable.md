/**
 * `xmd run` asking with fields in the terminal it runs in (spec §6.16.1).
 *
 * Every row runs the real command in a real terminal, types what a person
 * types, and reads the screen it leaves. What needs no terminal to show, such
 * as who has the keyboard, is in `run-form.test.ts`.
 */

import { readTextFile, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliShellCommand, runShell, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { type Operation, sleep } from "effection";
import { join } from "node:path";
import { ended } from "./support/repl-files-journey.ts";
import { allocate, focusing, type Pty, showing } from "./support/pty.ts";

const OPEN_MS = 120_000;
const ACT_MS = 30_000;

const RELEASE = `# Release

Tests passed. The build is ready to publish.

<Elicit as="release">
Configure the release

<Form.Input name="version" label="Version" help="The version to publish." required />
<Form.Input name="rollout" label="Rollout" type="number" help="A whole number from 1 to 100." required />
<Form.Input name="notify" label="Notify the team" help="Sends a message." type="boolean" />
<Form.Select1 name="channel" label="Channel" help="Who can install this version." required>
<Form.Item value="stable" label="Everyone" />
<Form.Item value="beta" label="Early access" />
</Form.Select1>
<Form.Secret name="token" label="Release token" help="Never shown, logged or saved." required />
</Elicit>

\`\`\`js eval
const kinds = [release.rollout, release.notify].map((one) => typeof one).join(" and ");
\`\`\`

Publishing {release.version} to {release.channel} as {kinds}.
`;

const TWO = `Before the questions.

<Elicit as="first">
Who is it for?

<Form.Input name="reader" label="Reader" required />
</Elicit>

Written for {first.reader}.

<Elicit as="second">
Who signs it?

<Form.Input name="signer" label="Signer" required />
</Elicit>

Signed by {second.signer}.
`;

const PASSWORD = "hunter2-of-this-test";

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const ENTER = "\r";
const TAB = "\t";
const ESCAPE = "\x1b";

interface Started {
  readonly pty: Pty;
  readonly home: string;
  readonly journal: string;
}

/** Run a document in a terminal of its own, with its modes noted before and after. */
function* started(
  document: string,
  window: { readonly columns: number; readonly rows: number },
): Operation<Started> {
  const home = yield* useTempDirectory("xmd-run-form-");
  const [path, journal] = [join(home, "document.md"), join(home, "events.jsonl")];
  yield* writeTextFile(path, document);
  const run = cliShellCommand(["run", path, "--journal", journal]);
  const pty = yield* allocate(
    [
      `stty -g > ${shellQuote(join(home, "before"))}`,
      run,
      "code=$?",
      `stty -g > ${shellQuote(join(home, "after"))}`,
      '(exit "$code")',
    ].join("; "),
    home,
    window,
  );
  return { pty, home, journal };
}

function* restored(home: string): Operation<void> {
  expect(yield* readTextFile(join(home, "after"))).toBe(yield* readTextFile(join(home, "before")));
}

function at(screen: readonly string[], text: string): number {
  const found = screen.findIndex((line) => line.includes(text));
  if (found === -1) {
    throw new Error(`the screen shows no ${text}: ${JSON.stringify(screen)}`);
  }
  return found;
}

describe("xmd run: a form in the terminal", () => {
  it("asks under the output, keeps a refused draft, and goes on with typed values", function* () {
    const { pty, home, journal } = yield* started(RELEASE, { columns: 100, rows: 40 });
    yield* showing(pty, "Submit", OPEN_MS);

    const opened = yield* pty.shows();
    const question = at(opened, "? Configure the release");
    expect(at(opened, "The build is ready to publish.")).toBeLessThan(question);
    expect(question).toBeLessThan(at(opened, "Version"));
    expect(at(opened, "Release token")).toBeLessThan(at(opened, "Submit"));
    expect(opened.join("\n")).not.toContain("Publishing");
    expect(opened.join("\n")).not.toMatch(/Cancel|Close/);

    yield* pty.type("2.4.0");
    yield* focusing(pty, "▎ 2.4.0", ACT_MS);
    yield* pty.type(ESCAPE);
    // What follows Escape at once is read as one key with Alt.
    yield* sleep(300);
    yield* pty.type(ENTER);
    yield* pty.type("most");
    yield* focusing(pty, "▎ most", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "☐ Notify", ACT_MS);
    yield* pty.type(" ");
    yield* focusing(pty, "☑ Notify", ACT_MS);
    yield* pty.type(TAB);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, "× 3 to fix", ACT_MS);
    yield* focusing(pty, "▎ most", ACT_MS);
    const refused = yield* pty.shows();
    at(refused, "2.4.0");
    at(refused, "☑ Notify");
    expect(at(refused, "Enter a number, such as 42 or 3.5.")).toBeGreaterThan(at(refused, "most"));

    yield* pty.type("\x7f\x7f\x7f\x7f25");
    yield* showing(pty, "× 2 to fix", ACT_MS);
    yield* focusing(pty, "▎ 25", ACT_MS);
    expect((yield* pty.shows()).join("\n")).not.toContain("Enter a number");

    yield* pty.type(ENTER);
    yield* focusing(pty, "☑ Notify", ACT_MS);
    yield* pty.type(DOWN);
    yield* focusing(pty, "○ Everyone", ACT_MS);
    yield* pty.type(DOWN);
    yield* focusing(pty, "○ Early access", ACT_MS);
    yield* pty.type(UP);
    yield* focusing(pty, "○ Everyone", ACT_MS);
    yield* pty.type(DOWN);
    yield* pty.type(ENTER);
    yield* showing(pty, "◉ Early access", ACT_MS);
    yield* pty.type(PASSWORD);
    yield* showing(pty, "•".repeat(PASSWORD.length), ACT_MS);
    expect((yield* pty.shows()).join("\n")).not.toContain(PASSWORD);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    expect(yield* ended(pty)).toBe(0);
    const over = yield* pty.shows();
    const summary = at(over, "✓ Configure the release");
    expect(at(over, "The build is ready to publish.")).toBeLessThan(summary);
    expect(over[summary + 1]).toContain(
      "Version 2.4.0 · Rollout 25 · Notify the team: yes · Channel Early access",
    );
    expect(over[summary + 2]).toContain("Release token: provided, hidden");
    expect(at(over, "Publishing 2.4.0 to beta as number and boolean.")).toBeGreaterThan(summary);
    expect(over.join("\n")).not.toMatch(/Submit|\? Configure/);
    expect(yield* pty.finalOutput()).not.toContain(PASSWORD);
    const recorded = yield* readTextFile(journal);
    expect(recorded).toContain('"version":"2.4.0"');
    expect(recorded).not.toContain(PASSWORD);
    yield* restored(home);
  });

  it("stops on Ctrl+C with no answer for the open question", function* () {
    const { pty, home, journal } = yield* started(TWO, { columns: 100, rows: 40 });
    yield* showing(pty, "? Who is it for?", OPEN_MS);
    yield* pty.type("Ada");
    yield* focusing(pty, "▎ Ada", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, "? Who signs it?", OPEN_MS);
    const second = yield* pty.shows();
    expect(at(second, "✓ Who is it for?")).toBeLessThan(at(second, "Written for Ada."));
    expect(at(second, "Written for Ada.")).toBeLessThan(at(second, "? Who signs it?"));
    yield* pty.type("Grace");
    yield* focusing(pty, "▎ Grace", ACT_MS);
    yield* pty.type("\x03");

    expect(yield* ended(pty)).toBe(130);
    const over = yield* pty.shows();
    const summary = at(over, "× Who signs it?");
    expect(over[summary + 1]).toContain("Stopped. No answer was submitted.");
    expect(over.join("\n")).not.toMatch(/Grace|Signed by|Submit/);
    const recorded = yield* readTextFile(journal);
    expect(recorded).toContain("Ada");
    expect(recorded).not.toContain("Grace");
    yield* restored(home);
  });

  it("keeps Submit in a small window and says which fields are out of sight", function* () {
    const { pty } = yield* started(RELEASE, { columns: 72, rows: 16 });
    yield* showing(pty, "Submit", OPEN_MS);
    const opened = yield* pty.shows();
    at(opened, "? Configure the release");
    at(opened, "Version");
    expect(opened.join("\n")).toMatch(/↓ \d more fields/);

    yield* pty.type(TAB);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);
    yield* showing(pty, "× 4 to fix", ACT_MS);
    yield* pty.type("2.4.0\r25\r\r");
    yield* showing(pty, "Early access", ACT_MS);
    yield* showing(pty, "↑", ACT_MS);
    const lower = yield* pty.shows();
    at(lower, "? Configure the release");
    at(lower, "Submit");
    expect(lower.join("\n")).toMatch(/↑ \d more field/);
    yield* pty.type("\x03");
    expect(yield* ended(pty)).toBe(130);
  });

  it("refuses a question without a terminal and says what to do", function* () {
    const home = yield* useTempDirectory("xmd-run-form-refused-");
    const path = join(home, "document.md");
    yield* writeTextFile(path, TWO);

    const run = yield* runShell(`echo | ${cliShellCommand(["run", path])}`).join();
    expect(run.code).toBe(1);
    expect(run.stdout).not.toContain("Written for");
    const said = run.stdout + run.stderr;
    expect(said).toContain("This question needs a terminal");
    expect(said).toContain("supply the answer with an <Answers> region");
    expect(said).not.toContain("http://");
  });

  it("asks nobody without a terminal when <Answers> does", function* () {
    const home = yield* useTempDirectory("xmd-run-form-piped-");
    const answered = join(home, "answered.md");
    yield* writeTextFile(
      answered,
      `<Answers>\n<Answer template="Who is it for?{?rest}" value={{ reader: "Ada" }} />\n` +
        `<Answer template="Who signs it?{?rest}" value={{ signer: "Grace" }} />\n\n${TWO}\n</Answers>\n`,
    );

    const run = yield* runShell(`echo | ${cliShellCommand(["run", answered])}`).join();
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("Written for Ada.");
    expect(run.stdout).toContain("Signed by Grace.");
  });

  it("serializes a concurrent parent question and nested host=run child", function* () {
    const home = yield* useTempDirectory("xmd-run-form-nested-");
    const [rootPath, childPath] = [join(home, "root.md"), join(home, "child.md")];
    yield* writeTextFile(
      childPath,
      [
        '<Elicit as="answer">',
        "Child question?",
        "",
        '<Form.Input name="value" label="Child value" required />',
        "</Elicit>",
        "",
        "Child answered: {answer.value}.",
        "",
      ].join("\n"),
    );
    yield* writeTextFile(
      rootPath,
      [
        "<Testing>",
        "<All>",
        "<Spawn>",
        '<Test name="nested">',
        '<Execution host="run" target="./child.md" as="child">',
        '<CollectOutput as="childOutput" />',
        "<AssertEquals actual={child.result.ok} expected={true} />",
        '<AssertStringIncludes actual={childOutput} expected="Child answered: from-child." />',
        "</Execution>",
        "</Test>",
        "</Spawn>",
        "<Spawn>",
        '<Elicit as="parent">',
        "Parent question?",
        "",
        '<Form.Input name="value" label="Parent value" required />',
        "</Elicit>",
        "",
        "Parent answered: {parent.value}.",
        "</Spawn>",
        "</All>",
        "</Testing>",
        "",
      ].join("\n"),
    );
    const pty = yield* allocate(
      [
        `cd ${shellQuote(home)}`,
        `stty -g > ${shellQuote(join(home, "before"))}`,
        cliShellCommand(["run", rootPath]),
        "code=$?",
        `stty -g > ${shellQuote(join(home, "after"))}`,
        '(exit "$code")',
      ].join("; "),
      home,
      { columns: 100, rows: 40 },
    );

    yield* showing(pty, "Submit", OPEN_MS);
    // Give the concurrent branch time to race if serialization is broken.
    yield* sleep(400);
    const opened = (yield* pty.shows()).join("\n");
    const parentFirst = opened.includes("? Parent question?");
    const childFirst = opened.includes("? Child question?");
    expect(parentFirst !== childFirst).toBe(true);
    expect(opened.match(/\? (?:Parent|Child) question\?/g)).toHaveLength(1);

    const firstAnswer = parentFirst ? "from-parent" : "from-child";
    const secondAnswer = parentFirst ? "from-child" : "from-parent";
    const secondPrompt = parentFirst ? "? Child question?" : "? Parent question?";
    const firstSummary = parentFirst ? "✓ Parent question?" : "✓ Child question?";

    yield* pty.type(firstAnswer);
    yield* focusing(pty, `▎ ${firstAnswer}`, ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, secondPrompt, ACT_MS);
    const between = yield* pty.shows();
    expect(at(between, firstSummary)).toBeLessThan(at(between, secondPrompt));

    yield* pty.type(secondAnswer);
    yield* focusing(pty, `▎ ${secondAnswer}`, ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    expect(yield* ended(pty)).toBe(0);
    const over = (yield* pty.shows()).join("\n");
    expect(over).toContain("✓ Parent question?");
    expect(over).toContain("Parent value from-parent");
    expect(over).toContain("✓ Child question?");
    expect(over).toContain("Child value from-child");
    expect(over).toContain("Parent answered: from-parent.");
    expect(over).not.toContain("❌");
    yield* restored(home);
  });

  it("serializes concurrent sibling host=run children under xmd test", function* () {
    const home = yield* useTempDirectory("xmd-run-form-siblings-");
    const [suitePath, leftPath, rightPath] = [
      join(home, "suite.test.md"),
      join(home, "left.md"),
      join(home, "right.md"),
    ];
    yield* writeTextFile(
      leftPath,
      [
        '<Elicit as="answer">',
        "Left child question?",
        "",
        '<Form.Input name="value" label="Left value" required />',
        "</Elicit>",
        "",
        "Left answered: {answer.value}.",
        "",
      ].join("\n"),
    );
    yield* writeTextFile(
      rightPath,
      [
        '<Elicit as="answer">',
        "Right child question?",
        "",
        '<Form.Input name="value" label="Right value" required />',
        "</Elicit>",
        "",
        "Right answered: {answer.value}.",
        "",
      ].join("\n"),
    );
    yield* writeTextFile(
      suitePath,
      [
        "<All>",
        "<Spawn>",
        '<Test name="left">',
        '<Execution host="run" target="./left.md" as="left">',
        '<CollectOutput as="leftOutput" />',
        "<AssertEquals actual={left.result.ok} expected={true} />",
        '<AssertStringIncludes actual={leftOutput} expected="Left answered: from-left." />',
        "</Execution>",
        "</Test>",
        "</Spawn>",
        "<Spawn>",
        '<Test name="right">',
        '<Execution host="run" target="./right.md" as="right">',
        '<CollectOutput as="rightOutput" />',
        "<AssertEquals actual={right.result.ok} expected={true} />",
        '<AssertStringIncludes actual={rightOutput} expected="Right answered: from-right." />',
        "</Execution>",
        "</Test>",
        "</Spawn>",
        "</All>",
        "",
      ].join("\n"),
    );
    const pty = yield* allocate(
      [
        `cd ${shellQuote(home)}`,
        `stty -g > ${shellQuote(join(home, "before"))}`,
        cliShellCommand(["test", suitePath]),
        "code=$?",
        `stty -g > ${shellQuote(join(home, "after"))}`,
        '(exit "$code")',
      ].join("; "),
      home,
      { columns: 100, rows: 40 },
    );

    yield* showing(pty, "Submit", OPEN_MS);
    yield* sleep(400);
    const opened = (yield* pty.shows()).join("\n");
    const leftFirst = opened.includes("? Left child question?");
    const rightFirst = opened.includes("? Right child question?");
    expect(leftFirst !== rightFirst).toBe(true);
    expect(opened.match(/\? (?:Left|Right) child question\?/g)).toHaveLength(1);

    const firstAnswer = leftFirst ? "from-left" : "from-right";
    const secondAnswer = leftFirst ? "from-right" : "from-left";
    const secondPrompt = leftFirst ? "? Right child question?" : "? Left child question?";
    const firstSummary = leftFirst ? "✓ Left child question?" : "✓ Right child question?";

    yield* pty.type(firstAnswer);
    yield* focusing(pty, `▎ ${firstAnswer}`, ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, secondPrompt, ACT_MS);
    const between = yield* pty.shows();
    expect(at(between, firstSummary)).toBeLessThan(at(between, secondPrompt));

    yield* pty.type(secondAnswer);
    yield* focusing(pty, `▎ ${secondAnswer}`, ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    expect(yield* ended(pty)).toBe(0);
    const over = (yield* pty.shows()).join("\n");
    expect(over).toContain("✓ Left child question?");
    expect(over).toContain("Left value from-left");
    expect(over).toContain("✓ Right child question?");
    expect(over).toContain("Right value from-right");
    expect(over).not.toContain("❌");
    yield* restored(home);
  });
});
