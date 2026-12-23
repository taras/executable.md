<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="#971 layout keeps Sidekick visible at each supported width" timeout="40s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl>
      <Terminal.WaitForText text="Sessions" row={2} />
      <Terminal.WaitForText text="Transcript" row={2} />
      <Terminal.WaitForText text="› No Round yet" row={2} />
      <Terminal.WaitForText text="SIDEKICK" row={2} as="sidekickWide" />
      <Terminal.WaitForText text="BINDINGS" row={2} as="bindingsWide" />
      <AssertEquals actual={sidekickWide.column < bindingsWide.column} expected={true} />
      <Terminal.Screenshot name="layout-wide" />
      <Terminal.Resize columns={120} rows={30} />
      <Terminal.WaitForText text="Sessions" row={2} />
      <Terminal.WaitForText text="Transcript" row={2} />
      <Terminal.WaitForText text="SIDEKICK" row={2} />
      <Terminal.Screenshot name="layout-medium" />
      <Repl.Focus.Draft />
      <Repl.Sidekick.Activate />
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Sidekick" bold={true} row={0} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="Send sidekick a message" as="composer" />
      </Terminal.Region>
      <AssertEquals actual={composer.row < 19} expected={true} />
      <Terminal.WaitForText text="No Round yet" present={false} />
      <Terminal.WaitForText text="Transcript" row={2} present={false} />
      <Terminal.Screenshot name="layout-narrow" />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="#971 Sidekick is the default and the TODO tab counts open items" timeout="45s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl sidekick-agent={fixtureRoot + "/repl-ui-layout.md"}>
      <Terminal.WaitForText text="SIDEKICK" row={2} bold={true} />
      <Terminal.WaitForText text="TODO" row={2} />
      <Terminal.WaitForText text="TODO 0" row={2} present={false} />
      <XMD.Repl.SidekickPrompt text="Populate the TODO list." as="turn" />
      <AssertStringIncludes actual={turn.output} expected="Four TODOs saved." />
      <Terminal.WaitForText text="TODO 4" as="todoTab" />
      <Terminal.WaitForText text="Four TODOs saved." />
      <Terminal.Screenshot name="fresh" />

      <Terminal.Click at={todoTab} />
      <Terminal.WaitForText text="☐ Reproduce checkout" />
      <Terminal.Screenshot name="todo-four-open" />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="+" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="☐ Reproduce checkout" focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="▸ Completed 1" />
      <Terminal.WaitForText text="Reproduce checkout" present={false} />
      <Terminal.WaitForText text="☐ Fix checkout" focused={true} />
      <Terminal.WaitForText text="TODO 3" />
      <Terminal.Screenshot name="todo-three-open" />
      <Repl.Sidekick.Activate />
      <Terminal.WaitForText text="TODO change acknowledged." timeout="15s" />
      <XMD.Repl.SidekickPrompt text="Finish the remaining TODOs." as="finished" />
      <AssertStringIncludes actual={finished.output} expected="All TODOs complete." />
      <Terminal.Click at={todoTab} />
      <Terminal.WaitForText text="▸ Completed 4" as="completed" />
      <Terminal.WaitForText text="Review checkout" present={false} />
      <Terminal.Click at={completed} />
      <Terminal.WaitForText text="▾ Completed 4" at={completed} />
      <Terminal.WaitForText text="☑ Review checkout" />
      <Terminal.WaitForText text="TODO" row={2} />
      <Terminal.WaitForText text="TODO 0" row={2} present={false} />
      <Terminal.WaitForText text="TODO 3" row={2} present={false} />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="#971 the waiting queue preserves order and disappears when empty" timeout="120s">
  <TempDir>
    <Terminal columns={160} rows={36}>
      <XMD.Repl sidekick-agent={fixtureRoot + "/repl-ui-queue.md"} waitTimeout="45s">
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Queue gate held" />

        <Terminal.Focus target="sidekick-composer" />
        <Terminal.WaitForText text="∞" as="controls" />
        <Terminal.WaitForText text="Stop Sidekick" row={controls.row} />
        <Terminal.WaitForText text="Enqueue" row={controls.row} />
        <Each in={["Wait for tax check.", "Send results later."]} let="message">
          <Terminal.Type text={message} />
          <Terminal.Key key="Enter" />
        </Each>
        <Terminal.WaitForText text="[U] Send results later." />
        <Terminal.WaitForText text="[U] Wait for tax check." as="firstWaiting" />
        <Terminal.WaitForText text="[U] Send results later." as="secondWaiting" />
        <Terminal.WaitForText text="X" row={firstWaiting.row} />
        <AssertEquals actual={secondWaiting.row} expected={firstWaiting.row + 1} />
        <Terminal.WaitForText text="Enqueue" row={secondWaiting.row + 3} />
        <Terminal.WaitForText text="┌" at={{row: controls.row + 1, column: firstWaiting.column - 2}} />
        <Terminal.WaitForText text="QUEUE 2/" present={false} />
        <Terminal.WaitForText text="Queue" at={{row: firstWaiting.row - 1, column: firstWaiting.column}} />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="running" />
        <AssertEquals actual={running.column} expected={firstWaiting.column} />
        <Terminal.Screenshot name="queue-two-waiting" />
        <Terminal.Resize columns={72} rows={20} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[U] Wait for tax check." as="narrowFirst" />
        <Terminal.WaitForText text="Queue" at={{row: narrowFirst.row - 1, column: narrowFirst.column}} />
        <Terminal.WaitForText text="↓ 1 more" at={{row: narrowFirst.row + 1, column: narrowFirst.column}} />
        <Terminal.WaitForText text="[U] Send results later." present={false} />
        <Terminal.Screenshot name="queue-two-narrow" />
        <Terminal.Resize columns={160} rows={36} />

        <File path="queue-release">release</File>
        <Terminal.WaitForText text="Follow gate held" />
        <Terminal.WaitForText text="[U] Send results later." as="remaining" />
        <Terminal.WaitForText text="Wait for tax check." row={remaining.row} present={false} />
        <Terminal.Screenshot name="queue-one-waiting" />
        <Terminal.WaitForText text="X" row={remaining.row} as="remove" />
        <Terminal.Click at={remove} />
        <Terminal.WaitForText text="[U] Send results later." present={false} />
        <Terminal.WaitForText text="Queue" at={{row: firstWaiting.row - 1, column: firstWaiting.column}} present={false} />
        <Terminal.Screenshot name="queue-empty" />
        <Repl.Focus.Message />
        <Terminal.Type text={"Compare the parcel image.\n/review-fixtures/" + "x".repeat(65) + "/marker.png"} />
        <Terminal.Key key="Enter" />
        <Each in={[[160,36],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="[U] Compare the parcel image." as="parent" />
          <Terminal.WaitForText text="Queue" at={{row: parent.row - 1,column: parent.column}} />
          <Terminal.WaitForText text="/review-fixtures/" at={{row:parent.row+1,column:parent.column+4}} />
          <Terminal.WaitForText text="xxx" at={{row:parent.row+2,column:parent.column+4}} />
          <Terminal.WaitForText text="/marker.png" row={parent.row+2} />
          <Terminal.WaitForText text="X" row={parent.row} as="control" />
          <AssertEquals actual={control.column > parent.column + 28} expected={true} />
          <Terminal.Screenshot name={"wrapped-queue-" + size[0]} />
        </Each>
        <Terminal.WaitForText text="[U] Compare the parcel image." as="last" />
        <Each in={["Stop Sidekick","Enqueue","∞","xmd-test-","X"]} let="control">
          <Terminal.Key key="Alt+ArrowUp" />
          <Terminal.WaitForText text={control} focused={true} />
        </Each>
        <Terminal.WaitForText text="X" focused={true} row={last.row} />
        <Terminal.Screenshot name="keyboard-queue-removal" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Compare the parcel image." present={false} />
        <Terminal.WaitForText text="Queue" at={{row:last.row-1,column:last.column}} present={false} />
        <Terminal.Screenshot name="queue-empty-narrow" />
        <Terminal.Resize columns={160} rows={36} />
        <File path="queue-final-release">release</File>
        <Terminal.WaitForText text="Follow fixture settled." />
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>
