<Test name="A wrapped feedback receipt stays muted and aligned with its Round at both widths" timeout="120s">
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
    <Terminal.Scroll at={tail} delta={-12} />
    <Terminal.WaitForText text="│[U] Review the parcel lines." as="person" />
    <Terminal.WaitForText text="/review-fixtures/parcels/parcel-lines.md" at={{row:person.row+1,column:person.column+5}} />
    <Terminal.WaitForText text="[S] Inspecting parcel lines." at={{row:person.row+3,column:person.column+1}} />
    <Terminal.WaitForText text="[R] Round 1" at={{row:person.row+5,column:person.column+1}} />
    <Terminal.Scroll at={person} delta={12} />
    <Each in={[[160,36],[72,20]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Repl.Focus.Message />
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="jump to latest" present={false} />
        <Terminal.WaitForText text="[S] Parcel lines recorded." as="newest" />
        <Terminal.Scroll at={newest} delta={-1} />
        <Terminal.WaitForText text="jump to latest" />
      </If>
      <Terminal.WaitForText text="[R] Round 7 · ✓ completed" as="round" />
      <Terminal.WaitForText text="↳ [X] Round 1," at={{row:round.row+2,column:round.column+4}} />
      <Terminal.WaitForText text="Round 7 result sent to Sidekick" at={{row: round.row+3,column: round.column+4}} />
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
          <Terminal.WaitForText text="Round 7 result sent to Sidekick" row={scrolled.row-2} />
          <Terminal.WaitForText text="↳ Ran REPL.Bindings" at={{row:scrolled.row+1,column:scrolled.column+4}} />
        </Else>
      </If>
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="7 ✓" row={19} />
      </If>
      <Terminal.Screenshot name={"wrapped-receipt-"+size[0]} as="capture" />
      <File path={capture.slice(checkout.length+1)} as="svg" />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*↳ \[X\] Round 1,/.test(svg)} expected={true} />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*Round 7 result sent to Sidekick/.test(svg)} expected={true} />
      <If condition={size[0] === 160}>
        <Terminal.Scroll at={round} delta={-12} />
        <Repl.Focus.RightReading />
        <Each in={["[S] Parcel fixture ready.","│[U] Review the parcel","[S] Inspecting parcel lines.",...Array.from({length:7}, (_, i) => "[R] Round " + (i+1)),"↳ [X] Round 1,","↳ Ran REPL.Bindings"]} let="focused">
          <Terminal.Key key="Alt+ArrowDown" />
          <Terminal.WaitForText text={focused} focused={true} as="selected" />
          <If condition={focused === "[R] Round 4"}>
            <Terminal.Scroll at={selected} delta={4} />
          </If>
          {/* The rows after this one start below the chat */}
          <If condition={focused === "↳ [X] Round 1,"}>
            <Terminal.Scroll at={selected} delta={1} />
          </If>
        </Each>
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text="↳ [X] Round 1," focused={true} />
        <Terminal.Key key="Enter" />
        <Else>
          <Terminal.WaitForText text="Round 7 result sent to Sidekick" as="currentContinuation" />
          <Terminal.Click at={currentContinuation} />
        </Else>
      </If>
      <Terminal.WaitForText text="Entry entry-1 completed." />
      <Terminal.WaitForText text="Show recorded feedback" present={false} />
      <Terminal.Screenshot name={"activated-receipt-"+size[0]} />
      <If condition={size[0] === 160}>
        <Terminal.WaitForText text="Round 7 result sent to Sidekick" as="ending" />
        <Terminal.Scroll at={ending} delta={-1} />
        <Terminal.WaitForText text="jump to latest" as="latest" />
        <Terminal.Click at={latest} />
        <Terminal.WaitForText text="jump to latest" present={false} />
      </If>
    </Each>
  </XMD.Repl>
</Test>
