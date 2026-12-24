# @executablemd/workflow

This XMD Plugin keeps a Markdown document's execution as a workflow run. A run keeps
its source, its journal and its own file workspace on disk, so it can stop for an
answer or an interruption and continue later from where it stopped.

XMD does not include it. No other XMD package depends on it, and nothing loads it
until a command names it. Its storage format can change without a migration.

## Load it

Install it in the directory you run `xmd` from, then name it:

```sh
npm install @executablemd/workflow
xmd --plugin=@executablemd/workflow run document.md
```

In a checkout of this repository, the directory works too:

```sh
xmd --plugin=./packages/workflow run document.md
```

Both forms load the entry module that `package.json` names. The Plugin installs the run lifecycle and answer delivery as the providers of their
contextual Apis. It adds no command and no component, so the document itself runs
as it does without the Plugin.

Starting, resuming and inspecting runs has no user interface and no public
function yet: the package exports only the Plugin. In the checkout, host code
calls `runWorkflow()` and `runWorkflowManagement()` in `src/host/`, and
`tests/support/host-process.ts` is a small program that does.

## Where runs are kept

Runs are stored in `~/.xmd/runs`. Set `XMD_WORKFLOW_RUNS` to an absolute
directory to use another place. A relative value is refused when the Plugin
installs.

The run store uses Deno's SQLite and file locks. The Plugin refuses to install
under Node and Bun.

## What each part owns

- `plugin.ts` is the entry module.
- `src/host/` starts, resumes, forks and inspects runs.
- `src/git/` keeps Git, issue and pull-request work in a run's workspace. It uses
  the shared components from `@executablemd/git`.
- `src/deno/` is the SQLite run store and the embedded filesystem from `vendor/`.

## Specifications

- [Workflow Workspace](workflow-workspace-spec.md): the run lifecycle,
  inspection, the workspace, Git and Agents.
- [Workflow runs](workflow-spec.md): identity, journal and suspension.
- [XMD artifacts](xmd-artifact-spec.md): the exported `.xmd` file.
- [Test tiers](test-tiers.md): which suite proves each rule.
- [Decisions](decisions.md): why the runs work this way.
