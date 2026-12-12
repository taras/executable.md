import { until } from "effection";
import type { Operation } from "effection";

export function* installTestTodoWatch(): Operation<void> {
  if (process.versions.deno !== undefined) {
    const { installDenoTodoWatch } = yield* until(import("../../src/deno-todo-watch.ts"));
    yield* installDenoTodoWatch();
  }
}
