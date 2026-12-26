<Cwd as="checkout" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A completed and a failed Round keep their time until the REPL is reopened at " + size.join("x")} timeout="90s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/finished-rounds.md"} waitTimeout="12s" expectExit={true} as="closed">
        <Terminal.WaitForText text="Parcel desk ready." />
        <Repl.Focus.Message />
        <Terminal.Type text="Ship the parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="first" />
        <Terminal.WaitForText text="3s" row={first.row} endOfLine={true} />
        <File path="shipped">yes</File>
        <Terminal.WaitForText text="[S] The parcel left." />
        {/* The chat moves down when the Sidekick's status row leaves with Stop */}
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed ›" as="first" />
        <Terminal.WaitForText text="3s" row={first.row} endOfLine={true} />

        <Terminal.Type text="Check the label." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 2 · ● running" as="second" />
        <Terminal.WaitForText text="2s" row={second.row} endOfLine={true} />
        <If condition={size[0] !== 72}>
          <Terminal.WaitForText text="[R] Round 1 · ✓ completed ›" as="first" />
          <Terminal.WaitForText text="3s" row={first.row} endOfLine={true} />
        </If>
        <Terminal.Screenshot name={"finished-while-running-" + size.join("x")} />
        <File path="checked">yes</File>
        <Terminal.WaitForText text="[S] The label is missing." />
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.WaitForText text="[R] Round 2 · × failed ›" as="second" />
        <Terminal.WaitForText text="2s" row={second.row} endOfLine={true} />
        <Terminal.Screenshot name={"finished-" + size.join("x")} />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>

      <XMD.Repl columns={size[0]} rows={size[1]} resume={closed.resume} waitTimeout="12s">
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[S] The label is missing." />
        <Terminal.WaitForText text="[R] Round 2 · × failed ›" endOfLine={true} />
        <If condition={size[0] !== 72}>
          <Terminal.WaitForText text="[R] Round 1 · ✓ completed ›" endOfLine={true} />
        </If>
        <Terminal.Screenshot name={"reopened-" + size.join("x")} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
