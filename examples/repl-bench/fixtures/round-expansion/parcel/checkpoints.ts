import { exists } from "@effectionx/fs";
import { Component, Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { sleep } from "effection";
import { join } from "node:path";

export default Plugin({
  name: "parcel-checkpoints",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    yield* Component.around({
      *expand([request], next) {
        if (!["A", "C"].includes(request.expansion.name)) {
          return yield* next(request);
        }
        while (!(yield* exists(join(directory, "enter-parent")))) {
          yield* sleep(25);
        }
        yield* next(request);
        while (!(yield* exists(join(directory, "return-parent")))) {
          yield* sleep(25);
        }
      },
    });
    return undefined;
  },
});
