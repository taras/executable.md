import { when } from "@effectionx/converge";
import { Err, Ok, scoped, spawn, type Operation, type Result } from "effection";
import { z } from "zod";
import type { EntryStatus } from "../../../packages/cli/src/repl/sidekick/entry-inspection.ts";

export const entryStatuses = [
  "running",
  "unfinished",
  "completed",
  "failed",
  "cancelled",
] as const satisfies readonly EntryStatus[];

const entries = z.object({
  entries: z.array(z.object({ entry: z.int().positive(), status: z.enum(entryStatuses) })),
});

type Entry = z.infer<typeof entries>["entries"][number];

export function observeEntry(
  read: () => Operation<unknown>,
  wanted: Partial<Entry>,
  timeout?: number,
  until?: Operation<unknown>,
): Operation<Entry> {
  return scoped(function* () {
    const { entry, status } = wanted;
    if (entry === undefined && status === undefined) {
      throw new Error("<XMD.Repl.Entry> requires entry, status, or both.");
    }
    let ended = false;
    if (until !== undefined) {
      yield* spawn(function* () {
        yield* until;
        ended = true;
      });
    }
    const expected = JSON.stringify(wanted);
    const { value } = yield* when(
      function* (): Operation<Result<Entry>> {
        // A read that started before completion may not contain its final entries.
        const final = ended;
        let observed: Entry[];
        try {
          observed = entries.parse(yield* read()).entries;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return Err(
            new Error(`Cannot observe REPL entry ${expected}: ${detail}`, { cause: error }),
          );
        }
        const candidate = observed.find(
          (one) =>
            (entry === undefined || one.entry === entry) &&
            (status === undefined || one.status === status),
        );
        if (candidate !== undefined) {
          return Ok(candidate);
        }
        const identified = observed.find((one) => one.entry === entry);
        const reason = `No REPL entry matches ${expected}. Observed: ${JSON.stringify(observed)}.`;
        if (
          identified !== undefined &&
          (identified.status === "completed" ||
            identified.status === "failed" ||
            identified.status === "cancelled")
        ) {
          return Err(new Error(`Entry ${entry} has settled. ${reason}`));
        }
        if (final) {
          return Err(new Error(`The observed operation completed. ${reason}`));
        }
        throw new Error(reason);
      },
      { timeout, interval: 50 },
    );
    if (!value.ok) {
      throw value.error;
    }
    return value.value;
  });
}
