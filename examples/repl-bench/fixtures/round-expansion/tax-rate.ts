import { Component, Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { exists, writeTextFile } from "@effectionx/fs";
import { sleep } from "effection";
import { join } from "node:path";

export default Plugin({
  name: "tax-rate-checkpoints",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    let taxRateExited = false;
    let salesTaxExited = false;
    yield* Component.around({
      *expand([request], next) {
        const { name, position } = request.expansion;
        if (name === "Sleep" && taxRateExited && position?.path?.endsWith("DemoSalesTax.md")) {
          yield* writeTextFile(join(directory, "tax-rate-returned"), "ready");
        }
        if (name === "Sleep" && salesTaxExited && position?.path?.endsWith("DemoTotals.md")) {
          yield* writeTextFile(join(directory, "sales-tax-returned"), "ready");
        }
        yield* next(request);
        if (name === "DemoTaxRate") {
          taxRateExited = true;
          if (yield* exists(join(directory, "hold-exit"))) {
            yield* writeTextFile(join(directory, "at-exit"), "ready");
            while (!(yield* exists(join(directory, "release-exit")))) {
              yield* sleep(25);
            }
          }
        } else if (name === "DemoSalesTax") {
          salesTaxExited = true;
        }
      },
    });
    return undefined;
  },
});
