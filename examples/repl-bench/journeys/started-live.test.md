<Cwd as="checkout" />
<Test name="Started by Sidekick opens its saved response while the Round runs, and Escape returns to it" timeout="90s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} sidekick-agent={checkout + "/examples/repl-bench/fixtures/failing-follow.md"} waitTimeout="12s">
      <Terminal.WaitForText text="Parcel review ready." />
      <Repl.Focus.Message />
      <Terminal.Type text="Check the parcel." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Parcel gate held" />
      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="round" />
        <Terminal.WaitForText text="↳ Started by Sidekick" as="started" />
        <Terminal.WaitForText text="Result sent to Sidekick" present={false} />
        <Terminal.Click at={started} />
        <Terminal.WaitForText text="Sidekick’s work  Round 1" />
        <Terminal.WaitForText text="<REPL.Submit />" />
        <Terminal.WaitForText text="Round 1 ›" as="link" />
        <Terminal.WaitForText text="Source" row={link.row} />
        <Terminal.WaitForText text="Output" row={link.row} as="output" />
        <Terminal.Screenshot name={"started-live-source-"+size[0]} />
        <Terminal.Click at={output} />
        <Terminal.WaitForText text="No result has been sent" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Sidekick’s work" present={false} />
        <Terminal.WaitForText text="↳ Started by Sidekick" focused={true} row={started.row} />
        <Terminal.WaitForText text="[R] Round 1 · ● running" row={round.row} />
        <Terminal.Screenshot name={"started-live-escaped-"+size[0]} />
      </Each>
      <File path="release-parcel">release</File>
      <Terminal.WaitForText text="1 ✓" />
    </XMD.Repl>
  </TempDir>
</Test>
