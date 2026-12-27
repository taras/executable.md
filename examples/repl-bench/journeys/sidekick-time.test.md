<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The conversation gives the Round and the Sidekick's turn their own totals at " + size.join("x")} timeout="90s">
    <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} plugins={[fixtures + "/running-round.ts"]} scenario={fixtures + "/running-round.md"} waitTimeout="15s">
        <Repl.Focus.Message />
        <Terminal.Type text="Review checkout." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="round" />
        <Terminal.WaitForText text="↳ Started by Sidekick" row={round.row + 2} />
        <Terminal.WaitForText text="Sidekick · waiting for Round 1" row={round.row + 3} />
        <Terminal.WaitForText text="3s" row={round.row} />
        <Terminal.Screenshot name={"before-prompt-" + size.join("x")} />

        <File path="start">release</File>
        <Terminal.WaitForText text="claude · coder · " />
        <File path="stream">release</File>
        <File path="tool">release</File>
        <Terminal.WaitForText text="claude · coder · Reading cart.md. · 2s" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="round" />
        <Terminal.WaitForText text="claude · coder · Reading cart.md. · " row={round.row + 1} />
        <Terminal.WaitForText text="↳ Started by Sidekick" row={round.row + 3} />
        <Terminal.WaitForText text="Sidekick · waiting for Round 1" row={round.row + 4} />
        <Terminal.Screenshot name={"round-running-" + size.join("x")} />

        {/* The note takes the next row where it does not fit beside the time */}
        <Terminal.WaitForText text="∞" as="toggle" />
        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="Follow off, won’t continue" as="note" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="round" />
        <AssertEquals actual={note.row} expected={size[0] === 120 ? round.row + 1 : round.row} />
        <Terminal.WaitForText text="s" row={round.row} endOfLine={true} />
        <Terminal.Screenshot name={"follow-off-" + size.join("x")} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
