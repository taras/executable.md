import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { hasBinding, type FunctionComponent } from "@executablemd/core";
import { cwd } from "@executablemd/runtime";
import { dirname, resolve } from "node:path";
import process from "node:process";
import type { Operation } from "effection";
import { z } from "zod";
import {
  check,
  layerDisagreement,
  layerValues,
  measures,
  namedLayers,
  paired,
  parseBaseline,
  renderBaseline,
  renderCheck,
  renderPaired,
  type Baseline,
  type LayerValues,
} from "./lib/baseline.ts";
import { CALLS, CallCounts } from "./lib/calls.ts";

const UPDATE = "XMD_PROFILE_UPDATE";
const captures = z
  .array(z.object({ calls: z.string().min(1), units: z.number().positive().optional() }))
  .min(1)
  .max(2);
const baselineProps = z.object({
  path: z.string().min(1),
  title: z.string().min(1).optional(),
  tolerance: z.number().positive().default(1),
  captures,
});
const compareProps = z.object({
  path: z.string().min(1),
  base: captures,
  candidate: captures,
});
const Receipt = z.object({
  label: z.string(),
  mode: z.string(),
  runtime: z.string().min(1).optional(),
});
const Versions = z.object({
  deno: z.string().optional(),
  bun: z.string().optional(),
  node: z.string().optional(),
});

const string = { type: "string" };
const number = { type: "number" };
const capturesProperty = {
  type: "array",
  items: {
    type: "object",
    properties: { calls: string, units: number },
    required: ["calls"],
    additionalProperties: false,
  },
};
export const baselineProperties = {
  path: string,
  title: string,
  tolerance: number,
  captures: capturesProperty,
};
export const compareBaselineProperties = {
  path: string,
  base: capturesProperty,
  candidate: capturesProperty,
};

// Runtime internals are counted too, and they differ by engine and platform, so
// a baseline is compared only where it was recorded.
export function runtime(): string {
  const versions = Versions.parse(process.versions);
  let engine = `node ${versions.node ?? "unknown"}`;
  if (versions.deno !== undefined) {
    engine = `deno ${versions.deno}`;
  } else if (versions.bun !== undefined) {
    engine = `bun ${versions.bun}`;
  }
  return `${engine} on ${process.platform} ${process.arch}`;
}

export const ProfileBaseline: FunctionComponent = function* (props) {
  const wanted = baselineProps.parse(props);
  const directory = yield* cwd();
  const file = resolve(directory, wanted.path);
  const counted = [];
  for (const capture of wanted.captures) {
    const source = yield* readTextFile(resolve(directory, capture.calls));
    counted.push({ counts: CallCounts.parse(JSON.parse(source)), units: capture.units });
  }
  const values = layerValues(counted);
  if (process.env[UPDATE] === "1") {
    const baseline: Baseline = {
      version: 1,
      title: wanted.title ?? wanted.path,
      runtime: runtime(),
      tolerance: wanted.tolerance,
      units: [...values.units],
      measures: measures(values),
    };
    yield* ensureDir(dirname(file));
    yield* writeTextFile(file, renderBaseline(baseline));
    if (yield* hasBinding()) {
      return { updated: true, path: wanted.path, measures: baseline.measures };
    }
    return `Updated baseline \`${wanted.path}\` with ${baseline.measures.length} measures.`;
  }
  if (!(yield* exists(file))) {
    throw new Error(
      `There is no baseline at ${wanted.path}. Run this with ${UPDATE}=1 to record one.`,
    );
  }
  const baseline = parseBaseline(yield* readTextFile(file));
  if (JSON.stringify(baseline.units) !== JSON.stringify(values.units)) {
    throw new Error(
      `The baseline at ${wanted.path} was recorded from different capture sizes. ` +
        `Run this with ${UPDATE}=1 to record it again.`,
    );
  }
  const result = check(baseline, measures(values, namedLayers(baseline)), runtime());
  if (result.shifted) {
    throw new Error(
      `${renderCheck(wanted.path, result)}\nRun this with ${UPDATE}=1 to accept an intended change.`,
    );
  }
  return (yield* hasBinding()) ? result : renderCheck(wanted.path, result);
};

interface Side {
  readonly side: string;
  readonly captures: readonly {
    readonly label: string;
    readonly runtime: string;
    readonly counts: CallCounts;
    readonly units?: number;
  }[];
}

function* readSide(
  directory: string,
  side: string,
  wanted: z.infer<typeof captures>,
): Operation<Side> {
  const read = [];
  for (const capture of wanted) {
    if (!capture.calls.endsWith(CALLS)) {
      throw new Error(`The ${side} capture ${capture.calls} is not a call-count capture.`);
    }
    const beside = `${capture.calls.slice(0, -CALLS.length)}.json`;
    const calls = resolve(directory, capture.calls);
    const receiptFile = resolve(directory, beside);
    if (!(yield* exists(calls))) {
      throw new Error(`There is no ${side} capture at ${capture.calls}.`);
    }
    if (!(yield* exists(receiptFile))) {
      throw new Error(`The ${side} capture ${capture.calls} has no receipt at ${beside}.`);
    }
    const receipt = Receipt.parse(JSON.parse(yield* readTextFile(receiptFile)));
    if (receipt.mode !== "calls") {
      throw new Error(`The ${side} receipt ${beside} is not for a call-count capture.`);
    }
    if (receipt.runtime === undefined) {
      throw new Error(
        `The ${side} receipt ${beside} records no runtime. Capture it again with this plugin.`,
      );
    }
    read.push({
      label: receipt.label,
      runtime: receipt.runtime,
      counts: CallCounts.parse(JSON.parse(yield* readTextFile(calls))),
      units: capture.units,
    });
  }
  return { side, captures: read };
}

function sideValues(path: string, baseline: Baseline, side: Side): LayerValues {
  const values = layerValues(side.captures);
  if (JSON.stringify(values.units) !== JSON.stringify(baseline.units)) {
    throw new Error(
      `The ${side.side} captures were taken at units ${JSON.stringify(values.units)}, and the baseline at ${path} at ${JSON.stringify(baseline.units)}.`,
    );
  }
  for (const one of side.captures) {
    if (one.runtime !== baseline.runtime) {
      throw new Error(
        `The ${side.side} capture ${one.label} ran on ${one.runtime}, and the baseline at ${path} was recorded on ${baseline.runtime}.`,
      );
    }
  }
  return values;
}

// It reads and never writes, so XMD_PROFILE_UPDATE has no effect on it.
export const ProfileCompareBaseline: FunctionComponent = function* (props) {
  const wanted = compareProps.parse(props);
  const directory = yield* cwd();
  if (!(yield* exists(resolve(directory, wanted.path)))) {
    throw new Error(`There is no baseline at ${wanted.path}.`);
  }
  const baseline = parseBaseline(yield* readTextFile(resolve(directory, wanted.path)));
  const base = yield* readSide(directory, "base", wanted.base);
  const candidate = yield* readSide(directory, "candidate", wanted.candidate);
  const before = sideValues(wanted.path, baseline, base);
  const after = sideValues(wanted.path, baseline, candidate);
  base.captures.forEach((one, at) => {
    const other = candidate.captures[at]?.label;
    if (one.label !== other) {
      throw new Error(
        `The base capture ${one.label} and the candidate capture ${other} name different workloads.`,
      );
    }
  });
  const disagreement = layerDisagreement(
    [base, candidate].flatMap(({ side, captures: read }) =>
      read.map(({ counts }) => ({ side, counts })),
    ),
  );
  if (disagreement !== null) {
    throw new Error(`The captures define layers differently: ${disagreement}.`);
  }
  const rows = paired(baseline, before, after);
  if (yield* hasBinding()) {
    const { title, runtime: recorded, units } = baseline;
    return { path: wanted.path, title, runtime: recorded, units, rows };
  }
  return renderPaired(wanted.path, baseline, rows);
};
