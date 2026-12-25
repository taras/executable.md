import { installTodoSource } from "../src/node-todo-source.ts";
import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { scoped, sleep, spawn, suspend, until as untilResolved, withResolvers } from "effection";
import type { Operation } from "effection";
import { INLINE_SOURCE_PATH, useTempFileCompiler } from "@executablemd/core";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { InMemoryStream } from "@executablemd/durable-streams";
import { openReplSession, submitReplEntry } from "../src/repl/session.ts";
import { ReplHost } from "../src/repl/host.ts";
import { rootReads, sidekickRequests } from "../src/repl/sidekick/requests.ts";
import { API, cwd, useHostFiles } from "@executablemd/runtime";
import { appendFile, mkdtemp, open, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { randomBytes } from "node:crypto";

import { decodeLocation, encodeLocation } from "../src/repl/route.ts";
import type { ReplRoute } from "../src/repl/route.ts";
import { installReplHost } from "../src/repl-assembly.ts";
import { ReplTerminal } from "../src/repl/terminal.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { ReplClock } from "../src/repl/frame.ts";
import { runReplProgram } from "../src/repl/program.ts";
import { assembleReplProfile } from "../src/repl-profile.ts";
import type { ReplExecutionProfile } from "../src/repl-profile.ts";
import { NO_PLUGINS } from "../src/plugin-host.ts";
import { resolveAgentStack } from "../src/agent-stack.ts";
import { createFakeAcp, makeRegistry, makeStore, tripwireAcp } from "./support/fake-acp.ts";
import type { FakeAcp } from "./support/fake-acp.ts";
import { ADAPTERS, AGENT } from "./support/plan-harness.ts";
import {
  MalformedDurableEventError,
  parseDurableEvent,
  serializeDurableEvent,
} from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { z } from "zod";
import {
  awaited,
  awaitedFact,
  mountedExecution,
  mountedReading,
  recordingTerminal,
} from "./support/mounted-repl.ts";
import type { MountedHost, Terminal } from "./support/mounted-repl.ts";
import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import type { ScreenReading, ReplPage } from "./support/repl-page.ts";
import {
  chooseOption,
  composerShown,
  DRAFT as DRAFT_HEADING,
  DRAFT_VALUE,
  draftText,
  drawerOpen,
  entrySettles,
  fieldShows,
  formOpen,
  groupHeaded,
  intoSecondField,
  nestedLocation,
  numberFocused,
  pasteDraft,
  pressLive,
  railMark,
  selectPane,
  submitForm,
} from "./support/screen-journeys.ts";

import { ENTRIES_FILE, PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { projectRepl } from "../src/repl/model.ts";
import type { ReplCheckpoint } from "../src/repl/model.ts";
import { REPL_DIRECTORY } from "../src/repl/storage.ts";
import { pairedReplRepository } from "../src/repl/sidekick/repository.ts";

const OWNER = "packages/cli/tests/repl-agent-journey.test.ts";

const STORY = [
  '<Evaluate allow={["write"]}>',
  "  <Plan>",
  "    Create an XMD program that asks me for a project name and a one-sentence",
  "    description. Preview the README it will create and ask for confirmation.",
  "    If I approve, write README.md and report that it was created. If I",
  "    decline, stop without writing anything.",
  "  </Plan>",
  "</Evaluate>",
].join("\n");

const DETAILS =
  '<Form.Input name="project" label="Project name" required />' +
  '<Form.Input name="summary" label="One-sentence description" required />';

const CONFIRM =
  '<Form.Select1 name="decision" label="decision" required><Form.Item label="Approve" value="Approve" /><Form.Item label="Decline" value="Decline" /></Form.Select1>';

const README = ["# The project", "", "<Json value={answers} />", ""].join("\n");

const DRAFT = ["# A first draft", "", "Ask for a name. Write a file.", ""].join("\n");

const REVISED = [
  "# Create a README from a project name and description",
  "",
  `<Elicit as="answers">${DETAILS}Name the project and describe it in one ` + "sentence.</Elicit>",
  "",
  "Proposed README.md:",
  "",
  README,
  `<Elicit as="confirmation">${CONFIRM}Write this README?`,
  "",
  README,
  "</Elicit>",
  "",
  '<Json value={confirmation} as="decided" />',
  '<Json value={{ decision: "Approve" }} as="approval" />',
  "",
  "<Switch value={decided}>",
  "<Case value={approval}>",
  '<File path="README.md">' + README,
  "</File>",
  "",
  "Created README.md.",
  "</Case>",
  "<Case default>",
  "",
  "Stopped without writing anything.",
  "</Case>",
  "</Switch>",
  "",
].join("\n");

const WRITTEN = [
  "# The project",
  "",
  "{",
  '  "project": "Ledger",',
  '  "summary": "A tiny ledger."',
  "}",
  "",
  "",
].join("\n");

const FEEDBACK = "Ask for the description too, and confirm before writing.";

const CREATED = "Created README.md.";
const STOPPED = "Stopped without writing anything.";

const AUTHORSHIP = "Create one complete XMD Plan";

const PARTIAL = "half a thought";

const REPLY = "The plan reads well.\n";

const PLAN_IT = "plan it";
const REVIEW_IT = "review it";
const BUILD_IT = "build it";

const ANSWERED = "the answer stands";

const THREE = [
  "<All>",
  `<Spawn><Session name="planner"><Prompt text="${PLAN_IT}" /></Session></Spawn>`,
  `<Spawn><Session name="reviewer"><Prompt text="${REVIEW_IT}" /></Session></Spawn>`,
  `<Spawn><Session name="implementer"><Prompt text="${BUILD_IT}" /></Session></Spawn>`,
  "</All>",
].join("\n");

const ASKING = ['<Session name="planner">', '<Prompt text="ok?" />', "</Session>"].join("\n");

const REVISION_TITLE = "Create a README from a project name";

const WIDE: ReplTerminalSize = { columns: 200, rows: 140 };
const TALL: ReplTerminalSize = { columns: 200, rows: 60 };

describe("J1 — the Story, from one entry to one README", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("J1: the packaged Plan is reviewed in the drawer, and its program asks, previews and writes", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: DRAFT });
    fake.script({ reply: REVISED });
    const held = holds([AUTHORSHIP]);

    yield* scoped(function* (): Operation<void> {
      const { page, host, hostRoot, workspace } = yield* beginJourney({ fake, held, size: WIDE });

      yield* submitted(page, STORY, 1);

      yield* page.until("the authorship turn queued", (frame) => frame.shows("· queued"));
      expect(page.screen().shows("· streaming")).toBe(false);
      held.start(AUTHORSHIP);
      yield* page.until("the authorship turn streaming", (frame) => frame.shows("· streaming"));
      held.deltas(AUTHORSHIP);
      yield* page.until("the turn recorded", (frame) => settledAgentTurns(frame).length === 1);
      yield* awaitedFact("the turn was never retained", function* () {
        return (
          recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt").length > 0
        );
      });

      yield* openQuestion(page);
      yield* page.until("the review offering changes", (frame) =>
        entryDrawerShows(frame, "Request changes"),
      );
      expect(page.screen().shows("A first draft")).toBe(true);

      yield* submitOption(page, "Request changes");
      // The review took the choice, and what to change is a question of its own.
      yield* openQuestion(page);
      yield* page.until("the review asking what to change", (frame) =>
        entryDrawerShows(frame, "What should change"),
      );
      expect(fake.prompts).toHaveLength(1);
      expect(recorded(yield* journal(hostRoot)).filter((kind) => kind === "elicit")).toEqual([
        "elicit",
      ]);

      yield* answerField(page, "feedback", FEEDBACK);
      yield* submitForm(page);
      yield* awaited("the revision was never asked for", () => fake.prompts.length >= 2);
      expect(fake.prompts[1]).toContain(FEEDBACK);
      expect(new Set(fake.turns.map((turn) => turn.handle.sessionKey)).size).toBe(1);

      yield* openQuestion(page);
      yield* page.until("the revised review", (frame) => entryDrawerShows(frame, REVISION_TITLE));
      yield* submitOption(page, "Approve");

      yield* openQuestion(page);
      yield* page.until("the program's first question", (frame) =>
        entryDrawerShows(frame, "Name the project"),
      );
      const admitted = admission(yield* journal(hostRoot));
      // The entry is structurally indented and `<Plan>` stands on its own
      // lines, so the admitted source is the approved program exactly.
      expect(admitted.source).toBe(REVISED);
      expect(admitted.named).toEqual([
        { name: "Elicit", form: "paired" },
        { name: "Json", form: "self-closing" },
        { name: "Elicit", form: "paired" },
        { name: "Json", form: "self-closing" },
        { name: "Json", form: "self-closing" },
        { name: "Json", form: "self-closing" },
        { name: "File", form: "paired" },
        { name: "Json", form: "self-closing" },
      ]);

      yield* answerField(page, "project", "Ledger");
      yield* answerField(page, "summary", "A tiny ledger.");
      yield* submitForm(page);

      yield* openQuestion(page);
      yield* page.until("the confirmation", (frame) =>
        entryDrawerShows(frame, "Write this README?"),
      );
      for (const line of ["# The project", '"project": "Ledger"', '"summary": "A tiny ledger."']) {
        expect([line, page.screen().shows(line)]).toEqual([line, true]);
      }
      expect(yield* untilResolved(readdir(workspace))).toEqual([]);
      expect(page.screen().found(CREATED, { rightOf: "Transcript" })).toBe(0);

      yield* submitOption(page, "Approve");
      const output = yield* entrySettles(page, 1, "ok");
      expect(output.found(CREATED, { rightOf: "Transcript" })).toBe(1);
      expect(output.found(STOPPED, { rightOf: "Transcript" })).toBe(0);
      expect(yield* untilResolved(readdir(workspace))).toEqual(["README.md"]);
      expect(yield* untilResolved(readFile(join(workspace, "README.md"), "utf8"))).toBe(WRITTEN);

      yield* awaitedFact("the entry never settled", function* () {
        return (yield* journal(hostRoot)).some((event) => event.type === "close");
      });
      expect(yield* untilResolved(readdir(workspace))).toEqual(["README.md"]);

      expect(recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt")).toEqual([
        "agent_prompt",
        "agent_prompt",
      ]);
      yield* readPlanTurns(page);
      const plan = yield* reopenedUnder(page, host, "Plan");
      // Request changes, what to change, and Approve.
      expect(yield* answeredHere(plan, "answered @executablemd/cli/Plan")).toBe(3);

      expect(fake.prompts).toHaveLength(2);
      yield* leave(plan);
    });
  });

  it("J1: declining reaches the same preview and writes nothing", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: DRAFT });
    fake.script({ reply: REVISED });

    yield* scoped(function* (): Operation<void> {
      const { page, hostRoot, workspace } = yield* beginJourney({ fake, size: WIDE });

      yield* submitted(page, STORY, 1);

      yield* openQuestion(page);
      yield* page.until("the review offering changes", (frame) =>
        entryDrawerShows(frame, "Request changes"),
      );
      yield* submitOption(page, "Request changes");
      // The review took the choice, and what to change is a question of its own.
      yield* openQuestion(page);
      yield* page.until("the review asking what to change", (frame) =>
        entryDrawerShows(frame, "What should change"),
      );
      yield* answerField(page, "feedback", FEEDBACK);
      yield* submitForm(page);
      yield* awaited("the revision was never asked for", () => fake.prompts.length >= 2);
      yield* openQuestion(page);
      yield* page.until("the revised review", (frame) => entryDrawerShows(frame, REVISION_TITLE));
      yield* submitOption(page, "Approve");

      yield* openQuestion(page);
      yield* page.until("the program's first question", (frame) =>
        entryDrawerShows(frame, "Name the project"),
      );
      yield* answerField(page, "project", "Ledger");
      yield* answerField(page, "summary", "A tiny ledger.");
      yield* submitForm(page);

      yield* openQuestion(page);
      yield* page.until("the confirmation", (frame) =>
        entryDrawerShows(frame, "Write this README?"),
      );
      expect(page.screen().shows('"project": "Ledger"')).toBe(true);
      expect(yield* untilResolved(readdir(workspace))).toEqual([]);

      yield* submitOption(page, "Decline");
      const output = yield* entrySettles(page, 1, "ok");
      expect(output.found(STOPPED, { rightOf: "Transcript" })).toBe(1);
      expect(output.found(CREATED, { rightOf: "Transcript" })).toBe(0);
      yield* awaitedFact("the entry never settled", function* () {
        return (yield* journal(hostRoot)).some((event) => event.type === "close");
      });
      expect(yield* untilResolved(readdir(workspace))).toEqual([]);
      expect(recorded(yield* journal(hostRoot)).filter((kind) => kind === "elicit")).toHaveLength(
        5,
      );
      yield* leave(page);
    });
  });
});

describe("C1 — the command line this REPL runs under", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("C1: the five options settle into one immutable profile", function* () {
    const reached: string[] = [];
    const settled = yield* scoped(function* () {
      const flags = {
        agentProvider: "acpx",
        defaultAgent: AGENT,
        approveAll: false,
        approveReads: false,
        denyAll: false,
      };
      const stack = yield* resolveAgentStack(flags, undefined);
      if (!stack.ok) {
        throw stack.error;
      }
      return yield* (yield* assembleReplProfile(stack.value, NO_PLUGINS, {
        acp: { createRuntime: tripwireAcp((what) => reached.push(what)) },
        planWriterRoot: yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-c1-"))),
      })).finalize();
    });

    expect(reached).toEqual([]);
    expect(settled.permissionMode).toBe("approve-reads");
    expect(settled.includes).toEqual([join(settled.projectCwd!, "components"), settled.projectCwd]);
    expect(
      settled.installations.map((installation) => ({
        components: (installation.components ?? []).map((component) => component.name),
        declarations: (installation.declarations ?? []).map((declaration) => declaration.name),
      })),
    ).toEqual([
      { components: ["XMD.Session", "XMD.Session.Shutdown"], declarations: [] },
      { components: ["Session"], declarations: ["Plan"] },
    ]);
    expect(settled.installations[0]).toBe(settled.children?.installation);
    const own = settled.installations[1]!;
    expect((own.declarations ?? []).map((declaration) => declaration.name)).toEqual(["Plan"]);
    // This assembly was handed NO_PLUGINS, and only a selected contribution
    // admits its own generated forms — so the checklist's are absent here.
    // Their presence under a real selection is `repl-plugin` and `run-profile`'s
    // to prove, not this no-plugin row's.
    expect(settled.generated).toEqual({
      Cwd: ["self-closing"],
      File: ["self-closing", "paired"],
      "File.Delete": ["self-closing"],
      Glob: ["self-closing"],
      Syntax: ["self-closing"],
      Elicit: ["paired", "fields"],
    });
    expect(Object.keys(settled.generated ?? {})).not.toContain("Sidekick.Todo");
    expect(Object.isFrozen(settled)).toBe(true);
    expect(Object.isFrozen(settled.installations)).toBe(true);
    expect(Object.isFrozen(own)).toBe(true);
    expect(Object.isFrozen(own.declarations)).toBe(true);
  });

  it("C1: each permission switch is the mode the profile carries", function* () {
    const modes: string[] = [];
    yield* scoped(function* () {
      for (const flags of [
        { approveAll: true, approveReads: false, denyAll: false },
        { approveAll: false, approveReads: true, denyAll: false },
        { approveAll: false, approveReads: false, denyAll: true },
      ]) {
        const stack = yield* resolveAgentStack(
          { agentProvider: "acpx", defaultAgent: AGENT, ...flags },
          undefined,
        );
        if (!stack.ok) {
          throw stack.error;
        }
        modes.push(stack.value.permissionMode);
      }
    });

    expect(modes).toEqual(["approve-all", "approve-reads", "deny-all"]);
  });

  it("C1: an entry that asks for no Agent materializes no adapter", function* () {
    const fake = createFakeAcp();

    yield* scoped(function* (): Operation<void> {
      const { page, hostRoot } = yield* beginJourney({ fake });

      yield* submitted(page, "# A local document", 1);
      yield* page.until("the entry shown", (frame) => frame.shows("A local document"));
      yield* awaitedFact("the entry never settled", function* () {
        return (yield* journal(hostRoot)).some((event) => event.type === "close");
      });
      expect(fake.created).toEqual([]);
      expect(fake.ensured).toEqual([]);
      expect(fake.prompts).toEqual([]);
      expect(fake.started).toBe(false);
      yield* leave(page);
    });
  });

  it("C1: `<Session.Launch>` is unavailable and the REPL keeps the terminal", function* () {
    const fake = createFakeAcp();

    yield* scoped(function* (): Operation<void> {
      const { page, hostRoot } = yield* beginJourney({ fake });
      const { terminal } = page.repl;
      const modes = terminal.raw.length;

      yield* submitted(page, "<Session.Launch>\ndo the work\n</Session.Launch>", 1);

      yield* awaitedFact("the entry never settled", function* () {
        return (yield* journal(hostRoot)).some((event) => event.type === "close");
      });
      const closed = (yield* journal(hostRoot)).find((event) => event.type === "close");
      const failure = z
        .object({ error: z.object({ name: z.string(), message: z.string() }) })
        .parse(closed?.result).error;
      expect(failure?.name).toBe("NativeLauncherUnavailableError");
      expect(failure?.message).toContain("no native launcher is installed");
      expect(fake.started).toBe(false);

      expect(terminal.raw.length).toBe(modes);
      expect(terminal.resets).toBe(0);
      yield* leave(page);
    });
  });
});

function greetingSource(which: "First" | "Second"): string {
  const prop = `from${which}`;
  return [
    "---",
    `description: ${which} greeting contract.`,
    "props:",
    "  type: object",
    "  properties:",
    `    ${prop}: { type: string }`,
    `  required: [${prop}]`,
    "  additionalProperties: false",
    "---",
    "",
    `${which} greeting rendered.`,
    "",
  ].join("\n");
}

function* includeWorkspace(): Operation<{
  workspace: string;
  session: string;
  first: string;
  second: string;
  root: string;
}> {
  const root = yield* useTempDirectory("xmd-includes-");
  const workspace = join(root, "workspace");
  const session = join(root, "session");
  const first = join(root, "first");
  const second = join(root, "second");
  for (const directory of [join(workspace, "components"), join(first, "File"), second]) {
    yield* ensureDir(directory);
  }
  yield* writeTextFile(join(first, "Greeting.md"), greetingSource("First"));
  yield* writeTextFile(join(second, "Greeting.md"), greetingSource("Second"));
  yield* writeTextFile(join(workspace, "components", "Local.md"), "local-only output\n");
  yield* writeTextFile(join(workspace, "RootLocal.md"), "root-only output\n");
  for (const candidate of ["Syntax", "Evaluate", "File", "File/Delete", "Dir"]) {
    yield* writeTextFile(join(first, `${candidate}.md`), "POISON protected candidate\n");
  }
  yield* ensureDir(join(session, "components"));
  yield* writeTextFile(join(session, "components", "Greeting.md"), "Session collision.");
  yield* writeTextFile(join(session, "components", "SessionOnly.md"), "Session only.");
  yield* useHostFiles();
  return { root, workspace, session, first, second };
}

function* selectedProfile(
  includes: readonly string[],
  root: string,
  fake: FakeAcp,
  workspace?: string,
): Operation<ReplExecutionProfile> {
  return yield* (yield* assembleReplProfile(
    { provider: "acpx", defaultAgent: AGENT, adapters: ADAPTERS, permissionMode: "deny-all" },
    NO_PLUGINS,
    {
      includes,
      planWriterRoot: join(root, "plans"),
      acp: {
        createRuntime: fake.create,
        sessionStore: makeStore(),
        agentRegistry: makeRegistry({ [AGENT]: `${AGENT}-cmd` }),
      },
    },
  )).finalize(workspace);
}

describe("A2–A5 — the selected REPL component environment", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("A2/A5: one detached ordered selection describes vocabulary, protected names and environment", function* () {
    const fixture = yield* includeWorkspace();
    const relativeFirst = relative(yield* cwd(), fixture.first);
    const input = [relativeFirst, fixture.second, relativeFirst];
    const reached: string[] = [];
    const facts = {
      includes: input,
      planWriterRoot: join(fixture.root, "plans"),
      acp: { createRuntime: tripwireAcp((what) => reached.push(what)) },
    };
    const profile = yield* (yield* assembleReplProfile(
      { provider: "acpx", defaultAgent: AGENT, adapters: ADAPTERS, permissionMode: "deny-all" },
      NO_PLUGINS,
      facts,
    )).finalize(fixture.session);
    input.reverse();
    input.splice(0, input.length, "components", ".");
    facts.includes = ["elsewhere"];
    expect(profile.includes).toEqual([
      fixture.first,
      fixture.second,
      fixture.first,
      join(fixture.session, "components"),
    ]);
    expect(Object.isFrozen(profile)).toBe(true);
    expect(Object.isFrozen(profile.includes)).toBe(true);
    const symbols = yield* profile.vocabulary.symbols();
    const documentation = yield* profile.vocabulary.documentation(["Greeting"]);
    expect(documentation).toContain(`${fixture.first}/Greeting.md`);
    expect(symbols).not.toContain("**Origin:**");
    for (const text of [symbols, documentation]) {
      expect(text).toContain("First greeting contract.");
      expect(text).not.toContain("Second greeting contract.");
      expect(text).not.toContain("<Local>");
      expect(text).not.toContain("<RootLocal>");
      expect(text).not.toContain("POISON");
    }
    const protectedNames = ["Syntax", "Evaluate", "File", "File.Delete", "Dir"];
    const protectedDocs = yield* profile.vocabulary.documentation(protectedNames);
    for (const name of protectedNames) {
      expect(symbols.split(`- \`<${name}>\` —`)).toHaveLength(2);
      expect(protectedDocs.split(`### \`<${name}>\``)).toHaveLength(2);
    }
    expect(protectedDocs.match(/\(protected component\)/g)).toHaveLength(5);
    expect(protectedDocs).not.toContain(fixture.first);
    const sessionResult = yield* openReplSession({
      execution: { id: "include-profile", stream: new InMemoryStream() },
      includes: profile.includes,
      installations: profile.installations,
      generated: profile.generated,
    });
    if (!sessionResult.ok) {
      throw sessionResult.error;
    }
    const root = {
      ...rootReads(sessionResult.value, profile),
      *fill(): Operation<never> {
        throw new Error("environment filled a draft");
      },
    };
    yield* ReplHost.around(
      {
        *environment() {
          return [];
        },
      },
      { at: "min" },
    );
    const environment = yield* sidekickRequests(root, function* (): Operation<never> {
      throw new Error("environment submitted work");
    }).environment();
    if (!environment.ok) {
      throw environment.error;
    }
    expect(environment.value).toContain(
      `- component includes: ${fixture.first}, ${fixture.second}, ${fixture.first}, ${join(fixture.session, "components")}`,
    );
    expect(reached).toEqual([]);
  });

  const collision =
    "A3: preflight and execution select the same collision in either directory order";
  it(collision, function* () {
    const fixture = yield* includeWorkspace();
    for (const which of ["First", "Second"] satisfies readonly ("First" | "Second")[]) {
      yield* captureReplEntry(
        { owner: "packages/cli/tests/repl-agent-journey.test.ts", name: collision },
        `include-${which}`,
        INLINE_SOURCE_PATH,
        function* (execution) {
          const relativeFirst = relative(yield* cwd(), fixture.first);
          const includes =
            which === "First" ? [relativeFirst, fixture.second] : [fixture.second, relativeFirst];
          const fake = createFakeAcp();
          const profile = yield* selectedProfile(includes, fixture.root, fake);
          const stream = execution.stream;
          const options = {
            execution,
            includes: profile.includes,
            installations: profile.installations,
            generated: profile.generated,
          };
          const wrong = which === "First" ? "Second" : "First";
          const refused = yield* submitReplEntry({
            ...options,
            source: `<Greeting from${wrong}="ok" />`,
          });
          expect(refused.ok).toBe(false);
          expect(yield* stream.readAll()).toEqual([]);
          const accepted = yield* submitReplEntry({
            ...options,
            source: `<Greeting from${which}="ok" />`,
          });
          if (!accepted.ok) {
            throw accepted.error;
          }
          const session = accepted.value;
          const result = yield* session.join();
          expect(result.ok).toBe(true);
          expect(session.model.terminal?.output).toContain(`${which} greeting rendered.`);
          const selectedPath = join(
            which === "First" ? fixture.first : fixture.second,
            "Greeting.md",
          );
          expect(JSON.stringify(yield* stream.readAll())).toContain(selectedPath);
          expect(yield* profile.vocabulary.documentation(["Greeting"])).toContain(selectedPath);
          expect(fake.prompts).toEqual([]);
        },
      );
    }
  });

  it("A5: packaged Plan repairs against the selected environment and returns the approved source", function* () {
    const fixture = yield* includeWorkspace();
    const fake = createFakeAcp();
    fake.script({ reply: "# Unavailable draft\n\n<Local />\n" });
    const approved = '# Included draft\n\n<Greeting fromFirst="ok" />\n<SessionOnly />\n';
    fake.script({ reply: approved });
    const hostRoot = yield* useTempDirectory("xmd-include-history-");
    const ran = yield* scoped(function* (): Operation<string> {
      const { page, host } = yield* beginJourney({
        fake,
        hostRoot,
        size: WIDE,
        includes: [relative(yield* cwd(), fixture.first), fixture.second],
        planWriterRoot: join(fixture.root, "plans"),
        permissionMode: "deny-all",
        workspace: false,
      });
      const execution = yield* mountedExecution(page.repl);
      const sessionComponents = join(host.root, PAIRED_DIRECTORY, execution, "components");
      yield* writeTextFile(join(sessionComponents, "Greeting.md"), "Session collision.");
      yield* writeTextFile(join(sessionComponents, "SessionOnly.md"), "Session only.");
      yield* submitted(page, '<Plan as="draft">Write an included greeting.</Plan>\n\n{draft}', 1);
      yield* awaited(
        "Plan never repaired the unavailable component",
        () => fake.prompts.length === 2,
      );
      expect(fake.prompts[1]).toContain("Local");
      expect(fake.prompts[0]).toContain("First greeting contract.");
      expect(fake.prompts[0]).toContain(`${fixture.first}/Greeting.md`);
      expect(fake.prompts[0]).not.toContain("Second greeting contract.");
      expect(fake.prompts[0]).toContain(join(sessionComponents, "SessionOnly.md"));
      expect(fake.prompts[0]).not.toContain("<RootLocal>");
      expect(fake.prompts[0]).not.toContain("<Local>");
      yield* openQuestion(page);
      yield* page.until("the review offering approval", (frame) =>
        entryDrawerShows(frame, "Approve"),
      );
      yield* submitOption(page, "Approve");
      yield* page.until("the approved draft shown", (frame) => frame.shows("Included draft"));
      yield* awaitedFact("approved Plan entry never closed", function* () {
        return (yield* journal(hostRoot)).some(
          (event) => event.type === "close" && event.coroutineId === "root",
        );
      });
      return yield* leave(page);
    });
    expect(ran).toContain("xmd://repl/");
    const model = projectRepl(
      (yield* journal(hostRoot)).map((event) => {
        const parsed = parseDurableEvent(JSON.stringify(event));
        if (!parsed.ok) {
          throw parsed.error;
        }
        return parsed.value;
      }),
    );
    if (!model.ok) {
      throw model.error;
    }
    expect(
      model.value.entries[0]?.bindings.find((binding) => binding.name === "draft")?.value,
    ).toBe(approved);
    // The capturing `<Plan>` stands on its own line and renders nothing.
    expect(model.value.terminal?.output).toBe(`\n${approved}`);
    expect(model.value.terminal?.output).not.toContain("First greeting rendered.");
    expect(fake.prompts).toHaveLength(2);
  });
});

describe("J3 — durable truth, and a cold process over it", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("J3: a fresh command scope reconstructs the whole Story from the Journal alone", function* () {
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const live = createFakeAcp();
    live.script({ reply: DRAFT });
    live.script({ reply: REVISED });
    let location = "";
    let markers: string[] = [];

    yield* scoped(function* (): Operation<void> {
      const { page, workspace } = yield* beginJourney({ fake: live, hostRoot, size: WIDE });
      yield* takeTheJourney(page, live, hostRoot, workspace);
      markers = yield* retainedPositions(page);
      expect(markers.length).toBeGreaterThan(3);
      location = yield* leave(page);
    });

    expect(location).toContain("xmd://repl/");
    const before = yield* entryHistory(hostRoot);
    expect(live.prompts).toHaveLength(2);

    const cold = createFakeAcp();
    yield* scoped(function* (): Operation<void> {
      const {
        page,
        host,
        workspace: elsewhere,
      } = yield* beginJourney({
        fake: cold,
        hostRoot,
        size: WIDE,
        location,
      });

      for (const line of [
        "Proposed README.md:",
        '"project": "Ledger"',
        '"summary": "A tiny ledger."',
        CREATED,
      ]) {
        yield* page.until(`${line} shown`, (frame) => frame.shows(line));
      }
      yield* readPlanTurns(page);
      const plan = yield* reopenedUnder(page, host, "Plan");
      // Request changes, what to change, and Approve.
      expect(yield* answeredHere(plan, "answered @executablemd/cli/Plan")).toBe(3);
      const generated = yield* reopenedUnder(plan, host, "generated");
      const fragment = yield* generated.until(
        "the fragment's retained questions",
        (frame) => frame.occurrences("answered 3:1") > 0 && frame.occurrences("answered 11:1") > 0,
      );
      expect(fragment.occurrences("answered 3:1")).toBe(1);
      expect(fragment.occurrences("answered 11:1")).toBe(1);
      expect(fragment.occurrences(STOPPED)).toBe(1);

      expect(yield* retainedPositions(page)).toEqual(markers);

      expect(cold.prompts).toEqual([]);
      expect(cold.started).toBe(false);
      expect(formOpen(page.screen())).toBe(false);
      expect(page.screen().shows("○ Approve")).toBe(false);
      expect(yield* untilResolved(readdir(elsewhere))).toEqual([]);
      yield* leave(page);
    });

    expect(yield* entryHistory(hostRoot)).toBe(before);
  });

  it("EC1: two entries of retained Agent work reopen cold, asking nobody", function* () {
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const live = createFakeAcp();
    live.script({ reply: "ONE-DONE" });
    live.script({ reply: "TWO-DONE" });
    let location = "";
    let turnRows: string[] = [];

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake: live, hostRoot, size: WIDE });

      yield* submitted(page, promptEntry("ask-one"), 1);
      yield* entrySettles(page, 1, "ok");
      yield* submitted(page, promptEntry("ask-two"), 2);
      yield* entrySettles(page, 2, "ok");

      yield* page.until(
        "both replies",
        (frame) => frame.shows("ONE-DONE") && frame.shows("TWO-DONE"),
      );
      expect(page.screen().shows("Sessions") && page.screen().shows("Transcript")).toBe(true);
      turnRows = sessionTurns(page.screen());
      expect(turnRows).toHaveLength(2);
      expect(turnRows.some((row) => shownPrompt(row, "ask-one"))).toBe(true);
      expect(turnRows.some((row) => shownPrompt(row, "ask-two"))).toBe(true);

      location = yield* leave(page);
    });

    expect(live.prompts).toEqual(["ask-one", "ask-two"]);
    const before = yield* entryHistory(hostRoot);

    const events = yield* journal(hostRoot);
    const projected = projectRepl(
      events.map((event) => {
        const parsed = parseDurableEvent(JSON.stringify(event));
        if (!parsed.ok) {
          throw parsed.error;
        }
        return parsed.value;
      }),
    );
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    expect(projected.value.turns.map((turn) => [turn.entry, turn.sequence])).toEqual([
      ["entry-1", 0],
      ["entry-2", 0],
    ]);
    expect(projected.value.sessions).toHaveLength(1);
    expect(projected.value.sessions[0]?.turns.map((turn) => turn.entry)).toEqual([
      "entry-1",
      "entry-2",
    ]);
    expect(projected.value.turns.map((turn) => turn.status)).toEqual(["completed", "completed"]);
    expect(projected.value.turns.every((turn) => turn.marker.length > 0)).toBe(true);
    const selected = projected.value.entries[1];
    if (selected === undefined) {
      throw new Error("the journal holds a second entry");
    }

    const cold = createFakeAcp();
    yield* scoped(function* (): Operation<void> {
      const at = encodeLocation({ ...routeOf(location), scopes: [selected.key] });
      const { page } = yield* beginJourney({ fake: cold, hostRoot, size: WIDE, location: at });

      yield* entrySettles(page, 1, "ok");
      yield* entrySettles(page, 2, "ok");
      expect(page.screen().rows[2].includes("Round 2")).toBe(true);

      yield* page.until(
        "both replies",
        (frame) => frame.shows("ONE-DONE") && frame.shows("TWO-DONE"),
      );
      expect(page.screen().shows("Sessions") && page.screen().shows("Transcript")).toBe(true);
      expect(sessionTurns(page.screen())).toEqual(turnRows);

      const transcript = page
        .screen()
        .rows.map((row) => row.split("│")[1] ?? "")
        .join("\n");
      expect(transcript).toContain("TWO-DONE");
      expect(transcript).not.toContain("ONE-DONE");
      expect(sessionTurns(page.screen()).some((row) => shownPrompt(row, "ask-one"))).toBe(true);

      expect(cold.prompts).toEqual([]);
      expect(cold.started).toBe(false);
      expect(cold.created).toEqual([]);
      expect(cold.ensured).toEqual([]);

      yield* leave(page);
    });

    expect(yield* entryHistory(hostRoot)).toBe(before);
  });

  it("J3: a failed and a cancelled turn restore terminally, with the text they had", function* () {
    for (const [what, scripted, marker, stopped] of [
      ["failed", { reply: PARTIAL, stopReason: "refusal" }, "× ", "× agent prompt failed"],
      ["cancelled", { reply: PARTIAL, cancelled: true }, "■ ", undefined],
    ] as const) {
      const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
      const live = createFakeAcp();
      live.script(scripted);
      let location = "";

      yield* scoped(function* (): Operation<void> {
        const { page } = yield* beginJourney({ fake: live, hostRoot, size: TALL });
        yield* submitted(page, ASKING, 1);
        yield* page.until(`${PARTIAL} shown`, (frame) => frame.shows(PARTIAL));
        yield* page.until(`the turn ${what}`, (frame) => frame.shows(marker));
        yield* entrySettles(page, 1, "ok");
        location = yield* leave(page);
      });

      const prompts = (yield* journal(hostRoot)).filter(
        (event) => event.type === "yield" && event.description.type === "agent_prompt",
      );
      expect([what, prompts.length]).toEqual([what, 1]);
      const record = z
        .object({ value: z.object({ status: z.string(), text: z.string() }) })
        .parse(prompts[0]?.result).value;
      expect([what, record?.status]).toEqual([what, what]);
      expect([what, record?.text]).toEqual([what, PARTIAL]);

      const cold = createFakeAcp();
      yield* scoped(function* (): Operation<void> {
        const { page } = yield* beginJourney({ fake: cold, hostRoot, size: TALL, location });
        yield* page.until(`${PARTIAL} shown`, (frame) => frame.shows(PARTIAL));
        yield* page.until(`the turn ${what}`, (frame) => frame.shows(marker));
        if (stopped !== undefined) {
          yield* page.until(`${stopped} shown`, (frame) => frame.shows(stopped));
        }
        expect([what, page.screen().shows("· queued")]).toEqual([what, false]);
        expect([what, page.screen().shows("· streaming")]).toEqual([what, false]);
        expect([what, cold.prompts]).toEqual([what, []]);
        expect([what, cold.started]).toEqual([what, false]);
        yield* leave(page);
      });
    }
  });

  it("J3: each marker shows only what its own prefix retains", function* () {
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const live = createFakeAcp();
    live.script({ reply: REPLY });
    let saved = "";
    let checkpoints: readonly ReplCheckpoint[] = [];

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake: live, hostRoot, size: TALL });
      yield* submitted(page, ASKING, 1);
      yield* page.until("the reply", (frame) => frame.shows(REPLY.trim()));
      yield* entrySettles(page, 1, "ok");
      checkpoints = (yield* mountedReading(page.repl)).model.entries[0]?.checkpoints ?? [];
      saved = yield* leave(page);
    });

    expect(live.prompts).toHaveLength(1);
    const kinds = checkpoints.map((checkpoint) => checkpoint.kind);
    for (const kind of ["entry", "agent", "terminal"] as const) {
      expect([kind, kinds.includes(kind)]).toEqual([kind, true]);
    }
    const marker = (kind: ReplCheckpoint["kind"]): string => {
      const found = checkpoints.find((checkpoint) => checkpoint.kind === kind);
      if (found === undefined) {
        throw new Error(`the first entry retains no ${kind} position`);
      }
      return found.marker;
    };

    // Each exact position is reopened from a saved location, the way a person
    // reopens one, in a process that has never run this entry.
    const exact = (kind: ReplCheckpoint["kind"]): string =>
      encodeLocation({ ...routeOf(saved), at: marker(kind), inspect: true });
    const cold = createFakeAcp();
    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({
        fake: cold,
        hostRoot,
        size: TALL,
        location: exact("entry"),
      });
      const admitted = yield* page.until("the first position being read", readingRetained);
      expect(admitted.shows(REPLY.trim())).toBe(false);
      expect(admitted.shows("ok? ·")).toBe(false);
      expect(settledAgentTurns(admitted)).toHaveLength(0);

      yield* pressLive(page);
      yield* page.until(
        "the head showing the reply",
        (frame) => !readingRetained(frame) && frame.shows(REPLY.trim()),
      );
      yield* leave(page);
    });

    let ended: string | undefined;
    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({
        fake: cold,
        hostRoot,
        size: TALL,
        location: exact("agent"),
      });
      yield* page.until(
        "the recorded turn being read",
        (frame) =>
          readingRetained(frame) &&
          frame.shows(REPLY.trim()) &&
          settledAgentTurns(frame).length === 1,
      );
      ended = yield* leave(page);
    });

    expect(cold.prompts).toEqual([]);
    expect(cold.started).toBe(false);

    const route = routeOf(ended);
    expect(route.at).toBe(marker("agent"));
    expect(route.at).toBe("yield:root:3");
    expect(route.inspect).toBe(true);
    expect(route.surface).toBe("entries");
    expect(route.scopes).toEqual(["entry-1"]);
  });

  it("J3: Live from a reopened admission reads the newest Round and keeps focus", function* () {
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const live = createFakeAcp();
    const replies = ["Round one answered.", "Round two answered.", "Round three answered."];
    for (const reply of replies) {
      live.script({ reply: `${reply}\n` });
    }
    let saved = "";
    let admission = "";

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake: live, hostRoot, size: TALL });
      for (const [index, reply] of replies.entries()) {
        yield* submitted(page, ASKING, index + 1);
        yield* page.until(`reply ${index + 1}`, (frame) => frame.shows(reply));
        yield* entrySettles(page, index + 1, "ok");
      }
      const second = (yield* mountedReading(page.repl)).model.entries[1]?.checkpoints ?? [];
      admission = second.find((checkpoint) => checkpoint.kind === "entry")?.marker ?? "";
      saved = yield* leave(page);
    });
    expect(admission).not.toBe("");

    const cold = createFakeAcp();
    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({
        fake: cold,
        hostRoot,
        size: TALL,
        location: encodeLocation({
          ...routeOf(saved),
          scopes: ["entry-2"],
          at: admission,
          inspect: true,
        }),
      });
      // The prefix ends at Round 2's admission: Round 1's turn is all it holds.
      const frozen = yield* page.until("Round 2's admission being read", readingRetained);
      expect(frozen.shows(replies[0])).toBe(true);
      expect(frozen.shows(replies[1])).toBe(false);
      expect(frozen.shows(replies[2])).toBe(false);
      expect(frozen.shows("Round 3")).toBe(false);
      expect(settledAgentTurns(frozen)).toHaveLength(1);

      yield* page.key("Ctrl+G");
      yield* page.until("focus hints", (frame) => frame.shows("1–6 move focus"));
      yield* page.type("4");
      const transcript = yield* page.until(
        "hints dismissed",
        (frame) => !frame.shows("1–6 move focus"),
      );
      expect(transcript.focusedAt(-1)).toBeUndefined();
      expect(transcript.focuses("XMD REPL")).toBe(false);
      // Backwards from the Transcript is the XMD REPL button, and then the
      // newest number on the timeline.
      yield* page.key("Backtab");
      yield* page.until("the XMD REPL button focused", (frame) => frame.focuses("XMD REPL"));
      yield* page.key("Backtab");
      yield* page.until(
        "the newest number focused",
        (frame) => frame.focusedAt(-1)?.startsWith("3") === true,
      );
      expect(readingRetained(page.screen())).toBe(true);
      yield* page.key("Enter");

      // The head's newest Round opens, its group revealed, and focus stays on its number.
      const head = yield* page.until(
        "Round 3 read at the head",
        (frame) =>
          !readingRetained(frame) &&
          frame.rows[2].includes("Round 3") &&
          groupHeaded(frame, 3) &&
          frame.shows(replies[2]),
      );
      expect(head.focusedAt(-1)).toMatch(/^3 /);
      for (const size of [{ columns: 200, rows: 61 }, TALL]) {
        yield* page.resize(size);
        const kept = yield* page.until(
          `the Round 3 reading at ${size.columns}x${size.rows}`,
          (frame) => frame.rows.length === size.rows,
        );
        expect(kept.focusedAt(-1)).toMatch(/^3 /);
        expect(kept.rows[2].includes("Round 3")).toBe(true);
        expect(groupHeaded(kept, 3)).toBe(true);
      }
      yield* leave(page);
    });

    // A settled execution reopened and returned to its head runs nothing.
    expect(cold.prompts).toEqual([]);
    expect(cold.started).toBe(false);
  });

  it("J3: a location this host cannot read refuses before any replay", function* () {
    const cold = createFakeAcp();

    yield* scoped(function* (): Operation<void> {
      yield* useWorkspace();
      yield* stoppedClock();
      const host = yield* useJourneyHost({ fake: cold });

      yield* scoped(function* (): Operation<void> {
        const { terminal, install } = recordingTerminal();
        yield* install();
        const malformed = yield* runReplProgram({ profile: host.profile, location: "xmd://nope" });
        expect(malformed.ok).toBe(false);
        expect(malformed.ok === false && malformed.error.message).toContain(
          "a REPL location begins with xmd://repl/",
        );
        expect(terminal.presented).toEqual([]);
      });

      const page = yield* useReplPage({
        host,
        location: "xmd://repl/0123456789abcdef/entries",
      });
      yield* page.until("the refusal", (frame) =>
        frame.shows("this execution has no history here."),
      );

      expect(cold.started).toBe(false);
      expect(cold.prompts).toEqual([]);
      expect(yield* absentHistory(host.dataRoot)).toBe(true);
      page.repl.terminal.end();
      yield* awaited("the command never returned", () => page.repl.outcome() !== undefined);
      const refusal = page.repl.outcome();
      expect(refusal?.ok).toBe(false);
      expect(refusal?.ok === false && refusal.error.message).toBe(
        "this execution has no history here.",
      );
    });
  });
});

describe("J2 — three conversations at once, through the terminal", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("J2: complete, streaming and queued are one frame, and filtering changes only Sessions", function* () {
    const fake = createFakeAcp();
    for (let turn = 0; turn < 3; turn += 1) {
      fake.script({ reply: ANSWERED });
    }
    const held = holds([PLAN_IT, REVIEW_IT, BUILD_IT]);

    yield* scoped(function* (): Operation<void> {
      const { page, hostRoot } = yield* beginJourney({ fake, held, size: WIDE });
      yield* submitted(page, THREE, 1);

      yield* page.until("a turn queued", (frame) => frame.shows("· queued"));
      held.start(REVIEW_IT);
      held.deltas(REVIEW_IT);
      yield* page.until(`${REVIEW_IT} completed`, (frame) =>
        sessionTurns(frame).some((row) => saying(row, REVIEW_IT, "completed")),
      );
      held.start(BUILD_IT);

      yield* page.until("the three states standing together", (frame) =>
        (
          [
            [REVIEW_IT, "completed"],
            [BUILD_IT, "streaming"],
            [PLAN_IT, "queued"],
          ] as const
        ).every(([asked, state]) => sessionTurns(frame).some((row) => saying(row, asked, state))),
      );
      expect(page.screen().shows("Sessions") && page.screen().shows("Transcript")).toBe(true);

      held.deltas(BUILD_IT);
      expect(sessionTurns(page.screen()).some((row) => saying(row, PLAN_IT, "queued"))).toBe(true);
      const unfiltered = conversationFilter(page.screen());
      yield* openSelector(page);
      yield* page.until(
        "a conversation offered",
        (frame) => offeredConversations(frame).length > 0,
      );

      const offered = offeredConversations(page.screen());
      const first = offered[0] ?? "";
      yield* chooseConversation(page, first);
      yield* page.until(
        "the reading narrowed to one conversation",
        (frame) => childrenShown(frame).length === 1,
      );
      expect(unfiltered).toBeUndefined();
      expect(conversationFilter(page.screen())).toBeDefined();
      const standing = conversationFilter(page.screen());

      yield* page.key("Ctrl+G");
      yield* page.type("3");
      yield* page.until("the Round's number focused", (frame) => numberFocused(frame, 1));
      yield* page.key("Enter");
      yield* sleep(100);
      expect(conversationFilter(page.screen())).toBe(standing);

      held.start(PLAN_IT);
      held.deltas(PLAN_IT);
      yield* awaitedFact("the third turn was never retained", function* () {
        return (
          recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt").length === 3
        );
      });
      expect(conversationFilter(page.screen())).toBe(standing);
      expect(childrenShown(page.screen())).toHaveLength(1);

      yield* chooseEveryConversation(page);
      const everyone = yield* page.until("all three turns completed", (frame) =>
        [PLAN_IT, REVIEW_IT, BUILD_IT].every((asked) =>
          sessionTurns(frame).some((row) => saying(row, asked, "completed")),
        ),
      );
      expect(conversationFilter(everyone)).toBeUndefined();
      expect(childrenShown(everyone)).toEqual([PLAN_IT, REVIEW_IT, BUILD_IT]);
      yield* openSelector(page);
      expect(offeredConversations(page.screen()).length).toBeGreaterThan(offered.length);
      yield* page.press("Transcript");

      yield* awaitedFact("the three turns were never all retained", function* () {
        return (
          recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt").length === 3
        );
      });
      yield* leave(page);
    });
  });
});

describe("J2 — a filter and a draft across a resize (#875 R1)", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  const TYPED = "and then this one";

  it("TL10: a conversation filter and a draft survive the round trip, and a cold open restores them", function* () {
    const live = createFakeAcp();
    for (let turn = 0; turn < 3; turn += 1) {
      live.script({ reply: ANSWERED });
    }
    const held = holds([PLAN_IT, REVIEW_IT, BUILD_IT]);
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    let location: string | undefined;
    let filtered: string | undefined;

    let chosen: string | undefined;

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake: live, held, hostRoot, size: WIDE });
      yield* submitted(page, THREE, 1);

      yield* page.until("a turn queued", (frame) => frame.shows("· queued"));
      for (const asked of [PLAN_IT, REVIEW_IT, BUILD_IT]) {
        held.start(asked);
        held.deltas(asked);
      }
      yield* awaitedFact("the three turns were never all retained", function* () {
        return (
          recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt").length === 3
        );
      });

      yield* openSelector(page);
      chosen = offeredConversations(page.screen())[0];
      expect(chosen).toBeDefined();
      yield* chooseConversation(page, chosen ?? "");
      yield* page.until(
        "the reading narrowed to one conversation",
        (frame) => childrenShown(frame).length === 1,
      );
      filtered = conversationFilter(page.screen());
      expect(filtered).toBeDefined();

      yield* draftText(page, TYPED);
      expect(conversationFilter(page.screen())).toBe(filtered);
      expect(page.screen().found(TYPED, DRAFT_VALUE)).toBe(1);
      expect(childrenShown(page.screen())).toHaveLength(1);

      const narrow = yield* page.resize({ columns: 72, rows: 20 });
      expect(narrow.rows.length).toBe(20);
      expect(page.screen().found(TYPED, DRAFT_VALUE)).toBe(1);
      expect(narrow.rows.filter((line) => line.trimEnd().length > 72)).toEqual([]);
      expect(narrow.shows("Rounds")).toBe(true);

      const back = yield* page.resize(WIDE);
      expect(back.rows.length).toBe(140);
      expect(conversationFilter(back)).toBe(filtered);
      expect(page.screen().found(TYPED, DRAFT_VALUE)).toBe(1);
      expect(childrenShown(back)).toHaveLength(1);

      location = yield* leave(page);
    });

    const standing = location;
    expect(standing).toBeDefined();
    const standingRoute = routeOf(standing);
    expect(live.turns.map((turn) => turn.handle.sessionKey)).toContain(standingRoute.session);
    chosen = standingRoute.session;
    expect(standingRoute.draft).toBe(TYPED);
    expect(standingRoute.surface).toBe("entries");
    expect(standingRoute.scopes).toEqual(["entry-1"]);
    expect(standingRoute.at).toBeUndefined();
    expect(standingRoute.inspect).toBe(false);
    expect(live.prompts).toHaveLength(3);
    const before = yield* entryHistory(hostRoot);

    const cold = createFakeAcp();
    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake: cold, hostRoot, size: WIDE, location });

      yield* page.until(
        "the cold process restoring the reading",
        (frame) => conversationFilter(frame) === filtered && frame.shows(TYPED),
      );
      expect(childrenShown(page.screen())).toHaveLength(1);

      expect(cold.prompts).toEqual([]);
      expect(cold.started).toBe(false);
      expect(cold.created).toEqual([]);
      expect(cold.ensured).toEqual([]);

      const reopened = yield* leave(page);
      expect(reopened).toBe(standing);
      expect(routeOf(reopened).session).toBe(chosen);
      expect(routeOf(reopened).draft).toBe(TYPED);
    });

    expect(yield* entryHistory(hostRoot)).toBe(before);
  });
});

function* ending(page: ReplPage): Operation<void> {
  yield* awaited("the command never ended", () => page.repl.outcome() !== undefined);
  const outcome = page.repl.outcome();
  if (outcome !== undefined && !outcome.ok) {
    throw outcome.error;
  }
}

function* failing(body: () => Operation<void>): Operation<unknown> {
  try {
    yield* scoped(body);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("X1 — how this command ends, with work still in flight", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  function* inFlight(fake: FakeAcp, hostRoot: string, waitingFor: string): Operation<ReplPage> {
    const { page } = yield* beginJourney({ fake, hostRoot, size: TALL });
    yield* submitted(page, ASKING, 1);
    yield* page.until(`${waitingFor} shown`, (frame) => frame.shows(waitingFor));
    return page;
  }

  it("X1: EOF ends the command, joins the turn and appends nothing late", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, manual: true });
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));

    yield* scoped(function* (): Operation<void> {
      const page = yield* inFlight(fake, hostRoot, "· streaming");
      const { terminal } = page.repl;
      const before = recorded(yield* journal(hostRoot));
      terminal.end();
      yield* ending(page);
      const after = recorded(yield* journal(hostRoot));

      expect(fake.cancels).toBeGreaterThan(0);
      expect(after).toEqual(before);
      expect(after.filter((kind) => kind === "agent_prompt")).toEqual([]);
      expect(terminal.raw).toEqual([true, false]);
      expect(terminal.resets).toBe(1);
    });
  });

  it("X1: a renderer that fails ends the command the same way", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, manual: true });
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const failure = new Error("the screen is gone");
    let terminal: Terminal | undefined;
    let before: string[] = [];

    const caught = yield* failing(function* (): Operation<void> {
      const page = yield* inFlight(fake, hostRoot, "· streaming");
      terminal = page.repl.terminal;
      before = recorded(yield* journal(hostRoot));
      page.repl.terminal.failNextPresent(failure);
      yield* page.key("Tab");
      yield* ending(page);
    });

    expect(caught).toBe(failure);
    const after = recorded(yield* journal(hostRoot));
    expect(after).toEqual(before);
    expect(after.filter((kind) => kind === "agent_prompt")).toEqual([]);
    expect(terminal?.raw).toEqual([true, false]);
    expect(terminal?.resets).toBe(1);
  });

  it("X1: a terminal that fails mid-read ends the command the same way", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, manual: true });
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));
    const gone = new Error("the terminal is gone");
    let terminal: Terminal | undefined;
    let before: string[] = [];

    const caught = yield* failing(function* (): Operation<void> {
      const lose = yield* losingInput();
      const page = yield* inFlight(fake, hostRoot, "· streaming");
      terminal = page.repl.terminal;
      before = recorded(yield* journal(hostRoot));
      lose(gone);
      page.repl.terminal.end();
      yield* ending(page);
    });

    expect(caught).toBe(gone);
    const after = recorded(yield* journal(hostRoot));
    expect(after).toEqual(before);
    expect(terminal?.raw).toEqual([true, false]);
    expect(terminal?.resets).toBe(1);
  });

  it("X1: cancelling the command joins the pending request without answering it", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, requestsTool: "rm -rf /", manual: true });
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));

    yield* scoped(function* (): Operation<void> {
      const mounted = withResolvers<ReplPage>();
      const command = yield* spawn(function* (): Operation<void> {
        mounted.resolve(yield* inFlight(fake, hostRoot, "rm -rf /"));
        yield* suspend();
      });
      const page = yield* mounted.operation;
      const before = recorded(yield* journal(hostRoot));

      yield* command.halt();

      expect(fake.decisions).toEqual([]);
      expect(recorded(yield* journal(hostRoot))).toEqual(before);
      expect(recorded(yield* journal(hostRoot)).filter((kind) => kind === "agent_prompt")).toEqual(
        [],
      );
      expect(page.repl.terminal.raw).toEqual([true, false]);
      expect(page.repl.terminal.resets).toBe(1);
    });
  });

  it("UI2: Exit REPL while a request is waiting denies nothing and answers nothing", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, requestsTool: "rm -rf /", manual: true });
    const hostRoot = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-")));

    yield* scoped(function* (): Operation<void> {
      const page = yield* inFlight(fake, hostRoot, "rm -rf /");
      const before = recorded(yield* journal(hostRoot));

      yield* page.leave();
      yield* ending(page);

      expect(fake.decisions).toEqual([]);
      expect(recorded(yield* journal(hostRoot))).toEqual(before);
      expect(page.repl.terminal.raw).toEqual([true, false]);
      expect(page.repl.terminal.resets).toBe(1);
      const outcome = page.repl.outcome();
      const location = outcome?.ok === true ? outcome.value.location : undefined;
      expect(location).toBeDefined();
      expect(location).not.toContain("+permission");
      expect(location).not.toContain("+elicit");
    });
  });
});

describe("A held prompt with nothing new to show", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("stops presenting frames until something changes", function* () {
    const fake = createFakeAcp();
    fake.script({ reply: PARTIAL, manual: true });
    const hostRoot = yield* useTempDirectory("xmd-repl-journey-");

    yield* scoped(function* (): Operation<void> {
      const { page } = yield* beginJourney({ fake, hostRoot, size: TALL });
      yield* submitted(page, ASKING, 1);
      yield* page.until("the held prompt", (frame) => frame.shows("· streaming"));

      const { presented } = page.repl.terminal;
      yield* awaitedFact("half a second without a frame", function* () {
        const frames = presented.length;
        yield* sleep(500);
        return presented.length === frames;
      });

      expect(page.screen().shows("· streaming")).toBe(true);
      yield* leave(page);
    });
  });
});

function* takeTheJourney(
  page: ReplPage,
  fake: FakeAcp,
  hostRoot: string,
  workspace: string,
): Operation<void> {
  yield* submitted(page, STORY, 1);
  yield* openQuestion(page);
  yield* page.until("the review offering changes", (frame) =>
    entryDrawerShows(frame, "Request changes"),
  );
  yield* submitOption(page, "Request changes");
  // The review took the choice, and what to change is a question of its own.
  yield* openQuestion(page);
  yield* page.until("the review asking what to change", (frame) =>
    entryDrawerShows(frame, "What should change"),
  );
  yield* answerField(page, "feedback", FEEDBACK);
  yield* submitForm(page);
  yield* awaited("the revision was never asked for", () => fake.prompts.length >= 2);
  yield* openQuestion(page);
  yield* page.until("the revised review", (frame) => entryDrawerShows(frame, REVISION_TITLE));
  yield* submitOption(page, "Approve");
  yield* openQuestion(page);
  yield* page.until("the program's first question", (frame) =>
    entryDrawerShows(frame, "Name the project"),
  );
  yield* answerField(page, "project", "Ledger");
  yield* answerField(page, "summary", "A tiny ledger.");
  yield* submitForm(page);
  yield* openQuestion(page);
  yield* page.until("the confirmation", (frame) => entryDrawerShows(frame, "Write this README?"));
  yield* submitOption(page, "Approve");
  const output = yield* entrySettles(page, 1, "ok");
  expect(output.found(CREATED, { rightOf: "Transcript" })).toBe(1);
  yield* awaitedFact("the entry never settled", function* () {
    return (yield* journal(hostRoot)).some((event) => event.type === "close");
  });
  expect(yield* untilResolved(readdir(workspace))).toEqual(["README.md"]);
}

/** Leave this command and open its first Round's nested component from a saved location. */
function* reopenedUnder(page: ReplPage, host: JourneyHost, name: string): Operation<ReplPage> {
  const { model } = yield* mountedReading(page.repl);
  const location = nestedLocation(yield* leave(page), model, 1, name);
  const reopened = yield* useReplPage({ host, size: WIDE, location });
  yield* reopened.until(`${name} read`, (one) => one.shows(`› ${name}`));
  return reopened;
}

function* answeredHere(page: ReplPage, text: string): Operation<number> {
  if (composerShown(page.screen())) {
    yield* selectPane(page, "bindings");
  }
  const reading = yield* page.until(`a row saying ${text}`, (frame) => frame.occurrences(text) > 0);
  return reading.occurrences(text);
}

function* absentHistory(hostRoot: string): Operation<boolean> {
  const found = yield* untilResolved(
    readdir(join(hostRoot, "xmd", "repl")).catch(() => [] as string[]),
  );
  return found.length === 0;
}

function* entryHistory(hostRoot: string): Operation<string> {
  const directory = join(hostRoot, "xmd", "repl");
  const held = (yield* untilResolved(readdir(directory)))[0] ?? "";
  const path =
    held === PAIRED_DIRECTORY
      ? join(
          directory,
          held,
          (yield* untilResolved(readdir(join(directory, held))))[0] ?? "",
          ENTRIES_FILE,
        )
      : join(directory, held);
  return yield* untilResolved(readFile(path, "utf8"));
}

interface JourneyHost extends MountedHost {
  readonly dataRoot: string;
}

function* useJourneyHost(options: {
  readonly fake: FakeAcp;
  readonly held?: Holds;
  readonly dataRoot?: string;
  readonly includes?: readonly string[];
  readonly planWriterRoot?: string;
  readonly permissionMode?: "approve-reads" | "deny-all";
}): Operation<JourneyHost> {
  const dataRoot =
    options.dataRoot ?? (yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-journey-"))));
  yield* installTodoSource();
  yield* installReplHost({
    dataRoot: () => dataRoot,
    identify: () => randomBytes(8).toString("hex"),
    createExclusive: (path) => open(path, "wx").then((handle) => handle.close()),
    appendRecord: (path, record) => appendFile(path, record),
  });
  const profile = yield* assembleReplProfile(
    {
      provider: "acpx",
      defaultAgent: AGENT,
      adapters: ADAPTERS,
      permissionMode: options.permissionMode ?? "approve-reads",
    },
    NO_PLUGINS,
    {
      ...(options.includes === undefined ? {} : { includes: options.includes }),
      acp: {
        createRuntime:
          options.held === undefined ? options.fake.create : options.held.create(options.fake),
        sessionStore: makeStore(),
        agentRegistry: makeRegistry({ [AGENT]: `${AGENT}-cmd` }),
      },
      planWriterRoot:
        options.planWriterRoot ?? (yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-plan-")))),
    },
  );
  const root = join(dataRoot, ...REPL_DIRECTORY);
  return {
    dataRoot,
    root,
    fake: options.fake,
    profile,
    repository: pairedReplRepository(root),
    gate: undefined,
    operations: undefined,
  };
}

function* beginJourney(options: {
  readonly fake: FakeAcp;
  readonly held?: Holds;
  readonly hostRoot?: string;
  readonly size?: ReplTerminalSize;
  readonly location?: string;
  readonly includes?: readonly string[];
  readonly planWriterRoot?: string;
  readonly permissionMode?: "approve-reads" | "deny-all";

  readonly workspace?: boolean;
}): Operation<{
  readonly page: ReplPage;
  readonly host: JourneyHost;
  readonly hostRoot: string;
  readonly workspace: string;
}> {
  const workspace = options.workspace === false ? "" : yield* useWorkspace();
  yield* stoppedClock();
  const host = yield* useJourneyHost({
    fake: options.fake,
    ...(options.held === undefined ? {} : { held: options.held }),
    ...(options.hostRoot === undefined ? {} : { dataRoot: options.hostRoot }),
    ...(options.includes === undefined ? {} : { includes: options.includes }),
    ...(options.planWriterRoot === undefined ? {} : { planWriterRoot: options.planWriterRoot }),
    ...(options.permissionMode === undefined ? {} : { permissionMode: options.permissionMode }),
  });
  const page = yield* useReplPage({
    host,
    ...(options.size === undefined ? {} : { size: options.size }),
    ...(options.location === undefined ? {} : { location: options.location }),
  });
  return { page, host, hostRoot: host.dataRoot, workspace };
}

function* submitted(page: ReplPage, text: string, order: number): Operation<void> {
  yield* pasteDraft(page, text);
  yield* page.key("Tab");
  yield* page.key("Tab");
  yield* page.until("Send focused", (frame) => frame.focuses("Submit"));
  yield* page.key("Enter");
  yield* page.until(
    `the draft becoming entry ${order}`,
    (frame) => railMark(frame, order) !== undefined && !frame.shows("New round draft"),
  );
}

function* leave(page: ReplPage): Operation<string> {
  page.repl.terminal.end();
  yield* awaited("the command never returned", () => page.repl.outcome() !== undefined);
  const outcome = page.repl.outcome();
  if (outcome === undefined) {
    throw new Error("the command returned no outcome");
  }
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value.location;
}

function* losingInput(): Operation<(error: Error) => void> {
  const lost: { error: Error | undefined } = { error: undefined };
  yield* ReplTerminal.around(
    {
      input: (args, forward) => ({
        *[Symbol.iterator]() {
          const subscription = yield* forward(...args);
          return {
            *next() {
              const result = yield* subscription.next();
              if (lost.error !== undefined) {
                throw lost.error;
              }
              return result;
            },
          };
        },
      }),
    },
    { at: "max" },
  );
  return (error) => {
    lost.error = error;
  };
}

function* useWorkspace(): Operation<string> {
  const root = yield* untilResolved(mkdtemp(join(tmpdir(), "xmd-repl-work-")));
  yield* useHostFiles();
  yield* API.Env.around(
    {
      *cwd(): Operation<string> {
        return root;
      },
    },
    { at: "min" },
  );
  return root;
}

interface Gate {
  open(): void;
  readonly opened: Promise<void>;
}

function gate(): Gate {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  return { open: () => release(), opened };
}

interface Holds {
  create(fake: FakeAcp): FakeAcp["create"];

  start(asked: string): void;

  deltas(asked: string): void;
}

function holds(asked: readonly string[]): Holds {
  const gates = new Map<string, { readonly start: Gate; readonly deltas: Gate }>(
    asked.map((text) => [text, { start: gate(), deltas: gate() }]),
  );
  const held = (text: string): { readonly start: Gate; readonly deltas: Gate } | undefined => {
    for (const [key, gates_] of gates) {
      if (text.includes(key)) {
        return gates_;
      }
    }
    return undefined;
  };
  return {
    start: (text) => gates.get(text)?.start.open(),
    deltas: (text) => gates.get(text)?.deltas.open(),
    create: (fake) => (options) => {
      const runtime = fake.create(options);
      return {
        ...runtime,
        startTurn(input) {
          const turn = runtime.startTurn(input);
          const hold = held(input.text);
          if (hold === undefined) {
            return turn;
          }
          const inner = turn.events;
          return {
            ...turn,
            materialized: hold.start.opened.then(() => turn.materialized),
            promptStarted: hold.start.opened.then(() => turn.promptStarted),
            events: {
              [Symbol.asyncIterator]() {
                const events = inner[Symbol.asyncIterator]();

                const finished: IteratorResult<Awaited<ReturnType<typeof events.next>>["value"]> = {
                  done: true,
                  value: undefined,
                };
                let first = true;
                return {
                  next() {
                    if (!first) {
                      return events.next();
                    }
                    first = false;
                    return hold.deltas.opened.then(() => events.next());
                  },
                  return: () => events.return?.() ?? Promise.resolve(finished),
                };
              },
            },
          };
        },
      };
    },
  };
}

describe("Live journey journal observation", () => {
  it("observes an appended prompt only after its terminating newline", function* () {
    const hostRoot = yield* useTempDirectory("xmd-live-journal-");
    const directory = join(hostRoot, "xmd", "repl");
    yield* ensureDir(directory);
    const path = join(directory, "entry.jsonl");
    const events: DurableEvent[] = [1, 2, 3].map((turn) => ({
      type: "yield",
      coroutineId: "root",
      description: { type: "agent_prompt", name: `turn:${turn}` },
      result: { status: "ok", value: null },
    }));
    const lines = events.map(serializeDurableEvent);
    yield* writeTextFile(path, lines[0]);
    const next = lines[1];
    const split = Math.floor(next.length / 2);
    yield* untilResolved(appendFile(path, next.slice(0, split)));
    expect(yield* journal(hostRoot)).toEqual(events.slice(0, 1));
    yield* untilResolved(appendFile(path, next.slice(split, -1)));
    expect(yield* journal(hostRoot)).toEqual(events.slice(0, 1));
    yield* untilResolved(appendFile(path, `\n${lines[2]}`));
    const retained = yield* journal(hostRoot);
    expect(retained).toEqual(events);
    expect(recorded(retained).filter((kind) => kind === "agent_prompt")).toHaveLength(3);
  });

  it("rejects a malformed terminated record even with an incomplete tail", function* () {
    const hostRoot = yield* useTempDirectory("xmd-live-journal-malformed-");
    const directory = join(hostRoot, "xmd", "repl");
    yield* ensureDir(directory);
    yield* writeTextFile(join(directory, "entry.jsonl"), '{"type":\n{"type":');
    expect(
      yield* failing(function* () {
        yield* journal(hostRoot);
      }),
    ).toBeInstanceOf(MalformedDurableEventError);
  });
});

function* journal(hostRoot: string): Operation<DurableEvent[]> {
  const text = yield* entryHistory(hostRoot);
  // Live observations can race an append; its final newline commits the record.
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const parsed = parseDurableEvent(line);
      if (!parsed.ok) {
        throw parsed.error;
      }
      return parsed.value;
    });
}

function recorded(events: readonly DurableEvent[]): string[] {
  return events.filter((event) => event.type === "yield").map((event) => event.description.type);
}

function admission(events: readonly DurableEvent[]): {
  readonly source: string;
  readonly named: readonly { readonly name: string; readonly form: string }[];
} {
  const admissions = events.filter(
    (event) => event.type === "yield" && event.description.type === "generated_xmd",
  );
  expect(admissions).toHaveLength(1);
  return z
    .object({
      value: z.object({
        source: z.string(),
        named: z.array(z.object({ name: z.string(), form: z.string() })),
      }),
    })
    .parse(admissions[0]?.result).value;
}

// The command waits for the next second a running Round shows. This clock never
// reaches it, so a wait that returned at once would repaint without pause.
function stoppedClock(): Operation<void> {
  return ReplClock.around(
    {
      *now(): Operation<number> {
        return 0;
      },
    },
    { at: "min" },
  );
}

function routeOf(location: string | undefined): ReplRoute {
  const decoded = decodeLocation(location ?? "");
  if (!decoded.ok) {
    throw decoded.error;
  }
  return decoded.value;
}

function childrenShown(frame: ScreenReading): string[] {
  const rows = sessionTurns(frame);
  return [PLAN_IT, REVIEW_IT, BUILD_IT].filter((asked) =>
    rows.some((row) => saying(row, asked, "")),
  );
}

function shownPrompt(line: string, prompt: string): boolean {
  for (let kept = prompt.length; kept >= 1; kept -= 1) {
    if (line.includes(kept === prompt.length ? prompt : `${prompt.slice(0, kept)}…`)) {
      return true;
    }
  }
  return false;
}

function saying(line: string, prompt: string, state: string): boolean {
  for (let kept = prompt.length; kept >= 1; kept -= 1) {
    const shown = kept === prompt.length ? prompt : `${prompt.slice(0, kept)}…`;
    if (
      state === "completed"
        ? line.trimEnd().endsWith(shown)
        : state === ""
          ? line.includes(`${shown} · `) || line.trimEnd().endsWith(shown)
          : line.includes(`${shown} · ${state}`)
    ) {
      return true;
    }
  }
  return false;
}

function promptEntry(text: string): string {
  return `<Session name="planner"><Prompt text="${text}" /></Session>\n`;
}
function* openQuestion(page: ReplPage): Operation<void> {
  yield* page.until("the entry question", (one) => one.shows("Answer") && !formOpen(one));
  yield* page.press("Answer");
  yield* page.until("the entry form", formOpen);
}

function* answerField(page: ReplPage, name: string, value: string): Operation<void> {
  const label =
    name === "project"
      ? "Project name"
      : name === "summary"
        ? "One-sentence description"
        : "Changes";
  if (name === "feedback") {
    yield* intoSecondField(page);
  } else if (name === "summary") {
    yield* page.key("Alt+ArrowDown");
    yield* sleep(30);
    yield* page.key("Alt+ArrowDown");
    yield* sleep(30);
  }
  yield* page.type(value);
  yield* page.until(`${name} taking the answer`, (one) => fieldShows(one, label, value));
}

/** Choose this option and send the form with it. */
function* submitOption(page: ReplPage, option: string): Operation<void> {
  yield* chooseOption(page, option);
  yield* submitForm(page);
}

/** Every retained position this command's Journal holds, by kind and marker. */
function* retainedPositions(page: ReplPage): Operation<string[]> {
  const { model } = yield* mountedReading(page.repl);
  return model.checkpoints.map((checkpoint) => `${checkpoint.kind} ${checkpoint.marker}`);
}

function readingRetained(one: ScreenReading): boolean {
  return readsHistoryPosition(one);
}

function sessionTurns(one: ScreenReading): string[] {
  return one.rows
    .map((row) => row.split("│", 1)[0] ?? "")
    .filter((row) => /^\s*(?:\* )?\[A\] /.test(row));
}

/** Both Plan prompts reuse one recorded participant. Read its long replies through the terminal. */
function* readPlanTurns(page: ReplPage): Operation<void> {
  yield* page.press("Sessions", { onRow: "Transcript" });
  yield* page.until("the Plan participant", (frame) => frame.shows("Scripted-agent · xmd-plan:"));
  yield* page.press("Scripted-agent · xmd-plan:");
  yield* page.until("the Plan feed", (frame) => frame.shows("Clear"));
  const prompts = new Set<string>();
  let draft = false;
  for (let step = 0; step < 150; step++) {
    const before = page.screen();
    for (const row of settledAgentTurns(before)) {
      prompts.add(row.trim());
    }
    draft ||= before.rows.some((row) => row.split("│", 1)[0]?.includes("# A first draft"));
    if (draft && prompts.size === 2) {
      break;
    }
    yield* page.wheel("down", { column: 6, row: 9 });
    yield* page.until("the next page of the Plan conversation", (one) => one.index > before.index);
  }
  expect([...prompts]).toHaveLength(2);
  expect(draft).toBe(true);
}

function settledAgentTurns(one: ScreenReading): string[] {
  return sessionTurns(one).filter((row) => !row.includes(" · "));
}

function conversationFilter(one: ScreenReading): string | undefined {
  const row = one.rows.find((line) => line.split("│", 1)[0]?.includes("Clear"));
  if (row === undefined) {
    return undefined;
  }
  const left = row.split("│", 1)[0] ?? "";
  return left.replace(/\bClear\b.*$/, "").trim();
}

function* openSelector(page: ReplPage): Operation<void> {
  yield* page.press("Sessions", { onRow: "Transcript" });
  yield* page.until("the Sessions tab", (one) => offeredConversations(one).length > 0);
}

function offeredConversations(one: ScreenReading): string[] {
  return one.rows
    .map((row) => (row.split("│", 1)[0] ?? "").trim().replace(/^▎\s*/, ""))
    .filter((row) => /^[A-Za-z0-9_-]+ · (?![●×■] )/.test(row) && !row.includes("Clear"));
}

function* chooseConversation(page: ReplPage, name: string): Operation<void> {
  const screen = page.screen();
  const row = screen.rows.findIndex((one) => (one.split("│", 1)[0] ?? "").includes(name));
  if (row < 0) {
    throw new Error(`no visible session row matches ${name}`);
  }
  yield* page.press(name, {
    within: { top: row, bottom: row + 1, left: 0, right: 36 },
  });
  yield* page.until("the chosen conversation", (one) => one.shows("Clear"));
}

function* chooseEveryConversation(page: ReplPage): Operation<void> {
  yield* page.press("Clear");
  yield* page.until("the whole chronology", (one) => !one.shows("Clear"));
}

function* closeSelector(page: ReplPage): Operation<void> {
  yield* page.press("Transcript", { onRow: "Sessions" });
  yield* page.until("the Transcript tab", (one) => sessionTurns(one).length > 0);
}

function entryDrawerShows(one: ScreenReading, text: string): boolean {
  const title = one.rows.findIndex((row) => /Round \d+ asks/.test(row));
  if (title < 0 || !drawerOpen(one)) {
    return false;
  }
  const column = one.rows[title].search(/Round \d+ asks/);
  return one.rows.slice(title + 1).some((row) => row.slice(column).includes(text));
}
