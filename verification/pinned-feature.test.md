## Read a saved Sidekick receipt

<Test name="Open the two parcel returns and reopen the duplicate packet’s own Source" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="labels/first.md">First parcel: blue ribbon.</File>
    <File path="labels/second.md">Second parcel: green ribbon.</File>
    <XMD.Build checkout={checkout} expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/parcel-receipts.md"} waitTimeout="40s" expectExit={true} as="chosen">
          <Repl.Focus.Message />
          <Terminal.Type text="Read the parcel labels." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Parcel labels checked." />
          <Terminal.WaitForText text=" Stop " present={false} />
          The first and duplicate receipts open by click. Use the keyboard for the second and check each file against its own response.

          <Each in={["first","second","duplicate"]} let="label">
            <Terminal.WaitForText text={"│   [S] I’ll check the "+label+" label."} as="reply" />
            <Terminal.WaitForText text="↳ [X]" row={reply.row+1} as="receipt" />
            <If condition={label === "second"}>
              <Repl.Focus.RightReading />
              <Loop max={16}>
                <Terminal.Key key="Alt+ArrowDown" />
                <Try>
                  <Terminal.WaitForText text=">     ↳ [X]" row={receipt.row} timeout="300ms" />
                  <Break />
                  <Catch></Catch>
                </Try>
              </Loop>
              <Terminal.WaitForText text=">     ↳ [X]" row={receipt.row} />
              <Terminal.Key key="Enter" />
              <Else><Terminal.Click at={receipt} /></Else>
            </If>
            <Terminal.WaitForText text={"Receipt · turn "+({first:3,second:4,duplicate:5}[label])} />
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text={" ".repeat(53)} at={{row:tabs.row+1,column:37}} />
            <Terminal.WaitForText text={label === "first" ? "labels/first.md" : "labels/second.md"} at={{row:tabs.row+2,column:39}} />
            <Terminal.WaitForText text={label === "first" ? "First parcel: blue ribbon." : "Second parcel: green ribbon."} at={{row:tabs.row+3,column:39}} />
            <Terminal.WaitForText text="Round submission declined" at={{row:tabs.row+5,column:39}} />
            <Terminal.WaitForText text="The draft was empty. No Round started." at={{row:tabs.row+7,column:39}} />
            <Terminal.Screenshot name={"file-"+label+"-160"} />
            <Terminal.WaitForText text="Recorded packet" as="raw" />
            <Terminal.Click at={raw} />
            <Terminal.WaitForText text="## REPL.File.Read" at={{row:tabs.row+2,column:39}} />
            <Terminal.Click at={tabs} />
            <Terminal.WaitForText text={" ".repeat(53)} at={{row:tabs.row+1,column:37}} />
            The saved response begins with its own empty line.

            <Terminal.WaitForText text={" ".repeat(53)} at={{row:tabs.row+2,column:37}} />
            <Terminal.WaitForText text={"<Output>I’ll check the "+label+" label."} at={{row:tabs.row+3,column:39}} />
            <Terminal.WaitForText text="<REPL.Submit />" />
          </Each>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={chosen.location} expected=":5&view=source" />
        <XMD.Repl resume={chosen.resume} expectExit={true} as="output">
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Source" as="tab" />
          <Terminal.Click at={tab} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Second parcel: green ribbon." at={{row:tab.row+3,column:39}} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={output.location} expected={chosen.location.replace("view=source","view=output")} />
        <XMD.Repl resume={output.resume}>
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Second parcel: green ribbon." />
          <Terminal.WaitForText text="1 ✓" present={false} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text="<Output>Later dispatch.</Output>" />
          <Terminal.WaitForText text="Later dispatch." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 ✓" />
        </XMD.Repl>
        <XMD.Repl resume={chosen.resume}>
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Source" as="tabs" />
          <Terminal.WaitForText text={" ".repeat(72)} at={{row:tabs.row+1,column:0}} />
          <Terminal.WaitForText text="<Output>I’ll check the duplicate label." at={{row:tabs.row+3,column:2}} />
          <Terminal.WaitForText text="labels/second.md" />
          <Terminal.WaitForText text="<REPL.Submit />" />
          <Terminal.Screenshot name="duplicate-source-72" />
          <Terminal.WaitForText text="Output" row={tabs.row} as="out" />
          <Terminal.Click at={out} />
          <Terminal.WaitForText text={" ".repeat(72)} at={{row:tabs.row+1,column:0}} />
          <Terminal.WaitForText text="labels/second.md" at={{row:tabs.row+2,column:2}} />
          <Terminal.WaitForText text="Second parcel: green ribbon." at={{row:tabs.row+3,column:2}} />
          <Terminal.Screenshot name="duplicate-output-72" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Return from Round 12 to the same line of its receiving turn" timeout="150s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout} expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
      <Terminal columns={160} rows={36}>
        <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/dispatch-receipt.md"} waitTimeout="15s" expectExit={true} as="saved">
          Admit the eleven earlier Rounds before the dispatch request.

          <Each in={[1,2,3,4,5,6,7,8,9,10,11]} let="number">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<Output>Earlier parcel "+number+"</Output>"} />
            <Terminal.WaitForText text={">Earlier parcel "+number+"</Output>"} />
            <Terminal.WaitForText text="Discard" as="actions" />
            <Terminal.WaitForText text="Submit" row={actions.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={number+" ✓"} row={35} />
          </Each>
          <Repl.Focus.Message />
          <Terminal.Type text="Dispatch the parcels." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Dispatch complete." timeout="40s" />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Terminal.Resize columns={72} rows={20} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="↳ [X] Round 12 result sent" as="feedback" />
          <Repl.Focus.RightReading />
          <Loop max={24}>
            <Terminal.Key key="Alt+ArrowDown" />
            <Try>
              <Terminal.WaitForText text=">     ↳ [X]" row={feedback.row} timeout="200ms" />
              <Break />
              <Catch></Catch>
            </Try>
          </Loop>
          <Terminal.WaitForText text=">     ↳ [X]" row={feedback.row} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Entry entry-12 completed." />
          <Terminal.Screenshot name="dispatch-output-72" />
          <Terminal.WaitForText text="Source" as="tabs" />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Dispatch checklist" as="checklist" />
          <Terminal.WaitForText text="<REPL.Entry.Output" present={false} />
          <Terminal.Scroll at={checklist} delta={7} />
          <Terminal.WaitForText text="<REPL.Entry.Output" />
          <Terminal.WaitForText text="Seal both cartons." as="anchor" />
          <Terminal.WaitForText text="Round 12 ›" as="link" />
          <Terminal.Click at={link} />
          <Terminal.WaitForText text="Dispatch receipt: two parcels ready." />
          <Terminal.WaitForText text="Source" as="roundSource" />
          <Terminal.Click at={roundSource} />
          <Terminal.WaitForText text="<Output>Dispatch receipt: two parcels ready.</Output>" />
          <Terminal.WaitForText text="Back to receipt" as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> Round 12 ›" row={link.row} />
          <Terminal.WaitForText text="Seal both cartons." row={anchor.row} />
          <Terminal.Screenshot name="dispatch-source-72" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={saved.location} expected="&view=source" />
        <XMD.Repl resume={saved.resume}>
          <Terminal.WaitForText text="Dispatch checklist" />
          <Terminal.WaitForText text="Round 12 ›" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Open the continuation of a seven-Round receipt" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout} expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/multiple-round-receipt.md"} waitTimeout="30s" expectExit={true} as="saved">
          <Repl.Focus.Message />
          <Terminal.Type text={"Review the parcel lines.\n/review-fixtures/parcels/parcel-lines.md"} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Parcel lines recorded." />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Each in={[[160,36],[72,20]]} let="size">
            <Terminal.Resize columns={size[0]} rows={size[1]} />
            <Repl.Focus.Message />
            <Terminal.WaitForText text="Round 7 result sent to Sidekick" as="continuation" />
            <Terminal.Click at={continuation} />
            <Terminal.WaitForText text="Receipt · turn 3" />
            <Terminal.WaitForText text="Source" as="source" />
            <Let as="left" value={size[0] === 160 ? 39 : 2} />
            <Let as="blank" value={" ".repeat(size[0] === 160 ? 53 : 72)} />
            <Terminal.WaitForText text={blank} at={{row:source.row+1,column:left-2}} />
            <Terminal.WaitForText text="Entry entry-1 completed." />
            <Terminal.Screenshot name={"round-output-"+size[0]} />
            <Terminal.Click at={source} />
            <Terminal.WaitForText text={blank} at={{row:source.row+1,column:left-2}} />
            <Terminal.WaitForText text="<Output>Inspecting parcel lines." at={{row:source.row+2,column:left}} />
            <Terminal.WaitForText text="<REPL.Submit />" />
            <Terminal.WaitForText text="Next link (1/7)" as="next" />
            <Terminal.Click at={next} />
            <Terminal.WaitForText text="Round 2 ›" as="linked" />
            <Terminal.Click at={linked} />
            <Terminal.WaitForText text="Back to receipt" as="back" />
            <Terminal.WaitForText text="Another parcel." />
            <Terminal.Click at={back} />
            <Terminal.WaitForText text="> Round 2 ›" row={linked.row} />
            <Terminal.WaitForText text={blank} at={{row:source.row+1,column:left-2}} />
            <Terminal.WaitForText text="<Output>Inspecting parcel lines." at={{row:source.row+2,column:left}} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Back to receipt" as="keyboardBack" />
            <Terminal.WaitForText text="Another parcel." />
            <Terminal.Click at={keyboardBack} />
            <Terminal.WaitForText text="> Round 2 ›" row={linked.row} />
            <Terminal.WaitForText text="Output" row={source.row} as="output" />
            <Terminal.Click at={output} />
            <Terminal.WaitForText text="Round 2 ›" as="again" />
            <Terminal.Click at={again} />
            <Terminal.WaitForText text="Back to receipt" as="outputBack" />
            <Terminal.WaitForText text="Another parcel." />
            <Terminal.Click at={outputBack} />
            <Terminal.WaitForText text="> Round 2 ›" row={again.row} />
            <Terminal.WaitForText text={blank} at={{row:source.row+1,column:left-2}} />
            <Terminal.WaitForText text="Entry entry-1 completed." />
          </Each>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={saved.location} expected=":3&view=output" />
        <XMD.Repl resume={saved.resume}>
          <Terminal.WaitForText text="Receipt · turn 3" />
          <Terminal.WaitForText text="Entry entry-1 completed." />
          <Terminal.WaitForText text="Next link (1/7)" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="A standalone file return wraps inside both document gutters" timeout="90s">
  <Cwd as="checkout" />
  <Let as="barcode" value={"0123456789".repeat(8)} />
  <TempDir>
    <File path="barcode.txt">{barcode}</File>
    <XMD.Build checkout={checkout} expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/barcode-receipt.md"} waitTimeout="15s">
          <Repl.Focus.Message />
          <Terminal.Type text="Read the barcode." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Barcode checked." />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Each in={[[160,36,39,49],[72,20,2,68]]} let="size">
            <Terminal.Resize columns={size[0]} rows={size[1]} />
            <Repl.Focus.Message />
            <Terminal.WaitForText text="↳ [X] REPL.File.Read result sent" as="link" />
            <If condition={size[0] === 72}>
              <Repl.Focus.RightReading />
              <Loop max={24}>
                <Terminal.Key key="Alt+ArrowDown" />
                <Try>
                  <Terminal.WaitForText text=">     ↳ [X]" row={link.row} timeout="200ms" />
                  <Break />
                  <Catch></Catch>
                </Try>
              </Loop>
              <Terminal.WaitForText text=">     ↳ [X]" row={link.row} />
              <Terminal.Key key="Enter" />
              <Else><Terminal.Click at={link} /></Else>
            </If>
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text={" ".repeat(size[3]+4)} at={{row:tabs.row+1,column:size[2]-2}} />
            <Terminal.WaitForText text="barcode.txt" at={{row:tabs.row+2,column:size[2]}} />
            <Terminal.WaitForText text={barcode.slice(0,size[3])+"  "} at={{row:tabs.row+3,column:size[2]}} />
            <Terminal.WaitForText text={barcode.slice(size[3])} at={{row:tabs.row+4,column:size[2]}} />
            <Terminal.Screenshot name={"barcode-output-"+size[0]} />
          </Each>
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>
