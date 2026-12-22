# Workflow example: decision log

These decisions concern workflow runs. They were made while the feature shipped
in XMD, or when it left. Decisions about XMD itself are in [the project
log](../../specs/decisions.md).

## Workflow runs ship as an example Plugin, not in XMD

**Date:** 2026-12-21

`xmd workflow` was an experimental command enabled by
`XMD_EXPERIMENTAL_WORKFLOW`. Its run store, embedded filesystem and lifecycle
shipped in every binary and in `@executablemd/git`'s dependencies, although
`xmd run` and `xmd repl` use none of them.

Workflow runs live in `examples/workflow`, selected with
`xmd --plugin=./examples/workflow`. The Plugin installs the run lifecycle and
answer delivery as Api providers. It adds no command and no component, because
the example is there to be loaded and read, not to replace the command under
another spelling. Starting, resuming and inspecting a run are host operations
that the tests call.

XMD ships no workflow command, help, environment switch, bundle or package. Runs
and artifacts the command wrote carry no compatibility promise. The retained half
of Git composition moves with the example, and `@executablemd/git` keeps what
ordinary runs and REPL entries use. Core's component bundle remains a host
contract and loses the workflow name.

`XMD_WORKFLOW_GITHUB_PROJECTS` moves with the example, which is its only reader.
The Git names that stay in XMD are listed in
[DEC-027](../../specs/decisions.md#dec-027-git-names-that-operators-and-records-hold-do-not-change).

## Evidence that a continuation survives the run's own progress

**Date:** 2026-08-25

[DEC-015](../../specs/decisions.md#dec-015-generated-continuation--root-basis-membership-and-an-operation-evaluator)
checks an admission's Workspace roots by membership. Workflow runs are where the
problem was reproduced: WGAC16 resumed through an admission after the admitted
fragment's own write had advanced the current root, and refused.

WGAC16 in `tests/host/workflow-suspension.test.ts` compares the journal and the
root-publication count before and after the resume. It does not count `API.Files`
calls, because expanding the document again enters that boundary before the
durable effect underneath restores.

## The executor lock is separate from checkout concurrency

**Date:** 2026-11-23

[DEC-018](../../specs/decisions.md#dec-018-repl-entries-take-no-shared-git-directory-lock)
removed the lock REPL entries took on a shared Git directory. It left workflow
runs unchanged: one executor advances a run, under the run's own executor lock
([Workflow Workspace](workflow-workspace-spec.md) §3.3).
