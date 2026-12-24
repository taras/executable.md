import type { PromptRecord } from "@executablemd/agent/host";
import { inertCommandText } from "./command-output.ts";

type Usage = NonNullable<PromptRecord["usage"]>;
type Reading = Usage["readings"][number];
type Tokens = NonNullable<Extract<Reading, { kind: "tokens" }>["tokens"]>;

export type ReplUsage = Readonly<Pick<Usage, "readings" | "coverage">>;

export function projectUsage(usage: PromptRecord["usage"]): ReplUsage | undefined {
  if (usage === undefined) {
    return undefined;
  }
  return Object.freeze({
    coverage: Object.freeze({
      ...usage.coverage,
      limitations: Object.freeze([...usage.coverage.limitations]),
    }),
    readings: Object.freeze(
      usage.readings.map((reading) =>
        Object.freeze(
          reading.kind === "tokens" && reading.tokens !== null
            ? { ...reading, tokens: Object.freeze({ ...reading.tokens }) }
            : { ...reading },
        ),
      ),
    ),
  });
}

function reported(usage: ReplUsage, source: Reading["source"]) {
  for (let index = usage.readings.length - 1; index >= 0; index -= 1) {
    const reading = usage.readings[index];
    if (reading?.kind === "tokens" && reading.source === source) {
      // An empty latest reading still supersedes older readings from this source.
      return reading.tokens !== null &&
        Object.values(reading.tokens).some((value) => value !== undefined)
        ? { reading, tokens: reading.tokens }
        : undefined;
    }
  }
  return undefined;
}

function countable(reading: Reading): boolean {
  return (
    reading.kind === "tokens" &&
    ((reading.scope === "main-loop" && reading.counter === "turn-total") ||
      (reading.scope === "last-request" && reading.counter === "snapshot"))
  );
}

function select(usage: ReplUsage) {
  const response = reported(usage, "response");
  const quota = reported(usage, "quota-total");
  const counted = [response, quota].find((one) => one !== undefined && countable(one.reading));
  return { counted, shown: counted ?? response ?? quota ?? reported(usage, "update") };
}

const number = new Intl.NumberFormat("en-US");
const scopeLabels = {
  "main-loop": "main loop",
  "last-request": "last request",
  "broader-model-work": "broader model work",
  session: "session",
  unknown: "unknown scope",
};
const limitations: ReadonlyMap<string, string> = new Map([
  ["claude-imputed-zero", "absent counters may be reported as zero"],
  ["claude-subagent-inclusion-unverified", "subagent inclusion unverified"],
  ["claude-quota-model-overlaps-response", "model and response views overlap"],
  ["codex-last-request-only", "last request only"],
  ["codex-reasoning-inclusion-unverified", "reasoning inclusion unverified"],
]);

/** How sure one shown count is: exact, at least this many, or not known to cover the turn. */
type Certainty = "" | "+" | "?";

function counts(tokens: Tokens, input: Certainty, output: Certainty, total: Certainty): string {
  const { inputTokens, outputTokens, totalTokens } = tokens;
  if (inputTokens === undefined && outputTokens === undefined && totalTokens !== undefined) {
    return `${number.format(totalTokens)}${total} reported total`;
  }
  const count = (value: number | undefined, certainty: Certainty): string =>
    value === undefined ? "?" : `${number.format(value)}${certainty}`;
  return `↓ ${count(inputTokens, input)} ↑ ${count(outputTokens, output)}`;
}

const FINAL_REPORT_UNAVAILABLE = "final report unavailable";

function finalReportMissing(usage: ReplUsage | undefined): boolean {
  return usage?.coverage.finalReport === "unavailable";
}

/**
 * What one turn reported, for a list that has one line to say it in.
 *
 * The marks on the counts say that they are incomplete. Why a turn's final
 * report is missing is for `turnUsageInDetails` to say.
 */
export function turnUsageSummary(usage: ReplUsage | undefined): string {
  if (usage === undefined) {
    return "Usage unavailable";
  }
  const { counted, shown } = select(usage);
  const coverage = usage.coverage;
  if (shown === undefined) {
    return [
      "Usage unavailable",
      ...(usage.readings.some(
        (one) => one.kind === "tokens" && one.tokens !== null && Object.keys(one.tokens).length > 0,
      )
        ? ["unknown coverage"]
        : []),
    ].join(" · ");
  }
  const certainty =
    counted === undefined || coverage.outerPrompt === "unknown"
      ? "?"
      : coverage.outerPrompt === "partial" || coverage.finalReport === "unavailable"
        ? "+"
        : "";
  return counts(shown.tokens, certainty, certainty, certainty);
}

/** What one turn reported, and that its final report is missing where it is. */
export function turnUsageInDetails(usage: ReplUsage | undefined): string {
  return [
    turnUsageSummary(usage),
    ...(finalReportMissing(usage) ? [FINAL_REPORT_UNAVAILABLE] : []),
  ].join(" · ");
}

/** What one turn reported, with the missing final report named where no count is shown. */
export function turnUsage(usage: ReplUsage | undefined): string {
  return usage !== undefined && select(usage).shown === undefined
    ? turnUsageInDetails(usage)
    : turnUsageSummary(usage);
}

export function usageDetails(usage: ReplUsage): readonly string[] {
  const details = usage.readings.flatMap((reading) => {
    if (reading.kind !== "tokens") {
      return [];
    }
    const fields =
      reading.tokens === null
        ? "reported null"
        : Object.entries(reading.tokens)
            .map(([key, value]) => `${key} ${number.format(value)}`)
            .join(" · ") || "counters unavailable";
    return [`${reading.source} · ${scopeLabels[reading.scope]} · ${reading.counter} · ${fields}`];
  });
  return [
    ...details,
    `Final report ${usage.coverage.finalReport}`,
    ...usage.coverage.limitations.map((one) => limitations.get(one) ?? inertCommandText(one)),
  ];
}

export function usageSummary(
  turns: readonly { readonly usage?: ReplUsage }[],
  label: "Sidekick total" | "Total" | "Entry agents",
): string {
  if (turns.length === 0) {
    return `${label} · ${label === "Entry agents" ? "No retained entry-agent turns" : "No retained turns"}`;
  }
  // An entry's own summary says in words why its counts are incomplete.
  const explained = label === "Entry agents";
  const input = { sum: 0, count: 0 };
  const output = { sum: 0, count: 0 };
  const total = { sum: 0, count: 0 };
  let contributions = 0;
  let unavailable = 0;
  let uncountable = 0;
  let partial = false;
  let unknown = false;
  let uncertain = false;
  let finalUnavailable = false;
  const scopes = new Set<Reading["scope"]>();
  const entryLimitations = new Set<string>();
  for (const { usage } of turns) {
    if (usage === undefined) {
      unavailable++;
      continue;
    }
    const { counted } = select(usage);
    finalUnavailable ||= finalReportMissing(usage);
    unknown ||= usage.coverage.outerPrompt === "unknown";
    if (counted === undefined) {
      const reported = usage.readings.some(
        (one) => one.kind === "tokens" && one.tokens !== null && Object.keys(one.tokens).length > 0,
      );
      if (reported) {
        uncountable++;
        unknown = true;
      } else {
        unavailable++;
      }
      continue;
    }
    contributions++;
    uncertain ||= usage.coverage.outerPrompt === "unknown";
    scopes.add(counted.reading.scope);
    if (explained) {
      for (const limitation of usage.coverage.limitations) {
        if (
          limitation === "claude-imputed-zero" ||
          limitation === "claude-subagent-inclusion-unverified"
        ) {
          entryLimitations.add(limitations.get(limitation) ?? limitation);
        }
      }
    }
    partial ||= usage.coverage.outerPrompt !== "verified";
    for (const [field, value] of [
      [input, counted.tokens.inputTokens],
      [output, counted.tokens.outputTokens],
      [total, counted.tokens.totalTokens],
    ] as const) {
      if (value !== undefined) {
        field.sum += value;
        field.count++;
      }
    }
  }
  const tokens = {
    ...(input.count === 0 ? {} : { inputTokens: input.sum }),
    ...(output.count === 0 ? {} : { outputTokens: output.sum }),
    ...(total.count === 0 ? {} : { totalTokens: total.sum }),
  };
  const hasCounts = input.count > 0 || output.count > 0 || total.count > 0;
  const missing =
    input.count === 0 && output.count === 0
      ? total.count < contributions
      : input.count < contributions || output.count < contributions;
  const incomplete = partial || finalUnavailable || contributions < turns.length;
  const certainty = (field: { readonly count: number }): Certainty =>
    uncertain ? "?" : incomplete || field.count < contributions ? "+" : "";
  return [
    label,
    ...(hasCounts
      ? [counts(tokens, certainty(input), certainty(output), certainty(total))]
      : unknown
        ? []
        : ["Usage unavailable"]),
    ...(explained && hasCounts && (incomplete || missing)
      ? [
          scopes.size === 1
            ? `partial (${[...scopes].map((scope) => scopeLabels[scope]).join("")})`
            : "partial",
        ]
      : []),
    ...(unknown && (explained || !hasCounts) ? ["unknown coverage"] : []),
    ...entryLimitations,
    ...(explained && finalUnavailable ? [FINAL_REPORT_UNAVAILABLE] : []),
    ...(unavailable === 0
      ? []
      : [`${unavailable} ${unavailable === 1 ? "turn" : "turns"} unavailable`]),
    ...(uncountable === 0
      ? []
      : [`${uncountable} ${uncountable === 1 ? "turn" : "turns"} uncountable`]),
  ].join(" · ");
}
