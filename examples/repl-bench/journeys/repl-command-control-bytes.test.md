<Test name="Round reading displays captured control bytes as text once" timeout="90s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-command-output.md" columns={160} rows={44} waitTimeout="30s">
    <ReplBench.Focus target="sidekick-composer" />
    <ReplBench.Type text="Run the probe." />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="Run the probe." />
    </ReplBench.Region>
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="1 ✓" />
    <ReplBench.WaitForText text="Probe completed." />
    <ReplBench.WaitForText text=" Stop " present={false} />
    <ReplBench.WaitForText text="Round 1" row={2} as="title" />
    <Let as="probe" value={"PROBE\\x1b[2JTAIL\\x0dEND"} />
    <ReplBench.WaitForText text="Output ──" column={title.column} as="output" />
    <ReplBench.WaitForText text={probe} row={output.row+1} as="entryText" />
    <AssertEquals actual={entryText.column === title.column} expected={true} />
    <Repl.Panes.Round text={probe} as="round" />
    <AssertEquals actual={round.body.split(probe).length} expected={2} />
    <ReplBench.WaitForText text="�" present={false} />
  </ReplBench>
</Test>
