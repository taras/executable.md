import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { join } from "node:path";
import { exec } from "@effectionx/process";
import { readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { cliCommand, launchEnvironment } from "@executablemd/test-support/launch";
import { expect } from "@executablemd/test-support/expect";
import { collect } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { useCompositionComponents } from "@executablemd/git";
import { PullRequestWatchClock } from "@executablemd/git/api";
import { ProjectGitHubSource } from "@executablemd/git/deno";
import { API, hostFilesHandler } from "@executablemd/runtime";
import { ensure, scoped, spawn, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { ORG, USER, ENDPOINT, ISSUE, attributes } from "./support/repl-project-items-fixtures.ts";
import { replRepositoryInstallation } from "../src/repl/repositories/deno/provider.ts";

const QUERY = "is:issue is:open status:Ready no:assignee";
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

function* fixture(answer: Answer, baseUrl?: string) {
  const root = yield* until(mkdtemp(join(tmpdir(), "xmd-project-items-")));
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  const calls: URL[] = [];
  let opens = 0;
  let credentials = 0;
  let closed = 0;
  const source: Parameters<typeof ProjectGitHubSource.set>[0] = (endpoint = ENDPOINT) => ({
    endpoint,
    *open() {
      opens += 1;
      yield* ensure(() => {
        closed += 1;
      });
      return {
        endpoint,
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
          expect(url.origin).toBe(new URL(endpoint).origin);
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
    closed: () => closed,
    credentials: () => credentials,
    run(
      markup: string,
      stream = new InMemoryStream(),
      component = "Project.Items",
    ): Operation<string> {
      return scoped(function* () {
        yield* writeTextFile(path, `<${component} ${markup} />\n\n<Json value={result} />\n`);
        yield* API.Env.around({
          *cwd() {
            return root;
          },
          *env([name]) {
            if (name === "XMD_WORKFLOW_GITHUB_PROJECTS") {
              return JSON.stringify({ allowed: ["https://github.com/orgs/elsewhere/projects/1"] });
            }
            return name === "XMD_REPL_GITHUB_BASE_URL" ? baseUrl : undefined;
          },
        });
        yield* API.Files.around({
          checkFilePath: ([input]) => files.checkFilePath(input),
          readTextFile: ([input]) => files.readTextFile(input),
        });
        yield* useCompositionComponents();
        yield* ProjectGitHubSource.set(source);
        const installation = yield* replRepositoryInstallation("project-items-entry");
        try {
          return String(yield* collect(yield* executeInstalled({ path, stream }, [installation])));
        } catch (error) {
          return String(error);
        }
      });
    },
  };
}

function rendered(output: string): unknown {
  return JSON.parse(output);
}

describe("Project.Items in a REPL entry", () => {
  it("binds all accessible item kinds from a user project, including another repository", function* () {
    const host = yield* fixture(function* (url) {
      if (url.searchParams.has("after")) {
        return page([PULL, DRAFT]);
      }
      return page(
        [ISSUE],
        `<${ENDPOINT}/users/583231/projectsV2/7/items?per_page=100&after=two>; rel="next"`,
      );
    });
    expect(rendered(yield* host.run(attributes(USER)))).toEqual([ISSUE, PULL, DRAFT]);
    expect(host.calls.map((url) => url.pathname)).toEqual(
      Array(2).fill("/users/octocat/projectsV2/7/items"),
    );
    expect(host.calls[0]?.searchParams.has("q")).toBe(false);
  });

  it("binds an empty array after a complete snapshot", function* () {
    const host = yield* fixture(function* () {
      return page([]);
    });
    expect(rendered(yield* host.run(attributes(ORG)))).toEqual([]);
    expect(host.calls).toHaveLength(1);
  });

  it("passes the configured endpoint to the scoped override and leaves the context unset outside the entry", function* () {
    expect(yield* ProjectGitHubSource.get()).toBeUndefined();
    const host = yield* fixture(function* () {
      return page([]);
    }, "https://projects.example.test/api/");
    expect(rendered(yield* host.run(attributes(ORG)))).toEqual([]);
    expect(host.calls.map((url) => url.href)).toEqual([
      "https://projects.example.test/api/orgs/github/projectsV2/4247/items?per_page=100",
    ]);
    expect(yield* ProjectGitHubSource.get()).toBeUndefined();
  });

  for (const watch of [false, true]) {
    it(`reads a later-page match and restores the acknowledged ${watch ? "watch" : "snapshot"}`, function* () {
      const host = yield* fixture(function* (url) {
        return url.searchParams.has("after")
          ? page([ISSUE])
          : page(
              [],
              `<${ENDPOINT}/organizations/9919/projectsV2/4247/items?per_page=100&amp;fields=67890,12345&amp;q=${encodeURIComponent(QUERY)}&amp;after=Y3Vyc29yOjI%3D>; rel="next"`,
            );
      });
      const input = attributes(
        ORG.toUpperCase() + "/",
        `query="${QUERY}" fields={[67890, 12345]} ${watch ? "watch" : ""}`,
      );
      const expected = watch ? { outcome: "matched", items: [ISSUE] } : [ISSUE];
      const stream = new InMemoryStream();
      expect(rendered(yield* host.run(input, stream))).toEqual(expected);
      expect(host.calls.map((url) => url.pathname)).toEqual(
        Array(2).fill("/orgs/github/projectsV2/4247/items"),
      );
      expect(host.calls.map((url) => url.searchParams.get("q"))).toEqual([QUERY, QUERY]);
      expect(host.calls.map((url) => url.searchParams.get("fields"))).toEqual([
        "67890,12345",
        "67890,12345",
      ]);
      expect(host.calls.map((url) => url.searchParams.get("after"))).toEqual([
        null,
        "Y3Vyc29yOjI=",
      ]);
      const events = yield* stream.readAll();
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "yield",
          description: expect.objectContaining({
            type: "github_project_items",
            input: expect.objectContaining({ url: ORG }),
          }),
        }),
      );
      const prefix = events.filter(
        (event) => event.type !== "close" || event.coroutineId !== "root",
      );
      expect(prefix.length).toBeLessThan(events.length);
      expect(rendered(yield* host.run(input, new InMemoryStream([...prefix])))).toEqual(expected);
      expect(host.calls).toHaveLength(2);
      expect(host.opens()).toBe(1);
      expect(host.closed()).toBe(1);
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
        : page([ISSUE], nextPage(url, "two"));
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
    expect(host.closed()).toBe(1);
    expect(host.calls).toHaveLength(1);
    const events = yield* stream.readAll();
    expect(
      events.some(
        (event) => event.type === "yield" && event.description.type === "github_project_items",
      ),
    ).toBe(false);
  });

  it("refuses invalid props and project URLs before opening a credential session", function* () {
    const host = yield* fixture(function* () {
      return page([]);
    });
    expect(yield* host.run(attributes(ORG, "timeoutSeconds={3}"))).toContain("requires watch");
    expect(yield* host.run(`url="${ORG}"`)).toContain("as");
    expect(yield* host.run(attributes(ORG + "/views/1"))).toContain("project URL");
    expect(host.opens()).toBe(0);
    expect(host.credentials()).toBe(0);
  });

  it("fails a cursor loop without returning the partial match", function* () {
    const host = yield* fixture(function* (url) {
      return page([ISSUE], nextPage(url, "two"));
    });
    expect(rendered(yield* host.run(attributes(ORG, "watch")))).toEqual({
      outcome: "incomplete",
      reason: "read-error",
      items: [],
    });
    expect(host.calls).toHaveLength(2);
  });

  it("rejects cursor links that change the host, project or filter", function* () {
    for (const changedPart of ["host", "project", "query"]) {
      const host = yield* fixture(function* (url) {
        const changed = new URL(url);
        if (changedPart === "host") {
          changed.hostname = "example.invalid";
        } else if (changedPart === "project") {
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

describe("Project.Fields in a REPL entry", () => {
  const status = {
    id: 67890,
    name: "Status",
    data_type: "single_select",
    options: [{ id: "ready", name: { raw: "Ready", html: "Ready" } }],
  };
  const sprint = {
    id: 12345,
    name: "Sprint",
    data_type: "iteration",
    configuration: { duration: 14 },
  };

  it("restores the complete organization field listing without a new GitHub session", function* () {
    const host = yield* fixture(function* (url) {
      return url.searchParams.has("after")
        ? page([status])
        : page(
            [sprint],
            `<${ENDPOINT}/organizations/9919/projectsV2/4247/fields?per_page=100&amp;after=two>; rel="next"`,
          );
    });
    const stream = new InMemoryStream();
    const run = (recording: InMemoryStream) =>
      host.run(attributes(ORG.toUpperCase() + "/"), recording, "Project.Fields");
    expect(rendered(yield* run(stream))).toEqual([sprint, status]);
    const events = yield* stream.readAll();
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "yield",
        description: expect.objectContaining({
          type: "github_project_fields",
          input: expect.objectContaining({ url: ORG }),
        }),
      }),
    );
    const prefix = events.filter((event) => event.type !== "close" || event.coroutineId !== "root");
    expect(rendered(yield* run(new InMemoryStream([...prefix])))).toEqual([sprint, status]);
    expect(host.calls.map((url) => url.pathname)).toEqual(
      Array(2).fill("/orgs/github/projectsV2/4247/fields"),
    );
    expect(host.opens()).toBe(1);
  });

  it("reads field definitions from a user project", function* () {
    const host = yield* fixture(function* () {
      return page([status]);
    });
    const result = yield* host.run(attributes(USER), new InMemoryStream(), "Project.Fields");
    expect(rendered(result)).toEqual([status]);
    expect(host.calls.map((url) => url.pathname)).toEqual(["/users/octocat/projectsV2/7/fields"]);
  });

  it("fails the snapshot on an HTTP error, malformed field, or cross-resource continuation", function* () {
    for (const failure of ["http", "field", "resource"]) {
      const host = yield* fixture(function* (url) {
        if (url.searchParams.has("after")) {
          return failure === "http"
            ? { status: 503, body: "" }
            : page([{ ...status, id: "67890" }]);
        }
        const next = new URL(url);
        if (failure === "resource") {
          next.pathname = "/users/583231/projectsV2/7/items";
        }
        return page([sprint], nextPage(next, "two"));
      });
      const result = yield* host.run(attributes(USER), new InMemoryStream(), "Project.Fields");
      expect(result).toContain(failure === "http" ? "HTTP 503" : "complete project listing");
      expect(host.calls).toHaveLength(failure === "resource" ? 1 : 2);
    }
  });
});
