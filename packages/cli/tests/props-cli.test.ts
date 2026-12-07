/**
 * Tier PC — `xmd run` document properties end to end
 * (specs/root-document-props-spec.md).
 *
 * Shells out with captured stdio so exit status and diagnostics are
 * asserted TTY-independently, and so environment sources are exercised
 * the way a user supplies them.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli } from "@executablemd/test-support/launch";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { ensure, scoped } from "effection";
import type { Operation } from "effection";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";

const HELLO = [
  "---",
  "props:",
  "  type: object",
  "  properties:",
  "    name:",
  "      type: string",
  "      description: Person to greet",
  "    loud:",
  "      type: boolean",
  "      default: false",
  "    count: { type: number }",
  "    tags:",
  "      type: array",
  "      items: { type: string }",
  "  required: [name]",
  "  additionalProperties: false",
  "---",
  "",
  "Hello, {props.name}! loud={props.loud} count={props.count} tags={props.tags}",
  "",
].join("\n");

/** A required property and two sections, one of which states what it does. */
const DESCRIBED = [
  "---",
  "props:",
  "  type: object",
  "  properties:",
  "    name: { type: string, description: Person to greet }",
  "  required: [name]",
  "  additionalProperties: false",
  "---",
  "",
  "# Greeter",
  "",
  "## Greeting",
  "",
  "Greet the person this run names, once.",
  "",
  "## Farewell",
  "",
  "```bash",
  "echo bye",
  "```",
  "",
].join("\n");

const MARKER = [
  "---",
  "props:",
  "  type: object",
  "  properties:",
  "    name: { type: string }",
  "  required: [name]",
  "  additionalProperties: false",
  "---",
  "",
  "SIDE_EFFECT_MARKER",
  "",
].join("\n");

interface Fixture {
  dir: string;
}

function* useFixture<T>(
  files: Record<string, string>,
  body: (fixture: Fixture) => Operation<T>,
): Operation<T> {
  const dir = path.join(os.tmpdir(), `xmd-pc-${randomUUID()}`);
  yield* ensureDir(dir);
  return yield* scoped(function* () {
    yield* ensure(() => rm(dir, { recursive: true, force: true }));

    for (const [name, content] of Object.entries(files)) {
      yield* writeTextFile(path.join(dir, name), content);
    }
    return yield* body({ dir });
  });
}

describe(
  "Tier PC — xmd run document properties",
  {
    sanitizeOps: false,
    sanitizeResources: false,
  },
  () => {
    it("PC2: individual environment variables supply properties", function* () {
      const { stdout } = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["run", "hello.md", "--raw"], {
          cwd: fixture.dir,
          env: {
            XMD_PROPS_NAME: "Ada",
          },
        }).expect();
      });
      expect(stdout).toContain("Hello, Ada!");
    });

    it("PC3: aggregate JSON supplies properties from the environment", function* () {
      const fromEnv = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["run", "hello.md", "--raw"], {
          cwd: fixture.dir,
          env: {
            XMD_PROPS: '{"name":"Env","count":9}',
          },
        }).expect();
      });
      expect(fromEnv.stdout).toContain("Hello, Env!");
      expect(fromEnv.stdout).toContain("count=9");
    });

    it("PC4: the documented precedence resolves per property", function* () {
      const { stdout } = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(
          [
            "run",
            "hello.md",
            "--raw",
            "--props",
            '{"name":"agg-cli","count":2}',
            "--props-name",
            "ind-cli",
          ],
          {
            cwd: fixture.dir,
            env: { XMD_PROPS_NAME: "ind-env", XMD_PROPS: '{"name":"agg-env","tags":["t"]}' },
          },
        ).expect();
      });
      expect(stdout).toContain("Hello, ind-cli!");
      // Every other property still comes from the highest source that set it.
      expect(stdout).toContain("count=2");
      expect(stdout).toContain("tags=t");
    });

    it("PC5: an invalid higher-priority source fails instead of falling through", function* () {
      const { code, stderr, stdout } = yield* useFixture(
        { "hello.md": HELLO },
        function* (fixture) {
          return yield* runCli(
            ["run", "hello.md", "--raw", "--props-name", "x", "--props-count", "nope"],
            { cwd: fixture.dir, env: { XMD_PROPS_COUNT: "5" } },
          ).join();
        },
      );
      expect(code).toBe(1);
      expect(stderr).toContain("--props-count");
      expect(stdout).not.toContain("Hello");
    });

    it("PC7: environment arrays are JSON", function* () {
      const fromEnv = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["run", "hello.md", "--raw", "--props-name", "x"], {
          cwd: fixture.dir,
          env: {
            XMD_PROPS_TAGS: '["alpha","beta"]',
          },
        }).expect();
      });
      expect(fromEnv.stdout).toContain("tags=alpha, beta");
    });

    it("PC12: document help describes the declared properties through the default command", function* () {
      const { stdout } = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["hello.md", "--help"], { cwd: fixture.dir }).expect();
      });
      expect(stdout).toContain("Properties declared by hello.md");
      expect(stdout).toContain("--props-name <string>");
      expect(stdout).toContain("Person to greet");
      expect(stdout).toContain("Environment: XMD_PROPS_NAME");
      expect(stdout).toContain("Required");
      expect(stdout).toContain("--props-loud[=<boolean>]");
      expect(stdout).toContain("Default: false");
      expect(stdout).toContain("--props <json>");
    });

    /**
     * Properties and targets are one response, in every position that supplies
     * a document — and neither section asks the run for anything. The required
     * property is never supplied, and an environment value for it is set so a
     * help that resolved current values would print it.
     */
    it("PC12a: help describes properties and targets together in every position", function* () {
      for (const args of [
        ["run", "described.md", "--help"],
        ["run", "--help", "described.md"],
        ["described.md", "--help"],
      ]) {
        const { code, stdout } = yield* useFixture(
          { "described.md": DESCRIBED },
          function* (fixture) {
            return yield* runCli(args, {
              cwd: fixture.dir,
              env: { XMD_PROPS_NAME: "SHOULD_NOT_APPEAR" },
            }).expect();
          },
        );
        expect(code).toBe(0);
        expect(stdout).toContain("Properties declared by described.md");
        expect(stdout).toContain("--props-name <string>");
        expect(stdout).toContain("Required");
        expect(stdout).toContain(
          [
            "Targets in described.md",
            "",
            "  described.md#Greeting",
            "      Greet the person this run names, once.",
            "",
            "  described.md#Farewell",
          ].join("\n"),
        );
        expect(stdout).not.toContain("SHOULD_NOT_APPEAR");
      }
    });

    it("PC13: help reports no current values and runs no document", function* () {
      const { stdout } = yield* useFixture({ "doc.md": MARKER }, function* (fixture) {
        return yield* runCli(["run", "doc.md", "--help"], {
          cwd: fixture.dir,
          env: {
            XMD_PROPS_NAME: "SHOULD_NOT_APPEAR",
          },
        }).expect();
      });
      expect(stdout).not.toContain("SIDE_EFFECT_MARKER");
      expect(stdout).not.toContain("SHOULD_NOT_APPEAR");
    });

    it("PC16: xmd test does not accept document properties", function* () {
      const { code, stderr } = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["test", "hello.md", "--props-name", "Ada"], {
          cwd: fixture.dir,
        }).join();
      });
      expect(code).toBe(1);
      expect(stderr).toContain("exclusive to xmd run");
    });

    it("PC18: the default command form accepts properties", function* () {
      const { stdout } = yield* useFixture({ "hello.md": HELLO }, function* (fixture) {
        return yield* runCli(["hello.md", "--raw", "--props-name", "Ada"], {
          cwd: fixture.dir,
        }).expect();
      });
      expect(stdout).toContain("Hello, Ada!");
    });

    // PC23 lives in packages/cli/tests/document-suites/props/Props.test.md:
    // the claim is document behavior, so its evidence is the checked-in
    // Markdown suite the tier launcher runs.
  },
);
