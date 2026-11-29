import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { collect } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { useCompositionComponents } from "@executablemd/git";
import { PullRequestWatchClock } from "@executablemd/git/api";
import { API, hostFilesHandler } from "@executablemd/runtime";
import { ensure, scoped, spawn, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import {
  replRepositoryInstallation,
  type ReplRecordingOptions,
} from "../src/repl/repositories/deno/provider.ts";

const ORG = "https://github.com/orgs/acme/projects/7";
const USER = "https://github.com/users/octocat/projects/7";
const QUERY = "is:issue is:open status:Ready no:assignee";
const ENDPOINT = "https://api.github.com";
const ISSUE = {
  id: 1,
  content_type: "Issue",
  content: { html_url: "https://github.com/elsewhere/other-repo/issues/9", title: "Ready" },
};
const PULL = { id: 2, content_type: "PullRequest", content: { title: "Pull request" } };
const DRAFT = { id: 3, content_type: "DraftIssue", content: { title: "Draft" } };

function page(items: unknown[], link?: string): { status: number; body: string; link?: string } {
  return { status: 200, body: JSON.stringify(items), link };
}

function nextPage(url: URL, cursor: string) {
  const next = new URL(url);
  next.searchParams.set("after", cursor);
  return `<${next.href}>; rel="next"`;
}

type Answer = (url: URL) => Operation<ReturnType<typeof page>>;

function* fixture(answer: Answer) {
  const root = yield* until(mkdtemp(join(tmpdir(), "xmd-project-items-")));
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  const calls: URL[] = [];
  let opens = 0;
  let credentials = 0;
  const source: ReplRecordingOptions["projectItemsSource"] = () => ({
    endpoint: ENDPOINT,
    *open() {
      opens += 1;
      return {
        endpoint: ENDPOINT,
        *token() {
          credentials += 1;
          return "projects-read-test-token";
        },
        *send(request) {
          expect(request.method).toBe("GET");
          expect(request.redirect).toBe("error");
          expect(request.headers.Authorization).toBe("Bearer projects-read-test-token");
          expect(request.headers["X-GitHub-Api-Version"]).toBe("2026-03-10");
          const url = new URL(request.url);
          expect(url.origin).toBe(ENDPOINT);
          calls.push(url);
          return yield* answer(url);
        },
      };
    },
  });
  const files = hostFilesHandler();
  const path = join(root, "entry.md");
  return {
    calls,
    opens: () => opens,
    credentials: () => credentials,
    run(markup: string, stream = new InMemoryStream(), allowed = [ORG, USER]): Operation<string> {
      return scoped(function* () {
        yield* writeTextFile(path, `<Project.Items ${markup} />\n\n<Json value={result} />\n`);
        yield* API.Env.around({
          *cwd() {
            return root;
          },
          *env([name], next) {
            if (name === "XMD_REPL_GITHUB_PROJECTS") {
              return JSON.stringify(allowed);
            }
            return yield* next(name);
          },
        });
        yield* API.Files.around({
          checkFilePath: ([input]) => files.checkFilePath(input),
          readTextFile: ([input]) => files.readTextFile(input),
        });
        yield* useCompositionComponents();
        const installation = yield* replRepositoryInstallation("project-items-entry", {
          projectItemsSource: source,
        });
        try {
          return String(yield* collect(yield* executeInstalled({ path, stream }, [installation])));
        } catch (error) {
          return String(error);
        }
      });
    },
  };
}

function attributes(url: string, extra = "") {
  return `url="${url}" as="result" ${extra}`;
}

function rendered(output: string): unknown {
  return JSON.parse(output);
}

describe("Project.Items in a REPL entry", () => {
  it("binds all accessible item kinds from a user project, including another repository", function* () {
    const host = yield* fixture(function* () {
      return page([ISSUE, PULL, DRAFT]);
    });
    expect(rendered(yield* host.run(attributes(USER)))).toEqual([ISSUE, PULL, DRAFT]);
    expect(host.calls.map((url) => url.pathname)).toEqual(["/users/octocat/projectsV2/7/items"]);
    expect(host.calls[0]?.searchParams.has("q")).toBe(false);
  });

  it("binds an empty array after a complete snapshot", function* () {
    const host = yield* fixture(function* () {
      return page([]);
    });
    expect(rendered(yield* host.run(attributes(ORG)))).toEqual([]);
    expect(host.calls).toHaveLength(1);
  });

  for (const watch of [false, true]) {
    it(`reads a later-page match and restores the acknowledged ${watch ? "watch" : "snapshot"}`, function* () {
      const host = yield* fixture(function* (url) {
        return url.searchParams.has("after") ? page([ISSUE]) : page([], nextPage(url, "two"));
      });
      const input = attributes(ORG, `query="${QUERY}" ${watch ? "watch" : ""}`);
      const expected = watch ? { outcome: "matched", items: [ISSUE] } : [ISSUE];
      const stream = new InMemoryStream();
      expect(rendered(yield* host.run(input, stream))).toEqual(expected);
      expect(host.calls.map((url) => url.pathname)).toEqual(
        Array(2).fill("/orgs/acme/projectsV2/7/items"),
      );
      expect(host.calls.map((url) => url.searchParams.get("q"))).toEqual([QUERY, QUERY]);
      const events = yield* stream.readAll();
      const prefix = events.filter(
        (event) => event.type !== "close" || event.coroutineId !== "root",
      );
      expect(prefix.length).toBeLessThan(events.length);
      expect(rendered(yield* host.run(input, new InMemoryStream([...prefix])))).toEqual(expected);
      expect(host.calls).toHaveLength(2);
      expect(host.opens()).toBe(1);
    });
  }

  it("keeps the same entry waiting until a later observation matches", function* () {
    let items: unknown[] = [];
    const waiting = withResolvers<number>();
    const tick = withResolvers<void>();
    yield* PullRequestWatchClock.around({
      *sleep([ms]) {
        waiting.resolve(ms);
        yield* tick.operation;
      },
    });
    const host = yield* fixture(function* () {
      return page(items);
    });
    const task = yield* spawn(() => host.run(attributes(ORG, `query="${QUERY}" watch`)));
    expect(yield* waiting.operation).toBe(10_000);
    expect(host.calls).toHaveLength(1);
    items = [ISSUE];
    tick.resolve();
    expect(rendered(yield* task)).toEqual({ outcome: "matched", items: [ISSUE] });
    expect(host.calls).toHaveLength(2);
    expect(host.opens()).toBe(1);
  });

  it("reports a failed later page and refuses a partial snapshot", function* () {
    const host = yield* fixture(function* (url) {
      return url.searchParams.has("after")
        ? { status: 503, body: "" }
        : page([], nextPage(url, "two"));
    });
    expect(rendered(yield* host.run(attributes(ORG, "watch")))).toEqual({
      outcome: "incomplete",
      reason: "read-error",
      items: [],
    });
    expect(yield* host.run(attributes(ORG))).toContain("HTTP 503");
    expect(host.calls).toHaveLength(4);
  });

  it("stops an in-flight read at the deadline and binds timeout", function* () {
    const waiting = withResolvers<number>();
    const tick = withResolvers<void>();
    const reading = withResolvers<void>();
    let now = 0;
    let released = false;
    yield* PullRequestWatchClock.around({
      *now() {
        return now;
      },
      *sleep([ms]) {
        waiting.resolve(ms);
        yield* tick.operation;
      },
    });
    const host = yield* fixture(function* () {
      yield* ensure(() => {
        released = true;
      });
      reading.resolve();
      yield* suspend();
      return page([]);
    });
    const task = yield* spawn(() => host.run(attributes(ORG, "watch timeoutSeconds={0.5}")));
    yield* reading.operation;
    expect(yield* waiting.operation).toBe(500);
    now = 500;
    tick.resolve();
    expect(rendered(yield* task)).toEqual({ outcome: "incomplete", reason: "timeout", items: [] });
    expect(released).toBe(true);
  });

  it("cancels pending polling without acknowledging a result", function* () {
    const waiting = withResolvers<void>();
    let released = false;
    yield* PullRequestWatchClock.around({
      *sleep() {
        yield* ensure(() => {
          released = true;
        });
        waiting.resolve();
        yield* suspend();
      },
    });
    const host = yield* fixture(function* () {
      return page([]);
    });
    const stream = new InMemoryStream();
    const task = yield* spawn(() => host.run(attributes(ORG, "watch"), stream));
    yield* waiting.operation;
    yield* task.halt();
    expect(released).toBe(true);
    expect(host.calls).toHaveLength(1);
    const events = yield* stream.readAll();
    expect(
      events.some(
        (event) => event.type === "yield" && event.description.type === "github_project_items",
      ),
    ).toBe(false);
  });

  it("refuses invalid props and unlisted projects before opening a credential session", function* () {
    const host = yield* fixture(function* () {
      return page([]);
    });
    expect(yield* host.run(attributes(ORG), new InMemoryStream(), [USER])).toContain(
      "must be listed",
    );
    expect(yield* host.run(attributes(ORG, "timeoutSeconds={3}"))).toContain("requires watch");
    expect(yield* host.run(`url="${ORG}"`)).toContain("as");
    expect(yield* host.run(attributes(ORG + "/views/1"))).toContain("project URL");
    expect(host.opens()).toBe(0);
    expect(host.credentials()).toBe(0);
  });

  it("rejects cursor links that change the project or filter", function* () {
    for (const changedPart of ["project", "query"]) {
      const host = yield* fixture(function* (url) {
        const changed = new URL(url);
        if (changedPart === "project") {
          changed.pathname = "/orgs/acme/projectsV2/8/items";
        } else {
          changed.searchParams.set("q", "is:pr");
        }
        return page([], nextPage(changed, "two"));
      });
      expect(rendered(yield* host.run(attributes(ORG, `query="${QUERY}" watch`)))).toEqual({
        outcome: "incomplete",
        reason: "read-error",
        items: [],
      });
      expect(host.calls).toHaveLength(1);
    }
  });
});
