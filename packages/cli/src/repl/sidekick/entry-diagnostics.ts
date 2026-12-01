import { INLINE_SOURCE_PATH } from "@executablemd/core";
import type { DocumentObservations } from "@executablemd/core/host";
import { z } from "zod";
import type { SourcePosition } from "@executablemd/core";
import type { DurablePosition } from "@executablemd/durable-streams";
import { entryMarker, yieldMarker } from "../entries.ts";
import type { ReplRecord } from "../model.ts";

const location = z.object({
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});

export const EntryDiagnostics = z.array(
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("suppressed"),
      start: location,
      endLine: z.number().int().positive(),
      lowercaseOutput: location.optional(),
    }),
    z.object({
      kind: z.literal("captured-exit"),
      at: location.optional(),
      exitCode: z.number().int(),
      marker: z.string().optional(),
      channels: z.array(z.enum(["stdout", "stderr"])),
    }),
    z.object({
      kind: z.literal("command-failure"),
      at: location.optional(),
      marker: z.string(),
    }),
    z.object({
      kind: z.literal("entry-failure"),
      at: location,
      marker: z.string().optional(),
    }),
  ]),
);

export type EntryDiagnostic = z.infer<typeof EntryDiagnostics>[number];

function inlineLocation(
  position: SourcePosition | undefined,
): z.infer<typeof location> | undefined {
  return position?.path === INLINE_SOURCE_PATH
    ? { line: position.line, column: position.column }
    : undefined;
}

export function entryDiagnostics(
  observed: DocumentObservations | undefined,
  records: readonly ReplRecord[],
  entryOrder: number,
  failure: Error | undefined,
): EntryDiagnostic[] {
  function recordAt(coordinate: DurablePosition): ReplRecord | undefined {
    const marker = entryMarker(entryOrder, yieldMarker(coordinate.coroutineId, coordinate.index));
    return records.find((record) => record.marker === marker);
  }

  const diagnostics: EntryDiagnostic[] = [];
  for (const source of observed?.suppressed ?? []) {
    const start = inlineLocation(source.start);
    if (start !== undefined) {
      const lowercaseOutput = inlineLocation(source.lowercaseOutput);
      diagnostics.push({
        kind: "suppressed",
        start,
        endLine: source.end.line,
        ...(lowercaseOutput === undefined ? {} : { lowercaseOutput }),
      });
    }
  }

  for (const { position, exitCode, effect } of observed?.captured ?? []) {
    const candidate = effect === undefined ? undefined : recordAt(effect.coordinate);
    const record = candidate?.exec?.exitCode === exitCode ? candidate : undefined;
    const at = inlineLocation(position);
    diagnostics.push({
      kind: "captured-exit",
      ...(at === undefined ? {} : { at }),
      exitCode,
      ...(record === undefined ? {} : { marker: record.marker }),
      channels: (["stdout", "stderr"] as const).filter(
        (channel) => record?.exec?.[channel] !== undefined,
      ),
    });
  }

  const failed = failure === undefined ? undefined : observed?.failure(failure);
  const at = inlineLocation(failed?.position);
  const effect = failed?.effect;
  const candidate = effect === undefined ? undefined : recordAt(effect.coordinate);
  const record =
    candidate !== undefined &&
    candidate.type === effect?.type &&
    (failed?.exitCode === undefined
      ? candidate.status === "err"
      : candidate.exec?.exitCode === failed.exitCode)
      ? candidate
      : undefined;
  if (record?.type === "exec" && record.status === "err") {
    diagnostics.push({
      kind: "command-failure",
      ...(at === undefined ? {} : { at }),
      marker: record.marker,
    });
  } else if (at !== undefined) {
    diagnostics.push({ kind: "entry-failure", at, ...(record && { marker: record.marker }) });
  }
  return diagnostics;
}

export function renderEntryDiagnostics(
  diagnostics: readonly EntryDiagnostic[],
  entry: number,
): string[] {
  const lines: string[] = [];
  let readSource = false;
  let readJournal = false;
  for (const diagnostic of diagnostics) {
    switch (diagnostic.kind) {
      case "suppressed": {
        readSource = true;
        const { start, endLine, lowercaseOutput } = diagnostic;
        const range =
          start.line === endLine
            ? describeLocation(start)
            : `${describeLocation(start)} through line ${endLine}`;
        lines.push(`- Rendered text at ${range} was suppressed by explicit Output selection.`);
        if (lowercaseOutput !== undefined) {
          lines.push(
            `- At ${describeLocation(lowercaseOutput)}, lowercase \`<output>\` was treated as HTML. If you intended an output region, \`<Output>\` is case-sensitive.`,
          );
        }
        break;
      }
      case "captured-exit": {
        readJournal = true;
        const at = diagnostic.at === undefined ? "" : ` at ${describeLocation(diagnostic.at)}`;
        const evidence =
          diagnostic.marker === undefined ? "" : ` Journal record \`${diagnostic.marker}\`.`;
        const channels = diagnostic.channels.length === 0 ? "none" : diagnostic.channels.join(", ");
        lines.push(
          `- Captured command exit ${diagnostic.exitCode}${at} was bound as data.${evidence} Retained channels: ${channels}.`,
        );
        break;
      }
      case "command-failure": {
        readSource ||= diagnostic.at !== undefined;
        readJournal = true;
        const at = diagnostic.at === undefined ? "" : ` at ${describeLocation(diagnostic.at)}`;
        lines.push(
          `- Command execution failed${at}. Journal record \`${diagnostic.marker}\` has no settled exit or captured channels.`,
        );
        break;
      }
      case "entry-failure": {
        readSource = true;
        readJournal = true;
        const evidence =
          diagnostic.marker === undefined ? "" : ` Journal record \`${diagnostic.marker}\`.`;
        lines.push(`- Execution failed at ${describeLocation(diagnostic.at)}.${evidence}`);
        break;
      }
    }
  }
  if (readSource) {
    lines.push(`Inspect the authored source with <REPL.Entry.Source entry={${entry}} />.`);
  }
  if (readJournal) {
    lines.push(
      `Inspect command and effect records with <REPL.Entry.Journal entry={${entry}} yq=".records" />.`,
    );
  }
  return lines;
}

function describeLocation(at: z.infer<typeof location>): string {
  return `line ${at.line}, column ${at.column}`;
}
