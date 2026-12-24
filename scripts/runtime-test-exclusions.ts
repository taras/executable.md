/**
 * Test files that do not run under a given runtime.
 *
 * Discovery covers `tests/` beneath each workspace member plus `scripts/tests/`,
 * so a new test file there joins all three runtime jobs by default. Staying out
 * of one is a deliberate act, and this file is where that act is recorded and
 * reviewed.
 *
 * `scripts/tests/runtime-exclusions.test.ts` checks that each entry is
 * structurally sound — the path exists, discovery would have found it, it is
 * listed once per runtime, and it carries a reason and an issue. It cannot show
 * that an excluded test has since become portable: nothing re-runs excluded
 * files under Node or Bun. Removing a stale entry stays a manual act, prompted
 * by fixing the linked issue or by re-measuring the corpus.
 */

/** The runtimes the repository's test corpus runs under. */
export type Runtime = "deno" | "node" | "bun";

/** Every supported runtime, in the order reports and measurements visit them. */
export const RUNTIMES: readonly Runtime[] = ["deno", "node", "bun"];

/** `value` as a supported runtime, or `undefined` when it names none. */
export function parseRuntime(value: string): Runtime | undefined {
  return RUNTIMES.find((runtime) => runtime === value);
}

export interface RuntimeExclusion {
  path: string;
  reason: string;
  issue: string;
}

/** Issue #144 is the decision record for excluding a test from a runtime. */
const DERIVED_SCOPE = "https://github.com/taras/executable.md/issues/144";

const DENO_ONLY_TOOLING: RuntimeExclusion[] = [
  {
    path: "packages/cli/tests/agent-usage-calibration.test.ts",
    reason:
      "runs examples/agent-usage/calibrate.ts as `deno run` and its source host as the Deno CLI entrypoint; the subject is that Deno-hosted calibration driver, and the Node and Bun shards have no `deno` on PATH",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/build-npm.test.ts",
    reason:
      "subject is scripts/build-npm.ts, a dnt build that only runs under Deno; the test calls Deno.execPath()",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/cli-npm-bin.test.ts",
    reason:
      "builds the npm package with dnt, which only runs under Deno; the test calls Deno.readTextFileSync",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/documentation-validation.test.ts",
    reason:
      "runs the repository's build gate as a subprocess — `deno run scripts/validate-documentation.ts` — and the Node and Bun shards have no `deno` on PATH, so every case fails with `Executable not found in $PATH`. The subject is the gate, which is a Deno entrypoint; a local Bun run passes only because a developer machine happens to have Deno installed",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/jsr-consumer-documentation.test.ts",
    reason:
      "its subject is the JSR distribution: it runs `deno publish --dry-run` to learn what the publish filter selects, stages exactly those files, and runs a consumer under `deno run` against them. Every step is Deno's own packaging, so there is nothing here a Node or Bun run would be exercising",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/adapter-distribution.test.ts",
    reason:
      "asks each distribution for its module graph through `<execPath> info`, a subcommand only the Deno CLI has — under Node and Bun the same argument vector names a file called `info`; that each distribution *carries* the snapshots is a claim about Deno's own build outputs, and launching from them is Tier EA, which does run under all three",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/adapter-npm-package.test.ts",
    reason:
      "builds packages/acp with dnt before driving the artifact under Node, and that build is spawned as `<execPath> run -A scripts/build-npm.ts` — an argument vector only the Deno CLI understands; the materialization it then proves is covered portably by Tier AM",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/query-distribution.test.ts",
    reason:
      "it is the harness that drives the query engine into every distribution, and the driving is Deno's own: it starts `Deno.execPath()` for the source arm, compiles the host binary through the canonical `compile()`, and builds the CLI's npm closure with dnt before packing and installing it. The Node and Bun consumers it exists to prove are launched by it — source Node through the repository's `tsx` loader, source Bun, and the packed closure under both — so excluding the harness from those runtimes drops none of that consumption. What the engine does inside a document is proven on every runtime by packages/core/tests/query-component.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/cloudflare-dofs-vendor.test.ts",
    reason:
      "runs the no-network vendored-source verifier under the Deno executable against altered temporary snapshots",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "scripts/tests/build-web-client.test.ts",
    reason:
      "subject is scripts/build-web-client.ts, which runs `deno bundle` and calls Deno.execPath()/makeTempFile — Deno-only",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/publishable-membership-agreement.test.ts",
    reason:
      "runs the publish-workflow generator over a fixture workspace by spawning the CLI through Deno.execPath(), which is the only way to exercise an eval block's selection rule (#237); the rule itself is asserted portably by publishedName's cases in version-lockstep.test.ts, and what this adds — that the generator and the release preflight reach that same rule — is Deno's own release tooling",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/tty-preparation.test.ts",
    reason:
      "its subject is scripts/lib/prepare-tty.ts, the setup producer that `deno task deps` runs: it selects the pinned compiler by Deno.build and runs the upstream generator through Deno.execPath(), so by default the module cannot select a compiler under Node or Bun. The same suite hands it the tools of scripts/prepare-tty-bun.ts, whose real Bun run is the standalone-bun job's terminal check. The runtime it produces is exercised under all three by packages/cli/tests/repl-tty-cache.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/tty-distribution.test.ts",
    reason:
      "both distributions it inspects are Deno's own build outputs: it runs `deno publish --dry-run` for the JSR selection and `deno compile` for the canonical binary, through Deno.execPath(); the npm artifact is asserted in scripts/tests/cli-npm-bin.test.ts and the runtime itself under all three by packages/cli/tests/repl-tty-cache.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/prepared-state.test.ts",
    reason:
      "fingerprints a prepared tree and a Deno cache through Deno.readDirSync/lstatSync and asks `deno info` where the caches are — Deno-only",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/release-targets.test.ts",
    reason:
      "reads the release workflow beside the mapping module and asserts Deno task/compile argv; the subject is Deno's own release tooling",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/verify-clean.test.ts",
    reason:
      "imports scripts/verify-clean.ts for the interference proof's ordering, and that module reaches for Deno.env and Deno.execPath at import time; the ordering it asserts is host-neutral but the module carrying it is not",
    issue: "https://github.com/taras/executable.md/issues/279",
  },
  {
    path: "scripts/tests/verify-adapter.test.ts",
    reason:
      "drives the Deno half of `deno task verify` — spool handles through Deno.openSync, real child processes through Deno.execPath(), and a fingerprint built on Deno.lstatSync/readLinkSync; the coordinator it serves is covered portably by verify-coordinator.test.ts",
    issue: "https://github.com/taras/executable.md/issues/279",
  },
  {
    path: "scripts/tests/shard-execution.test.ts",
    reason:
      "runs a shard against a temporary Deno workspace through real `deno test` children, and kills one mid-run to prove the process group goes with it; Bun's job installs no Deno at all, and the ordering and argument-vector half of the same contract is scripts/tests/runtime-tests.test.ts",
    issue: "https://github.com/taras/executable.md/issues/280",
  },
  {
    path: "scripts/tests/measure-test-weights.test.ts",
    reason:
      "runs `deno task weights:measure` itself through Deno.execPath() with an environment of its own, to prove the command refuses incomplete provenance before it starts a test process; the portable half — the weights parser, the environment refusal and the measurement operation — is scripts/tests/test-weights.test.ts",
    issue: "https://github.com/taras/executable.md/issues/280",
  },
  {
    path: "scripts/tests/frozen-entry.test.ts",
    reason:
      "runs `deno task` against a copy of the working tree with Deno.execPath(); the tasks under test are Deno's",
    issue: DERIVED_SCOPE,
  },
  {
    path: "scripts/tests/readme-targets.test.ts",
    reason:
      "runs the repository's own README through the source CLI with Deno.execPath() and a temporary `deno` shim; the subject is this Deno task graph, and the portable target mechanism is covered by Tier CT",
    issue: "https://github.com/taras/executable.md/issues/414",
  },
  {
    path: "scripts/tests/publish-workflow-generator.test.ts",
    reason:
      "runs scripts/gen-publish-workflow.md through the xmd CLI with Deno.execPath(); the document is executed by Deno only",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workflow-run-storage.test.ts",
    reason:
      "the subject is the Deno workflow-run storage adapter, which opens `node:sqlite` — available unflagged under Deno, and behind --experimental-sqlite on Node 22. The provider-neutral contracts it sits on are covered portably by workflow-definition.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workflow-run-journal.test.ts",
    reason:
      "the same Deno storage adapter, plus a restart proof that relaunches the run under the Deno executable; `node:sqlite` is behind --experimental-sqlite on Node 22",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workspace-root.test.ts",
    reason:
      "exercises the Deno-private authoritative DOFS/SQLite adapter through node:sqlite, which remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/workflow/tests/workspace-root-restoration.test.ts",
    reason:
      "restores and corrupts real Deno-owned node:sqlite WorkflowRun databases; the provider mechanics are intentionally runtime-specific",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/workflow/tests/workspace-transaction.test.ts",
    reason:
      "exercises Deno-private node:sqlite transaction identities and real SQLite savepoint failure behavior; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/core/tests/syntax-loaded-copy.test.ts",
    reason:
      "builds the second copy of the protected-component module with `deno bundle`, which is Deno's; the witness comparison and the private body table it proves are runtime-neutral and are also covered by syntax-component.test.ts under all three",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/acp/tests/loaded-copy.test.ts",
    reason:
      "builds the second copy of the Agent package's session setup machinery with `deno bundle`, which is Deno's, and drives the real ACP provider against it; the classification it proves — a resolved Session is recognized by its public data and everything else is handed to the delivered coordinator — is runtime-neutral and the same dispatch is exercised on every runtime by packages/acp/tests/provider.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/agent/tests/package-graph.test.ts",
    reason:
      "reads each public Core entry's resolved module graph through `deno info --json`, which is Deno's resolver; the namespace, manifest and Core-only execution halves of the same boundary run under all three in package-boundary.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/agent/tests/agent-session-use-loaded-copy.test.ts",
    reason:
      "builds the second copy of the Session-use module with `deno bundle`, which is Deno's; the refusal it proves — a claim without this copy's authority answers nothing — is runtime-neutral and is also covered for rebuilt, copied and foreign-installation values by agent-session-use.test.ts under all three",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/core/tests/loaded-copy-files.test.ts",
    reason:
      "builds the second copy of the runtime's Files module with `deno bundle`, which is Deno's; the structural recognition it proves is runtime-neutral and is also covered by fatal-cause.test.ts under all three",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workspace-effect-transaction.test.ts",
    reason:
      "proves Deno-private atomic Workspace coordination against the authoritative node:sqlite and DOFS adapter; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/workflow/tests/workspace-effect-loaded-copy.test.ts",
    reason:
      "creates and imports a physical temporary copy of the Workspace modules through Deno.makeTempDir and the Deno module loader",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/workflow/tests/workspace-crash-recovery.test.ts",
    reason:
      "kills real Deno child processes with SIGKILL and reads the recovered node:sqlite WorkflowRun database they leave behind; the children run under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/365",
  },
  {
    path: "packages/cli/tests/github-zero-effect.test.ts",
    reason:
      "renders the syntax catalog and validates a Plan draft through the CLI's own surfaces, which reach the native Git provider in `@executablemd/git/deno` that only Deno and the compiled binary install. The adapters' own activation ordering, and every refusal before configuration, are proven portably in packages/git/tests/github-activation.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/git/github-workflow-activation.test.ts",
    reason:
      "assembles the real ordinary-run profile and executes a retained source-bundle run through the real workflow host, which reaches its storage adapter and so `node:sqlite` — absent from Bun and behind --experimental-sqlite on Node 22. What is lost is only the assembled-profile reading: the adapters' own activation ordering, and every refusal before configuration, are proven portably in github-activation.test.ts, which runs on all three runtimes",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/git/tests/public-entrypoint.test.ts",
    reason:
      "both of its cases import `@executablemd/git` and `@executablemd/git/deno` to read what the entrypoint actually publishes, and that entrypoint is the Deno provider. What is lost is only the runtime-namespace reading: the same two entrypoints are read as source by module-partition.test.ts, which also reads both manifest export maps and runs on all three runtimes",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/git/ambient-authentication.test.ts",
    reason:
      "drives the Deno host adapter's HTTP credential acquisition against a real node:sqlite WorkflowRun database, a real `git` subprocess and a provider-owned helper the Deno source assembly launches; the adapter, the store and the helper are all the Deno one by design",
    issue: "https://github.com/taras/executable.md/issues/522",
  },
  {
    path: "packages/workflow/tests/public-entrypoint.test.ts",
    reason:
      "imports the Deno entrypoint to inventory what it publishes, which reaches the node:sqlite run store on load, and spawns a Deno subprocess to attempt the exploit; both the surface under test and the probe are Deno's",
    issue: "https://github.com/taras/executable.md/issues/522",
  },
  {
    path: "packages/git/tests/credential-helper.test.ts",
    reason:
      "runs the provider-owned credential helper through the Deno source launcher and drives `git credential fill` against isolated fixture homes; the helper mode is dispatched by the Deno entrypoints and has no Node or Bun assembly yet",
    issue: "https://github.com/taras/executable.md/issues/522",
  },
  {
    path: "packages/workflow/tests/git/repository-components.test.ts",
    reason:
      "drives <Repository> and <Dir> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/repository-storage.test.ts",
    reason:
      "clones local bare repositories with a real `git` into the Deno DOFS Workspace and reads the retained node:sqlite rows back; the provider is the Deno one by design",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/repository-replay.test.ts",
    reason:
      "replays a partial node:sqlite WorkflowRun after deleting the remote and every host materialization, and halts a real blocked `git` child; both the store and the subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/repository-materialization.test.ts",
    reason:
      "exports retained checkouts to host directories and links their roots at external clones, against a real node:sqlite WorkflowRun database",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/materialization.test.ts",
    reason:
      "drives <Repository>, <Worktree> and <Dir> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/worktree-replay.test.ts",
    reason:
      "substitutes a Worktree's retained checkout through the Deno DOFS Workspace and reads it back with a real `git`; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/git/git-add.test.ts",
    reason:
      "drives <Git.Add> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess, and imports a physical copy of the Api module through the Deno module loader; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-add-durability.test.ts",
    reason:
      "replays and cancels a staging against a real node:sqlite WorkflowRun database and halts a real blocked `git` child; both the store and the subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-add-crash.test.ts",
    reason:
      "kills a real Deno child with SIGKILL mid-staging and reads the recovered node:sqlite WorkflowRun database it leaves behind; the child runs under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-commit.test.ts",
    reason:
      "drives <Git.Commit> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess that receives its message on standard input; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-commit-durability.test.ts",
    reason:
      "replays and cancels a commit against a real node:sqlite WorkflowRun database and halts a real blocked `git` child; both the store and the subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-commit-crash.test.ts",
    reason:
      "kills a real Deno child with SIGKILL mid-commit and reads the recovered node:sqlite WorkflowRun database it leaves behind; the child runs under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-push.test.ts",
    reason:
      "drives <Git.Push> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter, a real local bare remote and a real `git` subprocess that observes and pushes; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/370",
  },
  {
    path: "packages/workflow/tests/git/git-push-durability.test.ts",
    reason:
      "replays and cancels a push against a real node:sqlite WorkflowRun database, halts a real blocked `git` child and imports a physical copy of the Api module through the Deno module loader; both the store and the subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/370",
  },
  {
    path: "packages/workflow/tests/git/git-push-crash.test.ts",
    reason:
      "kills a real Deno child with SIGKILL after native Git updated the remote and before the result was appended, then reads the recovered node:sqlite WorkflowRun database it leaves behind; the child runs under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/370",
  },
  {
    path: "packages/workflow/tests/git/pull-request.test.ts",
    reason:
      "drives <PullRequest> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter, a real local bare remote and a real `git` subprocess; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/295",
  },
  {
    path: "packages/workflow/tests/git/pull-request-authored-form.test.ts",
    reason:
      "drives both authored <PullRequest> forms against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real local bare remote, and takes the run's advisory lock through the Deno runtime; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/1400",
  },
  {
    path: "packages/workflow/tests/host/explicit-issue-tracker.test.ts",
    reason:
      "starts real runs against a loopback GitHub tracker to show a bare <Issue> needs its <IssueTracker>: the run store needs node:sqlite and the GitHub issue provider exists only on the Deno entrypoints. That the shared <Issue> registration consults no default lives in packages/git/tests/composition-component-binding.test.ts, which runs everywhere",
    issue: "https://github.com/taras/executable.md/issues/1815",
  },
  {
    path: "packages/workflow/tests/host/project-items.test.ts",
    reason:
      "starts real runs against a loopback GitHub and reads their node:sqlite journals: the run host takes its lock through the Deno runtime, so neither Node nor Bun can start a run. The provider-free Project.Items refusal and registration are covered on all runtimes by packages/cli/tests/run-composition.test.ts",
    issue: "https://github.com/taras/executable.md/issues/1552",
  },
  {
    path: "packages/workflow/tests/host/prompt-usage.test.ts",
    reason:
      "publishes a real Prompt into a real node:sqlite WorkflowRun database, whose creation takes a lock through the Deno runtime that neither Node nor Bun has",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/remote-origin.test.ts",
    reason:
      "loads the whole Plugin over HTTP and runs the credential launcher a Deno source host writes; only Deno imports a remote module or runs one by URL, so neither runtime has the case",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/host/pull-request-read-fork.test.ts",
    reason:
      "forks a real run through the compiled CLI against a loopback GitHub, reading the node:sqlite run store the Deno host wrote; the workflow Plugin runs on the Deno entrypoints alone and Bun has no node:sqlite at all",
    issue: "https://github.com/taras/executable.md/issues/576",
  },
  {
    path: "packages/workflow/tests/git/pull-request-read.test.ts",
    reason:
      "drives the three evidence reads against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess, and replays one from the retained journal; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/576",
  },
  {
    path: "packages/workflow/tests/git/pull-request-durability.test.ts",
    reason:
      "replays, damages and cancels a pull request against a real node:sqlite WorkflowRun database and the Deno DOFS Workspace adapter; both the store and the Git subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/295",
  },
  {
    path: "packages/workflow/tests/git/pull-request-crash.test.ts",
    reason:
      "kills a real Deno child with SIGKILL after GitHub answered 201 and before the result was appended, then reads the recovered node:sqlite WorkflowRun database it leaves behind; the child runs under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/295",
  },
  {
    path: "packages/workflow/tests/git/git-switch.test.ts",
    reason:
      "drives <Git.Switch> against a real node:sqlite WorkflowRun database, the Deno DOFS Workspace adapter and a real `git` subprocess, and imports a physical copy of the Api module through the Deno module loader; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-switch-durability.test.ts",
    reason:
      "replays and cancels a switch against a real node:sqlite WorkflowRun database and halts a real blocked `git` child; both the store and the subprocess are the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/git-switch-crash.test.ts",
    reason:
      "kills a real Deno child with SIGKILL mid-switch and reads the recovered node:sqlite WorkflowRun database it leaves behind; the child runs under the Deno executable and node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/294",
  },
  {
    path: "packages/workflow/tests/git/repository-control-plane.test.ts",
    reason:
      "writes Git administration a real `git` then reads, through the Deno DOFS Workspace adapter; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/293",
  },
  {
    path: "packages/workflow/tests/workspace-files.test.ts",
    reason:
      "drives <File> and <Glob> against a real node:sqlite WorkflowRun database through the Deno DOFS Workspace adapter; node:sqlite remains behind --experimental-sqlite on Node 22",
    issue: "https://github.com/taras/executable.md/issues/366",
  },
  {
    path: "packages/workflow/tests/host/workflow-cli.test.ts",
    reason:
      "starts and resumes runs against a real node:sqlite run store, which only the Deno entrypoints open; Bun has no node:sqlite and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/366",
  },
  {
    path: "packages/workflow/tests/host/workflow-crash.test.ts",
    reason:
      "kills a real child starting a run with SIGKILL and reads the recovered node:sqlite run database it leaves behind; the run store opens on the Deno entrypoints alone",
    issue: "https://github.com/taras/executable.md/issues/366",
  },
  {
    path: "packages/workflow/tests/host/workflow-export-publication.test.ts",
    reason:
      "starts the run it exports through a run store only the Deno entrypoints open, and drives an export that takes the run's executor lock through `Deno.openSync`; under Node and Bun the lock cannot be taken",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workflow-export.test.ts",
    reason:
      "every case takes the run's executor lock, which packages/workflow/src/deno/advisory-lock.ts reaches through the `Deno` global; no other runtime has one, so the acquisition refuses before an export begins",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/workflow-fork-source.test.ts",
    reason:
      "every case admits a fork through the lifecycle, which takes the run's executor lock; packages/workflow/src/deno/advisory-lock.ts reaches that lock through the `Deno` global and refuses outright under any other runtime. The provider-neutral half of the fork contract — forkability classification and fork selection, which opens no database — is packages/workflow/tests/workflow-fork.test.ts and runs on all three",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/workflow/tests/host/workflow-retention.test.ts",
    reason:
      "reads what a started run retained from its node:sqlite run store, which only the Deno entrypoints open; the portable half of the same contract is packages/cli/tests/process-retention.test.ts",
    issue: "https://github.com/taras/executable.md/issues/366",
  },
  {
    path: "packages/workflow/tests/workflow-lifecycle-control.test.ts",
    reason:
      "cancels and deletes real node:sqlite run databases through the Deno lifecycle adapter and its advisory lock; node:sqlite remains behind --experimental-sqlite on Node 22 and Bun has none",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/workflow-agent-sessions.test.ts",
    reason:
      "WSL5 deletes real node:sqlite run databases through the Deno lifecycle adapter, which takes the run's advisory lock through Deno.FsFile — a lock this host refuses to take under any other runtime. The sidecar primitives the rest of the tier covers are ordinary filesystem work and would run anywhere; they are not separable from the deletion case without splitting the retention contract across two files",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-agent-sessions.test.ts",
    reason:
      "runs a document with two same-named <Session> sites against a real node:sqlite WorkflowRun database, with the run's Workspace attached and the mapping table read back across attachments; the store and the DOFS Workspace under it are both the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/workflow-agent-checkpoints.test.ts",
    reason:
      "publishes real Prompts into a real node:sqlite WorkflowRun database and reads the retained association back through the Deno storage adapter, including a legacy-shape fixture it edits with node:sqlite directly; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/generated-agent-component.test.ts",
    reason:
      "drives `<Evaluate>` against a real node:sqlite WorkflowRun database and the Deno DOFS Workspace adapter, because what is under test is that the stated ceiling is the run's own roots; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-agent.test.ts",
    reason:
      "runs the representative observation-loop document against a real node:sqlite WorkflowRun database with the run's Workspace attached, substituting only the agent process; the store and the DOFS Workspace under it are both the Deno adapter's",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/evaluate-workflow.test.ts",
    reason:
      "proves the workflow evaluation profile — its Workspace-bound ceiling, its advancing basis and its canonical `text` input with obsolete-prop refusal — against a real node:sqlite WorkflowRun database with the Deno DOFS Workspace attached. The claim is that this host's profile differs from the ordinary one and nothing else does, so a substituted store would be a substitute for the subject; Bun has no node:sqlite and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/713",
  },
  {
    path: "packages/workflow/tests/workflow-suspension.test.ts",
    reason:
      "publishes and replays durable suspension requests against a real node:sqlite run database through the Deno lifecycle adapter; node:sqlite remains behind --experimental-sqlite on Node 22 and Bun has none",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/workflow-suspension-answer.test.ts",
    reason:
      "delivers and spends typed answers against a real node:sqlite run database, taking the Deno lifecycle adapter's advisory lock and planting SQLite triggers in the run file; node:sqlite remains behind --experimental-sqlite on Node 22 and Bun has none",
    issue: "https://github.com/taras/executable.md/issues/300",
  },
  {
    path: "packages/workflow/tests/workflow-checkpoint.test.ts",
    reason:
      "settles and inspects a real node:sqlite run database through the Deno lifecycle adapter, which takes the run's advisory lock through the Deno runtime; the one portable case here — that ordinary execution still reaches core's `<Elicit>` and its journal — needs no workflow run at all and is the same contract elicit-component.test.ts covers on every runtime",
    issue: "https://github.com/taras/executable.md/issues/301",
  },
  {
    path: "packages/workflow/tests/host/workflow-suspension.test.ts",
    reason:
      "suspends and resumes a real run store through `runWorkflow()`, reading the node:sqlite database it settles; the run store opens on the Deno entrypoints alone",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-lifecycle-control.test.ts",
    reason:
      "cancels and deletes runs against a real node:sqlite run store, which only the Deno entrypoints open; Bun has no node:sqlite and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-fork.test.ts",
    reason:
      "forks runs against a real node:sqlite run store, killing a child mid-commit and reading the run database it leaves; the run store opens on the Deno entrypoints alone, and the provider-neutral half — forkability and fork selection — runs on every runtime as packages/workflow/tests/workflow-fork.test.ts",
    issue: "https://github.com/taras/executable.md/issues/368",
  },
  {
    path: "packages/workflow/tests/workflow-lifecycle-authority.test.ts",
    reason:
      "takes a real advisory lock through Deno.FsFile.tryLockSync and races it against a second Deno process; the lock primitive and the run store it guards are both Deno's",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/workflow-lifecycle-inspection.test.ts",
    reason:
      "opens the Deno lifecycle adapter's read-only node:sqlite snapshots and reads run databases directly to compare them; node:sqlite remains behind --experimental-sqlite on Node 22 and Bun has none",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-inspection.test.ts",
    reason:
      "reads status, list and history from a real node:sqlite run store, which only the Deno entrypoints open; Bun has no node:sqlite and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/367",
  },
  {
    path: "packages/workflow/tests/host/workflow-fetch.test.ts",
    reason:
      "kills a real child starting a run and reads the node:sqlite run store it left behind; the run store opens on the Deno entrypoints alone, and the portable half of the same Fetch retention contract is packages/cli/tests/fetch-cli.test.ts",
    issue: "https://github.com/taras/executable.md/issues/456",
  },
  {
    path: "packages/acp/tests/session-route.test.ts",
    reason:
      "the subject is the durable construction-route store: create-once publication by hard link, mode 0700/0600, a flushed staging file, and one real two-process race through Deno child processes. The store is built only where `Deno.link`, `Deno.open().sync()` and those APIs exist, and the strict reader and memory-store parity it shares with every runtime are asserted in the same file's parser cases, which the Deno suite runs",
    issue: "https://github.com/taras/executable.md/issues/519",
  },
  {
    path: "scripts/tests/acpx-vendor.test.ts",
    reason:
      "AV9 and AV10 ask `deno info` for the release compile's module graph through process.execPath, so under Node or Bun the probe is not the Deno one and reports nothing about the graph the binary is built from; the portable half — inventory, digests, exact delta, licence and the single relative import — is asserted by the same file's other cases, which the Deno suite runs",
    issue: "https://github.com/taras/executable.md/issues/561",
  },
  {
    path: "packages/runtime/tests/executable-observer.test.ts",
    reason:
      "the subject is the Deno executable observer, which reads the real process environment through Deno.env, resolves and canonicalizes against the host filesystem, and asks the exact observed path for its version through Deno.Command; the provider-neutral half — what a binding contains, how two bindings compare and what a mismatch refuses — runs on every runtime through packages/acp/tests/native-launch.test.ts",
    issue: "https://github.com/taras/executable.md/issues/561",
  },
  {
    path: "packages/runtime/tests/agent-session-coordinator.test.ts",
    reason:
      "the subject is the Deno agent-session coordinator: a non-blocking advisory lock through Deno.FsFile.tryLock, raced against real Deno child processes that are killed mid-ownership to leave a tombstone. Both the lock primitive and the children are Deno's; the provider-neutral half of the same contract — owner kinds, contention, quiescence and the record shape — runs on every runtime through packages/acp/tests/native-launch.test.ts and packages/cli/tests/agent-session-coordinator.test.ts",
    issue: "https://github.com/taras/executable.md/issues/517",
  },
  {
    path: "packages/cli/tests/compiled-upgrade.test.ts",
    reason:
      "the subject is the compiled host's installation lock: a non-blocking exclusive advisory lock taken through the Deno runtime's own `openSync`/`tryLockSync`, raced against a real Deno child that holds it and is then killed so the kernel releases it. No other runtime exposes that primitive, so the acquisition refuses there and every case that depends on owning the installation would be asserting about a lock nothing took. The portable half — the whole of the policy the document owns — is packages/cli/tests/upgrade-command-document.test.ts, which runs under all three",
    issue: "https://github.com/taras/executable.md/issues/681",
  },
  {
    path: "packages/workflow/tests/host/workflow-installation.test.ts",
    reason:
      "opens a real node:sqlite run store through packages/workflow/deno.ts to drive runWorkflow() directly; Bun has no node:sqlite at all and Node 22 keeps it behind --experimental-sqlite",
    issue: "https://github.com/taras/executable.md/issues/366",
  },
];

/**
 * A suite whose subject is the compiled binary, which no test shard builds.
 *
 * The test jobs run source. `dist/xmd` exists only where something compiled it,
 * and the `smoke` job is the one that does — deliberately, through the README's
 * own Build target — so that is where a suite driving the binary belongs. This
 * one ran in the Deno shards until now only because a Deno-only build test
 * happened to sort into the same shard and left `dist/xmd` behind as a side
 * effect. That is not a dependency any partition preserves: adding a single
 * test file anywhere re-weights the corpus and can separate the two, which is
 * exactly what happened.
 */
const COMPILED_BINARY: RuntimeExclusion[] = [
  {
    path: "scripts/tests/component-form-dispatch.test.ts",
    reason:
      "drives the compiled `dist/xmd`, which only `deno compile` produces and which no test shard builds — the subject is the binary's two loaded copies of core, a shape no Node or Bun run can build or exercise, and one the Deno shards saw only while an unrelated Deno-only build test happened to share a shard and leave the binary behind. The `smoke` job builds through README.md#Build and runs it there, beside the other suites whose subject is the binary",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/plan-component-compiled.test.ts",
    reason:
      "asks the compiled `dist/xmd` which `<Plan>` Component source it carries, and only `deno compile --include` embeds that asset — no test shard builds the binary, so the suite belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/plugin-compiled.test.ts",
    reason:
      "asks the compiled `dist/xmd` to load a Plugin module that is not embedded in it — a binary with no checkout, no node_modules and no module graph to add to, which only `deno compile` produces and no test shard builds; it belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/repl-issues-compiled.test.ts",
    reason:
      "drives the compiled `dist/xmd` through a real terminal: it files an issue at a loopback tracker, leaves at a question and reopens the printed location to prove the binary carries the same entry issue host the source does. Only `deno compile` produces it and no test shard builds it, so it belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/repl-push-compiled.test.ts",
    reason:
      "drives the compiled `dist/xmd` through a real terminal: it publishes a branch to a bare remote, leaves at a question, advances the checkout from a shell and reopens the printed location to prove the binary publishes the commit its saved request named. Only `deno compile` produces it and no test shard builds it, so it belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/repl-repositories-compiled.test.ts",
    reason:
      "drives the compiled `dist/xmd` through a real terminal: it starts a REPL inside a seeded checkout, leaves at a question and reopens the printed location to prove the binary carries the same entry host the source does. Only `deno compile` produces it and no test shard builds it, so it belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/567",
  },
  {
    path: "scripts/tests/test-diagnostics-compiled.test.ts",
    reason:
      "runs a failing Markdown test with the compiled `dist/xmd` to prove its stderr progress and failure journals survive `deno compile` through the actual entrypoint. Only `deno compile` produces the binary and no test shard builds it, so it belongs beside the other compiled-binary evidence the `smoke` job builds for through README.md#Build",
    issue: "https://github.com/taras/executable.md/issues/1169",
  },
];

/**
 * Node and Bun are keyed separately because they diverge — Bun imports a data:
 * URI that Node's tsx loader rejects, for one. They happen to agree today.
 *
 * Deno is keyed too, and until now its list was empty: every runtime derives
 * its corpus through the same subtraction, so the runtime that excludes nothing
 * had to say so rather than be absent. An absent key reads as an unmeasured
 * runtime, which is what the weights and the partition must never see. Deno now
 * excludes one file, for a reason that is not portability at all — the shards
 * run source, and that suite's subject is the compiled binary.
 */
/**
 * Tests Bun cannot load, where Node can.
 *
 * Kept apart from `DENO_ONLY_TOOLING` because the two lists state different
 * facts. That one says a subject belongs to Deno; this one says a runtime is
 * missing a built-in module the subject imports. Node gained `node:sqlite`
 * unflagged and Bun has not, so folding these into the shared list would drop
 * coverage Node is currently giving.
 */
/**
 * Tests whose subject is the ordinary repository provider.
 *
 * It holds a managed checkout with a kernel-released exclusive advisory lock,
 * which this repository reaches through the Deno runtime and which Node and Bun
 * expose no equivalent of. The declarations it installs, and the fact that a
 * runtime without the provider refuses every operation, are covered portably by
 * `packages/cli/tests/run-composition.test.ts`, which runs everywhere.
 */
const DENO_ONLY_REPOSITORY_PROVIDER: RuntimeExclusion[] = [
  {
    path: "packages/git/tests/run-composition-ambient.test.ts",
    reason:
      "the subject is the ordinary run's repository provider, installed directly by the suite; it discovers an ambient repository and writes to a real checkout through the Deno runtime",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/git/tests/run-composition-managed.test.ts",
    reason:
      "the same provider, holding managed checkouts under a kernel-released exclusive advisory lock taken through the Deno runtime; Node and Bun expose no equivalent",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/git/tests/run-composition-remote.test.ts",
    reason:
      "the same provider, publishing and reconciling against a modeled Git host; the transport and its evidence are Deno-only for the same reason the rest of the provider is",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/run-composition-deno.test.ts",
    reason:
      "the same provider reached through an ordinary run, asked the questions only a runtime that operates repositories can answer: managed-Worktree session resolution, an ordinary journal's diagnostic status, and diagnostic-trace non-authority",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/ticket-checkout-deno.test.ts",
    reason:
      "the same provider answering the adversarial workflow's `<Ticket.Checkout>` reads: an ordinary run discovers the ambient checkout and reads it with real `git` through the Deno runtime, which is the only runtime the provider is installed for",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/run-composition-nested.test.ts",
    reason:
      "a nested execution's own provider instance, which needs the same kernel-released advisory lock the root's does, and real subprocesses to prove where a child stands",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/git/tests/git-observations-deno.test.ts",
    reason:
      "the subject is a managed selection answering a local Git read: it clones a remote into a managed root and adds a worktree, held under a kernel-released exclusive advisory lock taken through the Deno runtime, so under Node and Bun the document fails on the lock before a read happens. Everything else about which checkout answers is provider-neutral and runs on every runtime in packages/git/tests/git-observations.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-observations-deno.test.ts",
    reason:
      "the subject is the native side of a REPL entry's repository host: cancelling a finished read's append unwinds a Deno-backed Files provider, a held read excludes the same entry's mutation only once that mutation reaches a real `git` child, and a completed read answers after its checkout is repointed only once the native provider recorded it live. The record format, its admission, every refusal and the rest of cancellation and persistence run on every runtime in packages/cli/tests/retained-repository-observations.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-local.test.ts",
    reason:
      "the subject is a REPL entry's native repository host: it discovers a real checkout with a `git` subprocess and records what a real filesystem answered. The record format and the admission are provider-neutral and are proven on every runtime by packages/cli/tests/retained-repository-records.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-selection.test.ts",
    reason:
      "the subject is a REPL entry's managed selection: it clones and adds worktrees with real `git` children, holds their slots under a kernel-released exclusive advisory lock taken through the Deno runtime, and interrupts those children to observe their close. The placement record and its admission are provider-neutral and are proven on every runtime by packages/cli/tests/retained-repository-records.test.ts; that a runtime without the provider refuses a managed selector before it reaches a clone is proven by packages/cli/tests/repl-repositories-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-git.test.ts",
    reason:
      "the subject is a REPL entry's native local Git: it switches branches, stages pathspecs and commits the index with real `git` children in a real checkout and interrupts a command whose descendant is holding the inherited pipes. The record format and its admission are provider-neutral and are proven on every runtime by packages/cli/tests/retained-repository-records.test.ts; that a runtime without the provider refuses <Git.Add>, <Git.Switch> and <Git.Commit> before any native operation is proven by packages/cli/tests/repl-repositories-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-lifecycle.test.ts",
    reason:
      "holds managed slots and the retired common-directory sidecar under kernel-released exclusive advisory locks taken through the Deno runtime, and spawns a second Deno process to hold one across processes; Node and Bun expose no equivalent",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/testing-execution-host-native.test.ts",
    reason:
      'its subject is the configured native Plugin an isolated run child initializes, which comes from @executablemd/git/deno and which only Deno and the compiled binary configure. What a child does with the *selected* value — that a test root hands its host="run" child what the host chose, reinstalled in the child\'s own scope after its working directory — is proven portably by packages/cli/tests/testing-execution-host.test.ts, which runs everywhere',
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/repl-repositories.test.ts",
    reason:
      "drives the production entry host, which only Deno and the compiled binary register. That Node and Bun start a REPL and perform ordinary File and Dir work without it is proven by packages/cli/tests/repl-repositories-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/repl-issues.test.ts",
    reason:
      "drives the production entry issue host, which only Deno and the compiled binary select. The durable envelope and its record encodings are provider-neutral and are proven on every runtime by packages/workflow/tests/git/issue-owned.test.ts; that a runtime selecting no entry host reports no Issue provider is proven by packages/cli/tests/repl-issues-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-push.test.ts",
    reason:
      "the subject is a REPL entry's native publication: it clones a managed checkout, reads and pushes to a real bare remote with real `git` children, holds that checkout's managed slot under a kernel-released exclusive advisory lock taken through the Deno runtime, and cuts an entry mid-command. The saved request, its admission and the owner-specified worker are provider-neutral and are proven on every runtime by packages/cli/tests/retained-repository-push-records.test.ts and packages/git/tests/git-host-owned.test.ts; that a runtime without the provider refuses <Git.Push /> before any native operation is proven by packages/cli/tests/repl-push-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-pull-request.test.ts",
    reason:
      "the subject is a REPL entry's native pull request: it clones a managed checkout and publishes to a real bare remote with real `git` children, holds that checkout's managed slot under a kernel-released exclusive advisory lock taken through the Deno runtime, and reaches a GitHub model over a loopback listener. The saved request, the mixed Push and pull-request admission and the owner-specified worker are provider-neutral and are proven on every runtime by packages/cli/tests/retained-repository-pull-request-records.test.ts and packages/git/tests/git-host-owned.test.ts; that a runtime without the provider refuses <PullRequest> and its evidence reads before any native or remote operation is proven by packages/cli/tests/repl-push-pty.test.ts, which runs everywhere",
    issue: "https://github.com/taras/executable.md/issues/967",
  },
  {
    path: "packages/cli/tests/repl-project-items.test.ts",
    reason:
      "exercises the production REPL entry installation and launches the Deno ordinary command against a loopback GitHub; only Deno and the compiled binary install that Git provider. The provider-free Project.Items refusal and registration are covered on all runtimes by packages/cli/tests/run-composition.test.ts.",
    issue: "https://github.com/taras/executable.md/issues/1552",
  },
  {
    path: "packages/cli/tests/repl-pull-request-checks-watch.test.ts",
    reason:
      "the subject is a REPL entry's checks watch through the production per-entry capability, which only Deno and the compiled binary select, against a GitHub model over a loopback listener. That retained and ordinary runs refuse a watch before any request is proven by packages/workflow/tests/git/pull-request-read.test.ts and packages/git/tests/run-composition-remote.test.ts",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/retained-repository-history.test.ts",
    reason:
      "continues seven histories the merged implementation wrote through the production per-entry capability, which only Deno and the compiled binary select. The construction those histories are continued through is provider-neutral and is proven on every runtime by packages/git/tests/composition-component-binding.test.ts; the records themselves are proven everywhere by packages/cli/tests/retained-repository-push-records.test.ts and packages/workflow/tests/git/issue-owned.test.ts",
    issue: "https://github.com/taras/executable.md/issues/181",
  },
  {
    path: "packages/cli/tests/repl-push.test.ts",
    reason:
      "drives the production per-entry capability, which only Deno and the compiled binary select, and its rows publish to a real bare remote with real `git` children. That a runtime selecting no entry capability reports no Git provider for <Git.Push /> is proven by packages/cli/tests/repl-push-pty.test.ts, which runs everywhere",
    issue: DERIVED_SCOPE,
  },
  {
    path: "packages/cli/tests/repl-directory-repository.test.ts",
    reason:
      "drives the production per-entry capability, which only Deno and the compiled binary select, to show which checkout a REPL Git element's directory selects, and its managed Repository and Worktree rows hold slots under a kernel-released exclusive advisory lock taken through the Deno runtime, which Node refuses. That a runtime selecting no entry capability reports no Git provider is proven by packages/cli/tests/repl-push-pty.test.ts, which runs everywhere",
    issue: "https://github.com/taras/executable.md/issues/1720",
  },
  {
    path: "packages/cli/tests/repl-default-issue-tracker.test.ts",
    reason:
      "drives the production per-entry capability, which only Deno and the compiled binary select, to show which tracker a REPL entry's bare <Issue> is filed in. That a runtime selecting no entry capability reports no Issue provider is proven by packages/cli/tests/repl-issues-pty.test.ts, which runs everywhere",
    issue: "https://github.com/taras/executable.md/issues/1815",
  },
  {
    path: "packages/cli/tests/explicit-issue-tracker-cli.test.ts",
    reason:
      "runs `xmd run` against a loopback GitHub tracker to show a bare <Issue> needs its <IssueTracker>: the GitHub issue provider exists only on the Deno entrypoints. That the shared <Issue> registration consults no default is provider-neutral and lives in packages/git/tests/composition-component-binding.test.ts, which runs everywhere",
    issue: "https://github.com/taras/executable.md/issues/1815",
  },
];

const BUN_MISSING_NODE_SQLITE: RuntimeExclusion[] = [
  {
    path: "packages/workflow/tests/xmd-artifact.test.ts",
    reason:
      "the subject is the Deno provider's XMD artifact container, which opens `node:sqlite`; Bun resolves no such built-in module, so the file cannot load there at all. Node runs it, and does so unflagged",
    issue: DERIVED_SCOPE,
  },
];

/** Suites the `standalone-bun` job runs on the release targets. */
const BUN_TARGET_HOSTS: RuntimeExclusion[] = [
  {
    path: "scripts/tests/bun-standalone.test.ts",
    reason:
      "the subject is an executable built for the machine it runs on, so one Linux x64 shard proves one target. The `standalone-bun` job runs the suite under Bun on each release target, that one included",
    issue: "https://github.com/taras/executable.md/issues/1832",
  },
  {
    path: "scripts/tests/advisory-lock.test.ts",
    reason:
      "the subject is each operating system's own file lock reached through `bun:ffi`, so one Linux x64 shard proves one target. The `standalone-bun` job runs the suite under Bun on each release target, that one included; the Deno shards run it under Deno",
    issue: "https://github.com/taras/executable.md/issues/1832",
  },
  {
    path: "scripts/tests/bun-session-ownership.test.ts",
    reason:
      "the subject is the standalone executable owning a session through each operating system's own lock, against a Deno peer the Bun shards do not install. The `standalone-bun` job runs the suite under Bun on each release target",
    issue: "https://github.com/taras/executable.md/issues/1832",
  },
  {
    path: "scripts/tests/bun-sidekick-sessions.test.ts",
    reason:
      "the subject is the standalone executable owning a session through each operating system's own lock, against a Deno peer the Bun shards do not install. The `standalone-bun` job runs the suite under Bun on each macOS and Linux release target",
    issue: "https://github.com/taras/executable.md/issues/1834",
  },
];

const BUN_STANDALONE: RuntimeExclusion[] = [
  {
    path: "scripts/tests/bun-standalone.test.ts",
    reason:
      "builds the standalone executable it runs through `Bun.build`, which only a Bun process has; the executable is the subject, so no other runtime has anything here to exercise",
    issue: "https://github.com/taras/executable.md/issues/1830",
  },
  {
    path: "scripts/tests/bun-session-ownership.test.ts",
    reason:
      "builds the standalone executable it drives through `Bun.build`, which only a Bun process has; the ownership each other host assembles is packages/cli/tests/agent-session-coordinator.test.ts, which runs on all three",
    issue: "https://github.com/taras/executable.md/issues/1832",
  },
  {
    path: "scripts/tests/bun-sidekick-sessions.test.ts",
    reason:
      "builds the standalone executable it drives through `Bun.build`, which only a Bun process has; what the Deno and Node hosts themselves assemble is packages/cli/tests/agent-session-coordinator.test.ts, which runs on all three",
    issue: "https://github.com/taras/executable.md/issues/1834",
  },
];

export const exclusions: Record<Runtime, RuntimeExclusion[]> = {
  deno: [...COMPILED_BINARY, ...BUN_STANDALONE],
  node: [
    ...DENO_ONLY_TOOLING,
    ...DENO_ONLY_REPOSITORY_PROVIDER,
    ...COMPILED_BINARY,
    ...BUN_STANDALONE,
  ],
  bun: [
    ...DENO_ONLY_TOOLING,
    ...DENO_ONLY_REPOSITORY_PROVIDER,
    ...COMPILED_BINARY,
    ...BUN_MISSING_NODE_SQLITE,
    ...BUN_TARGET_HOSTS,
  ],
};

/** Node alone cannot run this one, so it belongs to no list Node shares with Bun. */
exclusions.node.push({
  path: "scripts/tests/advisory-lock.test.ts",
  reason:
    "every case takes a kernel advisory lock and races it against real processes. Deno takes one through `Deno.FsFile` and Bun through `bun:ffi`; Node exposes neither, so there is no lock to exercise",
  issue: "https://github.com/taras/executable.md/issues/1831",
});
