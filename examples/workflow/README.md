# Workflow example

This Plugin runs a Markdown document as a workflow run. A run keeps its source,
its journal and its own file workspace on disk, so it can stop for an answer or
an interruption and continue later from where it stopped.

It is an example. No published XMD package depends on it, and its components and
storage format can change without a migration.

## Run it

From the repository root:

```sh
xmd --plugin=./examples/workflow examples/workflow/start.md
```

`start.md` starts a run of `announcement.md`, which writes a file and then asks
for approval. The command prints the run's ID, its status and the ID of the
suspension it is waiting on, then exits 0:

```
The run announcement is suspended. Answer the suspension <id> to continue it.
```

A run ID is used once. Pass `--props-id` to start another run.

To answer the suspension and resume the run, write a document with that ID and
run it with the same `--plugin` flag:

```md
<Workflow.Answer id="announcement" suspension="<id>" value={{ approved: true }} />

<Workflow.Resume id="announcement" />
```

The File write before the suspension is not repeated. Its result is read from the
journal.

`xmd syntax --plugin=./examples/workflow` describes every component and prop.

## Where runs are kept

Runs are stored in `~/.xmd/runs`. Set `XMD_WORKFLOW_RUNS` to an absolute
directory to use another place. `<Workflow.List />` lists the runs, and
`<Workflow.Delete id="…" />` removes one with everything it keeps.

The run store uses Deno's SQLite and file locks. The Plugin refuses to install
under Node and Bun.

## What each part owns

- `plugin.ts` is the entry module that `package.json` names. It registers the
  `<Workflow.*>` components in `src/components.ts`.
- `src/host/` starts, resumes, forks and inspects runs.
- `src/git/` keeps Git, issue and pull-request work in a run's workspace. It uses
  the shared components from `@executablemd/git`.
- `src/deno/` is the SQLite run store and the embedded filesystem from `vendor/`.

## Specifications

- [Workflow Workspace](workflow-workspace-spec.md): the components, the run
  lifecycle, inspection, the workspace, Git and Agents.
- [Workflow runs](workflow-spec.md): identity, journal and suspension.
- [XMD artifacts](xmd-artifact-spec.md): the exported `.xmd` file.
- [Test tiers](test-tiers.md): which suite proves each rule.
