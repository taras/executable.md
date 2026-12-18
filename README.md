# Story 1748 terminal evidence

The production REPL at `c688c7366f32bbb1d6374d023a23d4ff7bc7a019` received two entries. Round 1 used the controlled permission fixture and asked “Count north parcels.” Round 2 contained only `<Output>South manifest</Output>`. The single Round 2 divider in both baseline captures precedes the prompt, reply and diagnostic belonging to Round 1. The first wait for the full prompt timed out because the terminal showed a shortened preview. The paired screenshot run submitted the shorter witness “Count no” and captured both sizes from the same session. A separate run used the full one-word witness “North” and [failed at the missing Round 1 divider](verification/two-round-red.log) after locating the complete prompt.

The [wide capture](baseline/before-round-attribution.png) shows the Round 2 reader beside the incorrectly attributed Transcript. The [compact capture](baseline/before-attribution-compact.png) shows the same defect after resizing to 72×20 and clicking Sessions.

Run the [baseline journey](baseline/capture-before-both.test.md) with the REPL Bench plugin on the pinned revision. Its successful assertions describe the original defect. The [unmodified issue probe](verification/native-before.log) separately records the missing wide tab and eleven unimplemented scenarios.
