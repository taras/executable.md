<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"the running Round says what it is doing above Pause and Stop at " + size.join("x")} timeout="90s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]}>
        <Let as="status" value={size[1] - (size[0] === 72 ? 4 : 5)} />
        <Let as="actions" value={size[1] - 3} />
        <Let as="numbers" value={size[1] - 1} />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={"<Output>Parcels counted</Output>"} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="Parcels counted" />
        <Terminal.WaitForText text="1 ✓" row={numbers} />
        <Terminal.WaitForText text="Pause" present={false} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={"\x60\x60\x60sh exec\nwhile [ ! -f weighed ]; do sleep 0.05; done\n\x60\x60\x60\n<Output>Parcels weighed</Output>"} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 2" row={status} as="title" />
        <Terminal.WaitForText text="+ New Round" row={actions} />
        <Terminal.WaitForText text="Shell" row={status} />
        <Terminal.WaitForText text="Pause" row={actions} as="pause" />
        <Terminal.WaitForText text="Stop" row={actions} as="stop" />
        <AssertEquals actual={stop.column - pause.column} expected={8} msg="Pause sits beside Stop" />
        <Terminal.WaitForText text="1s" row={status} />
        <Terminal.WaitForText text={size[0] === 72 ? "XMD REPL    ←  →                   Sessions    Rounds    Sidekick" : "XMD REPL    ←  →"} row={0} endOfLine={true} />
        <Terminal.Screenshot name={"running-" + size.join("x")} />
        <If condition={size[0] === 72}>
          <Terminal.Key key="Ctrl+G" />
          <Terminal.WaitForText text=" 2 " row={status-1} />
          <Terminal.WaitForText text="● Round 2" at={title} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text=" 2 " row={status-1} present={false} />
        </If>

        {/* Reading an older Round leaves the running one on its row */}
        <Terminal.WaitForText text="1 ✓" row={numbers} as="older" />
        <Terminal.Click at={older} />
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text="● Round 2" at={title} />
        <Terminal.WaitForText text="Pause" at={pause} />
        <Terminal.Screenshot name={"running-older-selected-" + size.join("x")} />

        {/* The command holds expansion back until it ends, so Pause is not yet Resume */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Pause" focused={true} at={pause} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="‖ Round 2  Pausing…" at={title} />
        <Terminal.WaitForText text="Pause" at={pause} />
        <Terminal.WaitForText text="Resume" present={false} />
        <Terminal.Screenshot name={"pausing-" + size.join("x")} />
        <File path="weighed">yes</File>
        <Terminal.WaitForText text="‖ Round 2  Paused" at={title} />
        <Terminal.WaitForText text="Resume" row={actions} focused={true} />
        <Terminal.WaitForText text="Stop" at={stop} />
        <Terminal.WaitForText text="2 ‖" row={numbers} />
        <Terminal.Screenshot name={"paused-" + size.join("x")} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="2 ✓" row={numbers} />
        <Terminal.WaitForText text="Resume" present={false} />
        <Terminal.WaitForText text="● Round 2" present={false} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
