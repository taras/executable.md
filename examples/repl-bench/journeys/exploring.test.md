<Cwd as="checkout" />

<Test name="Consecutive reads share one group that says Exploring and then Explored" timeout="120s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/exploring.ts"]} sidekick-agent="bench-exploring" waitTimeout="12s">
      <Repl.Focus.Message />
      <Terminal.Type text="Find the parcel notes." />
      <Terminal.Key key="Enter" />

      {/* The first results are still being read, so the group has no row yet */}
      <Terminal.WaitForText text="[S] Exploring" as="first" />
      <Terminal.WaitForText text="Sidekick · Automatic feedback · generating" row={first.row + 1} />
      <File path="go-1">release</File>
      <Terminal.WaitForText text={'↳ Searched files for "Count zero"'} row={first.row + 1} />

      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[S] Exploring" as="active" />
        <Terminal.WaitForText text={'↳ Searched files for "Count zero"'} row={active.row + 1} />
        <Terminal.WaitForText text={size[0] === 120 ? "Sidekick · generating" : "Sidekick · Automatic feedback · generating"} row={active.row + 2} />
        <Terminal.WaitForText text="[S] Automatic feedback" present={false} />
        <Terminal.Screenshot name={"exploring-" + size.join("x")} />
      </Each>
      <Terminal.Resize columns={160} rows={36} />
      <Repl.Focus.Message />
      <File path="go-2">release</File>
      <Terminal.WaitForText text="[S] No notes were found." />

      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[S] Explored" as="group" />
        <Terminal.WaitForText text={'↳ Searched files for "Count zero"'} row={group.row + 1} as="searched" />
        <Terminal.WaitForText text="↳ Ran 3 commands" row={group.row + 2} />
        <Terminal.WaitForText text="↳ Couldn't read missing.txt" row={group.row + 3} as="failed" />
        <Terminal.WaitForText text="[S] No notes were found." row={group.row + 5} />
        <Terminal.WaitForText text="Exploring" present={false} />
        <Terminal.WaitForText text="Automatic feedback" present={false} />
        <Terminal.WaitForText text="result sent to Sidekick" present={false} />
        <Terminal.Screenshot name={"explored-" + size.join("x")} />

        {/* By pointer */}
        <Terminal.Click at={searched} />
        <Terminal.WaitForText text="Receipt · turn" />
        <Terminal.WaitForText text="Source" as="source" />
        <Terminal.Click at={source} />
        <Terminal.WaitForText text={'<REPL.Search query="Count zero"'} />
        <Terminal.Screenshot name={"explored-receipt-" + size.join("x")} />
        <Repl.Focus.Message />

        {/* By keyboard: Down reaches each row and never the heading, and Enter opens the receipt */}
        <If condition={size[0] === 160}>
          <Repl.Focus.RightReading />
          <Each in={['↳ Searched files for "Count zero"', "↳ Ran 3 commands", "↳ Couldn't read missing.txt"]} let="focused">
            <Terminal.Key key="Alt+ArrowDown" />
            <Terminal.WaitForText text={focused} focused={true} />
          </Each>
          <Terminal.Key key="Alt+ArrowUp" />
          <Terminal.WaitForText text="↳ Ran 3 commands" focused={true} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="REPL.Environment" />
          <Repl.Focus.Message />
        </If>
      </Each>

      {/* A person's message and a reply each end the group before them; what answers a Round goes under it */}
      <Terminal.Resize columns={160} rows={36} />
      <Repl.Focus.Message />
      <Terminal.Type text="Count the parcels." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="[S] Twelve parcels counted." />
      <Terminal.WaitForText text="Stop" present={false} />
      <Terminal.WaitForText text="[S] Twelve parcels counted." as="last" />
      <Terminal.WaitForText text="↳ Explored · Read Round 1's output" row={last.row - 2} />
      <Terminal.WaitForText text="↳ Result sent to Sidekick" row={last.row - 3} />
      <Terminal.WaitForText text="↳ Started by Sidekick" row={last.row - 4} />
      <Terminal.WaitForText text="[R] Round 1" row={last.row - 6} as="round" />
      <Terminal.WaitForText text="[S] Automatic feedback" present={false} />
      <Terminal.WaitForText text="[S] Checking the desk first." as="reply" />
      <Terminal.WaitForText text="[S] Explored" row={reply.row + 2} />
      <Terminal.WaitForText text="↳ Ran REPL.Bindings" row={reply.row + 3} />
      <AssertEquals actual={round.row} expected={reply.row + 5} />
      {/* One tick up reaches the start of the chat, where both headings are in view */}
      <Terminal.Scroll at={reply} delta={-1} />
      <Terminal.WaitForText text="[S] Explored" count={2} />
      <Terminal.WaitForText text={'↳ Searched files for "Count zero"'} as="searched" />
      <Terminal.WaitForText text="[S] Explored" row={searched.row - 1} />
      <Terminal.Screenshot name="explored-boundaries-160x36" />
    </XMD.Repl>
  </TempDir>
</Test>
