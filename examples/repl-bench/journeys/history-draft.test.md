<Cwd as="checkout" />
<Each in={[{columns:72,rows:20},{columns:120,rows:30}]} let="size">
  <Test name={"Return from an older Round to the draft caret at "+size.columns+"×"+size.rows} timeout="90s">
    <XMD.Build checkout={checkout}>
      <Terminal columns={size.columns} rows={size.rows}>
        <XMD.Repl expectExit={true} as="closed">
          <Each in={["Amber","Violet"]} let="receipt">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={"<Output>"+receipt+"</Output>"} />
            <Terminal.Key key="Tab" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text={receipt} />
            <Terminal.WaitForText text={receipt === "Amber" ? "1 Live ✓" : "2 Live ✓"} row={size.rows-1} />
          </Each>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text="blue" />
          <Terminal.WaitForText text="│ blue" />
          <Terminal.Key key="Home" />
          <Terminal.Type text="red " />
          <Terminal.WaitForText text="│ red blue" />
          <Terminal.WaitForText text="Round 2" row={size.rows-1} present={false} />
          <Terminal.Screenshot name="draft-before" />
          <Terminal.Key key="Ctrl+G" />
          <Terminal.WaitForText text="[3] Round" />
          <Terminal.Key key="3" />
          <Terminal.WaitForText text="Round 2" row={size.rows-1} />
          <Terminal.WaitForText text="›" focused={true} />
          <Repl.Focus.History />
          <Terminal.WaitForText text="Round 2" focused={true} row={size.rows-1} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="1" focused={true} row={size.rows-1} />
          <Terminal.Screenshot name="inline-choice" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 · ✓ completed" />
          <Terminal.WaitForText text="Source" as="source" />
          <Terminal.WaitForText text="<Output>Amber</Output>" at={{row:source.row+2,column:source.column}} />
          <Terminal.Screenshot name="older-source" />
          <Repl.Focus.Draft />
          <Terminal.WaitForText text="+ New Round" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} as="heading" />
          <Terminal.WaitForText text="┌" row={heading.row+1} as="left" />
          <Terminal.WaitForText text="┐" row={left.row} as="right" />
          <Terminal.WaitForText text={"│"+" red blue".padEnd(right.column-left.column-1)+"│"} row={left.row+1} />
          <Terminal.Key key="X" />
          <Terminal.WaitForText text={"│"+" red Xblue".padEnd(right.column-left.column-1)+"│"} row={left.row+1} />
          <Terminal.Screenshot name="restored-caret" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={new URL(closed.location).searchParams.get("draft")} expected="red Xblue" />
      </Terminal>
    </XMD.Build>
  </Test>
</Each>
