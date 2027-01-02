# XMD Profile

Use the XMD Profile plugin to see where an XMD document spends CPU time. Wrap
the work you want measured in `<Profile>`, then read the capture with
`<Profile.Report>` or set two captures side by side with `<Profile.Compare>`.
Start from a checkout prepared with `deno task setup`.

[Capture and report](#capture-a-profile-and-read-it) · [Between two points](#capture-between-two-points) · [Calls](#count-function-calls) · [Baseline](#keep-a-call-count-baseline) · [Baseline beside revisions](#compare-a-baseline-with-base-and-candidate-counts) · [REPL](#profile-a-repl-session) · [Compare](#compare-two-captures) · [REPL changes](#evaluate-a-repl-performance-change) · [Evidence](#read-the-evidence) · [Limits](#what-a-profile-shows-and-what-it-leaves-out) · [Exercises](#write-an-exercise) · [Tests](#run-the-tests) · [Plugin components](#plugin-components)

## Capture a profile and read it

Select the plugin when you run a document. Run from the root of the prepared
checkout.

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts run --plugin ./examples/xmd-profile/plugin.ts exercise.md
```

`<Profile>` samples the XMD process while its content expands and stops when
the content finishes. With `as`, it binds the capture receipt and renders
nothing, so the report is the only output.

```xmd
<Let as="items" value={[1, 2, 3, 4, 5, 6, 7, 8]} />
<Profile label="each-8" as="capture">
  <Each in={items} let="item">
    <Json value={item} />
  </Each>
</Profile>
<Profile.Report path={capture.profile} />
```

The report opens with the sampled, active, idle and profiler time, then gives
four tables: active time by layer, top functions by self time, top XMD frames
by inclusive time, and top source files. The inclusive table leaves out a frame that hands at
least 98% of its time to one callee, so it shows where time fans out. An `Each` over 800 `Json` components
produced this layer table on one run:

```text
| Layer               | Self ms | Share of active |
| `effection`         |   501.8 |           46.8% |
| `xmd core`          |   190.8 |           17.8% |
| `effectionx`        |    89.3 |            8.3% |
| `deno runtime`      |    80.9 |            7.5% |
| `garbage collector` |    61.7 |            5.8% |
```

A layer names where a frame's source came from: `xmd <package>` for this
repository's packages, `effection` and `effectionx`, `npm <name>` for other
dependencies, `deno runtime` and `node builtin` for runtime code, `eval block`
for code a document evaluated, `wasm` for WebAssembly modules, and `native` for runtime operations with no
script behind them.

Add `focus` to see what calls one function. The report gains two tables for
it: its immediate callers, and every frame from this repository's packages
above it on the stack, nearest first, each with the time that reaches the
function through it.

```xmd
<Profile.Report path={capture.profile} focus="expandListSegments" />
```

## Capture between two points

Use `<Profile.Start>` and `<Profile.Stop>` when the work to measure is not the
content of one element. The capture covers everything the process does between
them.

```xmd
<Profile.Start label="span" />
<Each in={[1, 2, 3, 4]} let="item">
  <Json value={item} />
</Each>
<Profile.Stop label="span" as="capture" />
<Profile.Report path={capture.profile} />
```

## Count function calls

Set `mode="calls"` to count how many times each function runs, in place of
sampling time. A count shows how much work was asked for, not how long it took.

```xmd
<Let as="items" value={[1, 2, 3, 4, 5, 6, 7, 8]} />
<Profile label="each-8" mode="calls" as="capture">
  <Each in={items} let="item">
    <Json value={item} />
  </Each>
</Profile>
<Profile.Report path={capture.calls} />
```

The report gives calls by layer and the most-called functions. Anonymous
functions are totalled per source file, because a position is all that tells
them apart and positions move between revisions.

A count is good evidence for three things:

- **How work scales.** The same calls per item at two sizes means the work is
  linear. A figure that rises with the size means it is not.
- **Repeated work.** A large count for a small input points at something done
  again that could be done once.
- **That a change altered a path.** The count moves by the same amount on every
  run and every machine. A run driven by timers or interactive input can still
  vary, because the work itself varies.

It misses as much as it shows:

- **Cost inside a function.** A function entered once that loops many times
  counts once.
- **Work outside JavaScript.** Garbage collection, WebAssembly and file system
  calls are not counted.
- **Weight.** A layer made of many small functions looks larger by count than it
  is by time.
- **Harmless changes.** Extracting a helper adds calls without adding time.

Use a count to decide when to look, and a time capture to see what it costs.
Counting slows the work by about a third, so they are separate captures. The
runtime keeps one set of call counters, so a second call-count capture is
refused while one is open.

## Keep a call-count baseline

A baseline is a Markdown document recording how much work an exercise asks for:
its calls, by layer. `<Profile.Baseline>` compares a run with it and fails when a
measure moves by more than the tolerance, in either direction.

A failure means the amount of work changed. It is a reason to measure the time,
not proof that the exercise got slower, and a pass is not proof that it did not.
The change appears as a difference in that document, to review like any other.

[loop-json.md](baselines/loop-json.md) is the worked example. It counts a loop
of `Json` components at 50 and 200 iterations and compares the calls per
iteration with [loop-json.baseline.md](baselines/loop-json.baseline.md).

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts run --plugin ./examples/xmd-profile/plugin.ts \
  examples/xmd-profile/baselines/loop-json.md
```

The check never writes. Set `XMD_PROFILE_UPDATE=1` on the same command to
record the baseline again after an intended change.

- One capture gives calls by layer. Two captures of the same work at different
  sizes give calls per unit of work by layer, and the fixed calls.
- Layers under 0.1% of the total are recorded together as other layers. This row is printed but never fails comparison. A check
  uses the layers its baseline named.
- The document records the runtime and platform. A run anywhere else is
  reported as not compared, because the runtime's own functions are counted.
- Run a baseline exercise in a process of its own, as `xmd run` does. The call
  counters cover the whole process, so work running beside the exercise is
  counted with it.
- A REPL driven through a terminal is not a stable measure. The number of frames
  it prepares depends on how input and timers interleave, and its rendering
  calls move with that number. Mount the REPL, as the typing exercise does.

[typing.md](baselines/typing.md) counts thirty keystrokes in the Sidekick composer
through a REPL mounted by ReplBench. It has four cells, each with a baseline
document of its own, and each changes one thing:

- A sparse screen, 2 rounds of 32 lines, is the floor.
- A full screen, 12 rounds of 32 lines, adds what every keystroke costs once the
  screen is full.
- A long history, 52 rounds of 32 lines, adds what grows with the length of the
  conversation.
- A long entry, 12 rounds of 368 lines, adds what grows with the length of the
  selected entry.

It is a `Test` document, run on its own:

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/xmd-profile/baselines/typing.md
```

More than half of its calls are the terminal emulator the mounted page reads the
screen with, so read the rows for this repository's packages, not the total. The
typing comparison in ReplBench still supplies milliseconds.

[scrolling.md](baselines/scrolling.md) measures entry-reading wheel bursts at sparse,
full, long-history and long-entry sizes, plus spaced notches at the full size.
After history setup, each case resizes from 200×52 to 199×52 and back before
positioning the reading. This clears the layout engine's accumulated element
IDs before the capture. The wheel exercise runs at 200×52 from the verified
starting window.

[scrolling-draft.md](baselines/scrolling-draft.md) measures arrow keys with a still
window, a window moved by warm-up, and a longer draft. Its `draft-wheel` case
measures bursts that move the draft window three rows per notch without moving
the caret. It records
[scrolling-draft-wheel.baseline.md](baselines/scrolling-draft-wheel.baseline.md).

The three mounted baseline documents use `todoRefresh="startup-only"`. Each
launch loads its checklist and supports explicit reads and writes. The capture
exercises typing or scrolling without following external edits. Record one
capture per case and compare it at the default 1% tolerance.

## Compare a baseline with base and candidate counts

`<Profile.CompareBaseline>` sets a saved baseline beside fresh call counts from
two revisions. Each measure gets three columns: the saved baseline, the fresh
base and the fresh candidate. The other layers row adds up every layer the
baseline did not name. The comparison reads only. It never fails because a
value moved, and it writes nothing, even with `XMD_PROFILE_UPDATE=1`.

1. In each revision's checkout, run the baseline document with
   `XMD_PROFILE_UPDATE` unset. The captures are written before the document
   compares them, so a measure outside its tolerance still leaves them.
2. Copy each `.calls.json` capture and the receipt beside it. Copy the base
   revision's files into `.bench/compare/base` and the candidate's into
   `.bench/compare/candidate`, in the checkout that holds the saved baseline.
3. From the root of that checkout, name the baseline and both sides:

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts run --plugin ./examples/xmd-profile/plugin.ts -e '
<Profile.CompareBaseline
  path="examples/xmd-profile/baselines/loop-json.baseline.md"
  base={[{calls: ".bench/compare/base/baseline-loop-50.calls.json", units: 50}, {calls: ".bench/compare/base/baseline-loop-200.calls.json", units: 200}]}
  candidate={[{calls: ".bench/compare/candidate/baseline-loop-50.calls.json", units: 50}, {calls: ".bench/compare/candidate/baseline-loop-200.calls.json", units: 200}]}
/>'
```

Each side takes the captures in the same form as `<Profile.Baseline>`.
The comparison stops with a reason when the inputs do not describe the same
work:

- The baseline, a capture or the receipt beside a capture is missing.
- A side's units differ from the baseline's.
- Two receipts record different runtimes, on the same side or across sides.
- The base and candidate captures at the same position have different labels.
- A function falls in one layer in one capture and in another layer elsewhere.

Counts include runtime internals, so the output states the runtime of each
column. A receipt written before captures recorded the runtime, such as one from
an older base revision, records none. That side reads as unverified, and the
comparison still runs: its columns are marked unverified, and nothing claims the
columns ran on the same runtime. When every fresh receipt that records a runtime
names one other than the baseline's, as after a runtime upgrade, the saved
column is marked not comparable and the fresh base and candidate columns still
compare with each other.

Both sides use the layers the baseline named. A layer that a side never ran
reads 0.

## Profile a REPL session

A REPL launched with the plugin keeps a capture open across entries, so the
capture covers what the interface does between them. Submit
`<Profile.Start label="typing" />` as one entry, use the REPL, then submit
`<Profile.Stop label="typing" />` as a later entry.

Drive the REPL from [ReplBench](../repl-bench/README.md) to repeat the same
actions on every run. Its `XMD.Repl` takes a `plugins` array, and
[repl-typing.test.md](journeys/repl-typing.test.md) is the worked example: it
submits the start entry, types into the Sidekick composer, submits the stop
entry and reads the capture from the test. Run it from the root of the
checkout, where its plugin path and capture directory resolve.

## Compare two captures

Capture the same exercise twice, then name both profiles. Rows are ordered by
the size of the change, so the largest movement in either direction comes
first.

```xmd
<Profile.Compare
  baseline="captures/baseline/each-800.cpuprofile"
  candidate="captures/candidate/each-800.cpuprofile"
/>
```

Compare captures taken on the same host at similar load, with the same
workload and sampling interval. The receipt beside each profile records the
load average at the start of its capture.

## Evaluate a REPL performance change

1. **Run both revisions under the same conditions.** Record the full commit
   SHAs, any probe patches, the runtime version and platform. Give both
   revisions the same terminal size, history, draft and starting viewport.
   Repeat the same warm-up, inputs, screen reads and waits. To measure how cost
   grows with draft length, vary only draft length and compare calls per input
   at each size.
2. **Check whether the base reproduces the saved counts.** On the base
   revision, run the affected baseline documents with `XMD_PROFILE_UPDATE`
   unset. Save the results, including failures. If a measurement falls outside
   its tolerance, compare fresh captures from the base and candidate to see
   what changed between them.
3. **Keep the capture and receipt from every run.** Give each run its own
   directory or label, including repeated runs of the same workload. If you
   reuse a directory and label, copy both files before starting the next run.
4. **Show where the call count changed.** Group the function rows in each
   `.calls.json` capture by source: CLI production code, test harness, terminal
   emulator, and other. Count test-only helpers with the harness even when
   they live under `src/`. Check that the groups add up to each capture’s total,
   then compare the groups across revisions.
5. **Measure what you want to claim.** Use call counts to show how often code
   ran. Use CPU samples to estimate time spent in a function, and say whether
   that includes functions it called. To measure latency, name the start and
   end of the interaction, such as
   [a keypress and the completed terminal write](../repl-bench/README.md#compare-mounted-typing-latency).
   Time both revisions on the same host with the profiler off. Repeat in pairs,
   alternate which revision runs first, and report the median, p95, and how
   much the results varied across pairs.
6. **Update a baseline once you can explain why it changed.** Run the affected
   baseline document with `XMD_PROFILE_UPDATE=1` and inspect the diff. Keep only
   the changes your comparison explains. Record any unrelated drift alongside
   the base capture that shows it. Unset `XMD_PROFILE_UPDATE`, rerun the
   document, and verify that the updated measurements pass at their existing
   tolerances.

## Read the evidence

Each capture writes two files into `dir`, which defaults to `.bench/profile`
under the contextual working directory.

- `<label>.cpuprofile` is the V8 CPU profile. Chrome DevTools loads it in the
  Performance panel for a flame chart.
- `<label>.calls.json` takes the profile's place in calls mode: the total, and
  for each function its name, source, layer and count.
- `<label>.json` is the receipt: `label`, `runtime`, `profile`, `startedAt`,
  `durationMs`, `intervalUs`, `samples`, `nodes`, `bytes` and `loadAverage`.
  `runtime` names the engine, its version and the platform, in the form a
  baseline records.

A capture whose content fails still writes both files, and the failure
continues to the caller.

## What a profile shows and what it leaves out

A profile attributes sampled time to the JavaScript frame that was running in
the XMD process. State these limits in an exercise that would otherwise depend
on them.

- **Native work has no frames below it.** File system calls, terminal writes
  and other runtime operations appear as `native` or `deno runtime` rows.
- **Other processes are absent.** An agent, an `exec` child and a nested `xmd`
  command each run outside the profiled process.
- **Waiting is not work.** Idle time is reported in the opening line and kept
  out of every share.
- **The profiler measures itself.** Starting and stopping a capture costs about
  0.2 seconds, reported as profiler time and kept out of active time. Size a
  workload so its active time is well above that.
- **Load moves the numbers.** A busy host stretches every row. Trust ratios
  between runs taken at similar load over absolute milliseconds.
- **A TypeScript position is a script line.** The runtime profiles the
  transpiled script and gives the profiler no source map, so a row for a `.ts`
  file says `script line`. Find the function by its name.
- **Short functions are statistical.** The default interval is 200
  microseconds, so a function faster than that appears only in proportion to
  how often it runs.

## Write an exercise

Give these, and a result can be trusted:

1. **The expectation**, in one falsifiable sentence about where time goes.
2. **The workload and its size**, and why that size.
3. **The build**: the checkout and its exact revision.
4. **What to read off the report**: which layer, function or frame, and
   whether the expectation is about self or inclusive time.
5. **The discriminating control**: a second size at which the time must scale,
   or a variant in which the named frame must not appear. An expectation that cannot
   fail has not been verified.

## Run the tests

```sh
bun test --timeout=300000 ./examples/xmd-profile/tests
deno test --allow-all --cached-only --frozen --node-modules-dir=none examples/xmd-profile/tests
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/xmd-profile/journeys
```

The journeys use the plugins declared in `examples/xmd-profile/xmd.json`: this
one and ReplBench, which the REPL journey drives through a Bun PTY.

## Plugin components

The plugin registers its components for `xmd run`, `xmd test` and `xmd repl`.

| Component | Contract |
| --- | --- |
| `Profile` | A paired invocation captures a CPU profile of its content. `label` names the files; it starts with a letter or digit and may contain letters, digits, `.`, `_` and `-`, up to 64 characters. `dir` is relative to the contextual working directory. `interval` is the sampling interval in microseconds, at least 50, default 200. `mode="calls"` counts function calls in place of sampling time. Without `as` it renders its content. `as` binds the receipt. Reusing a label replaces that capture. |
| `Profile.Report` | Reads the capture at `path` and renders the report; a `.calls.json` capture gives calls by layer and the most-called functions. `top` limits the function, frame and source tables, default 12. `focus` names a function and adds its callers; a name the profile never ran fails. `as` binds the summary, with times in microseconds. |
| `Profile.Compare` | Reads the profiles at `baseline` and `candidate` and renders the change in active time, by layer and by function. `top` limits the function table, default 12. `as` binds the comparison. |
| `Profile.Start` | Starts a capture named `label` that stays open after this element. It takes the same `label`, `dir` and `interval` as `Profile`. A label that is already open fails. |
| `Profile.Stop` | Stops the open capture named `label` and writes its files. `as` binds the receipt. A label with no open capture fails. |
| `Profile.Baseline` | Compares call counts with the baseline document at `path`. `captures` is one or two objects, each with `calls` naming a call-count capture and, for two, `units` giving the size of the work. `title` and `tolerance`, a percentage that defaults to 1, are recorded when the baseline is written. A measure beyond the tolerance fails; a missing baseline fails and says how to record one. `as` binds the result. |
| `Profile.CompareBaseline` | Reads the baseline document at `path` and the call-count captures in `base` and `candidate`, each one or two objects shaped like `Profile.Baseline`'s `captures`, with the receipt beside each capture. Renders each measure with its saved, fresh base and fresh candidate values. Inputs that do not describe the same work fail with the reason. It never writes. `as` binds `path`, `title`, `units`, `runtime`, `status` and `rows`. `runtime` has `baseline`, `base` and `candidate`, where a side is `null` when a receipt on it records no runtime. `status` has `fresh`, `verified` or `unverified`, and `saved`, `verified`, `unverified` or `not comparable`. Each row has `name`, `saved`, `base` and `candidate`. |
