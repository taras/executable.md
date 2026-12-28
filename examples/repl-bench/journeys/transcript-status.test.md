<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="#971 settled, running, failed and interrupted work remains distinguishable" timeout="45s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={"<Output>Checkout output witness</Output>"} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Checkout output witness" />
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="· completed" present={false} />
      </Terminal.Region>
      <Terminal.Screenshot name="settled-without-completed-label" />

      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Fail message="Checkout fixture failed" />'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Checkout fixture failed" />
      <Terminal.WaitForText text="2 ×" />

      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={"\x60\x60\x60sh exec\nprintf '%s\\n' 'Held checkout'\n\x60\x60\x60\n<Sleep duration=\"25s\" />"} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Held checkout" />
      <Terminal.WaitForText text="3 ⠋" />
      <Terminal.WaitForText text="Tab regions" present={false} />
      <Terminal.Screenshot name="running" />
      <Terminal.WaitForText text="Stop" as="stop" />
      <Terminal.Click at={stop} />
      <Terminal.WaitForText text="- interrupted" row={2} />
      <Terminal.WaitForText text="3 -" row={35} />
      <Terminal.Screenshot name="interrupted" />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="#971 a Sidekick preview starts with content and a failed reply stays inline in the conversation" timeout="90s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl scenario={fixtureRoot + "/repl-ui-status.md"}>
      <XMD.Repl.SidekickPrompt text="Show the formatting fixture." as="turn" />
      <AssertStringIncludes actual={turn.output} expected="Reading cart.md." />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[S] Reading cart.md." present={false} />
        <Terminal.WaitForText text="· completed" present={false} />
      </Terminal.Region>
      <Terminal.WaitForText text="items.reduce" as="indented" />
      <Terminal.WaitForText text="[S] Reading cart.md." row={indented.row - 2} />
      <Terminal.WaitForText text="No Round yet" row={2} />
      <Terminal.WaitForText text="· completed" present={false} />
      <Terminal.Screenshot name="trimmed-output" />

      <Repl.Focus.Message />
      <Terminal.Type text="Trigger the scripted prompt mismatch." />
      <Terminal.Key key="Enter" />
      {/* Inline in the Sidekick column, with no notice over it and no mark while it shows */}
      <Terminal.WaitForText text="× Reply failed" as="failure" />
      <Terminal.WaitForText text="Sidekick" row={2} as="pane" />
      <AssertEquals actual={failure.column} expected={pane.column + 4} />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.WaitForText text="Sidekick ×" present={false} />
      <Terminal.Screenshot name="failure-inline" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Send sidekick a message" />
      </Terminal.Region>
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Sidekick" bold={true} row={0} />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Send sidekick a message" />
      </Terminal.Region>
      {/* The chat follows its newest rows: the end of the reason and its own Retry */}
      <Terminal.WaitForText text="Trigger the scripted prompt mismatch." as="asked" />
      <Terminal.WaitForText text="Retry" as="narrow" />
      <AssertEquals actual={narrow.row > asked.row} expected={true} />
      <AssertEquals actual={narrow.column < 10} expected={true} />
      <Terminal.WaitForText text="Sidekick ×" present={false} />
      <Terminal.Screenshot name="failure-inline-narrow" />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="× Reply failed" />
      <Terminal.WaitForText text="dismissed" present={false} />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.Screenshot name="failure-inline-wide" />
    </XMD.Repl>
  </Terminal>
</Test>
