import { readTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { deepStrictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";

interface CatalogEntry {
  name?: string;
  origin?: unknown;
  sourceKind?: string;
  forms?: unknown;
  returnMode?: string;
}

const PLAN = new URL("../../packages/cli/src/documents/Plan.md", import.meta.url);

/** Check the public catalog against the packaged Plan and its private components. */
export function* expectPackagedPlan(entries: readonly CatalogEntry[]): Operation<void> {
  const source = yield* readTextFile(PLAN);
  const digest = createHash("sha256").update(source, "utf8").digest("hex");
  const plans = entries
    .filter(({ name }) => name === "Plan")
    .map(({ sourceKind, origin, forms, returnMode }) => ({
      sourceKind,
      origin,
      forms,
      returnMode,
    }));
  deepStrictEqual(plans, [
    {
      sourceKind: "declared-markdown",
      origin: {
        kind: "declared-markdown",
        origin: "@executablemd/cli/Plan.md",
        digest,
      },
      forms: ["paired"],
      returnMode: "text",
    },
  ]);

  const privateNames = [
    "PlanInputs",
    "PlanWriter",
    "PlanProgress",
    "CheckDraft",
    "AdmitPlan",
    "ClassifyPlanResponse",
    "PlanInformation",
  ];
  deepStrictEqual(
    entries.map(({ name }) => name).filter((name) => privateNames.includes(name ?? "")),
    [],
    "The public catalog must hide private Plan capabilities",
  );
}
