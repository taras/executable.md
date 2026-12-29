import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliShellCommand } from "@executablemd/test-support/launch";
import { readyForRound } from "./support/repl-frame.ts";
import { focusPtyDraftOnVisibleOpener } from "./support/pty.ts";
import type { Pty } from "./support/pty.ts";
import { replMountsJourney } from "./support/repl-mounts-journey.ts";

describe("workspace mounts through the production terminal", () => {
  it("waits for the opener after a partial first frame reports Round 1 ready", function* () {
    const partial = ["   XMD REPL  ←  →", ""];
    const complete = ["   XMD REPL  ←  →", "   No Round yet", "   + New Round", ""];
    expect(readyForRound(partial, 1)).toBe(true);
    expect(partial.some((row) => row.includes("+ New Round"))).toBe(false);
    const sent: string[] = [];
    let reads = 0;
    const pty: Pty = {
      // deno-lint-ignore require-yield
      *shows() {
        return reads++ === 0 ? partial : complete;
      },
      // deno-lint-ignore require-yield
      *focused() {
        return sent.length === 2
          ? [{ row: 2, column: 3, text: "New round draft" }]
          : [{ row: 2, column: 3, text: "No Round yet" }];
      },
      // deno-lint-ignore require-yield
      *type(bytes) {
        sent.push(bytes);
      },
      // deno-lint-ignore require-yield
      *finalOutput() {
        return "";
      },
      // deno-lint-ignore require-yield
      *status() {
        return undefined;
      },
    };
    yield* focusPtyDraftOnVisibleOpener(pty, 1_000);
    expect(sent).toEqual(["\x1b[<0;4;3M", "\x1b[<0;4;3m"]);
    expect(reads).toBeGreaterThan(1);
  });

  it("retains historical reads while current placement controls new work", function* () {
    yield* replMountsJourney((args) => cliShellCommand([...args]));
  });
});
