import { openHistoryPositions } from "./support/screen-journeys.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import { useReplPage } from "./support/repl-page.ts";
import { generateTypingHistory } from "./support/typing-history.ts";

import { awaited } from "./support/mounted-repl.ts";
import { decodeLocation } from "../src/repl/route.ts";

const OWNER = "packages/cli/tests/repl-history-rounds.test.ts";
describe("Positions drawer", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps the retained admission and outcome marker identities", function* () {
    for (const destination of ["Input", "Output"]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
        const retained = yield* generateTypingHistory(page, 2, 1);
        const markers = retained.model.checkpoints.map((one) => one.marker);
        const expected = destination === "Input" ? markers.at(-2) : markers.at(-1);
        yield* openHistoryPositions(page);
        if (destination === "Input") {
          yield* page.press("Entry 2 admitted");
        } else {
          yield* page.until("outcome has focus", (one) =>
            one.shows("> 4 · Entry outcome recorded"),
          );
          yield* page.key("Enter");
        }
        yield* page.until("identity selected", (one) => one.shows("[live]"));
        page.repl.terminal.end();
        yield* awaited("identity command ends", () => page.repl.outcome() !== undefined);
        const result = page.repl.outcome();
        if (result === undefined || !result.ok) {
          throw new Error("identity command failed");
        }
        const route = decodeLocation(result.value.location);
        if (!route.ok) {
          throw route.error;
        }
        expect(route.value.at).toBe(expected);
        expect(retained.model.checkpoints.map((one) => one.marker)).toEqual(markers);
      });
    }
  });
});
