<Test name="A receipt covering seven Rounds is muted and opens from each Round at both widths" timeout="120s">
  <Cwd as="checkout" />
  <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/multiple-round-receipt.md"} waitTimeout="15s">
    <Repl.Focus.Message />
    <Terminal.Type text={"Review the parcel lines.\n/review-fixtures/parcels/parcel-lines.md"} />
    <Terminal.Key key="Enter" />
    <XMD.Repl.Entry entry={1} />
    <XMD.Repl.SidekickStatus as="chat" />
    <AssertEquals actual={chat.messages.length} expected={2} msg="The fixture's initialization and the parcel review request" />
    <XMD.Repl.Sidekick.AwaitMessageHandled message={chat.messages.at(-1)} />
    <Terminal.WaitForText text="Parcel lines recorded." />
    <Terminal.WaitForText text="[R] Round 7" as="tail" />
    <Terminal.Scroll at={tail} delta={-40} />
    <Terminal.WaitForText text="[U] Review the parcel lines." as="person" />
    <Terminal.WaitForText text="/review-fixtures/parcels/parcel-lines.md" at={{row:person.row+1,column:person.column+4}} />
    <Terminal.WaitForText text="[S] Inspecting parcel lines." at={{row:person.row+3,column:person.column}} />
    <Terminal.WaitForText text="[R] Round 1" at={{row:person.row+5,column:person.column}} />
    <Terminal.Scroll at={person} delta={40} />
    <Each in={[[160,36],[72,20]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Repl.Focus.Message />
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="Jump to latest" present={false} />
        <Terminal.WaitForText text="[S] Parcel lines recorded." as="newest" />
        <Terminal.Scroll at={newest} delta={-1} />
        <Terminal.WaitForText text="Jump to latest" />
      </If>
      <Terminal.WaitForText text="[R] Round 7 · ✓ completed" as="round" />
      <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:round.row+2,column:round.column+4}} />
      <Terminal.WaitForText text="↳ Result sent to Sidekick" at={{row:round.row+3,column:round.column+4}} as="seventh" />
      <If condition={size[0] === 160}>
        <Terminal.Scroll at={round} delta={1} />
        <Terminal.WaitForText text="[S] Parcel lines recorded." />
        <Terminal.WaitForText text="[R] Round 7 · ✓ completed" as="round" />
        <Terminal.WaitForText text="[S] Explored" at={{row:round.row+5,column:round.column}} as="automatic" />
        <Terminal.WaitForText text="↳ Ran REPL.Bindings" at={{row:automatic.row+1,column:automatic.column+4}} />
        <Else>
          <Terminal.Scroll at={round} delta={1} />
          <Terminal.WaitForText text="[S] Parcel lines recorded." />
          <Terminal.WaitForText text="[S] Explored" as="scrolled" />
          <Terminal.WaitForText text="↳ Result sent to Sidekick" row={scrolled.row-2} />
          <Terminal.WaitForText text="↳ Ran REPL.Bindings" at={{row:scrolled.row+1,column:scrolled.column+4}} />
        </Else>
      </If>
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="7 ✓" row={19} />
      </If>
      <Terminal.Screenshot name={"wrapped-receipt-"+size[0]} as="capture" />
      <File path={capture.slice(checkout.length+1)} as="svg" />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*↳ Started by Sidekick/.test(svg)} expected={true} />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*↳ Result sent to Sidekick/.test(svg)} expected={true} />
      {/* Round 7's own row opens the one receipt on Round 7, by keyboard at 160 and by pointer at 72 */}
      <Terminal.WaitForText text="[R] Round 7 · ✓ completed" as="last" />
      <Terminal.WaitForText text="↳ Result sent to Sidekick" row={last.row+3} as="seventh" />
      <If condition={size[0] === 160}>
        <Repl.Focus.RightReading />
        <Loop max={48}>
          <Terminal.Key key="Alt+ArrowDown" />
          <Try>
            <Terminal.WaitForText text="↳ Result sent to Sidekick" focused={true} row={seventh.row} timeout="200ms" />
            <Break />
            <Catch></Catch>
          </Try>
        </Loop>
        <Terminal.WaitForText text="↳ Result sent to Sidekick" focused={true} row={seventh.row} />
        <Terminal.Key key="Enter" />
        <Else>
          <Terminal.Click at={seventh} />
        </Else>
      </If>
      <Terminal.WaitForText text="Sidekick’s work  Round 7" />
      <Terminal.WaitForText text="Round 7 ›" />
      <Terminal.WaitForText text="Next link (7/7)" />
      <Terminal.WaitForText text="Entry entry-1 completed." />
      <Terminal.WaitForText text="Show recorded feedback" present={false} />
      <Terminal.Screenshot name={"activated-receipt-"+size[0]} />
      {/* Escape closes it and returns to Round 7's row, where the chat was */}
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Sidekick’s work" present={false} />
      <Terminal.WaitForText text="↳ Result sent to Sidekick" focused={true} row={seventh.row} />
      <Terminal.WaitForText text="[R] Round 7 · ✓ completed" row={last.row} />
      <If condition={size[0] === 160}>
        <Terminal.WaitForText text="[S] Parcel lines recorded." as="ending" />
        <Terminal.Scroll at={ending} delta={-1} />
        <Terminal.WaitForText text="Jump to latest" as="latest" />
        <Terminal.Click at={latest} />
        <Terminal.WaitForText text="Jump to latest" present={false} />
      </If>
    </Each>
  </XMD.Repl>
</Test>
