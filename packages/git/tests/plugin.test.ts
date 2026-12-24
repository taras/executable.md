/**
 * The Git Plugin: which commands it declares for, and what installing it
 * contributes.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { declaresFor, gitPlugin } from "../src/plugin.ts";

describe("the Git Plugin's command profile", () => {
  it("declares for the commands that execute or describe a document", function* () {
    for (const command of ["run", "plan", "syntax"]) {
      expect(declaresFor({ command, args: [command] })).toBe(true);
    }
  });

  it("declares nothing for the REPL, whose entry history is another package's", function* () {
    // The REPL assembles this Plugin itself, because the admission that reads
    // an entry's own record back has to arrive in the same contribution as the
    // vocabulary. `packages/cli/tests/run-profile.test.ts` holds that assembly.
    expect(declaresFor({ command: "repl", args: ["repl"] })).toBe(false);
    expect(declaresFor({ command: "repl", args: ["repl", "xmd://repl/one/repl"] })).toBe(false);
  });

  it("declares nothing for a command that runs no document of this profile", function* () {
    for (const command of ["test", "upgrade", "init", "agent"]) {
      expect(declaresFor({ command, args: [command, "run"] })).toBe(false);
    }
  });

  it("installs a vocabulary and no requirement of a retained history", function* () {
    const install = gitPlugin.install;
    if (install === undefined) {
      throw new Error("the Git Plugin installed nothing");
    }
    expect(yield* install.call(gitPlugin, { command: "test", args: ["test"] })).toBe(undefined);
    expect(yield* install.call(gitPlugin, { command: "run", args: ["run"] })).toEqual({});
  });
});
