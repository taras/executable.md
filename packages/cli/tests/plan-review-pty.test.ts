/**
 * `xmd plan` asking for its review in a terminal (specs/plan-command-spec.md).
 *
 * Every row runs the real command in a real terminal with its standard output
 * sent elsewhere, as `xmd plan … | xmd run -` does, and an ACP agent that
 * answers each turn with the same scripted Plan. Whose answer a review takes is
 * in `plan-component.test.ts`.
 */

import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliShellCommand, runShell, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import type { Operation } from "effection";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ended } from "./support/repl-files-journey.ts";
import { allocate, focusing, type Pty, showing } from "./support/pty.ts";

const OPEN_MS = 120_000;
const ACT_MS = 30_000;
const PEER = fileURLToPath(new URL("./fixtures/plan-peer.cjs", import.meta.url));

/** Longer than the form could show of it at once. */
const PLAN = [
  "# Say hello",
  "",
  ...Array.from({ length: 30 }, (_, at) => `Step ${at + 1} of the greeting.`),
  "",
  "Hello from the approved Plan.",
  "",
].join("\n");

const DOWN = "\x1b[B";
const ENTER = "\r";

interface World {
  readonly home: string;
  /** Every prompt the agent was sent, or none when it never started. */
  readonly prompts: string;
  /** The command line, with the agent it plans through. */
  readonly plan: string;
}

function* useWorld(): Operation<World> {
  const home = yield* useTempDirectory("xmd-plan-pty-");
  const [reply, prompts] = [join(home, "reply.md"), join(home, "prompts")];
  yield* writeTextFile(reply, PLAN);
  const agent = ["node", PEER, reply, prompts].map((word) => JSON.stringify(word)).join(" ");
  const plan = cliShellCommand(["plan", "Write a greeting.", "--default-agent", agent]);
  return { home, prompts, plan };
}

/** Run one shell line in a terminal, with its modes noted before and after. */
function* started(world: World, line: string): Operation<Pty> {
  return yield* allocate(
    [
      `stty -g > ${shellQuote(join(world.home, "before"))}`,
      line,
      "code=$?",
      `stty -g > ${shellQuote(join(world.home, "after"))}`,
      '(exit "$code")',
    ].join("; "),
    world.home,
    { columns: 100, rows: 90 },
  );
}

function* restored({ home }: World): Operation<void> {
  expect(yield* readTextFile(join(home, "after"))).toBe(yield* readTextFile(join(home, "before")));
}

describe("xmd plan: the review in the terminal", () => {
  it("reviews on stderr and leaves only the approved Plan on stdout", function* () {
    const world = yield* useWorld();
    const out = join(world.home, "stdout");
    const pty = yield* started(world, `${world.plan} > ${shellQuote(out)}`);
    yield* showing(pty, "Submit", OPEN_MS);

    const opened = (yield* pty.shows()).join("\n");
    // The whole draft is above the form, not scrolled out of reach inside it.
    for (const text of ["Step 1 of", "Step 30 of", "Hello from the approved Plan."]) {
      expect(opened).toContain(text);
    }
    expect(opened.indexOf("Waiting for your review")).toBeLessThan(opened.indexOf("Step 1 of"));
    expect(opened.indexOf("Hello from the approved")).toBeLessThan(
      opened.indexOf("? Review the draft Plan"),
    );
    expect(opened).not.toContain("http://");
    expect(yield* readTextFile(out)).toBe("");

    yield* focusing(pty, "○ Approve", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    expect(yield* ended(pty)).toBe(0);
    expect(yield* readTextFile(out)).toBe(PLAN);
    const over = (yield* pty.shows()).join("\n");
    expect(over).toContain("✓ Review the draft Plan");
    expect(over.indexOf("✓ Review the draft Plan")).toBeLessThan(
      over.indexOf("Finalizing the Plan"),
    );
    yield* restored(world);
  });

  it("asks what to change, and hands the approved Plan to xmd run", function* () {
    const world = yield* useWorld();
    const out = join(world.home, "stdout");
    const run = cliShellCommand(["run", "-"]);
    const pty = yield* started(world, `${world.plan} | ${run} > ${shellQuote(out)}`);
    yield* showing(pty, "Submit", OPEN_MS);
    yield* focusing(pty, "○ Approve", ACT_MS);
    yield* pty.type(DOWN);
    yield* focusing(pty, "○ Request changes", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, "? What should change in the draft", ACT_MS);
    yield* pty.type("Be warmer");
    yield* focusing(pty, "▎ Be warmer", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    yield* showing(pty, "2nd of up to", OPEN_MS);
    yield* focusing(pty, "○ Approve", ACT_MS);
    yield* pty.type(ENTER);
    yield* focusing(pty, "Submit", ACT_MS);
    yield* pty.type(ENTER);

    expect(yield* ended(pty)).toBe(0);
    expect(yield* readTextFile(world.prompts)).toContain("Be warmer");
    const ran = yield* readTextFile(out);
    expect(ran).toContain("Hello from the approved Plan.");
    expect(ran).not.toMatch(/Review the draft|Waiting for your review/);
    yield* restored(world);
  });

  it("stops on Ctrl+C with 130, no Plan and the terminal given back", function* () {
    const world = yield* useWorld();
    const out = join(world.home, "stdout");
    const pty = yield* started(world, `${world.plan} > ${shellQuote(out)}`);
    yield* showing(pty, "Submit", OPEN_MS);
    yield* focusing(pty, "○ Approve", ACT_MS);
    yield* pty.type("\x03");

    expect(yield* ended(pty)).toBe(130);
    const over = (yield* pty.shows()).join("\n");
    expect(over).toContain("× Review the draft Plan");
    expect(over).toContain("Stopped. No answer was submitted.");
    expect(over).not.toContain("Finalizing the Plan");
    expect(yield* readTextFile(out)).toBe("");
    yield* restored(world);
  });

  for (const [stream, redirect] of [
    ["stdin", "< /dev/null"],
    ["stderr", "2> refused"],
  ]) {
    it(`refuses before an agent starts when ${stream} is not a terminal`, function* () {
      const world = yield* useWorld();
      const [out, refused] = [join(world.home, "stdout"), join(world.home, "refused")];
      const line = redirect.replace("refused", shellQuote(refused));
      const pty = yield* started(world, `${world.plan} > ${shellQuote(out)} ${line}`);

      expect(yield* ended(pty)).toBe(1);
      const said =
        stream === "stderr" ? yield* readTextFile(refused) : (yield* pty.shows()).join(" ");
      expect(said.replaceAll(/\s+/g, " ")).toContain(
        "xmd plan asks for your review in the terminal",
      );
      expect(said).not.toContain("http://");
      expect(yield* readTextFile(out)).toBe("");
      expect(yield* exists(world.prompts)).toBe(false);
      yield* restored(world);
    });
  }

  it("refuses with no terminal at all", function* () {
    const world = yield* useWorld();
    const run = yield* runShell(`echo | ${world.plan}`, { env: { HOME: world.home } }).join();
    expect(run.code).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("Run it in a terminal without redirecting either.");
    expect(yield* exists(world.prompts)).toBe(false);
  });
});
