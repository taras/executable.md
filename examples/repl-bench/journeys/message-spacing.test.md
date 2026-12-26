<Cwd as="checkout" />
<Each in={[[160,36],[72,20]]} let="size">
  <Test name={"Message blocks and attached receipts at " + size.join("×")} timeout="90s">
    <XMD.Build checkout={checkout}>
      <XMD.Repl waitTimeout="25s" columns={size[0]} rows={size[1]} scenario={checkout + "/examples/repl-bench/fixtures/parcel-spacing.md"}>
        <Repl.Focus.Message />
        <Terminal.Type text="Check the parcel." />
        <Terminal.Key key="Enter" />
        <Let as="edge" value={size[0] === 160 ? "│   " : "   "} />
        <Terminal.WaitForText text={edge+"[S] Label checked."} />
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.WaitForText text={edge+"[S] Explored"} />
        <Terminal.WaitForText text={edge+"[S] Label checked."} as="settled" />
        <Let as="left" value={size[0] === 160 ? settled.column + 1 : 0} />
        <Let as="blank" value={" ".repeat(size[0] - left)} />
        <Terminal.WaitForText text={blank} at={{row:settled.row-1,column:left}} />
        <Terminal.Screenshot name={"message-blocks-"+size[0]} />
        <Terminal.WaitForText text="Reading its label." endOfLine={true} as="last" />
        <Terminal.WaitForText text="↳ Ran REPL.Bindings" as="bindings" />
        <Terminal.WaitForText text="↳ Ran REPL.Environment" as="environment" />
        <Terminal.WaitForText text={edge+"[S] Explored"} row={bindings.row-1} />
        <AssertEquals actual={[bindings.row-last.row,environment.row-bindings.row,settled.row-environment.row]} expected={[3,1,2]} />
        <If condition={size[0] === 72}>
          <Terminal.Scroll at={environment} delta={-2} />
        </If>
        <Terminal.WaitForText text={edge+"[S] Parcel list ready."} as="ready" />
        <Terminal.WaitForText text="[U] Check the parcel." as="person" />
        <Terminal.WaitForText text={edge+"[S] Checking the parcel."} as="check" />
        {/* The narrow chat ends above that row, so one notch brings it in and one returns */}
        <If condition={size[0] === 72}>
          <Terminal.Scroll at={{row:check.row,column:person.column}} delta={1} />
          <Terminal.WaitForText text="Reading its label." at={{row:check.row-1,column:person.column+4}} />
          <Terminal.Scroll at={{row:check.row,column:person.column}} delta={-1} />
          <Terminal.WaitForText text={edge+"[S] Checking the parcel."} at={check} />
          <Else>
            <Terminal.WaitForText text="Reading its label." at={{row:check.row+2,column:person.column+4}} />
          </Else>
        </If>
        <Each in={[ready.row+1,person.row+1,check.row+1]} let="gap">
          <Terminal.WaitForText text={blank} at={{row:gap,column:left}} />
        </Each>
        <AssertEquals actual={[person.row-ready.row,check.row-person.row]} expected={[2,2]} />

        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Jump to latest" as="latest" />
          <Terminal.Click at={latest} />
          <Repl.Focus.Message />
        </If>
        <Terminal.Type text="Pack the parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text={edge+"[S] Parcel packed."} />
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.Screenshot name={"round-preview-"+size[0]} />
        <Terminal.WaitForText text="[R] Round 2" as="second" />
        <Let as="preview" value={"Parcel contents " + "界".repeat(size[0] === 160 ? 22 : 23) + "…"} />
        <Terminal.WaitForText text={preview} at={{row:second.row+1,column:second.column+4}} endOfLine={true} />
        <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:second.row+2,column:second.column+4}} />
        <Terminal.WaitForText text="↳ Result sent to Sidekick" at={{row:second.row+3,column:second.column+4}} />
        <Terminal.WaitForText text={edge+"[S] Parcel packed."} row={second.row+5} />
        <Terminal.WaitForText text={blank} at={{row:second.row+4,column:left}} />
        {/* Each Round's own rows push the first one above the narrow chat */}
        <If condition={size[0] === 72}>
          <Terminal.Scroll at={second} delta={-1} />
          <Terminal.WaitForText text="Jump to latest" />
        </If>
        <Terminal.WaitForText text="[R] Round 1" as="first" />
        <Terminal.WaitForText text="Small parcel." at={{row:first.row+1,column:first.column+4}} endOfLine={true} />
        <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:first.row+2,column:first.column+4}} />
        <Terminal.WaitForText text="↳ Result sent to Sidekick" at={{row:first.row+3,column:first.column+4}} />
        <Terminal.WaitForText text={blank} at={{row:first.row+4,column:left}} />
        <Terminal.WaitForText text="[R] Round 2" at={{row:first.row+5,column:first.column}} as="second" />
        <XMD.Repl.EntryOutput entry={2} as="recorded" />
        <AssertStringIncludes actual={recorded.text} expected={"Parcel contents "+"界".repeat(32)+"。"} />
        <AssertStringIncludes actual={recorded.text} expected="Retain this packing slip." />
        <Terminal.Click at={second} />
        <Terminal.WaitForText text="Retain this packing slip." />
      </XMD.Repl>
    </XMD.Build>
  </Test>
</Each>
