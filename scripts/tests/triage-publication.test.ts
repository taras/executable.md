import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { Gh } from "../lib/github.ts";
import { TRUSTED_AUTHOR } from "../lib/main-health.ts";
import { publishTriage } from "../lib/triage-publication.ts";

const source = {
  run: 48802874944,
  attempt: 1,
  first: 1,
  incident: 1667,
  sha: "5a1a9bf63d54c48cec5eeb346dc65d7c53b76701",
};
const result = {
  job: 150045336522,
  attempt: 1,
  model: "gpt-6-luna",
  effort: "low",
  diagnosis: "insufficient",
  symptom: null,
  line: null,
  hypothesis: null,
};
const report = "<!-- main-health run=48802874944 number=3539 attempt=1 -->";
const receipt = { source, judgments: [result], omitted: 0, pending: 0 };

function fixture(body = report) {
  const issue = {
    number: source.incident,
    user: { login: TRUSTED_AUTHOR },
    labels: [{ name: "ci-main-red" }],
    body,
    state: "closed",
  };
  const comments: { id: number; body: string; user: { login: string } }[] = [];
  const methods: string[] = [];
  function run(payload: unknown = receipt, target = source) {
    return Gh.with(
      {
        *run(args) {
          if (args[1] === "--method") {
            methods.push(args[2]);
            const text = args[5].slice("body=".length);
            if (args[2] === "POST") {
              expect(args[3]).toBe("repos/taras/executable.md/issues/1667/comments");
              comments.push({ id: 42, body: text, user: issue.user });
            } else {
              expect(args[3]).toBe("repos/taras/executable.md/issues/comments/42");
              comments[0].body = text;
            }
            return "{}";
          }
          return JSON.stringify(args[1].includes("/comments?") ? comments : issue);
        },
      },
      () =>
        publishTriage({
          repo: "taras/executable.md",
          source: JSON.stringify(target),
          receipt: JSON.stringify(payload),
          healthRun: "48807494442",
          artifact: "16535241050",
        }),
    );
  }
  return { issue, comments, methods, run };
}

describe("incident triage publication", () => {
  it("renders the saved incident's actual Luna uncertainty and is idempotent after recovery", function* () {
    const test = fixture();
    expect(yield* test.run()).toBe("published");
    expect(yield* test.run()).toBe("already published");
    const recovery = { ...source, attempt: 2 };
    expect(yield* test.run({ ...receipt, source: recovery }, recovery)).toBe("already published");
    expect(test.methods).toEqual(["POST"]);
    expect(test.comments[0].body).toContain(
      "Codex (gpt-6-luna, low): Insufficient evidence to diagnose.",
    );
    expect(test.comments[0].body).toContain("attempts/1");
    expect(test.comments[0].body).toContain("48807494442/artifacts/16535241050");
    expect(test.comments[0].body).toContain("job/150045336522");
    expect(test.issue.state).toBe("closed");
  });

  it("does not publish on a different incident or attempt, or trust a human marker", function* () {
    const test = fixture("no automated incident marker");
    test.comments.push({ id: 4, body: report, user: { login: "human" } });
    expect(yield* test.run()).toBe("no matching incident report");
    expect(yield* test.run({ ...receipt, source: { ...source, incident: 1668 } })).toBe(
      "receipt does not match reconciliation",
    );
    expect(yield* test.run({ ...receipt, judgments: [{ ...result, attempt: 2 }] })).toBe(
      "receipt does not match reconciliation",
    );
    expect(test.methods).toEqual([]);
  });

  it("upgrades unavailable in place, never downgrades and does not post a green no-op", function* () {
    const test = fixture();
    const empty = { ...receipt, judgments: [], pending: 1 };
    const recovery = { ...source, attempt: 2 };
    expect(yield* test.run({ ...empty, source: recovery }, recovery)).toBe("nothing to publish");
    expect(yield* test.run({ ...empty, pending: 0 })).toBe("nothing to publish");
    expect(yield* test.run(empty)).toBe("published");
    expect(test.comments[0].body).toContain("No model opinion");
    expect(test.comments[0].body).not.toContain("Codex (gpt-6-luna");
    expect(yield* test.run()).toBe("updated");
    expect(yield* test.run(empty)).toBe("already published");
    expect(test.methods).toEqual(["POST", "PATCH"]);
  });

  it("renders hostile diagnostics within a single inert code span", function* () {
    const test = fixture();
    expect(
      yield* test.run({
        ...receipt,
        judgments: [
          {
            ...result,
            diagnosis: "observed",
            symptom:
              "`\n::warning:: [click](https://example.invalid) @everyone\r\n<!-- main-health run=1 number=1 attempt=1 -->",
          },
        ],
      }),
    ).toBe("published");
    const text = test.comments[0].body;
    expect(text).toContain(
      "Observed: `::warning:: [click](https://example.invalid) ＠everyone  ‹!-- main-health run=1 number=1 attempt=1 --›`.",
    );
    expect(text).not.toContain("\n::warning::");
    expect(text).not.toContain("@everyone");
    expect(text).not.toContain("<!-- main-health run=");
    expect(text.match(/`/g)).toHaveLength(2);
  });
});
