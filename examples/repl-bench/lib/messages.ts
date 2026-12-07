import { readTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { z } from "zod";

export const observationFile = "bench-sidekick-messages.jsonl";

const receipt = z.object({
  id: z.string(),
  session: z.string().min(1),
  prompt: z.string(),
  attachment: z.literal(true).optional(),
});
const settlement = z.discriminatedUnion("status", [
  z.object({ id: z.string(), status: z.literal("completed"), answer: z.string() }),
  z.object({
    id: z.string(),
    status: z.enum(["failed", "cancelled"]),
  }),
]);
const observation = z.union([receipt, settlement]);

interface Message {
  session: string;
  prompt: string;
  setup: boolean;
  payload: string | null;
  status: "pending" | "completed" | "failed" | "cancelled";
  answer: string | null;
}

const marker = "The person says:\n\n";
const setup =
  "Initialize this Sidekick for an ACP attachment. Reply briefly in an Output region that you are ready, without submitting an entry or changing the draft.";

export function* readSidekickMessages(home: string, includeSetup: boolean) {
  const path = join(home, observationFile);
  const calls = new Map<string, Message>();
  const lines = (yield* readTextFile(path)).split("\n");
  // A concurrent append is visible only once the provider finishes its record.
  lines.pop();
  for (const line of lines) {
    const event = observation.parse(JSON.parse(line));
    if ("prompt" in event) {
      if (calls.has(event.id)) {
        throw new Error("Duplicate Sidekick receipt identifier");
      }
      const offset = event.prompt.indexOf(marker);
      const payload = offset < 0 ? null : event.prompt.slice(offset + marker.length);
      calls.set(event.id, {
        session: event.session,
        prompt: event.prompt,
        payload,
        setup: event.attachment === true && calls.size === 0 && payload === setup,
        status: "pending",
        answer: null,
      });
    } else {
      const call = calls.get(event.id);
      if (!call || call.status !== "pending") {
        throw new Error("Sidekick outcome has no pending receipt");
      }
      call.status = event.status;
      call.answer = event.status === "completed" ? event.answer : null;
    }
  }
  return [...calls.values()].filter((call) => includeSetup || !call.setup);
}
