<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="#1201 the usage toggle hides and restores usage without moving the conversation" timeout="90s">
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
      <Terminal.WaitForText text="Total ·" present={false} />
      <Terminal.Screenshot name="usage-off" />
      <Terminal.Click at={off} />
      <Terminal.WaitForText text="☑ Show token usage" at={off} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="Usage unavailable" />
        <Terminal.WaitForText text="Total ·" />
      </Terminal.Region>
      <Terminal.WaitForText text="Reading cart.md." />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="unsent usage witness" />
      </Terminal.Region>
      <Terminal.Screenshot name="usage-on" />
      <Terminal.Resize columns={72} rows={20} />
      <Repl.Focus.Transcript />
      <Terminal.WaitForText text="Sessions" bold={true} row={0} />
      <Terminal.WaitForText text="☑ Show token usage" as="onNarrow" />
      <Terminal.WaitForText text="Total ·" />
      <Terminal.Screenshot name="usage-on-narrow-transcript" />
      <Terminal.Click at={onNarrow} />
      <Terminal.WaitForText text="☐ Show token usage" at={onNarrow} />
      <Terminal.WaitForText text="Usage unavailable" present={false} />
      <Terminal.WaitForText text="Total ·" present={false} />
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

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"#1825 compact usage sits above a toggle that keeps the bottom row at " + size.join("x")} timeout="90s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} plugins={[fixtureRoot + "/usage-sessions.ts"]}>
        {/* Two turns with complete counts, one of them zero */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="usage-sessions-provider" defaultAgent="codex"><Session name="desk"><Prompt text="Review case" /><Prompt text="Count zero" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text={'ro" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submitExact" />
        <Terminal.Click at={submitExact} />
        <Terminal.WaitForText text="1 ✓" row={size[1] - 1} />
        <Repl.Focus.Transcript />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Session " present={false} />
        </Terminal.Region>
        <Terminal.WaitForText text="☐ Show token usage" row={size[1] - 3} as="toggle" />
        <Terminal.WaitForText text="↓" present={false} />
        <Terminal.WaitForText text="Total ·" present={false} />
        <Terminal.Screenshot name={"usage-off-" + size.join("x")} />

        {/* By pointer */}
        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="☑ Show token usage" at={toggle} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Review case" as="review" />
          <Terminal.WaitForText text="↓ 123 ↑ 245 " row={review.row + 2} />
          <Terminal.WaitForText text="[A] Count zero" as="zero" />
          <Terminal.WaitForText text="↓ 0 ↑ 0 " row={zero.row + 2} />
          <Terminal.WaitForText text="Total · ↓ 123 ↑ 245 " row={toggle.row - 1} />
        </Terminal.Region>
        <Terminal.Screenshot name={"usage-exact-" + size.join("x")} />

        {/* A turn with partial counts and a turn that reported none */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="usage-sessions-provider" defaultAgent="codex"><Session name="desk"><Prompt text="Check totals" /><Prompt text="Read labels" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text={'ls" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submitPartial" />
        <Terminal.Click at={submitPartial} />
        <Terminal.WaitForText text="2 ✓" row={size[1] - 1} />
        <Repl.Focus.Transcript />
        <Terminal.WaitForText text="☑ Show token usage" at={toggle} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Check totals" as="partial" />
          <Terminal.WaitForText text="↓ 819+ ↑ 415+ " row={partial.row + 2} />
          <Terminal.WaitForText text="[A] Read labels" as="silent" />
          <Terminal.WaitForText text="Usage" row={silent.row + 2} />
          <Terminal.WaitForText text="↓ 942+ ↑ 660+" as="total" />
          <AssertEquals actual={total.row > silent.row + 3} expected={true} msg="A blank row separates the last turn from the total" />
          <Terminal.WaitForText text="1 turn unavailable" row={toggle.row - 1} />
        </Terminal.Region>
        <Terminal.Screenshot name={"usage-partial-" + size.join("x")} />

        {/* By keyboard: the toggle follows the last turn, and Up returns to it */}
        <Terminal.Click at={silent} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="[A] Read labels" focused={true} />
        <Terminal.Key key="ArrowDown" />
        <Terminal.WaitForText text="☑ Show token usage" focused={true} at={toggle} />
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="☐ Show token usage" focused={true} at={toggle} />
        <Terminal.WaitForText text="↓" present={false} />
        <Terminal.WaitForText text="Total ·" present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="☑ Show token usage" focused={true} at={toggle} />
        <Terminal.Key key="ArrowUp" />
        <Terminal.WaitForText text="[A] Read labels" focused={true} />

        {/* The Sessions tab keeps the total and the toggle in the same rows */}
        <Terminal.WaitForText text="Sessions" row={2} as="sessions" />
        <Terminal.Click at={sessions} />
        <Terminal.WaitForText text="Codex · desk" />
        <Terminal.WaitForText text="☑ Show token usage" at={toggle} />
        <Terminal.WaitForText text="1 turn unavailable" row={toggle.row - 1} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Session " present={false} />
        </Terminal.Region>

        {/* The session ID is in the details */}
        <Terminal.WaitForText text="XMD REPL" row={0} as="button" />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Session ID · " />
        <Terminal.Screenshot name={"session-id-" + size.join("x")} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Session ID · " present={false} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
