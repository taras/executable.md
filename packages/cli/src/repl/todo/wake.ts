import { scoped } from "effection";
import type { Operation } from "effection";
import { SidekickOrigin } from "../sidekick/dispatch.ts";

export const TODO_WAKE =
  "Review the committed TODO changes supplied with this request and continue\nappropriately. Read Sidekick.Todo if you need the current checklist.";

export function wakeSidekick(sendWhenIdle: (text: string) => Operation<void>): Operation<void> {
  return scoped(function* () {
    yield* SidekickOrigin.set({ kind: "todo" });
    yield* sendWhenIdle(TODO_WAKE);
  });
}
