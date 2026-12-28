<Let as="failing" select="code">
~~~~xmd
```sh exec
echo Scanned bay 6
```

## Parcel list

Two parcels weighed.

<Fail message="The third parcel is gone." />
~~~~
</Let>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A failed Round's Output ends with its error at " + size.join("x")} timeout="90s">
    <TempDir>
      <Let as="numbers" value={size[1] - 1} />
      <XMD.Repl columns={size[0]} rows={size[1]} expectExit={true} as="closed">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={failing.trimEnd()} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 ×" row={numbers} />

        {/* Output reads in document order: the command where it ran, the text after it, then the error */}
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text="× failed" row={2} />
        {/* Source above shows the same text as written; Output's text starts under its heading */}
        <Terminal.WaitForText text="Output ──" as="out" />
        {/* Read from Output's first row: the command's channel stands first, over what it wrote */}
        <Terminal.Scroll at={{row:out.row + 1,column:out.column}} delta={-20} />
        <Terminal.WaitForText text="Command stdout" at={{row:out.row + 1,column:out.column}} as="command" />
        <Terminal.WaitForText text="Scanned bay 6" column={out.column} as="wrote" />
        <AssertEquals actual={wrote.row > command.row} expected={true} />
        {/* Read on to Output's end: the text it rendered after the command, then the error */}
        <Terminal.Scroll at={{row:out.row + 1,column:out.column}} delta={20} />
        <Terminal.WaitForText text="failed: The third parcel is gone." column={out.column} as="reason" />
        <Terminal.WaitForText text="Two parcels weighed." column={out.column} as="rendered" />
        <AssertEquals actual={out.row < rendered.row && rendered.row < reason.row} expected={true} />
        <Terminal.Screenshot name={"just-failed-" + size.join("x")} />

        {/* Nothing rendered: the outcome, then the error */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={'<Fail message="The van is late." />'} />
        <Terminal.WaitForText text="The van is late." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="2 ×" row={numbers} />
        <Terminal.WaitForText text="No rendered output." as="empty" />
        <Terminal.WaitForText text="closed err" at={{row:empty.row+1,column:empty.column}} />
        <Terminal.WaitForText text="failed: The van is late." at={{row:empty.row+2,column:empty.column}} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={"<Output>Parcels delivered</Output>"} />
        <Terminal.WaitForText text="Parcels delivered" />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="3 ✓" row={numbers} />
        <Terminal.WaitForText text="Parcels delivered" />
        <Terminal.WaitForText text="failed: " present={false} />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>

      {/* The saved Round, selected from a newer one */}
      <XMD.Repl columns={size[0]} rows={size[1]} resume={closed.resume}>
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Rounds" row={0} as="rounds" />
          <Terminal.Click at={rounds} />
        </If>
        <Terminal.WaitForText text="Parcels delivered" />
        <Terminal.WaitForText text="1 ×" row={numbers} as="older" />
        <Terminal.Click at={older} />
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text="× failed" row={2} />
        {/* Its Output stands under its heading below Source, from its first line */}
        <Terminal.WaitForText text="Output ──" as="output" />
        <Terminal.WaitForText text="Parcel list" column={output.column} as="heading" />
        <Terminal.WaitForText text="Two parcels weighed." column={output.column} as="rendered" />
        <AssertEquals actual={heading.row < rendered.row} expected={true} />
        {/* and ends with the error, read on through Output's own rows where they clip it */}
        <Terminal.Scroll at={{row:output.row + 1,column:output.column}} delta={3} />
        <Terminal.WaitForText text="failed: The third parcel is gone." column={output.column} as="reason" />
        <AssertEquals actual={reason.row > output.row} expected={true} />
        <Terminal.WaitForText text="Last agent message" present={false} />
        <Terminal.WaitForText text="Task" present={false} />
        <Terminal.Screenshot name={"older-failed-" + size.join("x")} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
