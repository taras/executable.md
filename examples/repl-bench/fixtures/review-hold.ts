import { exists, readdir, writeTextFile } from "@effectionx/fs";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Component, Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { type Operation, sleep, spawn } from "effection";
import { join } from "node:path";
import { ReplClock } from "../../../packages/cli/src/repl/frame.ts";
import { readRecords } from "../../../packages/cli/src/repl/journal.ts";
import { projectRepl } from "../../../packages/cli/src/repl/model.ts";
import {
  pairedLocation,
  PAIRED_DIRECTORY,
} from "../../../packages/cli/src/repl/sidekick/history.ts";
import { replRoot } from "../../../packages/cli/src/repl/storage.ts";

export default Plugin({
  name: "bench-review-hold",
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    let at = 0;
    yield* ReplClock.around({
      *now() {
        return at;
      },
    });
    yield* spawn(function* () {
      for (const second of [1, 3]) {
        while (!(yield* exists(join(directory, `clock-${second}`)))) {
          yield* sleep(10);
        }
        at = second;
        yield* writeTextFile(join(directory, `at-${second}`), String(at));
      }
    });
    yield* Component.around({
      *expand([request], next) {
        if (request.expansion.name === "ReviewHold") {
          yield* writeTextFile(join(directory, "review-arriving"), String(at));
          while (at < 1) {
            yield* sleep(10);
          }
        }
        return yield* next(request);
      },
    });
    return {
      repl: {
        sidekickComponents: [
          {
            name: "ReviewHold",
            origin: "bench:review-hold",
            props: { type: "object", properties: {}, additionalProperties: false },
            forms: ["self-closing"],
            generated: {
              "self-closing": {
                identity: "https://executable.md/components/bench/review-hold",
                effect: "read",
              },
            },
            description: "Hold until the test releases.",
            factory() {
              return function* () {
                const entered = at;
                const root = yield* replRoot();
                const [execution, ...others] = yield* readdir(join(root, PAIRED_DIRECTORY));
                if (execution === undefined || others.length > 0) {
                  throw new Error("Expected one execution record for the Sidekick fixture.");
                }
                const records = yield* readRecords(pairedLocation(root, execution).entries);
                const history = projectRepl(records);
                if (!history.ok) {
                  throw history.error;
                }
                yield* writeTextFile(
                  join(directory, "review-entered.json"),
                  JSON.stringify({ entered, rounds: history.value.entries.length }),
                );
                while (!(yield* exists(join(directory, "review-release")))) {
                  yield* sleep(10);
                }
                return "";
              };
            },
          },
        ],
      },
    };
  },
});
