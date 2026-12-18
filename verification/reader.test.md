## A completed Round’s Source and Output

<Test name="Read the parcel manifest one blank row below the Round tabs" timeout="90s">
  <Let as="parcel" select="code">
    ````xmd
    <If condition={false}>
    <Agent name="codex">
    <Session name="review-the-packing-slip-and-check-every-item-against-the-dispatch-manifest-before-collection">
    <Prompt throwOnError={true}>Review the parcel.</Prompt>
    </Session>
    </Agent>
    </If>
    <Output>
    # Parcel manifest
    A17 ready for pickup.

    - Keep the blue ribbon.

    | Parcel | Status |
    | ------ | ------ |
    | A17    | Ready  |

    [Depot](https://example.test/depot)

    ```text
    first parcel

    second parcel
    ```
    </Output>
    ````
  </Let>

  <Each in={[{columns:160, rows:36, left:39, width:49}, {columns:72, rows:20, left:2, width:68}]} let="size">
    <TempDir>
      <Terminal columns={size.columns} rows={size.rows}>
        <XMD.Repl waitTimeout="10s" expectExit={true} as="saved">
          Submit the unindented packing instructions. The recorded manifest starts two rows below the tabs, with one more blank row between its heading and body.

          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={parcel} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 ✓" />
          <Terminal.WaitForText text="Source" as="tab" />
          <Terminal.WaitForText text="Output" at={{row:tab.row,column:size.left+Math.floor((size.width+4)/2)}} />
          <Terminal.WaitForText text={" ".repeat(size.width+4)} at={{row:tab.row+1,column:size.left-2}} />
          <Terminal.WaitForText text="Parcel manifest" at={{row:tab.row+2,column:size.left}} bold={true} />
          <Terminal.WaitForText text="A17 ready for pickup." at={{row:tab.row+4,column:size.left}} />
          <Terminal.WaitForText text="Keep the blue ribbon." />
          <Terminal.WaitForText text="Status" />
          <Terminal.WaitForText text="https://example.test/depot" as="depot" />
          <Terminal.Screenshot name={"manifest-output-" + size.columns} />
          <Terminal.Scroll at={depot} delta={4} />
          <Terminal.WaitForText text="second parcel" as="second" />
          <Terminal.WaitForText text="first parcel" row={second.row-2} />

          Inspect the nested instructions. Return to the parcel manifest with the keyboard.

          <Terminal.Click at={tab} />
          <Terminal.WaitForText text={" ".repeat(size.width+4)} at={{row:tab.row+1,column:size.left-2}} />
          <Terminal.WaitForText text={"<If condition="} at={{row:tab.row+2,column:size.left}} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:tab.row+3,column:size.left}} />
          <Terminal.WaitForText text={'    <Session'} at={{row:tab.row+4,column:size.left}} />
          <Let as="attribute" value={'name="review-the-packing-slip-and-check-every-item-against-the-dispatch-manifest-before-collection">'} />
          <Let as="lineWidth" value={size.width-4} />
          <Terminal.WaitForText text={attribute.slice(0,lineWidth)} at={{row:tab.row+5,column:size.left+4}} />
          <Terminal.WaitForText text={attribute.slice(lineWidth,2*lineWidth)} at={{row:tab.row+6,column:size.left+4}} />
          <Terminal.Screenshot name={"manifest-source-" + size.columns} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="> Output" row={tab.row} />
          <Terminal.WaitForText text="second parcel" row={second.row} />
          <Terminal.Click at={tab} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:tab.row+3,column:size.left}} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>

        Reopen the saved Source address. The same parcel instructions still occupy the first document rows.

        <AssertStringIncludes actual={saved.location} expected="view=source" />
        <XMD.Repl resume={saved.resume}>
          <Terminal.WaitForText text="Source" as="reopened" />
          <Terminal.WaitForText text={"<If condition="} at={{row:reopened.row+2,column:size.left}} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:reopened.row+3,column:size.left}} />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </Each>
</Test>

<Test name="A parcel tracking number wraps only after the last reading cell" timeout="60s">
  <Each in={[{columns:160, rows:36, left:39, width:49}, {columns:72, rows:20, left:2, width:68}]} let="pane">
    <TempDir>
      <XMD.Repl columns={pane.columns} rows={pane.rows}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Let as="route" value={"7".repeat(pane.width-6) + " ABCDE"} />
        <Terminal.Type text={"# Tracking number\n" + "7".repeat(pane.width) + "A17\n\n" + route + " F"} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 ✓" />
        <Terminal.WaitForText text="Source" as="tabs" />
        <Terminal.WaitForText text={"7".repeat(pane.width)} at={{row:tabs.row+4,column:pane.left}} />
        <Terminal.WaitForText text="A17" at={{row:tabs.row+5,column:pane.left}} />
        <Terminal.WaitForText text={route} at={{row:tabs.row+7,column:pane.left}} />
        <Terminal.WaitForText text="F" at={{row:tabs.row+8,column:pane.left}} />
      </XMD.Repl>
    </TempDir>
  </Each>
</Test>

<Test name="A completed Round reopens its saved Source and Output" timeout="90s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Terminal columns={160} rows={36}>
      <XMD.Repl waitTimeout="20s" scenario={checkout + "/examples/repl-bench/fixtures/dispatch-round.md"} expectExit={true} as="source">
        <Repl.Focus.Message />
        <Terminal.Type text="Dispatch the parcels." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Dispatch complete." />
        <Terminal.WaitForText text="1 ✓" />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="settled" />
        <Terminal.Click at={settled} />
        <Terminal.WaitForText text="Source" as="sourceTab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="<Output>" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Discard" as="discard" />
        <Terminal.Click at={discard} />
        <Terminal.WaitForText text="<Output>" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="Check the parcel count." />
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
        <Terminal.Click at={round} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Source" as="tab" />
        <Terminal.Click at={tab} />
        <Terminal.WaitForText text="BINDINGS" as="bindings" />
        <Terminal.Click at={bindings} />
        <Terminal.WaitForText text="entry-1 Input" />
        <Terminal.Screenshot name="round-source" />
        <Terminal.WaitForText text="<Output>" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertStringIncludes actual={source.location} expected="/entries/entry-1?draft=Check%20the%20parcel%20count.&view=source&right=bindings" />
      <XMD.Repl resume={source.resume} expectExit={true} as="output">
        <Terminal.WaitForText text="entry-1 Input" />
        <Terminal.WaitForText text="<Output>" />
        <Terminal.WaitForText text="Source" as="sourceTab" />
        <Terminal.WaitForText text="Output" row={sourceTab.row} as="tab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="> Source" row={sourceTab.row} />
        <Terminal.Key key="ArrowRight" />
        <Terminal.WaitForText text="> Output" row={sourceTab.row} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.Screenshot name="round-output" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertStringIncludes actual={output.location} expected="/entries/entry-1?draft=Check%20the%20parcel%20count.&view=output&right=bindings" />
      <XMD.Repl resume={output.resume} expectExit={true} as="editor">
        <Terminal.WaitForText text="entry-1 Input" />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.Resize columns={72} rows={20} />
        <Terminal.WaitForText text="Sessions" row={1} />
        <Terminal.WaitForText text="Source" row={3} as="sourceTab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="<Output>Dispatch receipt:" />
        <Terminal.Screenshot name="round-source-narrow" />
        <Terminal.WaitForText text="Output" row={sourceTab.row} as="outputTab" />
        <Terminal.Click at={outputTab} />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.Screenshot name="round-output-narrow" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={editor.resume}>
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.WaitForText text="> New round draft" />
      </XMD.Repl>
    </Terminal>
  </XMD.Build>
</Test>
