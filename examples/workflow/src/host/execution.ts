/**
 * Executing one retained run's document from inside another document.
 *
 * A run is a root execution of its own. The document that starts it has its own
 * components, providers and output, and a run that inherited them would mean
 * something different for every document that resumed it. So a run executes in a
 * scope that descends from nothing, and this module restates in it what the run
 * needs: XMD's components, the Git vocabulary, whatever else the operator
 * selected with `--plugin`, and the directory the caller was standing in.
 */

import { Stdio } from "@effectionx/process";
import { forEach } from "@effectionx/stream-helpers";
import { createScope, ensure, Err, Ok, scoped, useScope } from "effection";
import type { Operation, Result } from "effection";
import { agentIdentityComponents } from "@executablemd/agent/host";
import { compileDataUri } from "@executablemd/core";
import type { Plugin } from "@executablemd/core/api";
import { executeInstalled, useSecretInputs } from "@executablemd/core/host";
import { gitPlugin } from "@executablemd/git";
import { API, cwd } from "@executablemd/runtime";
import { testHarnessInstallation } from "@executablemd/testing";
import { installWebElicitation } from "@executablemd/web";
import { installDocumentComponents } from "../../../../packages/cli/src/cli.ts";
import { installPlugins } from "../../../../packages/cli/src/plugin-host.ts";
import type { CommandPlugins } from "../../../../packages/cli/src/plugin-host.ts";
import { useWorkflowServiceDenial } from "../../mod.ts";
import { gitHostIdentityAdmission, issueIdentityAdmission } from "../git/identities.ts";
import type { WorkflowExecution } from "./workflow.ts";

/** What the command that hosts a run states about itself. */
export interface RunProfile {
  /** The Plugins a run installs for itself, beside the Git vocabulary. */
  readonly plugins: readonly Plugin[];
  /** The argv those Plugins are told about. */
  readonly args: readonly string[];
}

/**
 * Run `body` in a scope that inherits nothing from the calling document.
 *
 * The caller still owns it: halting the calling component halts the body and
 * waits for its teardown.
 */
export function* inIsolation<T>(body: () => Operation<T>): Operation<T> {
  const directory = yield* cwd();
  const command = yield* API.Env.operations.command([]);
  return yield* scoped(function* () {
    // What a run's commands print is displayed by the calling document's
    // command, which is the one that knows whether standard output is free.
    const caller = yield* useScope();
    const [isolated, destroy] = createScope();
    yield* ensure(() => destroy());
    return yield* isolated.run(function* () {
      yield* Stdio.around(
        {
          *stdout([bytes]) {
            yield* caller.run(() => Stdio.operations.stdout(bytes));
          },
          *stderr([bytes]) {
            yield* caller.run(() => Stdio.operations.stderr(bytes));
          },
        },
        { at: "min" },
      );
      yield* API.Env.around(
        {
          // deno-lint-ignore require-yield
          *cwd(): Operation<string> {
            return directory;
          },
          // deno-lint-ignore require-yield
          *command([args = []]) {
            return [...command, ...args];
          },
          *compile([source, options]) {
            return yield* compileDataUri(source, options);
          },
        },
        { at: "min" },
      );
      return yield* body();
    });
  });
}

/** Install the vocabulary a run's document may write. */
export function useRunPlugins(profile: RunProfile): Operation<CommandPlugins> {
  return installPlugins([gitPlugin, ...profile.plugins], { command: "run", args: profile.args });
}

/**
 * Execute one run's document, handing `output` each piece it renders as it
 * renders it. A run that suspends is halted, so nothing is left to hand over
 * afterwards.
 *
 * The execution's own scope is closed before this answers, so a teardown
 * failure is this run's failure.
 */
export function* executeRun(
  execution: WorkflowExecution,
  plugins: CommandPlugins,
  secretDetection: boolean,
  output: (text: string) => void,
): Operation<Result<void>> {
  try {
    return yield* scoped(function* () {
      const privacy = yield* useSecretInputs();
      // Outside the run's suspending adapter: a question that asks for a secret
      // delegates outward to a person, and every other one suspends the run.
      yield* installWebElicitation();
      return yield* execution.around(
        scoped(function* (): Operation<Result<void>> {
          yield* installDocumentComponents({ testing: false }, false);
          yield* useWorkflowServiceDenial();
          const running = yield* executeInstalled(
            {
              ...execution.root,
              stream: execution.stream,
              props: execution.props,
              // A definition is one immutable object. A component search path
              // would read the mutable directory beside it.
              includes: [],
              secretDetection,
              // The run owns its journal, so what its commands printed is part
              // of its history: a resumed run reads it back.
              retainProcessOutput: true,
            },
            [
              ...plugins.installations,
              privacy,
              { admissions: [gitHostIdentityAdmission(), issueIdentityAdmission()] },
              ...execution.installations,
              { components: agentIdentityComponents() },
              testHarnessInstallation(),
            ],
          );
          yield* forEach(function* (chunk: string) {
            if (execution.discardOutput !== true) {
              output(chunk);
            }
          }, running.output);
          const result = yield* running;
          return result.ok ? Ok(undefined) : result;
        }),
      );
    });
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}
