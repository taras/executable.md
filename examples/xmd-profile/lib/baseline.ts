import { z } from "zod";
import { callsByLayer, type CallCounts } from "./calls.ts";

const Measure = z.object({ name: z.string().min(1), value: z.number() });
export type Measure = z.infer<typeof Measure>;

export const Baseline = z.object({
  version: z.literal(1),
  title: z.string().min(1),
  runtime: z.string().min(1),
  tolerance: z.number().positive(),
  units: z.array(z.number().positive()),
  measures: z.array(Measure).min(1),
});
export type Baseline = z.infer<typeof Baseline>;

export interface Counted {
  readonly counts: CallCounts;
  readonly units?: number;
}

export interface LayerValues {
  readonly kind: string;
  readonly units: readonly number[];
  readonly total: number;
  readonly fixed: number | null;
  readonly layers: ReadonlyMap<string, number>;
}

export interface Checked {
  readonly name: string;
  readonly baseline: number | null;
  readonly measured: number | null;
  readonly shiftPercent: number | null;
  readonly shifted: boolean;
}

export interface CheckResult {
  readonly comparable: boolean;
  readonly reason: string | null;
  readonly shifted: boolean;
  readonly rows: readonly Checked[];
}

const OTHER = "other layers";
const FIXED = "fixed calls: total";
const NAMED_SHARE = 0.001;
const FENCE = "`".repeat(3);

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function totals(counts: CallCounts): Map<string, number> {
  const layers = new Map<string, number>();
  for (const row of callsByLayer(counts)) {
    layers.set(row.layer, row.calls);
  }
  return layers;
}

export function layerValues(captures: readonly Counted[]): LayerValues {
  const [first, second, ...rest] = captures;
  if (first === undefined || rest.length > 0) {
    throw new Error(
      "A baseline takes one capture, or two captures of the same work at different sizes.",
    );
  }
  if (second === undefined) {
    return {
      kind: "calls",
      units: [],
      total: first.counts.total,
      fixed: null,
      layers: totals(first.counts),
    };
  }
  if (first.units === undefined || second.units === undefined || second.units <= first.units) {
    throw new Error("Two captures each need units, and the second needs more than the first.");
  }
  const span = second.units - first.units;
  const small = totals(first.counts);
  const large = totals(second.counts);
  const layers = new Map<string, number>();
  for (const layer of new Set([...small.keys(), ...large.keys()])) {
    layers.set(layer, round(((large.get(layer) ?? 0) - (small.get(layer) ?? 0)) / span));
  }
  const perUnit = (second.counts.total - first.counts.total) / span;
  return {
    kind: "calls per unit",
    units: [first.units, second.units],
    total: round(perUnit),
    fixed: round(first.counts.total - perUnit * first.units),
    layers,
  };
}

// A check passes the baseline's own layer names, so a layer near the naming
// threshold cannot move between a named row and the remainder from run to run.
export function measures(values: LayerValues, named?: readonly string[]): Measure[] {
  const keep = new Set(named);
  if (named === undefined) {
    for (const [layer, value] of values.layers) {
      if (value > values.total * NAMED_SHARE) {
        keep.add(layer);
      }
    }
  }
  const rows: Measure[] = [];
  let other = 0;
  for (const [layer, value] of values.layers) {
    if (keep.has(layer)) {
      rows.push({ name: `${values.kind}: ${layer}`, value });
    } else {
      other += value;
    }
  }
  for (const layer of keep) {
    if (!values.layers.has(layer)) {
      rows.push({ name: `${values.kind}: ${layer}`, value: 0 });
    }
  }
  rows.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const all = [
    { name: `${values.kind}: total`, value: values.total },
    ...rows,
    { name: `${values.kind}: ${OTHER}`, value: round(other) },
  ];
  return values.fixed === null ? all : [...all, { name: FIXED, value: values.fixed }];
}

export function namedLayers(baseline: Baseline): string[] {
  const layers: string[] = [];
  for (const { name } of baseline.measures) {
    const layer = name.slice(name.indexOf(": ") + 2);
    if (name !== FIXED && layer !== "total" && layer !== OTHER) {
      layers.push(layer);
    }
  }
  return layers;
}

export function check(
  baseline: Baseline,
  measured: readonly Measure[],
  runtime: string,
): CheckResult {
  if (baseline.runtime !== runtime) {
    return {
      comparable: false,
      reason: `the baseline was recorded on ${baseline.runtime} and this run is on ${runtime}`,
      shifted: false,
      rows: [],
    };
  }
  const before = new Map(baseline.measures.map((one) => [one.name, one.value] as const));
  const after = new Map(measured.map((one) => [one.name, one.value] as const));
  const rows: Checked[] = [];
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(name);
    const now = after.get(name);
    if (was === undefined || now === undefined) {
      rows.push({
        name,
        baseline: was ?? null,
        measured: now ?? null,
        shiftPercent: null,
        shifted: !name.endsWith(`: ${OTHER}`),
      });
    } else if (was === 0) {
      rows.push({
        name,
        baseline: was,
        measured: now,
        shiftPercent: now === 0 ? 0 : null,
        shifted: !name.endsWith(`: ${OTHER}`) && now !== 0,
      });
    } else {
      const shiftPercent = ((now - was) / was) * 100;
      rows.push({
        name,
        baseline: was,
        measured: now,
        shiftPercent,
        shifted: !name.endsWith(`: ${OTHER}`) && Math.abs(shiftPercent) > baseline.tolerance,
      });
    }
  }
  return { comparable: true, reason: null, shifted: rows.some((row) => row.shifted), rows };
}

function number(value: number | null): string {
  return value === null ? "absent" : value.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function renderBaseline(baseline: Baseline): string {
  const [small, large] = baseline.units;
  const captures =
    small === undefined || large === undefined
      ? "one capture"
      : `two captures, at ${number(small)} and ${number(large)} units`;
  return [
    `# Call-count baseline: ${baseline.title}`,
    "",
    "This document records how much work an exercise asks for: the number of function",
    "calls it makes, by layer. `Profile.Baseline` checks later runs against it.",
    "",
    "A shift means the exercise now does more work, or less, than when this was",
    "recorded. It is a reason to look, not a verdict, because a count is not a",
    "duration. Measure the time before deciding whether the change matters. Then fix",
    "it, or run the same exercise with `XMD_PROFILE_UPDATE=1` and review the difference.",
    "",
    "A count misses time spent inside one function, garbage collection, WebAssembly and",
    "other native work. An exercise can get slower without any figure here moving.",
    "The other layers row is recorded for context and never fails the comparison.",
    "",
    `- Runtime: ${baseline.runtime}`,
    `- Measured from: ${captures}`,
    `- Tolerance: ${number(baseline.tolerance)}%`,
    "",
    "| Measure | Value |",
    "| --- | ---: |",
    ...baseline.measures.map((one) => `| ${one.name} | ${number(one.value)} |`),
    "",
    `${FENCE}json`,
    JSON.stringify(baseline, null, 2),
    FENCE,
    "",
  ].join("\n");
}

export function parseBaseline(document: string): Baseline {
  const from = document.indexOf(`${FENCE}json\n`);
  const to = document.lastIndexOf(`\n${FENCE}`);
  if (from < 0 || to <= from) {
    throw new Error("This baseline document has no json data block.");
  }
  return Baseline.parse(JSON.parse(document.slice(from + FENCE.length + 5, to)));
}

export interface Paired {
  readonly name: string;
  readonly saved: number | null;
  readonly base: number | null;
  readonly candidate: number | null;
}

// Rows follow the baseline's own order, and both sides are measured with the
// layers it named, so the three columns always describe the same measures.
export function paired(baseline: Baseline, base: LayerValues, candidate: LayerValues): Paired[] {
  const named = namedLayers(baseline);
  const fresh = (values: LayerValues) =>
    new Map(measures(values, named).map((one) => [one.name, one.value] as const));
  const before = fresh(base);
  const after = fresh(candidate);
  const names = [...baseline.measures.map((one) => one.name), ...before.keys(), ...after.keys()];
  const saved = new Map(baseline.measures.map((one) => [one.name, one.value] as const));
  return [...new Set(names)].map((name) => ({
    name,
    saved: saved.get(name) ?? null,
    base: before.get(name) ?? null,
    candidate: after.get(name) ?? null,
  }));
}

// A layer is assigned when a capture is counted. A function that two captures
// place in different layers means the revisions define layers differently, and
// their layer rows would not measure the same thing.
export function layerDisagreement(
  captures: readonly { readonly side: string; readonly counts: CallCounts }[],
): string | null {
  const seen = new Map<string, { side: string; layer: string }>();
  for (const { side, counts } of captures) {
    for (const row of counts.functions) {
      const key = `${row.name} ${row.source}`;
      const held = seen.get(key);
      if (held === undefined) {
        seen.set(key, { side, layer: row.layer });
      } else if (held.layer !== row.layer) {
        return `\`${key}\` is in layer \`${held.layer}\` in the ${held.side} capture and \`${row.layer}\` in the ${side} capture`;
      }
    }
  }
  return null;
}

export interface Runtimes {
  // `base` and `candidate` are null when a receipt on that side records no
  // runtime, as receipts written before captures recorded it do.
  readonly runtime: {
    readonly baseline: string;
    readonly base: string | null;
    readonly candidate: string | null;
  };
  readonly status: {
    readonly fresh: "verified" | "unverified";
    readonly saved: "verified" | "unverified" | "not comparable";
  };
}

// A receipt without a runtime neither confirms nor contradicts anything, so it
// leaves the comparison unverified. Runtimes that receipts do record must agree
// across both sides, because counts include runtime internals. A saved baseline
// from another runtime cannot be set against fresh counts, but the fresh base
// and candidate still compare with each other.
export function runtimes(
  baseline: string,
  captures: readonly {
    readonly side: string;
    readonly label: string;
    readonly runtime: string | null;
  }[],
): Runtimes {
  let known: { side: string; label: string; runtime: string } | null = null;
  for (const { side, label, runtime } of captures) {
    if (runtime === null) {
      continue;
    }
    if (known === null) {
      known = { side, label, runtime };
    } else if (known.runtime !== runtime) {
      throw new Error(
        `The ${known.side} capture ${known.label} ran on ${known.runtime}, and the ${side} capture ${label} ran on ${runtime}.`,
      );
    }
  }
  const sideRuntime = (side: string) => {
    const read = captures.filter((one) => one.side === side);
    return read.every((one) => one.runtime !== null) ? (read[0]?.runtime ?? null) : null;
  };
  const base = sideRuntime("base");
  const candidate = sideRuntime("candidate");
  const fresh = base !== null && candidate !== null ? "verified" : "unverified";
  let saved: Runtimes["status"]["saved"] = fresh;
  if (known !== null && known.runtime !== baseline) {
    saved = "not comparable";
  }
  return { runtime: { baseline, base, candidate }, status: { fresh, saved } };
}

function runtimeLines({ runtime, status }: Runtimes): string[] {
  const ran = (value: string | null) =>
    value === null ? "runtime not recorded in every receipt, so unverified" : `ran on ${value}`;
  let summary = "Every receipt records the runtime the baseline was recorded on.";
  if (status.saved === "not comparable") {
    const fresh = runtime.base ?? runtime.candidate;
    summary =
      status.fresh === "unverified"
        ? "A fresh receipt records a runtime different from the saved baseline. Other receipts omit their runtime, so the saved column is not comparable and the fresh comparison is unverified."
        : `The saved baseline was recorded on ${runtime.baseline} and the fresh captures ran on ${fresh}, so the saved column is not comparable with them. The fresh base and candidate columns still compare with each other.`;
  } else if (status.fresh === "unverified") {
    summary =
      "Not every receipt records a runtime, so this comparison does not verify that the columns ran on the same runtime. Capture the side again with this plugin to verify it.";
  }
  return [
    `- Saved baseline: recorded on ${runtime.baseline}`,
    `- Fresh base: ${ran(runtime.base)}`,
    `- Fresh candidate: ${ran(runtime.candidate)}`,
    "",
    summary,
  ];
}

export function renderPaired(
  path: string,
  baseline: Baseline,
  compared: Runtimes,
  rows: readonly Paired[],
): string {
  const [small, large] = baseline.units;
  const captures =
    small === undefined || large === undefined
      ? "one capture per side"
      : `two captures per side, at ${number(small)} and ${number(large)} units`;
  const { runtime, status } = compared;
  const saved = status.saved === "verified" ? "" : ` (${status.saved})`;
  const fresh = (value: string | null) => (value === null ? " (runtime unverified)" : "");
  return [
    `Baseline \`${path}\` (${baseline.title}) beside fresh base and candidate captures: ${captures}. This comparison reads only; it neither passes nor fails, and writes nothing. A count shows how much work was asked for, not how long it took.`,
    "",
    ...runtimeLines(compared),
    "",
    `| Measure | Saved baseline${saved} | Fresh base${fresh(runtime.base)} | Fresh candidate${fresh(runtime.candidate)} |`,
    "| --- | ---: | ---: | ---: |",
    ...rows.map(
      (row) =>
        `| ${row.name} | ${number(row.saved)} | ${number(row.base)} | ${number(row.candidate)} |`,
    ),
    "",
  ].join("\n");
}

export function renderCheck(path: string, result: CheckResult): string {
  if (!result.comparable) {
    return `Baseline \`${path}\` was not compared: ${result.reason}.`;
  }
  const shifted = result.rows.filter((row) => row.shifted);
  if (shifted.length === 0) {
    return `Baseline \`${path}\`: ${result.rows.length} measures within tolerance. The exercise asks for the same amount of work as recorded, which does not show that it takes the same time.`;
  }
  return [
    `Baseline \`${path}\`: ${shifted.length} of ${result.rows.length} measures shifted. The exercise asks for a different amount of work than recorded. A count is not a duration, so measure the time before deciding whether this matters.`,
    "",
    "| Measure | Baseline | Measured | Shift |",
    "| --- | ---: | ---: | ---: |",
    ...shifted.map(
      (row) =>
        `| ${row.name} | ${number(row.baseline)} | ${number(row.measured)} | ${percent(row.shiftPercent)} |`,
    ),
    "",
  ].join("\n");
}
