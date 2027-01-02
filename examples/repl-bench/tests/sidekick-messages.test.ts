import { writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import { join } from "node:path";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { requestFile, readProviderRequests } from "../lib/provider-requests.ts";

describe("Sidekick provider requests", () => {
  it("a Bench snapshot preserves each receipt, its session and its exact text", function* () {
    const home = yield* useTempDirectory("bench-sidekick-calls-");
    const marker = "The person says:\n\n";
    const prompt = "Entry entry-1 completed.\nQueue gate released\n" + marker + "Invoice";
    const records = [
      { id: "a", session: "first", prompt },
      { id: "b", session: "second", prompt: marker + "Subtotal" },
      { id: "c", session: "first", prompt },
      { id: "d", session: "first", prompt: "Unexpected feedback" },
      { id: "b", status: "cancelled" },
      { id: "a", status: "completed", answer: " <Output>Done</Output>\n" },
      { id: "c", status: "failed" },
    ];
    yield* writeTextFile(
      join(home, requestFile),
      records.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    const path = join(home, requestFile);
    const requests = yield* readProviderRequests(path, false);
    const rows = requests.filter((r) => r.method === "session/prompt");
    assert.deepEqual(
      rows.map((m) => [m.session, m.payload, m.status, m.answer]),
      [
        ["first", "Invoice", "completed", " <Output>Done</Output>\n"],
        ["second", "Subtotal", "cancelled", null],
        ["first", "Invoice", "failed", null],
        ["first", null, "pending", null],
      ],
    );
    assert.deepEqual(
      rows.map((m) => m.prompt),
      [prompt, marker + "Subtotal", prompt, "Unexpected feedback"],
    );
    assert.deepEqual(yield* readProviderRequests(path, false), requests);
  });
});
