<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="Transcript keyboard reaches every presented turn" timeout="90s">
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

      {/* Keyboard-only entry into Transcript: Tab -> History -> Tab -> Sessions -> ArrowRight -> Transcript */}
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text=">History" />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="> Sessions" />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="> Transcript" />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[A] [north] turn-12" />
        <Terminal.WaitForText text="[A] [north] turn-00" present={false} />
      </Terminal.Region>

      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="> [A] [north] turn-07" />
      <Each in={["06", "05", "04", "03", "02", "01", "00"]} let="turn">
        <Terminal.Key key="ArrowUp" />
        <Terminal.WaitForText text={"> [A] [north] turn-" + turn} />
      </Each>
      <Each in={["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]} let="turn">
        <Terminal.Key key="ArrowDown" />
        <Terminal.WaitForText text={"> [A] [north] turn-" + turn} />
      </Each>

      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="message-kept" at={message} />
      </Terminal.Region>
      <Terminal.WaitForText text="[Back to current chat]" present={false} />
    </XMD.Repl>
  </Terminal>
</Test>
