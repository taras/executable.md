import { stat } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import process from "node:process";

import { executionPath } from "../src/repl/journal.ts";
import { pairedReplRepository } from "../src/repl/sidekick/repository.ts";
import { useRepositoryRoot } from "./fixtures/repl/issue-883/host.ts";

describe("Sidekick composer storage", () => {
  it("keeps two sessions' drafts private and independent in one root", function* () {
    const root = yield* useRepositoryRoot();
    const repository = pairedReplRepository(root.repository);
    const first = yield* repository.create();
    const second = yield* repository.create();
    const firstText = "  first draft &?=\n\nfirst end #%+  ";
    const secondText = "  second draft\nsecond end  ";

    yield* repository.saveMessageDraft(first, firstText);
    expect(yield* repository.readMessageDraft(second)).toBe("");
    yield* repository.saveMessageDraft(second, secondText);

    const reopened = pairedReplRepository(root.repository);
    const firstSession = yield* reopened.open(first.id);
    const secondSession = yield* reopened.open(second.id);
    expect(yield* reopened.readMessageDraft(firstSession)).toBe(firstText);
    expect(yield* reopened.readMessageDraft(secondSession)).toBe(secondText);

    if (process.platform !== "win32") {
      for (const session of [firstSession, secondSession]) {
        const path = `${executionPath(root.repository, session.id)}.sidekick-draft`;
        const info = yield* stat(path);
        expect(info.mode & 0o777).toBe(0o600);
      }
    }

    yield* reopened.saveMessageDraft(firstSession, "");
    expect(yield* reopened.readMessageDraft(firstSession)).toBe("");
    expect(yield* reopened.readMessageDraft(secondSession)).toBe(secondText);
  });

  it("takes the clean Exit queue only for its execution and independently of its draft", function* () {
    const root = yield* useRepositoryRoot();
    const repository = pairedReplRepository(root.repository);
    const first = yield* repository.create();
    const second = yield* repository.create();
    const queue = { conversation: "saved-chat", messages: ["  Receipt alpha.  ", "Tax beta."] };
    yield* repository.saveMessageDraft(first, "Draft gamma.");
    yield* repository.saveSidekickQueue(first, queue);

    const reopened = pairedReplRepository(root.repository);
    expect(yield* reopened.takeSidekickQueue(second)).toBe(undefined);
    const execution = yield* reopened.open(first.id);
    if (process.platform !== "win32") {
      const path = `${executionPath(root.repository, first.id)}.sidekick-queue`;
      expect((yield* stat(path)).mode & 0o777).toBe(0o600);
    }
    expect(yield* reopened.takeSidekickQueue(execution)).toEqual(queue);
    expect(yield* reopened.takeSidekickQueue(execution)).toBe(undefined);
    expect(yield* reopened.readMessageDraft(execution)).toBe("Draft gamma.");
  });
});
