<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="#1201 the usage toggle hides and restores usage without moving the conversation" timeout="45s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl scenario={fixtureRoot + "/repl-ui-status.md"}>
      <XMD.Repl.SidekickPrompt text="Show the formatting fixture." as="turn" />
      <AssertStringIncludes actual={turn.output} expected="Reading cart.md." />
      <Repl.Focus.Message />
      <Terminal.Type text="unsent usage witness" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="unsent usage witness" />
      </Terminal.Region>
      <Terminal.WaitForText text="☐ Show token usage" as="off" />
      <Terminal.WaitForText text="Session total" present={false} />
      <Terminal.Screenshot name="usage-off" />
      <Terminal.Click at={off} />
      <Terminal.WaitForText text="☑ Show token usage" at={off} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="Usage unavailable" />
        <Terminal.WaitForText text="Session total" />
      </Terminal.Region>
      <Terminal.WaitForText text="Reading cart.md." />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="unsent usage witness" />
      </Terminal.Region>
      <Terminal.Screenshot name="usage-on" />
      <Terminal.Resize columns={72} rows={20} />
      <Repl.Focus.Transcript />
      <Terminal.WaitForText text="* Sessions" row={1} />
      <Terminal.WaitForText text="☑ Show token usage" as="onNarrow" />
      <Terminal.WaitForText text="Session total" />
      <Terminal.Screenshot name="usage-on-narrow-transcript" />
      <Terminal.Click at={onNarrow} />
      <Terminal.WaitForText text="☐ Show token usage" at={onNarrow} />
      <Terminal.WaitForText text="Usage unavailable" present={false} />
      <Terminal.WaitForText text="Session total" present={false} />
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Reading cart.md." />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="unsent usage witness" />
      </Terminal.Region>
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="unsent usage witness" />
      </Terminal.Region>
      <Terminal.Screenshot name="usage-off-narrow" />
    </XMD.Repl>
  </Terminal>
</Test>
