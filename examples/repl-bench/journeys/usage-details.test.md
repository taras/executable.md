<Cwd as="checkout" />
<Let as="fixtureRoot" value={checkout + "/examples/repl-bench/fixtures"} />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"A turn's details say that its final report is missing, and the Transcript does not, at " + size.join("x")} timeout="60s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} plugins={[fixtureRoot + "/usage-sessions.ts"]} waitTimeout="10s">
        {/* Interim counts without a final report, no counts without one, and no report at all */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="usage-sessions-provider" defaultAgent="codex"><Session name="desk"><Prompt text="Weigh parcels" /><Prompt text="Seal crates" /><Prompt text="Read labels" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 ✓" row={size[1] - 1} />
        <Repl.Focus.Transcript />
        <Terminal.WaitForText text="☐ Show token usage" as="toggle" />

        {/* Usage stays out of the details while it is off */}
        <Terminal.WaitForText text="[A] Weigh parcels" as="first" />
        <Terminal.Click at={first} />
        <Terminal.WaitForText text="Session identity" />
        <Terminal.WaitForText text="final report" present={false} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Session identity" present={false} />

        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="☑ Show token usage" at={toggle} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Weigh parcels" as="weigh" />
          <Terminal.WaitForText text="↓ 1,200? ↑ 180?" row={weigh.row + 2} />
          <Terminal.WaitForText text="[A] Seal crates" as="seal" />
          <Terminal.WaitForText text="Usage" row={seal.row + 2} />
          <Terminal.WaitForText text="[A] Read labels" as="read" />
          <Terminal.WaitForText text="Usage" row={read.row + 2} />
          <Terminal.WaitForText text="report" present={false} />
        </Terminal.Region>
        <Terminal.Screenshot name={"usage-transcript-" + size.join("x")} />

        <Terminal.Click at={weigh} />
        <Terminal.WaitForText text="↓ 1,200? ↑ 180? · final report" as="reason" />
        <Terminal.WaitForText text="unavailable" at={size[0] === 120 ? {row: reason.row + 1, column: reason.column} : {row: reason.row, column: reason.column + 31}} />
        <Terminal.Screenshot name={"usage-details-counts-" + size.join("x")} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Session identity" present={false} />

        <Terminal.Click at={seal} />
        <Terminal.WaitForText text="Usage unavailable · final report" as="reason" />
        <Terminal.WaitForText text="unavailable" at={size[0] === 120 ? {row: reason.row + 1, column: reason.column} : {row: reason.row, column: reason.column + 33}} />
        <Terminal.Screenshot name={"usage-details-missing-" + size.join("x")} />
        <If condition={size[0] !== 72}>
          <Terminal.Click at={toggle} />
          <Terminal.WaitForText text="final report" present={false} />
          <Terminal.WaitForText text="Session identity" />
          <Terminal.Click at={toggle} />
          <Terminal.WaitForText text="Usage unavailable · final report" at={reason} />
        </If>
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Session identity" present={false} />

        <Terminal.Click at={read} />
        <Terminal.WaitForText text="Session identity" as="identity" />
        <Terminal.WaitForText text="final report" present={false} />
        <Terminal.Screenshot name={"usage-details-unreported-" + size.join("x")} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="[A] Read labels" focused={true} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
