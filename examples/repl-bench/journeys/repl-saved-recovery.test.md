<Test name="Saved recovery stays visible through resize without a new prompt" timeout="90s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-saved-recovery.md" columns={160} rows={36} waitTimeout="30s" expectExit={true} as="closed">
    <Repl.Focus.Draft />
    <Repl.Sidekick.Activate />
    <ReplBench.Type text="Inspect output." />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="↳ × Sidekick reply failed" count={1} />
    <Terminal.Screenshot name="visible-follow-failure" />
    <ReplBench.WaitForText text="Click X or press Esc" present={false} />
    <ReplBench.WaitForText text="Sidekick ×" present={false} />
    <ReplBench.WaitForText text="Failed to import component" />
    <ReplBench.WaitForText text="! Failed to import component" present={false} />
    <ReplBench.WaitForText text="Feedback receipt unknown." />
    <ReplBench.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
    <ReplBench.WaitForText text="OUTPUT-BEGIN: verified…" at={{row:round.row + 1,column:round.column + 4}} />
    <ReplBench.WaitForText text="↳ Started by Sidekick" at={{row:round.row + 2,column:round.column + 4}} />
    <ReplBench.WaitForText text="Feedback receipt unknown." at={{row:round.row + 3,column:round.column + 4}} />
    <ReplBench.WaitForText text="↳ × Sidekick reply failed" at={{row:round.row + 4,column:round.column + 4}} />
    <ReplBench.WaitForText text="Failed to import component" at={{row:round.row + 5,column:round.column + 6}} />
    <Terminal.Screenshot name="saved-receipt-wide" />
    <ReplBench.SidekickStatus as="before" />
    <ReplBench.EntryOutput entry={1} as="entryBefore" />
    <AssertEquals actual={entryBefore.status} expected="completed" />
    <AssertEquals actual={before.canonical[0].attempted.length} expected={3} />
    <AssertEquals actual={before.canonical[0].completed.length} expected={2} />
    <Each in={["OUTPUT-BEGIN: verified","ROW01: item verified","ROW02: item verified","ROW03: item verified","ROW04: item verified","ROW05: item verified","ROW06: item verified","ROW07: item verified","ROW08: item verified","OUTPUT-END: retained"]} let="line">
      <AssertStringIncludes actual={entryBefore.text} expected={line} />
    </Each>
    <ReplBench.Resize columns={120} rows={30} />
    <ReplBench.WaitForText text="Feedback receipt unknown." />
    <ReplBench.Resize columns={72} rows={20} />
    <ReplBench.WaitForText text="Feedback receipt unknown." />
    <Terminal.Screenshot name="saved-receipt-narrow" />
    <ReplBench.SidekickStatus as="passive" />
    <ReplBench.EntryOutput entry={1} as="entryPassive" />
    <AssertEquals actual={passive.conversation} expected={before.conversation} />
    <AssertEquals actual={passive.messages} expected={before.messages} />
    <AssertEquals actual={passive.canonical} expected={before.canonical} />
    <AssertEquals actual={entryPassive} expected={entryBefore} />
    <ReplBench.Focus target="sidekick-composer" />
    <ReplBench.Type text="Summarize the verified inventory." />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="inventory." />
    </ReplBench.Region>
    <ReplBench.SidekickStatus as="typed" />
    <AssertEquals actual={typed.messages} expected={before.messages} />
    <AssertEquals actual={typed.canonical} expected={before.canonical} />
    <ReplBench.Key key="Ctrl+C" />
    <ReplBench.Key key="Ctrl+C" />
  </ReplBench>
  <AssertEquals actual={closed.exitCode} expected={0} />
</Test>
