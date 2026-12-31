import { expect } from "@executablemd/test-support/expect";
import { readTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

interface CatalogEntry {
  name?: string;
  origin?: unknown;
  sourceKind?: string;
  forms?: unknown;
  returnMode?: string;
}

const PLAN = fileURLToPath(new URL("../../packages/cli/src/documents/Plan.md", import.meta.url));

/** The public catalog reports precisely the packaged Plan and hides its private components. */
export function* expectPackagedPlan(entries: readonly CatalogEntry[]): Operation<void> {
  const source = yield* readTextFile(PLAN);
  const digest = createHash("sha256").update(source, "utf8").digest("hex");
  const plan = entries.find((entry: { name?: string }) => entry?.name === "Plan");

  if (plan === undefined) {
    throw new Error("the executable did not describe its packaged Plan");
  }
  expect(plan.sourceKind).toBe("declared-markdown");
  // The identity, whole: a build that embedded different bytes under this
  // name reports a different digest, and one that embedded none reports no
  // entry at all.
  expect(plan.origin).toEqual({
    kind: "declared-markdown",
    origin: "@executablemd/cli/Plan.md",
    digest,
  });
  expect(plan.forms).toEqual(["paired"]);
  // A text component: what it renders is the approved program source, so a
  // build still reporting a declared return is one that embedded the bytes
  // from before this stack.
  expect(plan.returnMode).toBe("text");

  // And the private capabilities are not syntax any build lets a document
  // write.
  const names = entries.map((entry: { name?: string }) => entry?.name);
  for (const name of [
    "PlanInputs",
    "PlanWriter",
    "PlanProgress",
    "CheckDraft",
    "AdmitPlan",
    "ClassifyPlanResponse",
    "PlanInformation",
  ]) {
    expect(names).not.toContain(name);
  }
}
