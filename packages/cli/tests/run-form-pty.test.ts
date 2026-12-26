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
});
