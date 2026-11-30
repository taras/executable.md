/**
 * `<Sleep>` — wait for a duration before the work after it starts
 * (specs/executable-mdx-spec.md §6.24).
 *
 * ```md
 * <Sleep duration="5s" />
 * ```
 *
 * The wait is Effection's `sleep` inside one durable effect of type `sleep`,
 * named after the expansion like `<Fetch>`'s read, so the invoking sequence
 * suspends on it and nothing else does. Its timer belongs to the invocation's
 * scope: cancellation clears it and commits nothing. Once it fires, the event
 * commits and the sequence resumes; a replay that reaches the committed event
 * restores it without waiting again, and an interrupted wait left no record, so
 * a continuation waits the whole duration again.
 *
 * The duration is the runtime grammar `parseDuration` reads. A value it refuses
 * fails the invocation before any timer exists, and so does one longer than a
 * host timer holds: the timer under `sleep` treats a delay above 2³¹−1 ms as
 * one millisecond, which would turn the longest waits into immediate ones.
 */

import { sleep } from "effection";
import type { Operation } from "effection";
import { createDurableOperation } from "@executablemd/durable-streams";
import { parseDuration } from "@executablemd/runtime";
import { hasBinding } from "../component-api.ts";
import { getExpansion } from "../expansion.ts";
import type { FormDeclaration, InvocationForm } from "../invocation-identity.ts";
import { sourceDescription } from "../source-position.ts";
import type { Json } from "../types.ts";

export const props = {
  type: "object",
  properties: {
    duration: { type: "string" },
  },
  required: ["duration"],
  additionalProperties: false,
};

/** The longest delay a host timer holds, in milliseconds. */
const LONGEST_SLEEP_MS = 2_147_483_647;

/** An invocation `<Sleep>` will not wait for. */
class SleepInvocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SleepInvocationError";
  }
}

const LABEL = "<Sleep duration>";

const BINDING = "<Sleep> waits and produces no value, so `as` is not accepted.";

const PAIRED = '<Sleep> is self-closing and has no content: write <Sleep duration="5s" /> instead.';

/** Milliseconds the authored duration asks for, refused before any timer exists. */
function delay(text: string): number {
  const ms = parseDuration(text, LABEL);
  if (ms > LONGEST_SLEEP_MS) {
    throw new SleepInvocationError(
      `${LABEL} must be at most ${LONGEST_SLEEP_MS}ms (about 24 days), the longest wait a ` +
        `timer holds, got ${JSON.stringify(text)}. Write consecutive <Sleep /> elements for ` +
        "a longer wait.",
    );
  }
  return ms;
}

function* Sleep(input: Record<string, Json>): Operation<string> {
  if (yield* hasBinding()) {
    throw new SleepInvocationError(BINDING);
  }
  const ms = delay(String(input.duration));
  const expansion = yield* getExpansion();
  yield createDurableOperation<null>(
    {
      type: "sleep",
      name: `sleep:${expansion.id}`,
      input: { ms },
      ...sourceDescription(expansion.position),
    },
    function* () {
      yield* sleep(ms);
      return null;
    },
  );
  return "";
}

/** The one form this component runs, and what it says about the other. */
export const form: FormDeclaration = {
  forms: "self-closing",
  fn: Sleep,
  refuse: (_props: Record<string, Json>, written: InvocationForm | undefined) =>
    new SleepInvocationError(
      written === "paired"
        ? PAIRED
        : "<Sleep> was called without the invocation the engine issued, so which form it was " +
            "written as cannot be established.",
    ),
};
