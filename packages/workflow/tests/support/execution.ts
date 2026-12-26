/**
 * How the test host executes one run's document.
 *
 * `runWorkflow()` takes its document machinery as a parameter. This is that
 * machinery with the components, Plugins and service denial a run's document
 * gets, so a suite observes a run rather than a stand-in for one.
 */

import { forEach } from "@effectionx/stream-helpers";
import { Err, Ok, scoped } from "effection";
import type { Operation, Result } from "effection";
import { agentIdentityComponents } from "@executablemd/agent/host";
import type { Plugin } from "@executablemd/core/api";
import { executeInstalled, useSecretInputs } from "@executablemd/core/host";
import { gitPlugin } from "@executablemd/git";
import { testHarnessInstallation } from "@executablemd/testing";
import { installDocumentComponents } from "../../../cli/src/cli.ts";
import { installPlugins } from "../../../cli/src/plugin-host.ts";
import type { CommandPlugins } from "../../../cli/src/plugin-host.ts";
import { createRunDisplay } from "../../../cli/src/run-display.ts";
import { installRunForms } from "../../../cli/src/run-form.ts";
import { RunTerminal } from "../../../cli/src/run-profile.ts";
import { useWorkflowServiceDenial } from "../../mod.ts";
import { gitHostIdentityAdmission, issueIdentityAdmission } from "../../src/git/identities.ts";
import type { WorkflowExecution } from "../../src/host/workflow.ts";

/** Install the vocabulary a run's document may write. */
export function useRunPlugins(plugins: readonly Plugin[]): Operation<CommandPlugins> {
  return installPlugins([gitPlugin, ...plugins], { command: "run", args: [] });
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
      // delegates outward to the foreground terminal form, and every other one
      // suspends the run.
      const display = createRunDisplay();
      const terminal = yield* RunTerminal.get();
      yield* installRunForms(display, terminal && (() => terminal("stdout")));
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
