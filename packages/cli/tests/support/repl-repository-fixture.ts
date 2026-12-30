import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";
import { ensure, resource, scoped, until } from "effection";
import type { Operation, Result } from "effection";
import { rm } from "@effectionx/fs";
import { appendFile, open, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { parseReplLocalRecord } from "../../src/repl/repositories/records.ts";
import { Execution } from "@executablemd/core/api";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { ordinaryGeneratedSelection } from "../../src/evaluation-profile.ts";
import { useReplRepositoryRecording } from "../../src/repl/repositories/deno/provider.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { runGit } from "../support/fixture-git.ts";
import { gitPlugin } from "@executablemd/git";
import { replRepositoryPlugin } from "../../src/repl/repositories/plugin.ts";
import { ReplHost } from "../../src/repl/host.ts";
import { submitReplEntry } from "../../src/repl/session.ts";
import type { ReplSession } from "../../src/repl/session.ts";
import { projectRepl } from "../../src/repl/model.ts";
import type { ReplExecution } from "../../src/repl/journal.ts";
import type { ReplModel } from "../../src/repl/model.ts";
import type { Json } from "@executablemd/core";
import { captureReplEntry } from "../fixtures/repl/failure-journal.ts";

export { captureReplEntry };
export type Fixture = {
  readonly root: string;
  readonly checkout: string;
};

export function* replInstallations(): Operation<readonly ExecutionInstallation[]> {
  const bundled = replRepositoryPlugin(gitPlugin);
  const install = bundled.install;
  if (install === undefined) {
    throw new Error("the bundled Plugin installs nothing");
  }
  const installed = yield* install.call(bundled, { command: "repl", args: [] });
  if (installed === undefined) {
    throw new Error("the bundled Plugin declared nothing for the repl command");
  }
  return [{ admissions: [...(installed.admissions ?? [])] }];
}

export function useFixture(): Operation<Fixture> {
  return resource<Fixture>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-cli-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const checkout = join(root, "checkout");
    yield* runGit(root, ["init", "-b", "main", checkout], { home: root });
    yield* until(writeFile(join(checkout, "seed.md"), "seed\n"));
    yield* provide({ root, checkout });
  });
}

export function useNodeReplHost(name: string): Operation<void> {
  return ReplHost.around(
    {
      // deno-lint-ignore require-yield
      *identify(): Operation<string> {
        return name;
      },
      *createExclusive([path]): Operation<void> {
        const handle = yield* until(open(path, "wx"));
        yield* until(handle.close());
      },
      *appendRecord([path, record]: [string, string]): Operation<void> {
        yield* until(appendFile(path, record));
      },
    },
    { at: "min" },
  );
}

export function useWorkingDirectory(directory: string): Operation<void> {
  return API.Env.around(
    {
      // deno-lint-ignore require-yield
      *cwd(): Operation<string> {
        return directory;
      },
    },
    { at: "min" },
  );
}

export interface Counted {
  initialized: number;
}

export function* useCountedRecording(counted: Counted, root: string): Operation<void> {
  yield* Execution.around({
    *init(_args, next): Operation<void> {
      counted.initialized += 1;
      yield* next();
    },
  });
  yield* Execution.around({
    *init(_args, next): Operation<void> {
      yield* useReplRepositoryRecording({
        ...testManagedGitLockOptions(),
        helper: SUITE_HELPER,
        root,
      });
      yield* next();
    },
  });
}

export const SUITE_HELPER: HelperAssembly = Object.freeze({
  runtime: "source",
  platform: "unix",
  execPath: "/nonexistent/xmd",
});

export function managedRoot(fixture: Fixture): string {
  return join(fixture.root, "repositories");
}

export function* useOrigin(fixture: Fixture): Operation<string> {
  const origin = join(fixture.root, "origin");
  yield* runGit(fixture.root, ["init", "-b", "main", origin], { home: fixture.root });
  yield* until(writeFile(join(origin, "README.md"), "origin\n"));
  yield* runGit(origin, ["add", "README.md"], { home: fixture.root });
  yield* runGit(origin, ["commit", "-m", "first"], { home: fixture.root });
  return origin;
}

export function execution(events: readonly DurableEvent[] = []): ReplExecution {
  return { id: "execution-1", stream: new InMemoryStream([...events]) };
}

export function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

export function* waitForQuestion(session: ReplSession): Operation<void> {
  const changes = yield* session.elicitation.changes;
  if (session.elicitation.pending !== undefined) {
    return;
  }
  yield* changes.next();
}

export function recordedText(event: DurableEvent | undefined): string | undefined {
  if (event?.type !== "yield" || event.result.status !== "ok") {
    return undefined;
  }
  const record = parseReplLocalRecord(event.result.value);
  const recorded = record?.outcome.ok === true ? record.outcome.value : undefined;
  return typeof recorded === "string" ? recorded : undefined;
}

export function recordsOf(events: readonly DurableEvent[], type: string): readonly DurableEvent[] {
  return events.filter((event) => event.type === "yield" && event.description.type === type);
}

export function projected(events: readonly DurableEvent[]): ReplModel {
  const result = projectRepl(events);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

export function value(bindings: readonly { name: string; value: Json }[], name: string): Json {
  const found = bindings.find((binding) => binding.name === name);
  if (found === undefined) {
    throw new Error(`these bindings hold ${bindings.map((one) => one.name).join(", ")}`);
  }
  return found.value;
}

export function* submit(
  fixture: Fixture,
  source: string,
  run: ReplExecution,
  counted?: Counted,
): Operation<readonly DurableEvent[]> {
  return yield* scoped(function* () {
    yield* useNodeReplHost("execution-1");
    yield* useHostFiles();
    yield* useWorkingDirectory(fixture.checkout);
    const installations = yield* replInstallations();
    if (counted !== undefined) {
      yield* useCountedRecording(counted, managedRoot(fixture));
    }
    const session = opened(
      yield* submitReplEntry({
        execution: run,
        source,
        installations,
        generated: ordinaryGeneratedSelection(),
      }),
    );
    yield* session.join();
    return yield* run.stream.readAll();
  });
}
