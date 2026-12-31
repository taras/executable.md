import { ProjectGitHubSource } from "@executablemd/git/deno";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { join } from "node:path";
import { exec } from "@effectionx/process";
import { readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import {
  cliCommand,
  cliRuntime,
  launchEnvironment,
  shellQuote,
} from "@executablemd/test-support/launch";
import { expect } from "@executablemd/test-support/expect";
import { ensure, until } from "effection";
import { ENDPOINT, ISSUE, ORG, USER, attributes } from "./support/repl-project-items-fixtures.ts";

describe("GitHub project reads in the shipped command", () => {
  it("uses the private fallback for ordinary runs, whatever the project list says", function* () {
    expect(ProjectGitHubSource.defaultValue).toBeUndefined();
    expect(yield* ProjectGitHubSource.get()).toBeUndefined();
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd-project-command-")));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const calls: {
      method: string | undefined;
      url: string | undefined;
      auth: string | undefined;
    }[] = [];
    const userStatusId = 98765;
    const server = createServer((request, response) => {
      calls.push({ method: request.method, url: request.url, auth: request.headers.authorization });
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      const url = new URL(request.url ?? "/", ENDPOINT);
      const id = url.pathname.startsWith("/users/") ? userStatusId : 67890;
      response.end(
        JSON.stringify(
          url.pathname.endsWith("/fields")
            ? [{ id, name: "Status", data_type: "single_select" }]
            : [{ ...ISSUE, fields: ISSUE.fields.map((field) => ({ ...field, id })) }],
        ),
      );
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
    const endpoint = `http://127.0.0.1:${address.port}`;
    const env = {
      HOME: root,
      GH_TOKEN: "projects-read-test-token",
    };
    const guide = yield* readTextFile(
      new URL("../../git/src/composition/components.md", import.meta.url).pathname,
    );
    const example = guide
      .split("## Project.Fields")[1]
      ?.split("```")[1]
      ?.replace(/^xmd\n/, "");
    if (!example) {
      throw new Error("Expected the Project.Fields guide example");
    }
    for (const [owner, url] of Object.entries({ org: ORG, user: USER })) {
      yield* writeTextFile(
        join(root, `${owner}.md`),
        example.replace("https://github.com/orgs/acme/projects/7", url) +
          "\n<Json value={items} />\n",
      );
    }
    yield* writeTextFile(
      join(root, "watch.md"),
      `<Project.Items ${attributes(ORG, "watch")} />
`,
    );
    yield* exec("git", { cwd: root, arguments: ["init", "-q"] }).expect();
    yield* exec("git", {
      cwd: root,
      arguments: ["add", "watch.md", "org.md", "user.md"],
    }).expect();
    yield* exec("git", {
      cwd: root,
      arguments: [
        "-c",
        "user.name=Project Test",
        "-c",
        "user.email=project@example.test",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "Define project reads",
      ],
    }).expect();

    const bun = cliRuntime() === "bun";
    const entry = new URL(bun ? "../src/bun.ts" : "../src/deno.ts", import.meta.url);
    const config = new URL("../../../deno.json", import.meta.url);
    const launcher = join(root, "cli.mjs");
    // Keep the shipped command assembly and route its GitHub transport to the fixture.
    yield* writeTextFile(
      launcher,
      `import process from "node:process";
const send = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(input);
  const endpoint = ${JSON.stringify(endpoint)};
  if (process.argv[2] === "run" && url.origin === ${JSON.stringify(ENDPOINT)}) {
    return send(endpoint + url.pathname + url.search, options);
  }
  throw new Error("Unexpected GitHub endpoint: " + url.origin);
};
await import(${JSON.stringify(entry.href)});
`,
    );
    const { command } = cliCommand([]);
    const flags = bun
      ? []
      : ["run", "--quiet", "--allow-all", "--deny-net=api.github.com", "--config", config.pathname];
    const launch = (args: string[], configuration?: string) =>
      exec(shellQuote(command), {
        cwd: root,
        arguments: [...flags, launcher, ...args],
        env: launchEnvironment({
          ...env,
          ...(configuration === undefined ? {} : { XMD_WORKFLOW_GITHUB_PROJECTS: configuration }),
        }),
      });

    const otherProject = JSON.stringify({ allowed: [USER], endpoint });

    for (const configuration of [undefined, otherProject]) {
      const completed = yield* launch(["run", "org.md"], configuration).expect();
      expect(JSON.parse(completed.stdout)).toEqual([ISSUE]);
      expect(calls.splice(0)).toEqual([
        {
          method: "GET",
          url: "/orgs/github/projectsV2/4247/fields?per_page=100",
          auth: "Bearer projects-read-test-token",
        },
        {
          method: "GET",
          url: "/orgs/github/projectsV2/4247/items?per_page=100&fields=67890",
          auth: "Bearer projects-read-test-token",
        },
      ]);
    }

    const completed = yield* launch(["run", "user.md"]).expect();
    expect(JSON.parse(completed.stdout)).toEqual([
      { ...ISSUE, fields: ISSUE.fields.map((field) => ({ ...field, id: userStatusId })) },
    ]);
    expect(calls.splice(0)).toEqual([
      {
        method: "GET",
        url: "/users/octocat/projectsV2/7/fields?per_page=100",
        auth: "Bearer projects-read-test-token",
      },
      {
        method: "GET",
        url: `/users/octocat/projectsV2/7/items?per_page=100&fields=${userStatusId}`,
        auth: "Bearer projects-read-test-token",
      },
    ]);

    const refused = yield* launch(["run", "watch.md"], otherProject).join();
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toContain("watch requires a REPL entry");
    expect(calls).toHaveLength(0);
  });
});
