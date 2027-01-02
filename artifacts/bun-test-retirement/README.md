# Deferred Workflow test inventory

The Workflow plugin was retired at `08a1aa4611f0aa7a4e1b6a80cc0ef4bb88ae3f8b`.
This archive preserves the 66 test paths and 907 source declarations from the
Bun coverage audit at `6f175a307f00b492fcd97152089e5ae32c464c7a`.
It is an index for resuming Workflow work, not evidence that those tests ran
under Bun.

- `workflow-deferred-inventory.json` lists each path, case line and title,
  owner, issue and migration prerequisite.
- `workflow-source-ledger.json.gz` preserves the original audit's full Workflow
  records, including case source, imports, runtime signals and witnesses. It is
  deterministic gzip of UTF-8 JSON; `gzip -dc` reads it.

The historical audit used base `1076101d72bc64415b82879a27e2fc94e2a36140`.
The source ledger contains the case text even if its historical git objects are
later pruned. Of these 66 paths, 65 were deleted with the retired feature. The
surviving `scripts/tests/publish-workflow-generator.test.ts` has three source
declarations and remains selected by Bun, Node and Deno.

These are source declarations, not executed-case counts. A resumed migration
must enumerate generated cases and record fresh Bun execution on its exact
revision before closing any obligation.
