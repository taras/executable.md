/**
 * Tier CT — CLI document targets (spec §5.4, §9.6).
 *
 * `xmd run <document> --help` describes what a document addresses, and both
 * `xmd run` forms select one section of it. Discovery is part of help, so the
 * catalog is read out of the same response that describes the command and the
 * document's properties. Suites shell out with captured stdio so exit status,
 * stdout bytes, and diagnostics are asserted the way a caller observes them;
 * the exceptions are the inspection/execution replacement seam and the
 * installer, which need state the command line cannot express.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { createContext, ensure, scoped } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, rm, writeTextFile } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { API, Service, useHostFiles } from "@executablemd/runtime";
import { runCli } from "@executablemd/test-support/launch";
import { runXmd } from "../src/cli.ts";
import { SOURCE_UPGRADE } from "./support/upgrade-assembly.ts";
import { refusedStandardInput } from "./support/standard-input.ts";
import { refusedPluginModules } from "./support/plugin-modules.ts";

function* useFixture<T>(
  files: Record<string, string>,
  body: (dir: string) => Operation<T>,
): Operation<T> {
  const dir = path.join(os.tmpdir(), `xmd-ct-${randomUUID()}`);
  yield* ensureDir(dir);
  return yield* scoped(function* () {
    yield* ensure(() => rm(dir, { recursive: true, force: true }));
    for (const [name, content] of Object.entries(files)) {
      yield* writeTextFile(path.join(dir, name), content);
    }
    return yield* body(dir);
  });
}

/**
 * The catalog every run-selection test addresses.
 *
 * The sole outermost heading is the document title, so it takes no level in a
 * path: `Beta/Nested` is addressed by its own two labels. Alpha precedes Beta
 * and Gamma follows it, which is what makes "excludes its siblings" mean both
 * directions.
 */
const REPORT = [
  "# Report",
  "",
  "PREAMBLE_MARKER",
  "",
  "## Alpha",
  "",
  "ALPHA_MARKER",
  "",
  "## Beta",
  "",
  "BETA_MARKER",
  "",
  "### Nested",
  "",
  "NESTED_MARKER",
  "",
  "## Gamma",
  "",
  "GAMMA_MARKER",
  "",
].join("\n");

/**
 * Everything discovery must not do: an unresolvable component, an executable
 * block, and an authored write. Expanding any one of them is observable — the
 * first fails the run, and the other two leave a file behind. Its one section
 * opens with prose, so the catalog it describes is not empty either.
 */
const EFFECTFUL = [
  "# Effects",
  "",
  "## Work",
  "",
  "Describes the work without performing any of it.",
  "",
  "<NoSuchComponentAtAll />",
  "",
  '<File path="written.txt">side effect</File>',
  "",
  "```ts eval",
  'output("EVAL_RAN");',
  "```",
  "",
].join("\n");

/** The target section of one help response, or "" when it has none. */
function targetSection(stdout: string): string {
  const at = stdout.indexOf("Targets in ");
  return at === -1 ? "" : stdout.slice(at).trimEnd();
}

describe("Tier CT — CLI document targets", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("CT4: help runs no component, block, authored write, or service", function* () {
    yield* useFixture({ "doc.md": EFFECTFUL }, function* (dir) {
      const { code, stdout, stderr } = yield* runCli(["run", "doc.md", "--help"], {
        cwd: dir,
      }).join();
      expect(code).toBe(0);
      expect(targetSection(stdout)).toBe(
        [
          "Targets in doc.md",
          "",
          "  doc.md#Work",
          "      Describes the work without performing any of it.",
        ].join("\n"),
      );
      // An expanded `<NoSuchComponentAtAll />` renders a positioned diagnostic,
      // and the eval block would compile into a file of its own.
      expect(stdout).not.toContain("NoSuchComponentAtAll");
      expect(stdout).not.toContain("EVAL_RAN");
      expect(stderr).toBe("");
      expect(yield* exists(path.join(dir, "written.txt"))).toBe(false);
      expect(yield* exists(path.join(dir, ".xmd-eval"))).toBe(false);
    });
  });

  it("CT8: the default command selects the same target as the explicit one", function* () {
    yield* useFixture({ "doc.md": REPORT }, function* (dir) {
      const explicit = yield* runCli(["run", "doc.md#Beta/Nested", "--raw"], { cwd: dir }).join();
      const implicit = yield* runCli(["doc.md#Beta/Nested", "--raw"], { cwd: dir }).join();
      expect(implicit.code).toBe(explicit.code);
      expect(implicit.stdout).toBe(explicit.stdout);
      expect(implicit.stdout).toContain("NESTED_MARKER");
      expect(implicit.stdout).not.toContain("ALPHA_MARKER");
    });
  });
});

/**
 * The exit continuation `exit()` reaches for. `main()` installs one under this
 * name; a suite that drives `runXmd` directly installs its own so a command's
 * status is a value rather than a process exit.
 */
const ExitContext = createContext<(result: { status: number }) => Operation<void>>("exit");

interface InProcessRun {
  status: number;
  stderr: string;
  /** Whether the host's provider installer ran. */
  serviceInstalled: boolean;
  /** Whether anything asked that installed provider to start a service. */
  serviceStarted: boolean;
  /** How many times the run read the document itself. */
  documentReads: number;
  reads: string[];
}

/**
 * Drive `runXmd` in this process, with one filesystem that answers differently
 * from a chosen read of the document onward.
 *
 * The command line cannot express a document that changes between the run's own
 * reads, and reproducing it with a real file would be a race. The seam is
 * therefore installed around the operation: reads before `replaceFrom` return
 * whatever is on disk, that read and every later one return the replacement,
 * and every path the run touches is recorded.
 *
 * `replaceFrom` picks which of the run's three reads first sees the
 * replacement, which is what separates a refusal before provider installation
 * from one after it. The host installer is recorded separately from the
 * provider it installs: installing a provider is not starting a service, and
 * this suite must be able to tell the two apart.
 */
function* replacingRun(
  args: string[],
  documentPath: string,
  replacement: string,
  replaceFrom: number,
  cwd: string,
): Operation<InProcessRun> {
  const reads: string[] = [];
  let status = 0;
  let stderr = "";
  let serviceInstalled = false;
  let serviceStarted = false;
  let documentReads = 0;

  const written = console.error;
  return yield* scoped(function* () {
    yield* ensure(() => {
      console.error = written;
    });
    console.error = (...parts: unknown[]) => {
      stderr += `${parts.map((part) => String(part)).join(" ")}\n`;
    };

    yield* ExitContext.set(function* (result) {
      status = result.status;
    });

    yield* API.Fs.around({
      *readTextFile([target], next) {
        reads.push(target);
        if (target === documentPath) {
          documentReads += 1;
          if (documentReads >= replaceFrom) {
            return replacement;
          }
        }
        return yield* next(target);
      },
    });

    // The fixture is the working directory, so an authored relative path in
    // the replacement resolves to a file that really exists — which is what
    // makes "the replacement performed no authored read" a live assertion
    // rather than one a missing file would satisfy anyway.
    yield* API.Env.around({
      *cwd() {
        return cwd;
      },
    });

    // What a runtime entrypoint installs beside `runXmd`, so an authored
    // `<File>` read in the replacement really does reach the recorder above.
    yield* useHostFiles();

    yield* runXmd(
      args,
      function* () {
        serviceInstalled = true;
        yield* Service.around({
          *start() {
            serviceStarted = true;
            throw new Error("the run started a service");
          },
        });
      },
      SOURCE_UPGRADE,
      refusedStandardInput,
      refusedPluginModules,
    );

    return { status, stderr, serviceInstalled, serviceStarted, documentReads, reads };
  });
}

const FIRST_BODY = ["# Doc", "", "## Alpha", "", "ALPHA_MARKER", ""].join("\n");

/**
 * The same `A*` selector, a different single answer: `Alpha` is gone and `Aeta`
 * is what the wildcard would now name. Its body reads a file, so executing it
 * would be visible even though nothing it renders is.
 */
const REPLACEMENT_BODY = [
  "# Doc",
  "",
  "## Aeta",
  "",
  '<File path="beta-input.txt" as="beta" />',
  "",
].join("\n");

describe(
  "Tier CT — exact target before execution",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CT12: a replacement seen by preparation is refused before the installer", function* () {
      yield* useFixture({ "doc.md": FIRST_BODY, "beta-input.txt": "BETA_INPUT" }, function* (dir) {
        const documentPath = path.join(dir, "doc.md");
        // The value-mode inspection already sees the replacement, so the run
        // never reaches the point where a provider would be installed.
        const run = yield* replacingRun(
          ["run", `${documentPath}#A*`, "--raw"],
          documentPath,
          REPLACEMENT_BODY,
          2,
          dir,
        );

        // The wildcard resolved to Alpha, so execution asked for exactly
        // Alpha — which the replaced document does not offer.
        expect(run.status).toBe(1);
        expect(run.stderr).toContain('"Alpha" matches no document target.');
        expect(run.stderr).toContain("Available targets:");
        expect(run.stderr).toContain(`  ${documentPath}#Aeta`);
        // Never the caller's own glob: the run stopped on the target it chose.
        expect(run.stderr).not.toContain('"A*"');

        expect(run.serviceInstalled).toBe(false);
        expect(run.serviceStarted).toBe(false);
        expect(run.reads.some((read) => read.includes("beta-input.txt"))).toBe(false);
        expect(yield* exists(path.join(dir, "beta-input.txt"))).toBe(true);
      });
    });

    it("CT12a: a replacement seen only by execution is refused without starting a service", function* () {
      yield* useFixture({ "doc.md": FIRST_BODY, "beta-input.txt": "BETA_INPUT" }, function* (dir) {
        const documentPath = path.join(dir, "doc.md");
        // Preparation and the value-mode inspection both see the original, so
        // the replacement first appears on the read execution performs — after
        // the host provider is installed. This is the interval the contract
        // permits, and the case exists to hold what it still guarantees.
        const run = yield* replacingRun(
          ["run", `${documentPath}#A*`, "--raw"],
          documentPath,
          REPLACEMENT_BODY,
          3,
          dir,
        );

        expect(run.documentReads).toBe(3);
        expect(run.status).toBe(1);
        // Execution asked for the exact target preparation chose, not the glob.
        expect(run.stderr).toContain('"Alpha" matches no document target.');
        expect(run.stderr).toContain(`  ${documentPath}#Aeta`);
        expect(run.stderr).not.toContain('"A*"');

        // Provider installation happened; using it did not. `Aeta` never
        // expanded, so nothing its body would have read was read.
        expect(run.serviceInstalled).toBe(true);
        expect(run.serviceStarted).toBe(false);
        expect(run.reads.some((read) => read.includes("beta-input.txt"))).toBe(false);
      });
    });
  },
);

/**
 * Help is inspection, and inspection installs nothing.
 *
 * A subprocess can show that no artifact was left behind; it cannot show that
 * the host's provider installer was never invoked, because that is a call
 * inside the process. This drives `runXmd` directly for exactly that, with a
 * document whose every block is observable if it runs.
 */
describe(
  "Tier CT — contextual help installs nothing",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CT19: file help exits zero, describes the catalog, and never installs", function* () {
      yield* useFixture({ "doc.md": EFFECTFUL }, function* (dir) {
        // The journal is *requested*, so its absence is evidence. Asking for
        // one and getting none is what separates "help created no journal"
        // from "nothing asked for a journal", which any run would satisfy.
        // IE19 is the positive control: an ordinary run with this option
        // writes the trace.
        const trace = path.join(dir, "trace.jsonl");
        const run = yield* helpRun(
          ["run", path.join(dir, "doc.md"), "--help", "--journal", trace],
          dir,
        );

        expect(run.status).toBe(0);
        expect(run.stdout).toContain("Targets in ");
        expect(run.stdout).toContain("Describes the work without performing any of it.");
        expect(run.stderr).toBe("");

        // The whole point: a provider was never wired in, so nothing could
        // have asked it for a service.
        expect(run.serviceInstalled).toBe(false);
        expect(yield* exists(path.join(dir, "written.txt"))).toBe(false);
        expect(yield* exists(path.join(dir, ".xmd-eval"))).toBe(false);
        expect(yield* exists(trace)).toBe(false);
      });
    });
  },
);

interface HelpRun {
  status: number;
  stdout: string;
  stderr: string;
  /** Whether the host's provider installer ran. */
  serviceInstalled: boolean;
}

/** Drive `runXmd` in this process, capturing what it wrote and what it wired. */
function* helpRun(args: string[], cwd: string): Operation<HelpRun> {
  let status = 0;
  let stdout = "";
  let stderr = "";
  let serviceInstalled = false;

  const logged = console.log;
  const written = console.error;
  return yield* scoped(function* () {
    yield* ensure(() => {
      console.log = logged;
      console.error = written;
    });
    console.log = (...parts: unknown[]) => {
      stdout += `${parts.map((part) => String(part)).join(" ")}\n`;
    };
    console.error = (...parts: unknown[]) => {
      stderr += `${parts.map((part) => String(part)).join(" ")}\n`;
    };

    yield* ExitContext.set(function* (result) {
      status = result.status;
    });

    yield* API.Env.around({
      *cwd() {
        return cwd;
      },
    });
    yield* useHostFiles();

    yield* runXmd(
      args,
      function* () {
        serviceInstalled = true;
      },
      SOURCE_UPGRADE,
      refusedStandardInput,
      refusedPluginModules,
    );

    return { status, stdout, stderr, serviceInstalled };
  });
}
