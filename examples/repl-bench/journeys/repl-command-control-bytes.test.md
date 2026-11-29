<Test name="Selected work displays captured control bytes as text once" timeout="60s">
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
    <ReplBench.WaitForText text="│  Output" as="output" />
    <ReplBench.WaitForText text={"PROBE\\x1b[2JTAIL\\x0dEND"} row={output.row+1} as="entryText" />
    <AssertEquals actual={entryText.column === output.column+3} expected={true} />
    <ReplBench.WaitForText text={"PROBE\\x1b[2JTAIL\\x0dEND"} count={1} />
    <ReplBench.WaitForText text="�" present={false} />
  </ReplBench>
</Test>
