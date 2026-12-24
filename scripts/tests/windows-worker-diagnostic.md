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
success assertions. A build-only substitution in `bun-host.ts` registers an
Effection teardown before CLI work starts. Product teardown runs first; then the
diagnostic observes pending child close promises for at most one second total,
including helpers ACPX unreferences, before Effection performs its hard exit.
One timer holds the event loop; child references are never acquired or changed.
The timer is cleared on both completion and expiry. Effection retains ownership
of the exit status. Expiry records `observation:incomplete-close` with the count
of unresolved observers, not a claim of closure. The observation budget does not
limit product cleanup or replace its process termination policy. Normal production entrypoints are unchanged.
Outer cancellation retains the existing process-tree cleanup; the diagnostic
makes no stronger claim about that Windows adapter. ACPX helper budgets,
cleanup decisions, arguments and response handling remain unchanged.

The build substitutes four generated modules in memory, checking every anchor
for a unique match. Generated vendor files and their provenance remain unchanged.
The recorder writes only fixed event names, numeric aliases, timing, numeric
exit codes, counts, booleans and fixed signal names. Aliases are local objects,
not process or session IDs. Wire IDs are held only in memory to match replies.
No payloads, process rows, paths, commands, environment values or error messages
are recorded. Writes are synchronous so an observation survives termination;
write failures are ignored without changing the worker result. Ordinary events
are capped at 4097 records, with the last marked `truncated`. One additional
incomplete-close record is reserved so expiry is visible even after truncation.

`PR1843 diagnostic JSONL` prints from test scope teardown before the temporary
file is removed, including after a timeout if process cleanup returns. The native
CI step log is the durable artifact. The existing Windows adapter can wait for
streams before forcing termination; a timeout alone does not establish child
closure or bounded cleanup. A stalled cleanup, runner crash or hard job kill can
prevent teardown output. Absence of records is missing evidence, never a
successful diagnostic. Ordinary test failures remain failures. The diagnostic
row additionally requires observed lifecycle stages and an unchanged empty cache.

The standalone PowerShell comparisons are removed. Their timeout wrapper did not
prove bounded escalation or child closure, and native spawn errors could expose
arguments through the reporter. Observation stays on ACPX's actual helper path;
there are no additional PowerShell probe processes or probe exceptions to report.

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
- `helper:start.value` is `true` when the process launching the helper has
  `PSModuleAnalysisCachePath`, which the helper inherits. The value itself is
  never recorded. `false` in the worker row means the host defined none, so that
  run says nothing about the cache.
The independent replay can perturb timing; compare it with the unchanged original
row. These observations identify a stalled stage, but cannot by themselves
separate PowerShell startup costs from CIM query costs.

## Local verification and removal

With a prepared Bun 1.5.0 worktree, run:

```sh
XMD_WINDOWS_DIAGNOSTIC_TEST=1 bun test --timeout=300000 scripts/tests/bun-standalone.test.ts
```

The opt-in runs the diagnostic on POSIX for instrumentation validation. It cannot
measure Windows PowerShell. The negative row runs the instrumented real helper
against a child that returns private sentinel output and one that times out,
joins their close events, checks redaction and verifies that an unwritable trace
path does not change outcomes. A second control loads a Plugin in the actual
compiled diagnostic entrypoint that registers a real child pending until joined.
It asserts `pending-at-join`, `child-close`, then `exit-after-close`, preserving
both success (0) and failure (1) exit statuses. A test-only hard-exit wrapper joins
the child even on regression and records if hard exit was requested too early.
A third control supplies eight withheld close promises backed only by doubles.
It requires the compiled CLI to finish with its original failure status before a
three-second safety watchdog releases them, print the unresolved count, leave
reference counts unchanged, and clear the observation timer. No real child is
created by that control. The ordinary standalone rows still execute.

Original evidence stays under
`artifacts/bun-1832-windows/ci-1843/`, including
`astra-worker-timeout/report.md` and `158993329693.clean`. Local implementation
logs are under `/private/tmp/pr1843-native-diagnostic/`; correction evidence is
under `/private/tmp/pr1843-diagnostic-correction/`. The observation-budget
correction and its first-failure log are under `/private/tmp/pr1843-diagnostic-budget/`.
All earlier evidence is retained.
The correction receipt supersedes the original receipt's post-import join and
PowerShell timeout guarantees. The native cause remains unresolved until the
maintainer runs the
Windows job and returns its `PR1843` records to the Problem solver. No remote CI,
push or PR metadata change is part of this implementation.

Once the cause is identified, revert the commit that records
`helper:start.value`, then the observation-budget correction (SHA in
its receipt), then `7b5f15fbba624d4b0201cc47dcaa76a002e9b22e`, then
`ea485d7b592c6c5257973fc11a5471b0e27a0c48`. These four reverts remove the
diagnostic build option and substitutions, helper module and handoff, four
additional suite rows and their imports/environment option, and temporary
release-spec paragraph. Keep the original worker row, structured-argv repair and
the `PSModuleAnalysisCachePath` entry in the rows' environment.
