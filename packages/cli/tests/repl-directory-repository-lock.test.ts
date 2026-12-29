import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { join } from "node:path";
import { REPL_REPOSITORY_GIT } from "../src/repl/repositories/git-records.ts";
import {
  useRoot,
  git,
  bareRef,
  bareRefs,
  useLaunch,
  counted,
  execution,
  submit,
  bindings,
  failure,
  errorText,
} from "./support/repl-directory-repository-fixture.ts";

describe("a REPL Git element acts on the checkout its directory is in (#1720)", () => {
  it("D5: a lexical Repository still wins in a directory holding a nested repository", function* () {
    const root = yield* useRoot();
    const { launch, origin: launchOrigin } = yield* useLaunch(root);
    const seed = yield* git(root, launch, "rev-parse", "HEAD");
    const nestedOrigin = join(root, "nested-origin.git");
    yield* git(root, root, "init", "-q", "--bare", nestedOrigin);

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        `<Repository name="project" url=${JSON.stringify(launchOrigin)}>`,
        "",
        '<Git.Switch branch="lexical-push" />',
        "",
        "```sh exec",
        "set -eu",
        "git init -q -b nested-main nested",
        "git -C nested -c user.name=N -c user.email=n@example.invalid commit -q --allow-empty -m n",
        `git -C nested remote add origin ${JSON.stringify(nestedOrigin)}`,
        "```",
        "",
        '<Dir path="nested">',
        "<Git.Push />",
        "</Dir>",
        "",
        "</Repository>",
        "",
      ].join("\n"),
      execution("d5"),
    );

    expect(ran.outcome?.ok ? "ok" : errorText(failure(ran))).toBe("ok");
    // The managed checkout's branch went to the Repository's origin; the nested
    // repository and its origin were not what the Repository in scope names.
    expect(yield* bareRef(root, launchOrigin, "lexical-push")).toBe(seed);
    expect(yield* bareRefs(root, nestedOrigin)).toBe("");
  });

  it("D6: a Dir into a Worktree this entry selected acts on that selection", function* () {
    const root = yield* useRoot();
    const { launch } = yield* useLaunch(root);

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        '<Worktree name="wt" branch="wt-branch" as="wt" />',
        "",
        "<Dir path={wt}>",
        '<Git.Switch branch="wt-next" />',
        "</Dir>",
        "",
        "<Dir path={wt}>",
        '<Git.Switch branch="wt-third" />',
        "</Dir>",
        "",
      ].join("\n"),
      execution("d6"),
    );

    expect(ran.outcome?.ok).toBe(true);
    const switches = ran.events.flatMap((event) =>
      event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT
        ? [JSON.stringify(event.result)]
        : [],
    );
    expect(switches).toHaveLength(2);
    // Under the Worktree's own name, both times: an unheld selection of the same
    // checkout would have answered with no Worktree name, and replaced the
    // routing the second Switch reaches.
    for (const recorded of switches) {
      expect(recorded).toContain('"worktreeName":"wt"');
    }
    const worktree = bindings(ran.events)["wt"];
    expect(typeof worktree).toBe("string");
    expect(yield* git(root, String(worktree), "branch", "--show-current")).toBe("wt-third");
    expect(yield* git(root, launch, "branch", "--show-current")).toBe("main");
  });
});
