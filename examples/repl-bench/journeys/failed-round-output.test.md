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

        {/* Command output keeps its place between the Output and the error */}
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text="× failed" row={2} />
        <Terminal.WaitForText text="Two parcels weighed." as="rendered" />
        <Terminal.WaitForText text="Command stdout" as="command" />
        <Terminal.WaitForText text="failed: The third parcel is gone." as="reason" />
        <AssertEquals actual={rendered.row < command.row && command.row < reason.row} expected={true} />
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
        <Terminal.WaitForText text="Output" row={2} as="output" />
        <Terminal.Click at={output} />
        <Terminal.WaitForText text="failed: The third parcel is gone." as="reason" />
        <Terminal.WaitForText text="Parcel list" as="heading" />
        <Terminal.WaitForText text="Two parcels weighed." as="rendered" />
        <AssertEquals actual={heading.row < rendered.row && rendered.row < reason.row} expected={true} />
        <AssertEquals actual={reason.column} expected={rendered.column} />
        <Terminal.WaitForText text="Last agent message" present={false} />
        <Terminal.WaitForText text="Task" present={false} />
        <Terminal.Screenshot name={"older-failed-" + size.join("x")} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
