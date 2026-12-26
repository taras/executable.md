import { EntrySegmentStream } from "../../../src/repl/entries.ts";
import { entryInitialBindings, type ReplModel } from "../../../src/repl/model.ts";
import { projected } from "./journals.ts";
import { useTempFileCompiler, collect, Elicitation, inlineSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { scoped } from "effection";
import type { Operation } from "effection";
import { fileURLToPath } from "node:url";

export const OWNER_DIRECTORY = fileURLToPath(new URL("./", import.meta.url));
export const OWNER_ENTRY = [
  '<OwnerWrapper input="first" as="first" />',
  '<OwnerWrapper input="second" as="second" />',
  "{first}/{second}",
].join("\n");
export const OWNER_FIELD = "executablemd.source-owner";

export function ownerRun(
  source: string = OWNER_ENTRY,
  stream: InMemoryStream = new InMemoryStream(),
  answer: (message: string) => Operation<string> = function* (message) {
    return message.trim();
  },
): Operation<{ output: string; events: DurableEvent[] }> {
  return scoped(function* () {
    yield* Elicitation.around({
      *elicit([request]) {
        return { value: yield* answer(request.message) };
      },
    });
    const execution = yield* executeInstalled(
      { ...inlineSource(source), stream, includes: [OWNER_DIRECTORY] },
      [],
    );
    const output = String(yield* collect(execution));
    return { output, events: yield* stream.readAll() };
  });
}

export function legacyOwners(events: readonly DurableEvent[]): DurableEvent[] {
  return events.map((event) => {
    if (event.type !== "yield") {
      return event;
    }
    const { [OWNER_FIELD]: _owner, ...description } = event.description;
    return { ...event, description };
  });
}

/**
 * A Round without a session, the two-call owner Round, and a later Round, as
 * one journal whose questions answer with their own message.
 */
export function* frozenJournal(): Operation<{
  readonly events: readonly DurableEvent[];
  readonly model: ReplModel;
}> {
  yield* useTempFileCompiler();
  const physical = new InMemoryStream();
  for (const source of ["Sample round 1.\n", OWNER_ENTRY, "Sample round 3.\n"]) {
    const settled = yield* physical.readAll();
    yield* scoped(function* () {
      yield* Elicitation.around({
        *elicit([request]) {
          return { value: request.message.trim() };
        },
      });
      const execution = yield* executeInstalled(
        {
          ...inlineSource(source),
          stream: new EntrySegmentStream(physical),
          includes: [OWNER_DIRECTORY],
        },
        [],
        { initialBindings: settled.length === 0 ? {} : entryInitialBindings(projected(settled)) },
      );
      yield* collect(execution);
    });
  }
  const events = yield* physical.readAll();
  return { events, model: projected(events) };
}
