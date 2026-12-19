<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="Transcript wheel preserves positions and the composer" timeout="90s">
  <Terminal columns={160} rows={30}>
    <XMD.Repl
      scenario={fixtures + "/repl-sidekick-transcript.md"}
      plugins={[fixtures + "/parcel-sessions.ts"]}
      waitTimeout="30s"
    >
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type
        text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Each in={["00","01","02","03","04","05","06","07","08","09","10","11","12"]} let="turn"><Prompt text={"[north] turn-"+turn} /></Each></Session></AgentProvider>'}
      />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="1 ✓" row={29} />

      <Repl.Focus.Message />
      <Terminal.Type text="message-kept" />
      <Terminal.WaitForText text="message-kept" as="message" />

      <Terminal.WaitForText text="Transcript" row={1} as="transcriptTab" />
      <Terminal.Click at={transcriptTab} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[A] [north] turn-12" as="tail" />
        <Terminal.WaitForText text="[A] [north] turn-00" present={false} />
        <Terminal.Scroll delta={-30} at={tail} />
        <Terminal.WaitForText text="[A] [north] turn-00" as="first" />
        <Terminal.WaitForText text="[A] [north] turn-01" as="second" />
        <Terminal.Scroll delta={1} at={first} />
        <Terminal.WaitForText text="[A] [north] turn-01" at={{ row: second.row - 3, column: second.column }} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="message-kept" at={message} />
        </Terminal.Region>

        <Terminal.Scroll delta={-1} at={first} />
        <Terminal.WaitForText text="[A] [north] turn-00" at={first} />
        <Terminal.WaitForText text="[A] [north] turn-01" at={second} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="message-kept" at={message} />
        </Terminal.Region>

        <Terminal.Scroll delta={30} at={first} />
        <Terminal.WaitForText text="[A] [north] turn-12" />
        <Terminal.Scroll delta={-30} at={first} />
        <Terminal.WaitForText text="[A] [north] turn-00" at={first} />
      </Terminal.Region>

      {/* End-of-journey keyboard handoff from composer -> History -> Transcript */}
      <Repl.Focus.Message />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text=">History" />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="> Sessions" />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="> Transcript" />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="> ── Round 1" />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="> [A] [north] turn-00" />

      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="message-kept" at={message} />
      </Terminal.Region>
      <Terminal.WaitForText text="[Back to current chat]" present={false} />
    </XMD.Repl>
  </Terminal>
</Test>
