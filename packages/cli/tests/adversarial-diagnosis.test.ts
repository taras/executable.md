import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { useComponentModuleLoader } from "@executablemd/test-support/host";
import { scoped, spawn } from "effection";
import type { Operation } from "effection";
import { join, resolve } from "node:path";
import process from "node:process";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { collect, registerComponents, useNormalizedOutput } from "@executablemd/core";
import { agentIdentityComponents } from "@executablemd/agent/host";
import { API, cwd, Permissions, realpath, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import { z } from "zod";
import {
  CODEX_AGENT_MODE,
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
} from "@executablemd/acp/embedded-adapters";
import type { EmbeddedAdapters } from "@executablemd/acp/embedded-adapters";
import { resolveAgentCommand } from "../../acp/src/acpx-runtime.ts";
import { executeInstalled } from "@executablemd/core/host";
import { installAgentProviderStack } from "../src/agent-stack.ts";
import { git, gitOutput } from "../../git/tests/support/git-remotes.ts";
import { createFakeAcp, makeStore } from "./support/fake-acp.ts";

const components = resolve("examples/adversarial-implementation/components");
interface SolverProfile {
  key: string;
  provider: string;
  models: string[];
  effort: string;
  quotaNotice?: string;
}

const specPath = "specs/test-agent-spec.md";
const specSection = [
  "## Controller and *worker*",
  "",
  "The assigned worker owns its startup.",
  "",
  "~~~md",
  "## Controller and worker",
  "~~~",
  "",
  "### Cancellation",
  "",
  "Join the worker after cancellation.",
  "",
].join("\n");

function* fixture() {
  const temp = yield* useTempDirectory("xmd-diagnosis-");
  const root = (yield* realpath(temp)) ?? temp;
  const repository = join(root, "repo");
  git(["init", repository], root, root);
  yield* writeTextFile(join(repository, "tracked"), "unchanged\n");
  yield* ensureDir(join(repository, "specs"));
  yield* writeTextFile(
    join(repository, specPath),
    "# Test Agent\n\nUnrelated preamble.\n\n" +
      specSection +
      "\n## Replay\n\nUnrelated replay section.\n",
  );
  git(["add", "tracked", specPath], repository, root);
  git(
    ["-c", "user.name=Fixture", "-c", "user.email=f@example.test", "commit", "-qm", "fixture"],
    repository,
    root,
  );
  const revision = git(["rev-parse", "HEAD"], repository, root).trim();
  const evidence = join(root, "first.log");
  yield* writeTextFile(evidence, "failure witness\n");
  const fake = createFakeAcp();
  const store = makeStore();
  let expectedRevision = revision;
  function run(
    attempt: string,
    previous?: string,
    inputPaths = [evidence],
    context:
      | {
          spec?: string;
          failingRevision?: string;
          probes?: { command: string; setup?: string; artifacts?: string[] }[];
        }
      | {
          kind: "design";
          question: string;
          constraints: string[];
          specs?: string[];
        } = {},
    solvers?: { primary: SolverProfile; fallback?: SolverProfile },
  ) {
    return scoped(function* () {
      yield* useHostFiles();
      yield* useComponentModuleLoader();
      yield* Permissions.around({ files: () => true });
      yield* useNormalizedOutput();
      yield* API.Process.around({
        *exec([options], next) {
          if (options.command.includes("/usr/bin/true")) {
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          return yield* next(options);
        },
      });
      yield* installAgentProviderStack(
        {
          provider: "acpx",
          defaultAgent: "claude",
          permissionMode: "approve-all",
          adapters: createEmbeddedAdapters(join(root, "adapters")),
        },
        {
          createRuntime: fake.create,
          sessionStore: store,
        },
      );
      const doc = join(root, "phase.md");
      const install = function* () {
        yield* registerComponents([
          {
            name: "Git.Changes",
            origin: "test://checkout",
            props: { type: "object" },
            *fn() {
              expect(yield* cwd()).toBe(repository);
              return { comparison: { base: expectedRevision }, changes: [], next: null };
            },
          },
          {
            name: "Git.File",
            origin: "test://checkout",
            props: {
              type: "object",
              properties: {
                commit: { type: "string" },
                path: { type: "string" },
                limit: { type: "number" },
              },
            },
            *fn(props) {
              expect(yield* cwd()).toBe(repository);
              const selected = z.object({ commit: z.string(), path: z.string() }).parse(props);
              expect(selected.commit).toBe(revision);
              return {
                text: gitOutput(["show", selected.commit + ":" + selected.path], repository, root),
                next: null,
              };
            },
          },
        ]);
      };
      const assignment = { repository, revision, work: "test" };
      const request = {
        role: "problem-solver",
        session: "diagnosis",
        attempt,
        ...(previous === undefined ? {} : { previous }),
        inputPaths,
        assignment:
          "kind" in context
            ? { ...assignment, ...context }
            : { ...assignment, request: "Find the cause.", ...context },
      };
      const path = join(root, "request.json");
      yield* writeTextFile(path, JSON.stringify(request));
      const entry =
        solvers === undefined
          ? `<Entry.Phase request=${JSON.stringify(path)} as="result" />`
          : `<Diagnosis.Run request={${JSON.stringify(request)}} solvers={${JSON.stringify(solvers)}} as="result" />`;
      const source = entry + "<Json value={result} />";
      yield* writeTextFile(doc, source);
      const result = yield* collect(
        yield* executeInstalled(
          { path: doc, stream: new InMemoryStream(), includes: [components] },
          [{ components: agentIdentityComponents(), install }],
        ),
      );
      return z.string().parse(result);
    });
  }
  return {
    root,
    repository,
    evidence,
    revision,
    fake,
    run,
    changeRevision() {
      expectedRevision = "f".repeat(40);
    },
  };
}

/**
 * The diagnostic provider on a host that answers for its providers itself, with
 * nothing of the workflow above it.
 *
 * The document is the smallest one that reaches the provider: a diagnostic
 * Agent, one session and one turn. What the row then reads is what the provider
 * handed the runtime — the launch, the saved coordinate, the child environment
 * and the servers — because those are the facts the sandbox, the record and the
 * attribution are all decided from.
 */
function* bridgedDiagnosis(
  bridge: string,
  host: { readonly os?: string; readonly preflight?: number } = {},
) {
  const temp = yield* useTempDirectory("xmd-diagnosis-bridged-");
  const root = (yield* realpath(temp)) ?? temp;
  const repository = join(root, "repo");
  git(["init", repository], root, root);
  const fake = createFakeAcp();
  fake.script({ reply: "diagnosed" });
  const prepared: string[] = [];
  let refusal: string | undefined;
  const carried = createEmbeddedAdapters(join(root, "adapters"), {
    bridges: { relaunch: [join(root, "xmd")], builds: { claude: bridge, codex: bridge } },
  });
  // A spread copy keeps the factory's own launch pairs, so the provider still
  // selects the worker while this row sees every archive it would have written.
  const adapters: EmbeddedAdapters = {
    ...carried,
    *materialize(provider: string) {
      prepared.push(provider);
      yield* carried.materialize(provider);
    },
  };
  yield* scoped(function* () {
    yield* useHostFiles();
    yield* useComponentModuleLoader();
    yield* Permissions.around({ files: () => true });
    yield* useNormalizedOutput();
    yield* API.Process.around({
      *exec([options], next) {
        if (options.command.includes("/usr/bin/true")) {
          return { exitCode: host.preflight ?? 0, stdout: "", stderr: "" };
        }
        return yield* next(options);
      },
    });
    if (host.os !== undefined) {
      const os = host.os;
      yield* API.Env.around({
        *platform([], next) {
          return { ...(yield* next()), os };
        },
      });
    }
    yield* installAgentProviderStack(
      {
        provider: "acpx",
        defaultAgent: "codex",
        permissionMode: "approve-all",
        adapters,
      },
      {
        createRuntime: fake.create,
        sessionStore: makeStore(),
        // Stated so the provider installs its own preparation over it, which is
        // what every production host does.
        prepareAgent: () => adapters.materialize("codex"),
      },
    );
    const doc = join(root, "diagnosis.md");
    yield* writeTextFile(
      doc,
      [
        `<Dir path=${JSON.stringify(repository)}>`,
        '<AgentProvider name="diagnostic-acpx" defaultAgent="codex">',
        '<Session name="bridged-diagnosis"><Prompt text="why" /></Session>',
        "</AgentProvider>",
        "</Dir>",
        "",
      ].join("\n"),
    );
    try {
      yield* collect(
        yield* executeInstalled(
          { path: doc, stream: new InMemoryStream(), includes: [components] },
          [{ components: agentIdentityComponents() }],
        ),
      );
    } catch (error) {
      refusal = String(error);
    }
  });
  return { adapters, fake, prepared, refusal, repository, root };
}

function offer(fake: ReturnType<typeof createFakeAcp>, models: string[]) {
  fake.configuration({
    model: { selected: models[0]!, choices: models.map((id) => ({ id })) },
    effort: Object.fromEntries(
      models.map((model) => [model, { selected: "high", choices: [{ id: "high" }] }]),
    ),
  });
}

describe("adversarial problem-solver phase", () => {
  it("records design advice with pinned spec sections and continues with captured evidence", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const context = {
      kind: "design" as const,
      question: "Where should routing end and the bundled REPL plugin begin?",
      constraints: ["Preserve the installed CLI entry point."],
    };
    const specs = [specPath + "#controller-and-worker", specPath + "#replay"];
    const advice = {
      outcome: "design",
      revision: test.revision,
      options: [
        { option: "Route to a bundled plugin", tradeoffs: "Adds a plugin startup boundary." },
        { option: "Keep the built-in command", tradeoffs: "Keeps startup in the CLI package." },
      ],
      observations: [{ source: specs[0], observation: "The worker owns its startup." }],
      recommendation: "Try the plugin boundary because startup has a distinct owner.",
      whatWouldChange: "A startup trace showing a required in-process dependency.",
      openQuestions: ["Which package owns the plugin version?"],
    };
    const longText = "設".repeat(7_990);
    const expanded = {
      ...advice,
      options: Array.from({ length: 4 }, (_, index) => ({
        option: index + " " + longText,
        tradeoffs: longText,
      })),
      observations: Array.from({ length: 12 }, (_, index) => ({
        source: index + " " + longText,
        observation: longText,
      })),
      recommendation: longText,
      whatWouldChange: longText,
      openQuestions: Array.from({ length: 12 }, () => longText),
    };
    const reply = JSON.stringify(expanded);
    const first = join(test.root, "design");
    const originalPath = join(first, "fable");
    yield* expectRefusal(
      test.run(first, undefined, [], context),
      "Supply a relevant spec section or captured evidence",
    );
    expect(test.fake.prompts).toHaveLength(0);
    test.fake.script({ reply });
    expect(JSON.parse(yield* test.run(first, undefined, [], { ...context, specs }))).toMatchObject({
      status: "design",
      attempt: originalPath,
    });
    expect(JSON.parse(yield* readTextFile(join(originalPath, "inputs.json")))).toEqual([]);
    const receipt = yield* readTextFile(join(originalPath, "result.json"));
    expect(new TextEncoder().encode(receipt).length).toBeGreaterThan(1_048_576);
    const original = JSON.parse(receipt);
    expect(original).toMatchObject({
      schema: "diagnosis-result.v1",
      assignment: { assignment: { ...context, specs, revision: test.revision } },
      model: "fable",
      result: expanded,
    });
    const prompt = test.fake.prompts[0];
    expect(prompt).toContain("## Design question");
    expect(prompt).toContain("## Constraints");
    expect(prompt).toContain(context.question);
    expect(prompt).toContain(context.constraints[0]);
    expect(prompt).toContain(specSection.trimEnd());
    expect(prompt).toContain("Unrelated replay section.");
    expect(prompt).not.toContain("Unrelated preamble.");
    expect(prompt).toContain(join(originalPath, "submission-guide.md"));
    expect(prompt).not.toContain('"whatWouldChange"');
    const guide = yield* readTextFile(join(originalPath, "submission-guide.md"));
    expect(guide).toContain('"whatWouldChange"');
    expect(guide).not.toContain('"regression"');

    const next = join(test.root, "continue-design");
    yield* expectRefusal(
      test.run(next, originalPath, [test.evidence], {
        ...context,
        question: "Different boundary?",
      }),
      "design question or constraints differ",
    );
    test.fake.script({ reply: JSON.stringify(advice) });
    expect(JSON.parse(yield* test.run(next, originalPath, [test.evidence], context))).toMatchObject(
      {
        status: "design",
      },
    );
    const continued = JSON.parse(yield* readTextFile(join(next, "fable/result.json")));
    expect(continued.identity.identity).toEqual(original.identity.identity);
    expect(continued.assignment.assignment.specs).toEqual(specs);
    expect(test.fake.prompts[1]).toContain(test.evidence);
    expect(test.fake.prompts).toHaveLength(2);
  });

  it("holds incomplete design advice and retains the reply", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const attempt = join(test.root, "incomplete-design");
    const directory = join(attempt, "fable");
    const reply = JSON.stringify({
      outcome: "design",
      revision: test.revision,
      options: [
        { option: "Route to a plugin", tradeoffs: "Adds a startup boundary." },
        { option: "Keep the command", tradeoffs: "Keeps startup in the CLI." },
      ],
      observations: [{ source: test.evidence, observation: "The worker owns startup." }],
      recommendation: "Try the plugin boundary.",
      openQuestions: [],
    });
    test.fake.script({ reply });
    expect(
      JSON.parse(
        yield* test.run(attempt, undefined, [test.evidence], {
          kind: "design",
          question: "Where should startup live?",
          constraints: [],
        }),
      ),
    ).toMatchObject({
      status: "hold",
      reason: expect.stringContaining("design result contract"),
    });
    expect((yield* readTextFile(join(directory, "raw.txt"))).trim()).toBe(reply);
    expect(yield* API.Fs.operations.stat(join(directory, "result.json"))).toMatchObject({
      exists: false,
    });
    expect(test.fake.prompts).toHaveLength(1);
  });

  it("accepts one diagnosis after progress text and holds an ambiguous reply", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const result = {
      outcome: "missing_witness",
      revision: test.revision,
      witness: "Reservation result",
      howToObtain: "Capture one journal per child.",
    };
    const json = JSON.stringify(result);
    const reply = `Recording one overlap pair.\n${json}`;
    const first = join(test.root, "progress");
    test.fake.script({ reply });
    expect(JSON.parse(yield* test.run(first))).toMatchObject({ status: "missing_witness" });
    expect((yield* readTextFile(join(first, "fable/raw.txt"))).trim()).toBe(reply);
    expect(JSON.parse(yield* readTextFile(join(first, "fable/result.json"))).result).toEqual(
      result,
    );

    const second = join(test.root, "ambiguous");
    test.fake.script({ reply: `${reply}\n${json}` });
    expect(JSON.parse(yield* test.run(second))).toMatchObject({
      status: "hold",
      reason: expect.stringContaining("exactly one unambiguous JSON result"),
    });
    expect(yield* API.Fs.operations.stat(join(second, "fable/result.json"))).toMatchObject({
      exists: false,
    });
    expect(test.fake.prompts).toHaveLength(2);
  });

  it("uses supplied solver profiles for fresh runs and recorded profiles for continuations", function* () {
    const test = yield* fixture();
    const models = ["preferred-model", "advertised-model"];
    test.fake.configuration({
      model: { selected: models[1]!, choices: [{ id: models[1]! }] },
      effort: { [models[1]!]: { selected: "medium", choices: [{ id: "medium" }] } },
    });
    const profile = { key: "custom", provider: "codex", models, effort: "medium" };
    const reply = JSON.stringify({
      outcome: "missing_witness",
      revision: test.revision,
      witness: "Worker trace",
      howToObtain: "Capture it.",
    });
    const first = join(test.root, "configured");
    test.fake.script({ reply });
    expect(
      JSON.parse(yield* test.run(first, undefined, [test.evidence], {}, { primary: profile })),
    ).toMatchObject({ status: "missing_witness", attempt: join(first, "custom") });
    const original = JSON.parse(yield* readTextFile(join(first, "custom/result.json")));
    expect(original).toMatchObject({
      model: models[1],
      assignment: {
        solverKey: "custom",
        solver: { provider: "codex", model: models[0], effort: "medium" },
      },
    });
    const next = join(test.root, "continued");
    test.fake.script({ reply });
    const replacement = { ...profile, key: "new", models: ["unavailable"], effort: "high" };
    expect(
      JSON.parse(yield* test.run(next, join(first, "custom"), [], {}, { primary: replacement })),
    ).toMatchObject({ status: "missing_witness", attempt: join(next, "custom") });
    const continued = JSON.parse(yield* readTextFile(join(next, "custom/result.json")));
    expect(continued.assignment.solver).toEqual(original.assignment.solver);
    expect(continued.identity.identity).toEqual(original.identity.identity);
    expect(test.fake.prompts).toHaveLength(2);
  });

  it("uses the supplied fallback after the primary's configured quota refusal", function* () {
    const test = yield* fixture();
    offer(test.fake, ["custom-primary", "custom-fallback"]);
    const quotaNotice = "The fixture provider has reached its quota.";
    const failure = "Internal error: " + quotaNotice;
    test.fake.script({
      reply: quotaNotice,
      failure,
      failureFacts: { code: "RUNTIME", origin: "runtime", acp: { code: -32603, message: failure } },
    });
    test.fake.script({
      reply: JSON.stringify({
        outcome: "missing_witness",
        revision: test.revision,
        witness: "Worker trace",
        howToObtain: "Capture it.",
      }),
    });
    const attempt = join(test.root, "quota");
    const solvers = {
      primary: {
        key: "first",
        provider: "codex",
        models: ["custom-primary"],
        effort: "high",
        quotaNotice,
      },
      fallback: { key: "second", provider: "claude", models: ["custom-fallback"], effort: "high" },
    };
    const result = JSON.parse(yield* test.run(attempt, undefined, [test.evidence], {}, solvers));
    expect(result).toMatchObject({ status: "missing_witness", attempt: join(attempt, "second") });
    expect(JSON.parse(yield* readTextFile(result.result))).toMatchObject({
      model: "custom-fallback",
      assignment: { solver: { provider: "claude" } },
    });
    expect(test.fake.prompts).toHaveLength(2);
  });

  it("holds an unresolved spec section before dispatch", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const result = JSON.parse(
      yield* test.run(join(test.root, "missing-spec"), undefined, [test.evidence], {
        spec: specPath + "#unknown-section",
      }),
    );
    expect(result).toMatchObject({
      status: "hold",
      reason: expect.stringContaining("Select a unique spec section"),
    });
    expect(test.fake.prompts).toHaveLength(0);
  });

  it("links oversized evidence without discarding captured content", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable"]);
    const secondEvidence = join(test.root, "second.log");
    const firstText = "first witness\n" + "a".repeat(40_000);
    const secondText = "second witness\n" + "b".repeat(40_000);
    yield* writeTextFile(test.evidence, firstText);
    yield* writeTextFile(secondEvidence, secondText);
    const attempt = join(test.root, "oversized-evidence");
    const directory = join(attempt, "fable");
    test.fake.script({
      reply: JSON.stringify({
        outcome: "cause",
        revision: test.revision,
        cause: "The captured witnesses distinguish the cause.",
        evidence: [test.evidence, secondEvidence],
        regression: { command: "test case", expected: "pass", observed: "fail" },
        handoff: "Repair the case and run the regression.",
      }),
    });
    const output = JSON.parse(
      yield* test.run(attempt, undefined, [test.evidence, secondEvidence], {
        spec: specPath + "#controller-and-worker",
      }),
    );
    expect(output).toMatchObject({ status: "cause" });
    expect(test.fake.prompts).toHaveLength(1);
    const prompt = test.fake.prompts[0];
    const snapshot = join(directory, "inputs.json");
    expect(prompt).toContain("Read the captured evidence in " + snapshot);
    expect(prompt).not.toContain("first witness");
    expect(prompt).not.toContain("second witness");
    expect(prompt).toContain(specSection.trimEnd());
    expect(prompt.length).toBeLessThanOrEqual(64_000);
    expect(JSON.parse(yield* readTextFile(snapshot))).toEqual([
      { path: test.evidence, content: firstText },
      { path: secondEvidence, content: secondText },
    ]);
  });

  it("holds a reply if the submission guide changed during the turn", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const attempt = join(test.root, "changed-guide");
    const directory = join(attempt, "fable");
    test.fake.script({
      held: true,
      reply: JSON.stringify({
        outcome: "missing_witness",
        revision: test.revision,
        witness: "Worker trace",
        howToObtain: "Capture it.",
      }),
    });
    const running = yield* spawn(() => test.run(attempt));
    yield* test.fake.holdingTurns(1);
    yield* writeTextFile(join(directory, "submission-guide.md"), "Changed during the turn.");
    test.fake.releaseTurn();
    expect(JSON.parse(yield* running)).toMatchObject({
      status: "hold",
      reason: expect.stringContaining("frozen submission guide changed"),
    });
    expect(yield* readTextFile(join(directory, "raw.txt"))).toContain("missing_witness");
    expect(yield* API.Fs.operations.stat(join(directory, "result.json"))).toMatchObject({
      exists: false,
    });
    expect(test.fake.prompts).toHaveLength(1);
  });

  it("records a cause, continues its original conversation, and refuses changed identity", function* () {
    const test = yield* fixture();
    const first = join(test.root, "first");
    const context = {
      spec: "specs/test-agent-spec.md#controller-and-worker",
      failingRevision: "a".repeat(40),
      probes: [
        {
          command: "node /tmp/fixture-probe.mjs",
          setup: "/tmp/probe-setup.md",
          artifacts: ["/tmp/prior-run.log"],
        },
      ],
    };
    offer(test.fake, ["fable", "gpt-6-astra"]);
    test.fake.script({
      reply: JSON.stringify({
        outcome: "cause",
        revision: test.revision,
        cause: "The witness distinguishes this cause.",
        evidence: [test.evidence],
        regression: { command: "test case", expected: "pass", observed: "fail" },
        handoff: "Repair the case and run the regression.",
      }),
    });
    expect(JSON.parse(yield* test.run(first, undefined, [test.evidence], context))).toMatchObject({
      status: "cause",
    });
    const guidePath = join(first, "fable/submission-guide.md");
    const prompt = test.fake.prompts[0];
    expect(prompt).toContain("Owning spec section from " + context.spec);
    expect(prompt).toContain(specSection.trimEnd());
    expect(prompt).not.toContain("Unrelated preamble.");
    expect(prompt).not.toContain("Unrelated replay section.");
    expect(prompt).toContain("Failing CI revision: " + context.failingRevision);
    expect(prompt).toContain(context.probes[0].command);
    expect(prompt).toContain(context.probes[0].setup);
    expect(prompt).toContain(context.probes[0].artifacts[0]);
    expect(prompt).toContain(guidePath);
    expect(prompt).not.toContain('"oneOf"');
    expect(prompt).toContain("failure witness");
    const guide = yield* readTextFile(guidePath);
    expect(guide).toContain('"oneOf"');
    expect(guide).toContain('"howToObtain"');
    const original = JSON.parse(yield* readTextFile(join(first, "fable/result.json")));
    expect(original).toMatchObject({ model: "fable", assignment: { solver: { model: "fable" } } });
    expect(original.identity.identity).not.toBeNull();
    expect(original.assignment.assignment).toMatchObject(context);
    yield* expectRefusal(
      test.run(join(test.root, "wrong-failure"), join(first, "fable"), [test.evidence], {
        failingRevision: "b".repeat(40),
      }),
      "failing revision differs",
    );
    expect(test.fake.prompts).toHaveLength(1);

    const originalPath = join(first, "fable");
    const legacy = JSON.parse(yield* readTextFile(join(originalPath, "assignment.json")));
    delete legacy.solverKey;
    yield* writeTextFile(join(originalPath, "assignment.json"), JSON.stringify(legacy));
    yield* writeTextFile(
      join(originalPath, "result.json"),
      JSON.stringify({ ...original, assignment: legacy }),
    );

    const second = join(test.root, "second");
    const newEvidence = join(test.root, "later.log");
    yield* writeTextFile(test.evidence, "replacement on disk\n");
    yield* writeTextFile(newEvidence, "fresh witness\n");
    test.fake.script({
      reply: JSON.stringify({
        outcome: "missing_witness",
        revision: test.revision,
        witness: "Worker trace",
        howToObtain: "Capture the active operation.",
      }),
    });
    expect(
      JSON.parse(yield* test.run(second, join(first, "fable"), [test.evidence, newEvidence])),
    ).toMatchObject({
      status: "missing_witness",
    });
    const next = JSON.parse(yield* readTextFile(join(second, "fable/result.json")));
    expect(next.identity.identity).toEqual(original.identity.identity);
    expect(next.assignment.assignment).toMatchObject(context);
    expect(test.fake.prompts[1]).toContain("Failing CI revision: " + context.failingRevision);
    expect(test.fake.prompts[1]).toContain("failure witness");
    expect(test.fake.prompts[1]).toContain("fresh witness");
    expect(test.fake.prompts[1]).not.toContain("replacement on disk");

    test.fake.identity("different");
    const calls = test.fake.prompts.length;
    expect(
      JSON.parse(yield* test.run(join(test.root, "third"), join(second, "fable"))),
    ).toMatchObject({
      status: "hold",
      reason: expect.stringContaining("reopened a different native conversation"),
    });
    expect(test.fake.prompts).toHaveLength(calls);
  });

  it("retains an interrupted continuation without prompting it twice", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const first = join(test.root, "first");
    test.fake.script({
      reply: JSON.stringify({
        outcome: "missing_witness",
        revision: test.revision,
        witness: "Worker trace",
        howToObtain: "Capture the active operation.",
      }),
    });
    expect(JSON.parse(yield* test.run(first))).toMatchObject({ status: "missing_witness" });
    const previous = join(first, "fable");
    const result = yield* readTextFile(join(previous, "result.json"));
    const relocated = join(test.repository, "prior-receipt");
    yield* ensureDir(relocated);
    for (const name of ["assignment.json", "inputs.json", "result.json"]) {
      yield* writeTextFile(join(relocated, name), yield* readTextFile(join(previous, name)));
    }
    yield* expectRefusal(test.run(join(test.root, "relocated"), relocated), "outside the checkout");
    expect(yield* API.Fs.operations.stat(join(relocated, "continuation"))).toMatchObject({
      exists: false,
    });
    const next = join(test.root, "interrupted");
    test.fake.script({ manual: true });
    const running = yield* spawn(() => test.run(next, previous));
    yield* test.fake.startedTurns(2);
    yield* running.halt();
    expect(test.fake.cancels).toBe(1);
    expect(yield* readTextFile(join(previous, "result.json"))).toBe(result);
    expect(JSON.parse(yield* readTextFile(join(next, "fable", "assignment.json")))).toMatchObject({
      previous,
    });
    yield* expectRefusal(test.run(next, previous), "already reserved");
    yield* expectRefusal(
      test.run(join(test.root, "duplicate"), previous),
      "already has a reserved continuation",
    );
    expect(JSON.parse(yield* readTextFile(join(previous, "continuation", "next.json")))).toEqual({
      attempt: next,
    });
    yield* expectRefusal(
      test.run(join(test.root, "new"), join(next, "fable")),
      "Reconcile the original diagnostic turn",
    );
    expect(test.fake.prompts).toHaveLength(2);
  });

  it("preserves a reply when the provider fails to close", function* () {
    const test = yield* fixture();
    offer(test.fake, ["fable", "gpt-6-astra"]);
    const reply = JSON.stringify({
      outcome: "missing_witness",
      revision: test.revision,
      witness: "Worker trace",
      howToObtain: "Capture it.",
    });
    test.fake.script({ reply });
    test.fake.closeFailure = new Error("the diagnostic provider would not close");
    const attempt = join(test.root, "failed-close");
    yield* expectRefusal(test.run(attempt), "agent provider teardown failed");
    expect(test.fake.prompts).toHaveLength(1);
    const raw = yield* readTextFile(join(attempt, "fable", "raw.txt"));
    expect(raw.trim()).toBe(reply);
    expect(JSON.parse(yield* readTextFile(join(attempt, "fable", "outcome.json"))).turn).toEqual({
      state: "reply",
      reply: raw,
    });
    expect(yield* API.Fs.operations.stat(join(attempt, "fable", "result.json"))).toMatchObject({
      exists: false,
    });
  });

  it("uses Astra once when Fable is absent and records its own identity", function* () {
    const test = yield* fixture();
    const attempt = join(test.root, "fallback");
    offer(test.fake, ["gpt-6-astra"]);
    test.fake.script({
      reply: JSON.stringify({
        outcome: "missing_witness",
        revision: test.revision,
        witness: "Worker trace",
        howToObtain: "Capture it.",
      }),
    });
    expect(JSON.parse(yield* test.run(attempt))).toMatchObject({ status: "missing_witness" });
    expect(JSON.parse(yield* readTextFile(join(attempt, "fable/outcome.json")))).toMatchObject({
      catalog: { state: "unavailable" },
    });
    expect(JSON.parse(yield* readTextFile(join(attempt, "astra/result.json")))).toMatchObject({
      model: "gpt-6-astra",
      assignment: {
        solver: { provider: "codex", session: expect.stringMatching(/^diagnosis-.+-astra$/) },
      },
    });
    expect(test.fake.prompts).toHaveLength(1);
    expect(test.fake.prompts[0]).toContain(join(attempt, "astra/submission-guide.md"));
    expect(
      test.fake.created.some(
        ({ agentProcessEnv }) => agentProcessEnv?.INITIAL_AGENT_MODE === "agent-full-access",
      ),
    ).toBe(true);
    expect(
      test.fake.ensured
        .map(({ agent }) => agent)
        .filter((agent) => agent !== "claude" && agent !== "codex"),
    ).toEqual([]);
    yield* expectRefusal(test.run(join(test.repository, "inside")), "outside the checkout");
    test.changeRevision();
    yield* expectRefusal(test.run(join(test.root, "stale")), "exact assigned revision");
    expect(test.fake.prompts).toHaveLength(1);
  });
});

/**
 * The launch a diagnosis makes on a host that carries its own workers.
 *
 * The sandbox the provider proved is the program, and this build's worker runs
 * inside it: nothing reaches the disk for it, and the record still names the
 * sandboxed archive a Node-carrying host would have run, so the same diagnostic
 * conversation reopens on either. Codex is additionally asked for the preset
 * that puts no second sandbox under the outer one.
 */
describe("a diagnosis on a host that answers for its providers itself", () => {
  it("runs the carried worker inside the sandbox and records the sandboxed archive", function* () {
    const build = `0.0.0-test+${"c".repeat(64)}`;
    const test = yield* bridgedDiagnosis(build);
    const created = test.fake.created.at(-1)!;
    const registry = created.agentRegistry;
    const snapshot = embeddedAdapterIdentities().find(({ provider }) => provider === "codex")!;
    // The wrapper, then the five members this build's own launch is: the
    // executable, the internal mode, the provider, the program, and the preset
    // only a diagnosis's factory names.
    const sandbox = [...registry.resolve("codex")].slice(0, -5);

    // The wrapper comes first, and it is the one the provider proved: the
    // resolved checkout, Git directory and common Git directory, deduplicated.
    expect(sandbox[0]).toBe(process.platform === "darwin" ? "/usr/bin/sandbox-exec" : "bwrap");
    expect(sandbox.join(" ")).toContain(test.repository);
    // Inside it, this build's own worker rather than the archive.
    expect([...registry.resolve("codex")].slice(sandbox.length)).toEqual([
      join(test.root, "xmd"),
      "__xmd-acp-bridge",
      "codex",
      `xmd-bridge@${build}+${snapshot.sha256}`,
      "diagnostic",
    ]);
    // The record names the sandboxed archive, which is what makes it the same
    // record a host with Node writes — and not the ordinary coordinate.
    expect(resolveAgentCommand(registry, "codex")).toBe(
      [...sandbox, "node", test.adapters.executablePath("codex")]
        .map((member) =>
          /^[A-Za-z0-9_@%+=:,./^~-]+$/u.test(member) ? member : JSON.stringify(member),
        )
        .join(" "),
    );
    expect(resolveAgentCommand(registry, "codex")).not.toBe(test.adapters.command("codex"));

    // Nothing reached the disk for it: the worker is what runs, so the archive
    // the record names was never written.
    expect(test.prepared).toEqual([]);
    expect(yield* exists(join(test.root, "adapters", snapshot.sha256))).toBe(false);

    // The strict profile the diagnosis keeps. The worker above takes its preset
    // from the launch, and this is the same request made of the archive a host
    // without a worker would run in its place.
    expect(created.mcpServers).toEqual([]);
    expect(created.agentProcessEnv?.[CODEX_AGENT_MODE.variable]).toBe(CODEX_AGENT_MODE.diagnostic);
  });

  /**
   * The two refusals that have to happen before anything starts.
   *
   * A host with no process sandbox is one a diagnosis cannot be run on at all,
   * and a sandbox that will not start is the same situation discovered a moment
   * later. Neither may fall back to an unwrapped worker, so the statement each
   * row makes is that no runtime was created and no session was asked for —
   * which is also what a Windows host reaches, whatever it carries.
   */
  for (const [name, host, message] of [
    ["an unsupported host", { os: "win32" }, "macOS sandbox-exec or Linux bubblewrap"],
    [
      "a sandbox that will not start",
      { preflight: 1 },
      "could not start the read-only checkout sandbox",
    ],
  ] as const) {
    it(`starts no worker on ${name}`, function* () {
      const test = yield* bridgedDiagnosis(`0.0.0-test+${"d".repeat(64)}`, host);
      expect(test.refusal).toContain(message);
      expect([test.fake.created, test.fake.ensured, test.prepared]).toEqual([[], [], []]);
    });
  }
});

function* expectRefusal(operation: Operation<string>, message: string) {
  try {
    yield* operation;
  } catch (error) {
    expect(String(error)).toContain(message);
    return;
  }
  throw new Error("Expected diagnosis to refuse.");
}
