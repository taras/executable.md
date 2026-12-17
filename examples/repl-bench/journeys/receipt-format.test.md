<Test name="A wrapped feedback receipt stays muted and aligned with its Round at both widths" timeout="120s">
  <Cwd as="checkout" />
  <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/multiple-round-receipt.md"} waitTimeout="15s">
    <Repl.Focus.Message />
    <Terminal.Type text={"Review the parcel lines.\n/review-fixtures/parcels/parcel-lines.md"} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Parcel lines recorded." />
    <Terminal.WaitForText text="│[U] Review the parcel lines." as="person" />
    <Terminal.WaitForText text="/review-fixtures/parcels/parcel-lines.md" at={{row:person.row+1,column:person.column+5}} />
    <Terminal.WaitForText text="[S] Inspecting parcel lines." at={{row:person.row+2,column:person.column+1}} />
    <Each in={[[160,36],[72,20]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Repl.Focus.Message />
      <Terminal.WaitForText text="[R] Round 7 · ✓ completed" as="round" />
      <Terminal.WaitForText text="↳ [X] Round 1," at={{row:round.row+1,column:round.column+4}} />
      <Terminal.WaitForText text="Round 7 result sent to Sidekick" at={{row: round.row+2,column: round.column+4}} as="continuation" />
      <Terminal.WaitForText text="↳ [X] REPL.Bindings result sent to Sidekick" at={{row:round.row+3,column:round.column+4}} />
      <If condition={size[0] === 72}>
        <Terminal.WaitForText text="Round 7 · ✓ completed" row={18} />
      </If>
      <Terminal.Screenshot name={"wrapped-receipt-"+size[0]} as="capture" />
      <File path={capture.slice(checkout.length+1)} as="svg" />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*↳ \[X\] Round 1,/.test(svg)} expected={true} />
      <AssertEquals actual={/fill="#939da5"[^>]*>[^<]*Round 7 result sent to Sidekick/.test(svg)} expected={true} />
      <If condition={size[0] === 160}>
        <Repl.Focus.RightReading />
        <Each in={["> [S] Parcel fixture ready.",">│[U] Review the parcel","> [S] Inspecting parcel lines.",...Array.from({length:7}, (_, i) => "> [R] Round " + (i+1)),">     ↳ [X] Round 1,",">     ↳ [X] REPL.Bindings"]} let="focused">
          <Terminal.Key key="Alt+ArrowDown" />
          <Terminal.WaitForText text={focused} />
        </Each>
      </If>
      <Terminal.Click at={continuation} />
      <Terminal.WaitForText text="Show recorded feedback" as="show" />
      <Terminal.Click at={show} />
      <Terminal.WaitForText text="Hide recorded feedback" />
      <Terminal.Screenshot name={"activated-receipt-"+size[0]} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Hide recorded feedback" present={false} />
    </Each>
  </XMD.Repl>
</Test>
