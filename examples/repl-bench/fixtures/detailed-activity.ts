import { Plugin } from "@executablemd/core/api";
import { API, cwd, stat } from "@executablemd/runtime";
import { ensure, sleep, spawn } from "effection";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import process from "node:process";
import { ReplClock } from "../../../packages/cli/src/repl/frame.ts";

const codex = fileURLToPath(
  new URL("../../../packages/acp/tests/fixtures/fake-codex-app-server.cjs", import.meta.url),
);

export default Plugin({
  name: "bench-detailed-activity",
  *install({ command }) {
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
    const overrides = { CODEX_PATH: codex, FAKE_CODEX_ACTIVITY: directory };
    const previous = Object.keys(overrides).map((key) => ({ key, value: process.env[key] }));
    yield* ensure(() => {
      for (const { key, value } of previous) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    });
    Object.assign(process.env, overrides);
    yield* API.Env.around({
      *env([key], next) {
        if (key === "DEFAULT_AGENT_NAME") {
          return "codex";
        }
        return yield* next(key);
      },
    });
    yield* spawn(function* () {
      for (const second of [1, 2, 5, 8]) {
        while (!(yield* stat(join(directory, "clock-" + second))).exists) {
          yield* sleep(10);
        }
        at = second;
      }
    });
    return undefined;
  },
});
