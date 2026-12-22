/**
 * GitHub project reads inside a workflow run.
 *
 * An ordinary run reads any project its credential reaches. A workflow run reads
 * only the projects `XMD_WORKFLOW_GITHUB_PROJECTS` lists, at the endpoint that
 * configuration names, and refuses `watch`.
 */

import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "@effectionx/process";
import { rm, writeTextFile } from "@effectionx/fs";
import { ensure, resource, until } from "effection";
import type { Operation } from "effection";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { launchEnvironment } from "@executablemd/test-support/launch";
import { hostCommand, workflow } from "../support/command.ts";

const ORG = "https://github.com/orgs/github/projects/4247";
const USER = "https://github.com/users/octocat/projects/7";
const FIELD = { id: 67890, name: "Status", data_type: "single_select" };
const ITEM = { id: 1, content_type: "Issue", fields: [], content: { title: "Ready" } };

interface GitHub {
  readonly endpoint: string;
  readonly requests: string[];
}

function useGitHub(): Operation<GitHub> {
  return resource(function* (provide) {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      response.end(JSON.stringify(path.endsWith("/fields") ? [FIELD] : [ITEM]));
    });
    yield* ensure(function* () {
      server.closeAllConnections();
      yield* until(new Promise<void>((resolve) => server.close(() => resolve())));
    });
    yield* until(new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP listener");
    }
    yield* provide({ endpoint: `http://127.0.0.1:${address.port}`, requests });
  });
}

describe("GitHub project reads in a workflow run", () => {
  it("reads a listed project, refuses an unlisted one and refuses watch", function* () {
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd-workflow-projects-")));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const { endpoint, requests } = yield* useGitHub();

    yield* writeTextFile(
      join(root, "items.md"),
      `<Project.Items url="${ORG}" as="items" />\n\n<Json value={items} />\n`,
    );
    yield* writeTextFile(
      join(root, "fields.md"),
      `<Project.Fields url="${ORG}" as="fields" />\n\n<Json value={fields} />\n`,
    );
    yield* writeTextFile(
      join(root, "watch.md"),
      `<Project.Items url="${ORG}" watch as="items" />\n`,
    );

    const start = (definition: string, configuration?: string) => {
      const { command, arguments: args } = hostCommand(workflow("start", { definition }));
      return exec(command, {
        arguments: args,
        cwd: root,
        env: launchEnvironment({
          HOME: root,
          GH_TOKEN: "projects-read-test-token",
          XMD_WORKFLOW_RUNS: join(root, "runs"),
          ...(configuration === undefined ? {} : { XMD_WORKFLOW_GITHUB_PROJECTS: configuration }),
        }),
      });
    };

    for (const configuration of [undefined, JSON.stringify({ allowed: [USER], endpoint })]) {
      for (const [file, component] of [
        ["items.md", "Project.Items"],
        ["fields.md", "Project.Fields"],
      ] as const) {
        const refused = yield* start(file, configuration).join();
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain(
          `<${component}> URL must be listed in XMD_WORKFLOW_GITHUB_PROJECTS`,
        );
      }
    }
    expect(requests).toEqual([]);

    const allowed = JSON.stringify({ allowed: [ORG], endpoint });
    expect(JSON.parse((yield* start("fields.md", allowed).expect()).stdout)).toEqual([FIELD]);
    expect(JSON.parse((yield* start("items.md", allowed).expect()).stdout)).toEqual([ITEM]);
    expect(requests.map((request) => request.split("?")[0])).toEqual([
      "GET /orgs/github/projectsV2/4247/fields",
      "GET /orgs/github/projectsV2/4247/items",
    ]);

    const watched = yield* start("watch.md", allowed).join();
    expect(watched.code).toBe(1);
    expect(watched.stderr).toContain("watch requires a REPL entry");
    expect(requests).toHaveLength(2);
  });
});
