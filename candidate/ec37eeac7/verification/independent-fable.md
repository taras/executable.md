# Independent feedback review

Provider: Claude ACP. Model selection: fable. Effort: low. Revision: ec37eeac728bbcccd7a575a7bebc2842a8496e92.

## Review verdict: request changes — ec37eeac728bbcccd7a575a7bebc2842a8496e92 (base c688c7366f32bbb1d6374d023a23d4ff7bc7a019), story #1748

The Round-grouping design itself is sound — ownership is carried on each turn (`ReplSessionTurn.entry`, `packages/cli/src/repl/application.ts:681`) from the record/live slot rather than the Round being read, which is the fix the story's attribution regression demanded, and the new journey exercises both terminal sizes with the duplicate-name 475 fixture. But the commit does not pass the repository's own existing gates, and several acceptance bullets have neither implementation nor evidence.

### Blocking

**1. Regression: existing CI-gated suites fail at this exact commit (verified by running them).**
`deno test packages/cli/tests/repl-presentation-style.test.ts --filter "Checkpoint #971"` fails 3 of 4: **A5** (`repl-presentation-style.test.ts:5786`) and the A5 grapheme-fitting test still drive the removed `All sessions ▾` selector; **A2** and **A4** fail because the narrow outlet now shows the Sessions/Transcript tab row instead of the surface those tests await ("the Sessions surface was never shown"). `repl-wheel-scroll.test.ts` also fails (0 passed / 1 failed) — it focuses the deleted selector at `repl-wheel-scroll.test.ts:79`. Only `repl-agent-journey.test.ts` was updated for the new presentation; the same stale assertions remain at least in `repl-wheel-burst.test.ts:276–297`, `repl-focus-regions.test.ts:345`, `repl-sidekick-presentation.test.ts:2697,3217`, `repl-journey.test.ts:1716,2795`, `repl-agent-journey.test.ts:1948`, and the bench journeys `repl-transcript-wheel.test.md:44`, `repl-bench.test.md:222`, `repl-transcript-keyboard.test.md`. This is a regression in the committed state, not missing acceptance. Correction: sweep every consumer of the removed selector/status-suffix presentation and update or retire those assertions with the behavior they now gate.

**2. Missing acceptance: Transcript pin / single "jump to latest" / resume-following.**
The only jump-to-latest control is the Sidekick's, keyed `sidekick:latest` and gated on `SIDEKICK_WINDOW` (`application.ts:16008–16016`); nothing equivalent exists for `SESSIONS_WINDOW`, which backs both tabs (`application.ts:12080, 13836`). The story's three arrival scenarios (pin through repeated acknowledged arrivals, exactly one cue, follow after activation) are unimplemented and the new journey never appends an event while scrolled up, despite the preview instructing exactly that probe. Missing acceptance, not a regression.

**3. Missing acceptance: independent per-tab selection and keyboard position.**
Tab switching swaps only a single scroll offset (`otherConversationOffset`, reducer at `application.ts:3200–3212`). Focused row and keyboard position are keyed to rows that change identity across tabs, so the "Preserve the reader's place between tabs" scenario (selected row + remembered keyboard row) has no mechanism and no test. Scroll alone is the one third of that bullet that's handled.

**4. Evidence gap: narrow Back restoration and exact-key inspection are untested.**
Message rows reuse the pre-existing marker navigation (`compactTurn`, `application.ts:15563–15576`), which may well satisfy "Back restores exact filter, focus and terminal row" and "inspection identifies the north session by its exact key" — but the new journey (`examples/repl-bench/journeys/parcel-sessions.test.md`) never opens a message at 72×20, never presses Back, and never inspects a row. These named scenarios remain placeholders; distinguish them as unproven acceptance rather than defects.

### Non-blocking

- **Minimalism/performance — dead selector plumbing still measured every frame.** `program.ts:6940–6955` still calls `selectorName`/`fitCells` per presentation pass and injects `context.selector`, but no consumer remains (`ReplPresentationContext.selector`, `application.ts:12420`, is read nowhere). `selectorName`, `SELECTOR_MARK`, `selectorRoomOf` (`application.ts:16957–16987`), the `toggle-session-filter` action and its `session-filter` select (`actions.ts:386`, `rows.ts:499`) no longer have a producing row. This is a wasted engine round-trip on a per-frame UI path plus removable API surface; deleting it also removes the reducer's shared-arm awkwardness at `application.ts:3200`.
- **Clear label fallback can mislabel.** `turns.find((turn) => turn.sessionKey === filter)` (`application.ts:8860–8867`) yields "Clear · Unnamed session" whenever the filtered key has no turn in this reading (e.g. a Sidekick-owner filter chosen from the two-owner surface). Prefer the key itself over a wrong "Unnamed".
- **Naming debt:** `state.filtering` now means "Sessions tab active" while its doc at `application.ts:1283–1291` still describes a chooser whose dismissal "is not a choice". Rename or re-document; the next reader will mis-trace tab state.
- Session-name journal plumbing is clean: optional `sessionName` round-trips with a type guard (`journal.ts:936–941`) and old records stay readable, matching the spec's compatibility line.

**Verification I ran** (read-only, repo toolchain, prepared checkout): the two test commands above; everything else is source-traced. I did not run the 240s PTY bench journey or CI, per the assignment bounds.

**Requested revision:** fix finding 1 (gate sweep) and implement or explicitly descope findings 2–3 with coordinator sign-off; add journey coverage for finding 4. Items under non-blocking are at the implementer's discretion but the dead selector measurement should go with the same sweep.

