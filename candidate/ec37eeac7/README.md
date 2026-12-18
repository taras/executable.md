# Parcel conversation checkpoint

The implementation under review is ec37eeac728bbcccd7a575a7bebc2842a8496e92 in draft PR #1753. Its base is #1746 at c688c7366f32bbb1d6374d023a23d4ff7bc7a019. Both #1746 and #1751 were open when checked. #1751 is a sibling branch. The observed main head was 169502be60172d07cbc6cc1b18c78de5874a016d.

The clean terminal run admits Rounds 473–479 after a private Sidekick exchange. At 160×36 the Sessions pane shows the two same-named Codex sessions on consecutive rows in Round 475. Failed Round 477 and interrupted Round 478 retain their participants. At 72×20 the Terminal shows the prompts grouped by original Round after opening Round 473 Output and clearing the south-only filter. The wide chat remains visible in its own pane. run.json records the checkout and revision. The checked-in journey is examples/repl-bench/journeys/parcel-sessions.test.md.

A separate cold-process journey admitted two prompts to one session in the first Round and a third prompt to the same session in the second Round. After a full exit and reopen, the Sessions list had exactly one participant in each Round. Activating its second appearance recovered all three prompts.

## Checks

The three corrected reader journeys and the feedback receipt journey passed. The seven-file agent and History regression command reported 51 passing tests and four failing tests with five failing steps. The two History selection failures and the History admissions failure also occurred on the clean base. The failed assertions and rendered terminals are in verification. The implementation is still under review.
