# Story 1748 terminal evidence

The production REPL at `c688c7366f32bbb1d6374d023a23d4ff7bc7a019` received two entries. Round 1 used the controlled permission fixture and asked “Count north parcels.” Round 2 contained only `<Output>South manifest</Output>`. The single Round 2 divider in both baseline captures precedes the prompt, reply and diagnostic belonging to Round 1. The first wait for the full prompt timed out because the terminal showed a shortened preview. The paired screenshot run submitted the shorter witness “Count no” and captured both sizes from the same session. A separate run used the full one-word witness “North” and [failed at the missing Round 1 divider](verification/two-round-red.log) after locating the complete prompt.

The [wide capture](baseline/before-round-attribution.png) shows the Round 2 reader beside the incorrectly attributed Transcript. The [compact capture](baseline/before-attribution-compact.png) shows the same defect after resizing to 72×20 and clicking Sessions.

Run the [baseline journey](baseline/capture-before-both.test.md) with the REPL Bench plugin on the pinned revision. Its successful assertions describe the original defect. The [unmodified issue probe](verification/native-before.log) separately records the missing wide tab and eleven unimplemented scenarios.

## Seven-Round parcel fixture

The [wide terminal](baseline/parcels/parcel-wide.png) labels the northbound count and south manifest as Round 479 while the center reads “Dispatch receipt signed.” The [compact terminal](baseline/parcels/parcel-compact.png) retains the same wrong divider after the view switch. History shows the failed barcode check at 477, the interrupted pickup at 478, and completed dispatch at 479.

The [pinned Bench journey](baseline/parcels/parcels-473-baseline.test.md) prepares 472 entries with the repository’s History fixture, then enters all seven parcels through the production editor. The controlled ACP provider gives the two Codex route review sessions different keys. A private Sidekick exchange runs before reopening the execution. The [Bench receipt](baseline/parcels/run.json) identifies the clean revision. To reproduce in another prepared checkout, place the two accompanying provider fixtures in its ignored `.bench` directory and update the absolute checkout paths in the journey.
