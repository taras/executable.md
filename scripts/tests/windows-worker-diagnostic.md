# Temporary Windows worker diagnostic — PR #1843

This diagnostic supplies the native timing evidence missing from the timeout at
`f215301ee511b2ef4778a98e59afcea77db6c53e`. It is instrumentation, not a product
fix. Provider: OpenAI / Codex. Available model identity: GPT-6; no independently
resolved model identifier is exposed. Implementation follows the assigned
Implementor role while Claude is quota-limited. No delegation is used.

## Execution and evidence

The existing Windows `standalone-bun` job already runs the diagnostic through
`scripts/tests/bun-standalone.test.ts`; no workflow change is needed. The original
worker row uses the ordinary build and is unchanged. A separate row builds with
`windowsWorkerDiagnostic: true` and repeats the real worker fixture with its
60-second deadline, isolated environment, empty cache, unreachable registry and
success assertions. The diagnostic entrypoint joins observed child close events
after CLI settlement, including helpers ACPX unreferences. Outer cancellation
retains the existing process-tree cleanup. It does not alter ACPX helper budgets,
cleanup decisions, arguments or response handling.

The build substitutes four generated modules in memory, checking every anchor
for a unique match. Generated vendor files and their provenance remain unchanged.
The recorder writes only fixed event names, numeric aliases, timing, numeric
exit codes, counts, booleans and fixed signal names. Aliases are local objects,
not process or session IDs. Wire IDs are held only in memory to match replies.
No payloads, process rows, paths, commands, environment values or error messages
are recorded. Writes are synchronous so an observation survives termination;
write failures are ignored without changing the worker result. At most 4097
records are written, with the last marked `truncated`.

`PR1843 diagnostic JSONL` prints from scope teardown after the child is joined,
before the temporary file is removed, even when the 60-second timebox fails.
The native CI step log is the durable artifact. A runner crash or hard job kill
can prevent teardown output; absence of records is missing evidence, never a
successful diagnostic. Ordinary test failures remain failures. The diagnostic
row additionally requires observed lifecycle stages and an unchanged empty cache.

The PowerShell row uses the same environment constructor and package isolation,
absolute Windows PowerShell path and ACPX flags. It compares `Write-Output 1`
with the exact unfiltered CIM query. A source-derived equality check guards the
query copy. Each probe has an eight-second execution budget and joined process
cleanup; a separate sleeping command exercises a one-second cancellation budget.
`ms` includes teardown, so it can exceed the execution budget. Output is consumed
without forwarding; only byte counts and exit codes are printed. These probes
use the test runner's Bun host, while the worker events come from compiled Bun.
They run after the worker witness and therefore do not prewarm its first query.

## Reading the native result

- `launch:enter` without `spawn:ready`: resolution, admission or process launch.
  `worker:error` and `worker:exit` narrow the failure without printing errors.
- `spawn:ready` without `rpc:initialize:response`: worker startup or ACP
  handshake. An RPC `:send` means the stream observer saw the message, not that
  the peer accepted it.
- Initialize or session response followed by `snapshot:start` and a long helper
  interval: process discovery lies after the protocol response on the critical
  path. `snapshot:failed` distinguishes failed observation from an empty table.
- `rpc:session/new`, `load` or `resume` send without response: session acquisition.
  `rpc:session/prompt:send` without response: prompt execution.
- Prompt responses followed by delay between `shutdown:enter`, `stdin:end`,
  `signal`, `worker:close` and `shutdown:retired`: shutdown work.
- Count `helper:start` for invocations. Each helper alias has `elapsed` from its
  start, a budget, callback outcome, timeout/kill result, exit and close events.
  A timeout is not closure; only `helper:close` is close evidence. Match worker
  aliases to tracker aliases through `worker:tracker.value`; snapshots use the
  tracker alias. Helper intervals correlate with snapshots by their timestamps;
  overlapping scans must not be attributed to one worker from timing alone.
- Slow trivial and CIM probes implicate startup/host execution. Fast trivial but
  slow CIM implicates the query. Fast probes with slow worker helpers call for
  investigating compiled-host behavior or workload differences. This independent
  replay can perturb timing; compare it with the unchanged original row.

## Local verification and removal

With a prepared Bun 1.5.0 worktree, run:

```sh
XMD_WINDOWS_DIAGNOSTIC_TEST=1 bun test --timeout=300000 scripts/tests/bun-standalone.test.ts
```

The opt-in runs the diagnostic on POSIX for instrumentation validation. It cannot
measure Windows PowerShell. The negative row runs the instrumented real helper
against a child that returns private sentinel output and one that times out,
joins their close events, checks redaction and verifies that an unwritable trace
path does not change outcomes. The ordinary standalone rows still execute.

Original evidence stays under
`artifacts/bun-1832-windows/ci-1843/`, including
`astra-worker-timeout/report.md` and `158993329693.clean`. Local implementation
logs are under `/private/tmp/pr1843-native-diagnostic/`; the first failure log is
retained. The native cause remains unresolved until the maintainer runs the
Windows job and returns its `PR1843` records to the Problem solver. No remote CI,
push or PR metadata change is part of this implementation.

Once the cause is identified, revert the diagnostic commit: remove the diagnostic
build option and on-load branch, this helper module and handoff, the three
additional suite rows and their imports/environment option, and the temporary
release-spec paragraph. Keep the original worker row and structured-argv repair.
