# ReplBench

Use the ReplBench plugin to verify what a person sees in the REPL. Start from
a tooling checkout prepared with `deno task setup`. The bench uses Bun with
PTY support to drive the REPL.

[Improving REPL performance](performance.md) · [Visual comparison](#compare-repl-builds-with-screenshots) · [UI handoff](#ui-handoff) · [Typing latency](#compare-mounted-typing-latency) · [Publish evidence](#publish-evidence-on-a-draft) · [Tests](#run-the-tests) · [Plugin components](#plugin-components)

## Compare REPL builds with screenshots

Use this guide to run one keyboard journey on two revisions, keep its
screenshots with the requesting REPL session, and show the evidence in a pull
request.

### Capture the same checkpoint in both builds

Use the task's starting commit as the baseline and the implementation commit
you intend to publish as the candidate. Prepare both worktrees with
`deno task setup`. Run the same journey on the same host with the same viewport,
fixture, launch arguments, and keys. Start each build in a fresh bench run.
Wait for a visible result before capturing a checkpoint. Choose waits that
can complete on either version, then assert the new behavior on the candidate.

The [executable XMD example](visual-check.md) focuses the
Sidekick composer, types an unsent marker, waits for it inside the composer,
and captures the `72×20` viewport. Run it from the root of the prepared tooling
checkout to check that the bench can capture that checkpoint.

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/repl-bench/visual-check.md
```

Each run emits JSON with the checkpoint, recorded revision, viewport size,
and screenshot path. The screenshot sits beside the other
[run evidence](#read-the-evidence). Use the pinned comparison below to verify
the revisions and clean state for a PR. To extend
the journey, add a `<Terminal.Screenshot />` after the wait at each checkpoint
and give each capture its own name.

### Submit the comparison from Sidekick

Supply a prepared checkout path and full expected revision for each build.
Use `<Repository>` and `<Worktree>` when selecting or provisioning managed
checkouts. Use their returned paths and record their current HEAD revisions.
Prepare both clean checkouts before running the comparison.

Open the development REPL from the prepared tooling checkout.
Install `rsvg-convert` for PNG capture.

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts repl --plugin ./examples/repl-bench/plugin.ts
```

Replace the example checkout paths and revisions and submit the Sidekick
response. One `<Terminal>` supplies the same viewport to both launches. Each
`<XMD.Build>` selects the implementation for its nested `<XMD.Repl>`. Follow
the receipt’s output-reading instruction to get both captures. For a journey
that reads fixtures, put the builds inside the same `<Dir>` and create the
fixtures there. Add more named checkpoints inside the same pair of launches.

````xmd
<Let as="entry" select="code">
```xmd
<Let as="builds" value={[
  {label: "baseline", checkout: "/absolute/path/to/baseline", revision: "168dd99dc4ac04ecb23c6f3a7419eaa39f808a4b"},
  {label: "candidate", checkout: "/absolute/path/to/candidate", revision: "f1047c25234783c87ee804fc0111a9bb62d97d09"}
]} />
<Terminal columns={72} rows={20}>
  <Each in={builds} let="build">
    <XMD.Build checkout={build.checkout} expectedRevision={build.revision}>
      <XMD.Repl>
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="visual-bench-marker;" />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="visual-bench-marker;" />
        </Terminal.Region>
        <XMD.Repl.Revision as="revision" />
        <Terminal.Screenshot name={build.label} format="png" as="screenshot" />
        <Output><Json value={{label: build.label, revision, screenshot}} /></Output>
      </XMD.Repl>
    </XMD.Build>
  </Each>
</Terminal>
```
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
````

### Keep the captures with the requesting session

Use the PNG screenshot paths returned by the entry. In the requesting
session, request each import as a separate Sidekick response. Replace the
sample source path with the returned path and choose a new comparison name.
The user approves each copy.

```xmd
<REPL.ImportAsset source="/absolute/path/to/tooling/.bench/baseline-run/baseline.png" destination="assets/repl-bench/composer-check/composer/baseline.png" />
```

```xmd
<REPL.ImportAsset source="/absolute/path/to/tooling/.bench/candidate-run/candidate.png" destination="assets/repl-bench/composer-check/composer/candidate.png" />
```

Use the same relative names after reopening the requesting session. The
existing asset import preserves the image bytes. ReplBench's working captures
stay in its own evidence directory. The session copies are the images to use
for review and publication.

Ask Sidekick to inspect both session assets in one response. Paths here
are relative to the session's assets directory.

```xmd
<REPL.InspectImage path="repl-bench/composer-check/composer/baseline.png" />
<REPL.InspectImage path="repl-bench/composer-check/composer/candidate.png" />
```

Sidekick's next turn receives the two images, in that order, when its agent
supports image prompts. For a check of the delivery itself, use a color-only
change with identical visible text apart from the session ID. Ask Sidekick
to identify the difference without giving it the expected colors.

### Put the reviewed frames in the PR description

Use a **Visual verification** section. For each checkpoint the agent inspected,
embed the exact session images it inspected through GitHub attachments and
identify the two revisions, viewport, and input. Include the visual observation
and the keyboard assertion below the pair. Use the attachment URLs GitHub
returns in place of the example placeholders.

This example uses a disposable candidate that changes only the focus color.

```markdown
## Visual verification

### Focused composer · 72×20

Opened Sidekick and typed `visual-bench-marker;` without submitting.

| Before · `BASELINE_SHA` | After · `CANDIDATE_SHA` |
| --- | --- |
| ![Baseline focused composer](BASELINE_ATTACHMENT_URL) | ![Candidate focused composer](CANDIDATE_ATTACHMENT_URL) |

The candidate shows pink focus where the baseline shows cyan.
Both composers display the same unsent marker.
```

Use GitHub's attachment picker or `gh pr create --attach` / `gh pr edit --attach`
when your installed CLI offers that flag. View the submitted description and
check that each image opens for a reviewer. Rerun affected checkpoints after a
change to the candidate commit and replace their candidate images and findings
together. Keep the reviewed images in the session.

## UI handoff

Give the verifier the absolute worktree, exact revision, starting arguments,
and terminal size. Include the preflight command, the ordered feature actions,
the visible result of each action, and the evidence to return. Use sizes
`160x36`, `120x30`, and `72x20` to exercise the corresponding layouts in the
[REPL specification](../../specs/repl-spec.md).

Run the [preflight journey](journeys/preflight.test.md) from the root of the
prepared worktree:

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/repl-bench/journeys/preflight.test.md
```

Preflight exercises the Sidekick composer at `160x36` and `72x20`. It types
and clears an unsent marker, checks for exit `0`, and prints the viewport and
reopen location. Return those values with the exact revision, feature steps,
and observed results. Use the [visual comparison](#compare-repl-builds-with-screenshots) to
capture before-and-after evidence. Link to `run.json`, `screen.txt`, and
`terminal.ansi` beside each screenshot.

For each designed checkpoint, give the Sidekick or reviewer the approved design
asset and its source, version, state, viewport and SHA-256. Ask them to compare
it with the After capture at the same viewport and corresponding state.
Retain their comparison, including the exact candidate commit and After digest.
Record each material difference and its explicit acceptance or open disposition.
For checkpoints without a design, record why. Use these records in the
[publication receipt](#publish-evidence-on-a-draft).

## Read the evidence

Each launch saves its viewport and terminal output in the tooling checkout’s
`.bench/<run>/`. The readable screen is `screen.txt` and the raw PTY output is
`terminal.ansi`. The launch record in `run.json` includes its ID, revision,
dirty status, working directory, and dimensions. Failed launches keep their
available evidence. `Terminal.Screenshot` saves the visible viewport and
binds its path. Use separate names for the checkpoints you compare.

## Read a benchmark result

The typing CLI prints a `result.json` path for each of its four measurements.
The comparison report also links each record in `sequence[].result`, relative
to the physical report directory. If the directory is a symlink, open the
link through that directory without removing any `..` segments first.
This is where to find the records when invoking the comparison as a component. The mounted Sidekick scroll benchmark prints one path:

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  examples/repl-bench/scroll-latency.ts
```

Each path is under `.bench/<run-id>/` in the tooling checkout. The record exists
before the measurement process starts. Once the process finishes, it records
the outcome, available exit status, and links to captured samples and logs.
Resolve artifact links relative to `result.json`. Copy the whole run directory
to move the evidence. Typing records identify the measured checkout and the
`tooling` checkout that supplied the copied harness. Each records its revision
and dirty state before the harness is copied. A null field means there is no observed or applicable value.
If the runner cannot finalize the record, `completion` stays null. A failed run
keeps its first error and any available child output.

Result and sample files are written outside the timed samples. Typing measures
character dispatch to the completed emulator write. After a 50 ms idle, the
scroll runner sends three wheel notches together in one terminal feed. It
measures from dispatch until the mounted screen shows the expected nine-row
movement. The scroll fixture is idle and has no release cadence. Its result
checks both directions, the return to the starting row, and the final Sidekick
pane against the starting pane. This is a local measurement, not a CI budget.

## Compare mounted typing latency

Prepare a clean baseline and candidate worktree with `deno task setup`. Run
this command from the tooling checkout and give it a path for the JSON report.

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  examples/repl-bench/typing-latency.ts /path/to/baseline /path/to/candidate /tmp/typing.json
```

The runner measures four times in sequence: baseline, candidate, candidate,
baseline. It pins each worktree's `HEAD` before the first run and checks that
both worktrees are still clean at those SHAs before and after every run.

Every measurement uses the mounted REPL at 200×52. Each starts when the test
dispatches one character and ends when a completed emulator write shows the
expected new Message value. The small and 52-round wrapping histories are
generated with a scripted provider before sampling. The report retains all
40 edits per workload and run and calculates median and p95 after the first 10.

The report lists the four runs with their side and SHA in `sequence`.
`orders` holds the `baseline-first` comparison (runs 1 and 2) and the
`candidate-first` comparison (runs 4 and 3). In both, `baseline` is the
baseline SHA, `candidate` is the candidate SHA, `positions` gives the run
numbers, and each delta is candidate minus baseline. The printed tables label
each order the same way. `workloads` repeats the `baseline-first` comparison,
which is what the evidence publisher reads.

Use the local paired report when publishing timing evidence on a draft.
Compare the two revisions within each workload when investigating a change.
If the two orders disagree about which revision is faster, report the
result as inconclusive.

To run the same comparison from a test or a development REPL entry with the
ReplBench plugin, pin both worktrees to full commit SHAs. Relative paths
resolve from the element's contextual directory. The component measures only
worktree roots that are prepared and clean at the named SHAs. It refuses any
other worktree before it measures.

```md
<Test name="paired mounted typing" timeout="60m">
  <ReplBench.TypingLatency
    baseline="../baseline"
    candidate="../candidate"
    baselineRevision="<40-character baseline SHA>"
    candidateRevision="<40-character candidate SHA>"
    report="/tmp/typing.json"
    as="typing"
  />
</Test>
```

Without `as`, the component renders the order tables. With `as`, it binds the
report it wrote to `report`.

## Publish evidence on a draft

Use [publish-evidence.md](publish-evidence.md) to preview the screenshot and
timing tables, then publish them to a pinned GitHub draft. Run it from the root
of your prepared checkout using the Deno CLI and a GitHub CLI that supports
`gh pr edit --attach`. The publish mode uses your existing Git and GitHub CLI
authorization.

Prepare a version 2 JSON receipt. Paths are relative to the receipt unless you
supply absolute paths. In this example, replace the commit SHA and digest
placeholders with the full lowercase hex values from your evidence. Use the
build revisions recorded by the screenshot launches and the native JSON from
the typing comparison. The test and acceptance entries identify the passing
candidate rounds and their saved records.

```json
{
  "version": 2,
  "repository": "owner/repository",
  "baseBranch": "main",
  "headBranch": "ui-change",
  "base": "<40-character base SHA>",
  "head": "<40-character head SHA>",
  "target": {
    "kind": "numbered",
    "number": 42
  },
  "previewBody": "description-snapshot.md",
  "acceptance": [
    {
      "name": "Focused tests",
      "kind": "test",
      "status": "passed",
      "revision": "<40-character head SHA>",
      "source": "tests.txt"
    },
    {
      "name": "Composer journey",
      "kind": "acceptance",
      "status": "passed",
      "revision": "<40-character head SHA>",
      "source": "acceptance.txt"
    }
  ],
  "checkpoints": [
    {
      "id": "restore",
      "fixture": "Scripted restore",
      "viewport": { "columns": 160, "rows": 36 },
      "action": "Reveal round 42",
      "reference": {
        "kind": "design",
        "source": "Restore mockup",
        "version": "v8",
        "state": "round 42 settled",
        "viewport": { "columns": 160, "rows": 36 },
        "path": "restore-reference.png",
        "sha256": "<64-character reference PNG SHA-256>",
        "approval": "design-approval.txt",
        "comparison": {
          "actor": {
            "role": "reviewer",
            "id": "reviewer-handle"
          },
          "record": "visual-comparison.txt",
          "checkpoint": "restore",
          "state": "round 42 settled",
          "viewport": { "columns": 160, "rows": 36 },
          "referenceSha256": "<64-character reference PNG SHA-256>",
          "candidate": "<40-character head SHA>",
          "afterSha256": "<64-character restore After PNG SHA-256>",
          "disposition": "match"
        }
      }
    },
    {
      "id": "composer",
      "fixture": "Scripted Sidekick",
      "viewport": { "columns": 72, "rows": 20 },
      "action": "Focus the composer",
      "reference": {
        "kind": "none",
        "reason": "No approved design for composer focus"
      }
    }
  ],
  "captures": [
    {
      "checkpoint": "restore",
      "role": "before",
      "fixture": "Scripted restore",
      "viewport": { "columns": 160, "rows": 36 },
      "action": "Reveal round 42",
      "revision": "<40-character base SHA>",
      "path": "restore-before.png",
      "sha256": "<64-character restore Before PNG SHA-256>",
      "synthetic": true,
      "approved": true
    },
    {
      "checkpoint": "restore",
      "role": "after",
      "fixture": "Scripted restore",
      "viewport": { "columns": 160, "rows": 36 },
      "action": "Reveal round 42",
      "revision": "<40-character head SHA>",
      "path": "restore-after.png",
      "sha256": "<64-character restore After PNG SHA-256>",
      "synthetic": true,
      "approved": true
    },
    {
      "checkpoint": "composer",
      "role": "before",
      "fixture": "Scripted Sidekick",
      "viewport": { "columns": 72, "rows": 20 },
      "action": "Focus the composer",
      "revision": "<40-character base SHA>",
      "path": "before.png",
      "sha256": "<64-character PNG SHA-256>",
      "synthetic": true,
      "approved": true
    },
    {
      "checkpoint": "composer",
      "role": "after",
      "fixture": "Scripted Sidekick",
      "viewport": { "columns": 72, "rows": 20 },
      "action": "Focus the composer",
      "revision": "<40-character head SHA>",
      "path": "after.png",
      "sha256": "<64-character PNG SHA-256>",
      "synthetic": true,
      "approved": true
    }
  ],
  "timingReport": "typing.json"
}
```

Select one approved synthetic PNG per side of each required checkpoint. Copy the
fixture, viewport and action from the checkpoint into both captures. The receipt
accepts up to 25 checkpoints. Each PNG must be a regular file no larger than
10 MiB and decode to at most 64 MiB of filtered image data. Record the SHA-256
of the actual file, for example with
`shasum -a 256 before.png after.png`. Save the unmodified native timing report
with all its raw samples. The timing viewport comes from the benchmark and
may differ from the screenshot viewport.

Keep the design approval, comparison record and any deviation approvals with
the receipt and images. Use stable identifiers for those records. The
comparison repeats the checkpoint ID, design state and viewport, reference
digest, candidate SHA and After digest so the publisher can verify the binding.
Use `sidekick` or `reviewer` as the actor role and identify the person or session
that made the comparison. A `match` records agreement without material
differences. For `accepted-deviation`, supply a `differences` array of
`{"note":"Shorter status label","approval":"label-approval.txt"}` entries.
For `unresolved`, use entries with a `note` describing each open difference.
The publisher checks the declarations and attachment bytes. The retained
comparison and approvals supply the visual judgment.

```sh
deno task xmd run examples/repl-bench/publish-evidence.md \
  --include examples/repl-bench/components \
  --props-mode dry-run --props-receipt /path/to/receipt.json
```

The preview JSON contains the proposed Markdown, ordered local paths to
attach, and verified reference asset paths and digests in `sources.references`.
Designed rows show Reference, Before and After in that order. `previewBody` supplies the surrounding text. If omitted, a numbered
preview starts with an empty body, and a create preview uses its prepared prose.
Publication reads the current body from GitHub.

To create a draft, replace `target` with
`{"kind":"create","title":"Prepared title","body":"Prepared prose","draftRecord":"draft.json"}`
and run from the pinned head branch. The workflow pushes the branch and opens a
draft with the supplied metadata. It writes the verified draft number, URL and
pins to `draftRecord` before uploading images. Choose a new record path for
each intended draft.

```sh
deno task xmd run examples/repl-bench/publish-evidence.md \
  --include examples/repl-bench/components \
  --props-mode publish --props-receipt /path/to/receipt.json
```

Keep the returned JSON with the source evidence. Attachment `status` of
`complete` confirms the exact
open draft, both revisions and all attachment bytes. `partial` means some slots
are pending and may show generated relative filenames. Retry with the same
evidence and a numbered target, using `draftRecord` to recover the number from
a create attempt. The retry verifies existing links and uploads only pending
images. If creation stops before the record exists and before upload, you can
repeat the same create invocation to adopt the compatible draft. An
`unverifiable` result calls for checking the target, section or flagged links
before another attempt. The draft stays a draft throughout.

Preview reports `visualSignOff: "pending"`. Publication reports `"ready"`
only after complete readback with a resolved comparison or a declared absence
of design for every checkpoint. Open differences keep sign-off pending even
when the attachments are complete. Correct missing or mismatched local
evidence before retrying.

Version 1 receipts retain their original identity, table and attachment
filenames. Use the same version 1 receipt to resume an interrupted version 1
upload. Its visual sign-off stays pending. To migrate, keep the pins, captures
and timing report, then author version 2 declarations from the retained design
and comparison records. Preview the new section with the surrounding prose.
If the draft already has a managed section for a different receipt identity,
including a version 1 section, the publisher reports `unverifiable` and leaves
the body intact. Have the coordinator reconcile the old managed section while
preserving the surrounding prose, then publish the version 2 receipt to the
same pinned draft.

## Run the tests

```sh
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/repl-bench/journeys
```

Run one document by passing its `*.test.md` path. Both forms use the plugin
declared in `examples/repl-bench/xmd.json`. Run from the worktree root so the
scripted scenarios resolve there. The [isolation journey](journeys/isolation.test.md)
verifies that one failure leaves the other terminal usable.

To run a document on Bun, start it from the Bun source entry. The nested REPL,
an `XMD.Build` checkout, the scripted Sidekick and the controlled agent peers
then run on Bun too:

```text
bun --no-install --no-env-file packages/cli/src/bun.ts test \
  examples/repl-bench/journeys/isolation.test.md
```

[`bun-launch.test.ts`](tests/bun-launch.test.ts) runs sixteen journeys this way,
including the seven that prepare saved history from a shell block and the eight
that launch a controlled agent peer, and
[`bun-teardown.test.ts`](tests/bun-teardown.test.ts) runs the intentional
failures. Both refuse any Deno or Node launch found on `PATH` and check that each
REPL, fixture command, agent peer and plugin-launched Sidekick worker has exited.

A journey that runs a fixture module from a shell block takes its command from
`<ReplBench.SourceRun as="sourceRun" />`, so the module runs on the journey's own
runtime:

````md
```sh exec
{sourceRun} "{checkout}/examples/repl-bench/fixtures/reopen-parcels.ts" "{home}" "{location}"
```
````

A journey that launches its own agent peer starts that command with
`<ReplBench.PeerRun as="peerRun" />`. The peer then runs on Bun from the Bun
source entry and on Node otherwise:

```xml
<XMD.Repl sidekick-agent={peerRun + " ./peer.cjs"}>
```

Run the [TypeScript tests](tests) to check composer recognition and verify
that the REPL and scripted Sidekick exit after the intentional failures in
[`timeout-controls.md`](journeys/timeout-controls.md).

```text
deno test --allow-all --cached-only --frozen --node-modules-dir=none examples/repl-bench/tests
```

These suites also run under Bun:

```text
bun test --timeout=300000 \
  ./examples/repl-bench/tests/benchmark-result.test.ts \
  ./examples/repl-bench/tests/bun-launch.test.ts \
  ./examples/repl-bench/tests/bun-teardown.test.ts \
  ./examples/repl-bench/tests/driver-mounted.test.ts \
  ./examples/repl-bench/tests/entry.test.ts \
  ./examples/repl-bench/tests/screen.test.ts \
  ./examples/repl-bench/tests/sidekick-messages.test.ts \
  ./examples/repl-bench/tests/source-run.test.ts \
  ./examples/repl-bench/tests/typing-latency-report.test.ts \
  ./examples/repl-bench/tests/wheel-pattern.test.ts
```

Use a composer region for a field-value
check. A viewport match can also find the same text in the Draft or Transcript.
Use `<Terminal.Screenshot name="narrow-sidekick" as="image" />` inside an active
bench to save the visible viewport and bind the image path.

To inspect a hosted run, download its REPL bench artifact from the Actions
run summary. The [testing specification](../../specs/testing-spec.md#ci-topology)
lists the hosts, journeys and evidence each job retains.

Run [repl-shared-terminal.test.md](journeys/repl-shared-terminal.test.md) to check these launch transitions in one
test. Start at `120x30`, submit the marker entry, and resize to `72x20` with
Sidekick visible. A nested `160x36` Terminal opens an empty REPL. After the
nested launch exits, the outer screen still shows its narrow Sidekick view.
Exit that REPL and reopen it in the outer Terminal. Expect the same narrow
view and the saved marker in Entry 1. The next fresh launch uses `72x20` and
shows an empty history. Resize the idle Terminal to `120x30` and reopen the
retained session again to verify that the current viewport supplies the size.

## Plugin components

| Component | Contract |
| --- | --- |
| `Terminal` | A paired invocation establishes a viewport with the supplied `columns` and `rows`. Its body uses that viewport for sequential launches. A nested Terminal has its own viewport and launch. |
| `XMD.Build` | `checkout` selects a prepared source checkout for nested launches. It runs on Bun when the current XMD host is the Bun source entry, and on Deno otherwise. Relative paths resolve from this element’s contextual directory. `expectedRevision` takes a full commit ID. A pinned launch verifies the worktree root, preparation, revision, and clean state before launch and after the child stops. Untracked files count as changes. Evidence goes to the tooling checkout. |
| `XMD.Repl` | A paired invocation runs its body once after the REPL is usable. The child starts in the invocation's contextual cwd and uses the nearest Terminal's current dimensions. Without an enclosing `XMD.Build`, it uses the current XMD host's command. A standalone bench supplies its own Terminal, with optional `columns` and `rows`. |
| `ReplBench.TypingLatency` | Runs the [paired typing comparison](#compare-mounted-typing-latency) inside a `<Test>` or a development REPL entry. `baseline` and `candidate` name prepared worktree roots, and `baselineRevision` and `candidateRevision` pin them to full commit SHAs. Paths, including `report`, resolve from the contextual directory. Writes the JSON report to `report`. `as` binds the report. |
| `ReplBench.PeerRun` | `as` binds the leading words of a `sidekick-agent` command that runs a controlled agent peer, on Bun from the Bun source entry and on Node from any other XMD host. |
| `ReplBench.SourceRun` | `as` binds the shell words that run a TypeScript module of the tooling checkout, on Bun from the Bun source entry and on Deno from the Deno source entry. Any other XMD host is refused. |
| `XMD.Repl.Revision` | `as` binds the observed commit, or null when the launch uses the current XMD host’s command. |
| `XMD.Repl.SidekickPrompt` | Sends `text` over ACP and waits until the exchange joins, including any automatic entry feedback. On completion, `as` binds the exchange with `ending.joined`, `ending.outcome` and `output`. A failed or cancelled exchange fails this step. |
| `XMD.Repl.Sidekick.AwaitMessageHandled` | Waits until the Sidekick has handled the referenced `message`, through any automatic entry feedback. Take the reference from `XMD.Repl.SidekickStatus`. `as` binds the same result as `XMD.Repl.SidekickPrompt`. A failed or cancelled exchange fails this step. Only the enclosing Test bounds the wait. |
| `XMD.Repl.Sidekick.Messages` | `as` binds the current child launch's durably submitted Sidekick message texts in admission order, including duplicates. Drafts and waiting queue items are excluded. Reads once, without attaching to a provider or waiting for an answer. Works on fresh and resumed process launches. |
| `XMD.Repl.SidekickStatus` | Binds the attachment status with `as`, including its submitted `messages` and `canonical` conversation counts. An optional `timeout` bounds the status request. |
| `XMD.Repl.Entry` | Observe an acknowledged entry by its one-based `entry` number, its `status`, or both. Use `as` to bind the first matching reading, `{entry, status}`. |
| `ReplBench.SidekickProvider.Record` | Record provider requests for the enclosed controlled REPL launches. |
| `ReplBench.SidekickProvider.Requests` | Returns Sidekick session requests in receipt order. Use `method` to filter and `includeSetup` to include the attachment prompt. |
| `XMD.Repl.EntryOutput` | With a scripted Sidekick, reads the tail of the output printed so far by the one-based `entry` over ACP. `as` binds the page, including its `status` and `text`. |
| `Terminal.Focus` | `target="sidekick-composer"` focuses the composer through visible controls and waits for its edge to show focus. |
| `Terminal.Type` | `text` is pasted into the focused field, preserving punctuation and line breaks. |
| `Terminal.Key` | `key` sends a named key to the current focus. |
| `Terminal.Hover` | Moves the pointer to `at={{ row, column }}` in the production PTY without pressing a button. |
| `Terminal.Click` | Sends a primary-button press at the viewport cell supplied as `at={{ row, column }}`. |
| `Terminal.Resize` | `columns` and `rows` resize the viewport. During a launch this resizes both the PTY and its emulator. Between launches it sets the size of the next launch. |
| `Repl.Panes.Round` | In the three-pane layout, waits for `text` in the visible Round body. `as` binds the pane’s `heading`, `body` and `bar` from one terminal frame. Reading leaves focus and selection alone. |
| `Terminal.Screenshot` | Saves the full visible viewport with its terminal colors and styling to `<name>.svg` in the active launch's evidence directory. Set `format="png"` to render a PNG with `rsvg-convert` and bind its path instead. `as` binds the absolute path. The name starts with a letter or digit and may contain letters, digits, hyphens, and underscores, up to 64 characters. Reusing a name replaces that image. |
| `Terminal.Region` | The paired `name="sidekick-composer"`, `name="transcript"`, or `name="history"` selects a visible region for its body. The composer region is the inside of the bordered input, found from its edge whatever the draft holds. Its optional `focused` requires the edge to show focus (`true`) or not (`false`). A wait whose region is not found reports the missing region rather than missing text. Nested regions override the selection for their body. Focus and pane selection stay where they were. |
| `Terminal.WaitForText` | Waits for `text` in the nearest region or viewport. Optional `row` limits the match to a zero-based viewport row, and optional `column` to one that starts at that zero-based column. Optional `at={{ row, column }}` matches its starting cell using zero-based coordinates. Optional `bold` matches the starting cell’s rendered bold attribute. With `endOfLine={true}`, the text runs to the end of the viewport row, ignoring trailing space. `as` binds the unique positive match. Use `count` to wait for an exact number of matches. It cannot be combined with `as` or `present`. Zero matches or `present={false}` require the selected region to be visible. A `timeout` duration overrides the enclosing bench's wait duration. |
| `Terminal.Scroll` | Supply `delta` or `pattern`. In a pattern, `d` and `u` are wheel notches and `.` waits one tick (default 16 ms, configurable with `tick`). A run of the same mark is one step. The first wait after a key or wheel burst also waits for its frame. Optional `at={{ row, column }}` targets a cell. |
| `Repl.Sidekick.Activate` | Clicks the visible Sidekick tab and waits for the composer to gain focus. Start with focus elsewhere to exercise tab activation. |
| `Repl.Sidekick.OpenAnswer` | Clicks the visible Sidekick answer control and waits for focus in the answer editor. |
| `Repl.Sidekick.ReadComposer` | Reads the visible bordered composer in the active PTY. With `as`, binds its zero-based interior `top` and exclusive `bottom`, the editable `rows` with trailing spaces removed, and the painted `caret` cell or null. |

For example, `<XMD.Repl.Entry entry={1} status="running" timeout="30s" />`
matches only when entry 1 is running. A different running entry does not
satisfy it. The other statuses are `unfinished`, `completed`, `failed`, and
`cancelled`. The check starts with the current reading, then observes changes.
It uses its own `timeout`, the launch's `waitTimeout`, or two seconds in that
order. The enclosing Test can stop it earlier. If the numbered entry has
already settled in a different status, the check fails on that reading.
For work triggered by a particular Sidekick message, pass its reference from
`XMD.Repl.SidekickStatus` as `during`. When that exchange joins, the
check takes a final reading and fails if nothing matches. Otherwise an idle
Sidekick does not stop observation. Assert rendered text separately.

For builds with numbered focus shortcuts, use the component for the region
that should receive the next input. For example, use `<Repl.Focus.Draft />`
before typing an entry. Each component checks that its digit is offered, sends
it once, and waits for the REPL to dismiss the focus hints. An unavailable
digit fails the step and reports the offered shortcuts. See the
[REPL focus rules](../../specs/repl-spec.md#move-between-regions-and-edit-within-them).

| Region | Component |
| --- | --- |
| Sidekick Message | `<Repl.Focus.Message />` |
| Transcript | `<Repl.Focus.Transcript />` |
| Round reading | `<Repl.Focus.SelectedWork />` |
| Draft | `<Repl.Focus.Draft />` |
| Tabs/Configure | `<Repl.Focus.Tabs />` |
| Right reading | `<Repl.Focus.RightReading />` |
| TODO | `<Repl.Focus.Todo />` |
| History | `<Repl.Focus.History />` |
| Narrow surface bar | `<Repl.Focus.SurfaceBar />` |

The terminal controls use the nearest Terminal without a handle. Input and
screen inspection require an active launch. The acceptance journeys also use
`ReplBench` and `ReplBench.*`. Set initial dimensions on the enclosing
`Terminal`.

Use the component that expresses the action you need. For a raw terminal gesture,
wait for the specific visible result before sending input that depends on it.
If the test exercises a burst of input, send the burst together and check its
result. Keep assertions for the journey’s outcome in the test.

`waitTimeout` sets the default wait duration for `WaitForText` and the
`Repl.Focus.*` and `Repl.Sidekick.*` actions in an `<XMD.Repl>` body, including
nested regions. It defaults to five seconds. Each bench supplies its own
duration, including when it uses `resume`. The enclosing `<Test>` deadline
can end a wait earlier.

Set `sidekick-agent` to an agent name or an explicit Markdown TestAgent path.
Paths resolve from the invocation's contextual cwd. For example, this can run in
a REPL entry or inside a test:

```xmd
<Terminal columns={72} rows={20}>
  <XMD.Repl sidekick-agent="./examples/repl-bench/fixtures/repl-sidekick-transcript.md">
    <XMD.Repl.SidekickPrompt text="turn-00" />
    <Terminal.WaitForText text="Reply witness 00." />
  </XMD.Repl>
</Terminal>
```

Set `sidekick-loop` to an XMD file to run Sidekick's conversation with that file
instead of the default loop. Its path resolves the same way, and a resumed REPL
takes it too. `fixtures/reply-only-loop.md` answers each message and sends nothing
back, so a finished Round stays with the person.

A scripted launch starts in a private home and waits for its ACP attachment
before running the body. The REPL opens its terminal, finishes the Sidekick's
initialization message and publishes the attachment before it draws its first
frame. The bench allows 15 seconds for the terminal, 30 for the attachment and 5
for the frame, 50 in all, and says which of them did not finish. Give a Test
around an attached launch at least 90 seconds, which leaves room for the body
and for the child's shutdown. The fixture starts with the attachment initialization
prompt and progresses through user prompts and entry feedback. The bench joins
the child and its worker at teardown. Each launch gets its own scenario and
session. Use a fresh launch for a scripted Sidekick.

Existing tests can still select the behavior file with `scenario`.

The optional `include` and `mount` arrays pass repeated `--include` and
`--mount` values in order. Each mount value uses the CLI's `SOURCE:TARGET`
syntax. `allowAbsolute={true}` passes `--allow-absolute`. These options belong
to each launch, so a resumed bench supplies the options its new command uses.

The optional `plugins` array passes each path to the child as `--plugin`. Paths
resolve from the invocation's contextual cwd.

Set `mounted={true}` to drive a REPL mounted in the test's own process, with no
child process and no terminal. Input is dispatched and read back inside the
process, so the frames a journey produces do not depend on how terminal input
and timers interleave. The mounted REPL starts in a scope of its own and
inherits nothing from the journey, including its testing session.
`draft={{ lines }}` leaves a long draft open and focused after history generation.
`history={{ rounds, linesPerRound }}` generates a scripted transcript before the
body runs. A mounted launch answers `Terminal.Focus`, `Terminal.Type`,
`Terminal.Key`, `Terminal.Resize`, and `Terminal.WaitForText` by text in the
viewport or the `sidekick-composer` region. Every other component refuses. It
runs the current build.

Inside a `<Test>`, a mounted launch can set `todoRefresh="startup-only"` to
load the checklist at startup and not follow external edits to it. Explicit
reads and writes still use the current file. Omit the option for journeys that
exercise external edits. PTY launches and launches outside `<Test>` refuse it.

Each Terminal hosts one active launch. The bench owns its driver, REPL
process, attached Sidekick, and output capture. Its cleanup joins the child
and drains its output before another bench can use that Terminal. Each launch
starts with a fresh PTY screen. Failure or cancellation retains that launch's
captures. The enclosing test or development Terminal owns the private home.

With `expectExit={true}`, the body triggers a normal exit and `as` binds
`{ exitCode, location, resume }` after PTY output drains. `location` is `null`
when no reopen command is printed. `resume` is an opaque reference available
after a clean exit with a location. Pass it to a later launch in the same
test or development Terminal to reuse the session and home. An explicit
Terminal supplies its current dimensions for both fresh and resumed launches. A standalone bench defaults
to the last size of the resumed launch and otherwise to `160x36`. Each launch
supplies its own contextual cwd. A bench stopped by teardown has null exit
fields.

With `noColor={true}`, the child starts with `NO_COLOR=1` in its environment.
Every other launch starts with it empty, whatever the caller's own says.

With `entryPermissionFixture={true}`, the child loads the permission-wheel
fixture provider for the entry to select as `wheel-permission-fixture`. The
fixture answers no live agent requests and presents a synthetic permission
request through the REPL's normal entry permission UI.

### Check which requests reached the Sidekick provider

Wrap a Markdown `scenario` or `bench-session-peer` launch to record its requests.

```xmd
<ReplBench.SidekickProvider.Record>
  <XMD.Repl sidekick-agent="bench-session-peer">
    <ReplBench.SidekickProvider.Requests as="requests" />
  </XMD.Repl>
</ReplBench.SidekickProvider.Record>
```

Each row identifies the
ACP `method` and the provider `session`, in receipt order. The history covers
`session/new`, `session/load`, and `session/prompt`.
For a Markdown `scenario`, the worker records `session/load` after it recognizes
the requested session ID and before it starts the session. A load row therefore
shows which session was requested. An unknown ID is rejected before a row is
written.

Use `method="session/prompt"` to select just prompts. A prompt row contains the
full `prompt`, the person’s `payload` (including recovery text, or `null` for
standalone feedback), and a `setup` flag. Its `status` starts as `pending` and
changes to `completed`, `failed`, or `cancelled` when the provider settles it.
`answer` contains the exact completed answer source, including trailing
whitespace, or `null`. Pass `includeSetup={true}` to include the attachment
initialization prompt.

A read returns while a request is held. A clean `resume` carries the history
into the next launch. Select `bench-session-peer` on both launches to verify
session reuse. Its `session/new` assigns a fresh ID and `session/load` restores
the requested ID. The Retry journey checks the method sequence and the session
ID. Checks for durable admission use the Sidekick journal.
