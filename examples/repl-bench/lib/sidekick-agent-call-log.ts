import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { z } from "zod";

export function sidekickAgentCallLogPath(home: string) {
  return join(home, "bench-sidekick-agent-calls.jsonl");
}

export function hasSidekickAgentCallLog(home: string) {
  return exists(sidekickAgentCallLogPath(home));
}

export function* createSidekickAgentCallLog(home: string) {
  const path = sidekickAgentCallLogPath(home);
  yield* ensureDir(home);
  yield* writeTextFile(path, "");
  return {
    read: (includeSetup: boolean, method?: string) => readAgentCalls(path, includeSetup, method),
  };
}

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
const sessionRequest = z.object({
  method: z.enum(["session/new", "session/load"]),
  session: z.string().min(1),
});
const eventSchema = z.union([sessionRequest, receipt, settlement]);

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

function* readAgentCalls(path: string, includeSetup: boolean, method?: string) {
  const requests: (z.infer<typeof sessionRequest> | (Message & { method: "session/prompt" }))[] =
    [];
  const calls = new Map<string, Message & { method: "session/prompt" }>();
  const lines = (yield* readTextFile(path)).split("\n");
  // A concurrent append is visible only once the provider finishes its record.
  lines.pop();
  for (const line of lines) {
    const event = eventSchema.parse(JSON.parse(line));
    if ("method" in event) {
      requests.push(event);
    } else if ("prompt" in event) {
      if (calls.has(event.id)) {
        throw new Error("Duplicate Sidekick receipt identifier");
      }
      const offset = event.prompt.indexOf(marker);
      const payload = offset < 0 ? null : event.prompt.slice(offset + marker.length);
      const request: Message & { method: "session/prompt" } = {
        method: "session/prompt",
        session: event.session,
        prompt: event.prompt,
        payload,
        setup: event.attachment === true && calls.size === 0 && payload === setup,
        status: "pending",
        answer: null,
      };
      calls.set(event.id, request);
      requests.push(request);
    } else {
      const call = calls.get(event.id);
      if (!call || call.status !== "pending") {
        throw new Error("Sidekick outcome has no pending receipt");
      }
      call.status = event.status;
      call.answer = event.status === "completed" ? event.answer : null;
    }
  }
  return requests.filter(
    (request) =>
      (!method || method === request.method) &&
      (includeSetup || !("setup" in request && request.setup)),
  );
}
