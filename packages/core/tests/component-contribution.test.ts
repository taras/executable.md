/**
 * The private reading a host is given of what each occurrence rendered.
 *
 * `Component.expand` keeps its `Result<void>` terminal; a trusted host that wants
 * a returned child's result at its call site asks for it per issued request,
 * through the host-only seam in `component-expansion.ts`. These drive the
 * real engine, registering interest the way the REPL lifecycle does, so what is
 * asserted is what an execution actually recorded against a request and cleared
 * for disclosure — not a report of it.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation } from "effection";
import { InMemoryStream } from "@executablemd/durable-streams";
import { Component } from "../src/component-api.ts";
import type { ComponentExpansionRequest } from "../src/component-api.ts";
import { expandSegments } from "../src/expand.ts";
import { scanSegments } from "../src/scanner.ts";
import { renderSegments } from "../src/render.ts";
import { useSecretDetection, useSecretScannerFactory } from "../src/secrets/policy.ts";
import type { SecretScanner } from "../src/secrets/scanner.ts";
import type { SecretFinding } from "../src/secrets/findings.ts";
import { attachInputOwner, createInputOwner } from "../src/secrets/inputs.ts";
import { ErrorMode } from "../src/errors.ts";
import { takeComponentContribution, wantComponentContribution } from "../host.ts";
import type {
  ComponentDefinition,
  EvalEnv,
  FunctionComponentDefinition,
  Json,
  Segment,
} from "../src/types.ts";

const FINDING: SecretFinding = {
  ruleId: "test://rule",
  messageId: "TEST_SECRET",
  location: { line: 1, column: 1 },
  fingerprint: "test",
};

const NO_PROPS = { type: "object", properties: {}, additionalProperties: false } as const;

function fn(name: string, body: () => Operation<Json>): FunctionComponentDefinition {
  return { kind: "function", name, props: NO_PROPS, fn: body };
}

function markdown(name: string, source: string): ComponentDefinition {
  return {
    kind: "markdown",
    name,
    path: `${name}.md`,
    meta: {},
    props: NO_PROPS,
    bodySegments: scanSegments(source),
  };
}

/** Every disclosed contribution recorded against a request, by element name. */
interface Followed {
  readonly contributions: Map<string, (string | undefined)[]>;
  readonly rendered: string;
}

/**
 * Expand `source`, observing every element the way the REPL lifecycle does:
 * register interest before delegating, read the recorded contribution after.
 *
 * `want` false registers no interest, which is what a run that does not follow a
 * body into its occurrences does. `protectedInput` installs an execution whose protected
 * inputs the disclosure must honour even with the scanner disabled.
 */
function follow(
  source: string,
  definitions: Record<string, FunctionComponentDefinition | ComponentDefinition>,
  options: { want?: boolean; flag?: string; protectedInput?: string } = {},
): Operation<Followed> {
  return scoped(function* () {
    const want = options.want ?? true;
    const flag = options.flag;
    if (flag !== undefined) {
      const scanner: SecretScanner = {
        // deno-lint-ignore require-yield
        *scan(content: string) {
          return content.includes(flag) ? [FINDING] : [];
        },
      };
      yield* useSecretScannerFactory(() => scanner);
      yield* useSecretDetection(true, new InMemoryStream());
    } else {
      const inputs = yield* attachInputOwner(yield* createInputOwner());
      if (options.protectedInput !== undefined) {
        inputs.protect({ coroutine: "root", index: 0, field: "answer" }, options.protectedInput);
      }
      yield* useSecretDetection(false, new InMemoryStream(), inputs);
    }
    yield* ErrorMode.set("print");
    const contributions = new Map<string, (string | undefined)[]>();
    const env: EvalEnv = { values: {} };
    yield* Component.around({ env: () => env }, { at: "min" });
    yield* Component.around(
      {
        // deno-lint-ignore require-yield
        *importComponent([name]) {
          const definition = definitions[name];
          if (!definition) {
            throw new Error(`no component ${name}`);
          }
          return definition;
        },
      },
      { at: "min" },
    );
    yield* Component.around({
      *expand([request]: [ComponentExpansionRequest], next) {
        if (want) {
          wantComponentContribution(request);
        }
        yield* next(request);
        const taken = takeComponentContribution(request);
        expect(takeComponentContribution(request)).toBe(undefined);
        const name = request.expansion.name;
        contributions.set(name, [...(contributions.get(name) ?? []), taken]);
      },
    });
    const segments: Segment[] = yield* expandSegments(scanSegments(source), {}, {}, new Set());
    return { contributions, rendered: renderSegments(segments) };
  });
}

function only(followed: Followed, name: string): string | undefined {
  const all = followed.contributions.get(name) ?? [];
  expect(all.length).toBe(1);
  return all[0];
}

describe("Occurrence contribution — the private reading of a rendered site", () => {
  it("gives an interested host a function component's rendered text", function* () {
    const followed = yield* follow("<Leaf />", { Leaf: fn("Leaf", () => text("leaf-render")) });
    expect(only(followed, "Leaf")).toBe("leaf-render");
    expect(followed.rendered).toBe("leaf-render");
  });

  it("gives the selected Output of a body, not its whole documentation", function* () {
    const followed = yield* follow("<Sel />", {
      Sel: markdown("Sel", "noise before\n\n<Output>picked</Output>\n\nnoise after"),
    });
    expect(only(followed, "Sel")).toBe("picked");
  });

  it("builds nothing where no host registered interest", function* () {
    const followed = yield* follow(
      "<Leaf />",
      { Leaf: fn("Leaf", () => text("leaf-render")) },
      { want: false },
    );
    expect(only(followed, "Leaf")).toBe(undefined);
    expect(followed.rendered).toBe("leaf-render");
  });

  it("discloses nothing for a captured invocation", function* () {
    const followed = yield* follow('<Leaf as="kept" />', {
      Leaf: fn("Leaf", () => text("leaf-render")),
    });
    expect(only(followed, "Leaf")).toBe(undefined);
  });

  it("discloses nothing for an empty local render", function* () {
    const followed = yield* follow("<Blank />", { Blank: fn("Blank", () => text("")) });
    expect(only(followed, "Blank")).toBe(undefined);
  });

  it("discloses nothing for an occurrence that errored at its site", function* () {
    const followed = yield* follow("<PrintErrors>\n<Boom />\n</PrintErrors>", {
      Boom: fn("Boom", function* (): Operation<Json> {
        throw new Error("boom");
      }),
    });
    expect(only(followed, "Boom")).toBe(undefined);
  });

  it("records each occurrence against its own request, parent and child apart", function* () {
    const followed = yield* follow("<Parent />", {
      Parent: markdown("Parent", "start\n\n<Child />\n\nend"),
      Child: fn("Child", () => text("child-render")),
    });
    expect(only(followed, "Child")).toBe("child-render");
    const parent = only(followed, "Parent");
    expect(parent).toContain("child-render");
    expect(parent).toContain("start");
    expect(parent).toContain("end");
  });

  it("keeps distinct returns for identical invocations in the same caller", function* () {
    let call = 0;
    const followed = yield* follow("<Parent />", {
      Parent: markdown("Parent", "<Leaf /> and <Leaf />"),
      Leaf: fn("Leaf", () => text(String(++call))),
    });
    expect(followed.contributions.get("Leaf")).toEqual(["1", "2"]);
    expect(only(followed, "Parent")).toBe("1 and 2");
  });

  it("withholds protected input with detection disabled", function* () {
    const protectedInput = "synthetic protected answer";
    const followed = yield* follow(
      "<Leaf />",
      { Leaf: fn("Leaf", () => text(protectedInput)) },
      { protectedInput },
    );
    expect(only(followed, "Leaf")).toBe(undefined);
  });

  it("withholds a render the execution's own disclosure refuses", function* () {
    const followed = yield* follow(
      "<Secret />",
      { Secret: fn("Secret", () => text("holds a s3cr3t-value here")) },
      { flag: "s3cr3t-value" },
    );
    expect(only(followed, "Secret")).toBe(undefined);
  });

  it("discloses a render its disclosure clears while detection is on", function* () {
    const followed = yield* follow(
      "<Clean />",
      { Clean: fn("Clean", () => text("nothing sensitive here")) },
      { flag: "s3cr3t-value" },
    );
    expect(only(followed, "Clean")).toBe("nothing sensitive here");
  });
});

function* text(value: string): Operation<Json> {
  return value;
}
