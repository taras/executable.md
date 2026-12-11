<Test name="Discard returns to the receipt and Keep editing preserves the multiline caret" timeout="120s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <XMD.Repl columns={160} rows={36}>
      <Terminal.Type text="unsent message witness" />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Output>Receipt A17 reconciled. All three line items match.</Output>'} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="> Discard" />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text=">Submit" />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓  ── HEAD" />
      <Terminal.WaitForText text="│  Output" as="prior" />
      <Terminal.WaitForText text="Receipt A17 reconciled." row={prior.row + 1} />
      <Terminal.WaitForText text="+ New Round" row={35} endOfLine={true} as="opener" />
      <Terminal.Click at={opener} />
      <Terminal.WaitForText text="> New round draft" />
      <Terminal.WaitForText text="Executable Markdown" />
      <Terminal.WaitForText text="Enter adds a line" present={false} />
      <Terminal.WaitForText text="✎ draft" present={false} />
      <Terminal.WaitForText text="2 ✎" row={35} />
      <Terminal.WaitForText text="+ New Round" count={1} />
      <Terminal.WaitForText text="Submit" as="emptySubmit" />
      <Terminal.Click at={emptySubmit} />
      <Terminal.WaitForText text="Executable Markdown" />
      <Terminal.WaitForText text="Discard" as="discard" />
      <Terminal.Click at={discard} />
      <Terminal.WaitForText text="Entries › Entry 1" />
      <Terminal.WaitForText text="Receipt A17 reconciled." row={prior.row + 1} />
      <Terminal.WaitForText text="Discard this draft?" present={false} />
      <Terminal.Click at={opener} />
      <Terminal.WaitForText text="> New round draft" />
      <Terminal.Type text="First line." />
      <Terminal.Key key="Enter" />
      <Terminal.Type text="Second line." />
      <Terminal.Key key="ArrowLeft" />
      <Each in={[{columns:120,rows:30},{columns:72,rows:20},{columns:160,rows:36}]} let="size">
        <Terminal.Resize columns={size.columns} rows={size.rows} />
        <Terminal.WaitForText text="Discard" row={size.rows - (size.columns === 160 ? 2 : 1)} as="action" />
        <Terminal.WaitForText text="> New round draft" />
        <Terminal.WaitForText text="│ First line." as="first" />
        <Terminal.Type text="!" />
        <Terminal.WaitForText text="│ Second line!." row={first.row + 1} />
        <Terminal.Key key="Backspace" />
        <Terminal.WaitForText text="│ Second line." row={first.row + 1} />
        <Terminal.WaitForText text="└─" row={action.row - 1} />
        <Terminal.WaitForText text="Submit" at={{row:action.row,column:action.column + 9}} />
        <If condition={size.columns === 160}>
          <Terminal.WaitForText text="1 ✓  2 ✎" row={35} />
          <Else>
            <Terminal.WaitForText text="[History]" present={false} />
            <Terminal.Key key="Ctrl+G" />
            <Terminal.WaitForText text="move focus" />
            <Terminal.WaitForText text="[8]" present={false} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="move focus" present={false} />
          </Else>
        </If>
        <Terminal.Screenshot name={"draft-" + size.columns} />
      </Each>
      <Each in={["Enter","Escape"]} let="keep">
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="> Discard" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Discard this draft?" />
        <Terminal.WaitForText text="> Keep editing" />
        <Terminal.Screenshot name={"keep-" + keep} />
        <Terminal.Key key={keep} />
        <Terminal.WaitForText text="> New round draft" />
        <Terminal.WaitForText text="Discard this draft?" present={false} />
        <Terminal.Type text="!" />
        <Terminal.WaitForText text="│ First line." as="first" />
        <Terminal.WaitForText text="│ Second line!." row={first.row + 1} />
        <Terminal.Key key="Backspace" />
      </Each>
      <Terminal.Click at={discard} />
      <Terminal.WaitForText text="> Keep editing" as="keep" />
      <Terminal.WaitForText text="Discard" row={keep.row + 1} as="confirm" />
      <Terminal.Click at={confirm} />
      <Terminal.WaitForText text="Entries › Entry 1" />
      <Terminal.WaitForText text="Receipt A17 reconciled." row={prior.row + 1} />
      <Terminal.WaitForText text="1 ✓  ── HEAD" />
      <Terminal.Click at={opener} />
      <Terminal.WaitForText text="Executable Markdown" />
      <Terminal.WaitForText text="First line." present={false} />
      <Repl.Focus.Message />
      <Terminal.Region name="sidekick-composer" focused={true}><Terminal.WaitForText text="unsent message witness" /></Terminal.Region>
    </XMD.Repl>
  </XMD.Build>
</Test>

<Test name="Pointer and keyboard each admit one held Round in a fresh session" timeout="120s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Each in={["pointer", "keyboard"]} let="activation">
      <TempDir>
        <Let as="held" select="code">
            ````xmd
            ```sh silent exec
            printf 'tax\n' >> executions
            while [ ! -f release-tax ]; do sleep 0.1; done
            ```
            <Output>Tax check B42: the calculated tax is $4.20.</Output>
            ````
        </Let>
        <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
        <XMD.Repl columns={160} rows={36}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<Output>Receipt A17 reconciled. All three line items match.</Output>'} />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="> Discard" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text=">Submit" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="1 ✓  ── HEAD" />
          <Terminal.WaitForText text="│  Output" as="prior" />
          <Terminal.WaitForText text="Receipt A17 reconciled." row={prior.row + 1} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<HeldTax />'} />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="> Discard" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text=">Submit" as="send" />
          <If condition={activation === "pointer"}><Terminal.Click at={send} /><Else><Terminal.Key key="Enter" /></Else></If>
          <Terminal.WaitForText text="Round 2 · running" />
          <Terminal.WaitForText text="1 ✓  2 ⠋  ── HEAD" />
          <Terminal.WaitForText text="New round draft" present={false} />
          <Terminal.WaitForText text="│  Output" present={false} />
          <Terminal.WaitForText text="● running · user" />
          <Terminal.WaitForText text="Tax check B42" present={false} />
          <Terminal.Screenshot name="held-before-output" />
          <File path="release-tax">release</File>
          <Terminal.WaitForText text="1 ✓  2 ✓  ── HEAD" />
          <Terminal.WaitForText text="Entries › Entry 2" />
          <Terminal.WaitForText text="│  Output" as="tax" />
          <Terminal.WaitForText text="Tax check B42" row={tax.row + 1} />
          <Terminal.WaitForText text="calculated tax is $4.20." row={tax.row + 2} />
          <Terminal.WaitForText text="Receipt A17" present={false} />
          <Terminal.Screenshot name="released-output" />
          <File path="executions" as="executions" />
          <AssertEquals actual={executions} expected={"tax\n"} />
          <Terminal.WaitForText text="Entries › Entry 2" as="entries" />
          <Terminal.Click at={entries} />
          <Terminal.WaitForText text="1. [ok] entry-1" as="firstRound" />
          <Terminal.Click at={firstRound} />
          <Terminal.WaitForText text="Entries › Entry 1" />
          <Terminal.WaitForText text="│  Output" as="receipt" />
          <Terminal.WaitForText text="Receipt A17 reconciled." row={receipt.row + 1} />
          <Terminal.WaitForText text="Tax check B42" present={false} />
        </XMD.Repl>
      </TempDir>
    </Each>
  </XMD.Build>
</Test>
