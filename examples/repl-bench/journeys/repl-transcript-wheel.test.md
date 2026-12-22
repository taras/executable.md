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
      <Terminal.WaitForText text="1 Live ✓" row={29} />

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

      {/* End-of-journey keyboard handoff from composer -> Round 1 heading -> XMD REPL -> Transcript */}
      <Repl.Focus.Message />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Round 1" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="XMD REPL" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Sessions" focused={true} />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="Transcript" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="Show token usage" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="── Round 1" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="[A] [north] turn-00" focused={true} />

      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="message-kept" at={message} />
      </Terminal.Region>
      <Terminal.WaitForText text="[Back to current chat]" present={false} />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="Sidekick reading wheel preserves positions and the composer" timeout="90s">
  <ReplBench scenario="examples/repl-bench/fixtures/repl-sidekick-transcript.md" columns={160} rows={30} waitTimeout="30s">
    <ReplBench.Focus target="sidekick-composer" />
    <Each in={["00","01","02","03","04","05","06","07","08","09","10","11","12"]} let="turn">
      <ReplBench.Type text={"turn-"+turn} />
      <ReplBench.Region name="sidekick-composer">
        <ReplBench.WaitForText text={"turn-"+turn} />
      </ReplBench.Region>
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text={"Reply witness "+turn+"."} />
      <ReplBench.WaitForText text=" Stop " present={false} />
    </Each>

    <ReplBench.Type text="message-kept" />
    <ReplBench.WaitForText text="message-kept" as="message" />
    <ReplBench.Region name="transcript">
      <ReplBench.WaitForText text="turn-12" present={false} />
    </ReplBench.Region>
    <ReplBench.WaitForText text="[S] Reply witness 12." as="latest" />
    <ReplBench.WaitForText text="turn-00" present={false} />
    <ReplBench.Scroll delta={-30} at={latest} />
    <ReplBench.WaitForText text="turn-00" as="first" />
    <ReplBench.WaitForText text="turn-01" as="second" />
    <ReplBench.Scroll delta={1} at={first} />
    <ReplBench.WaitForText text="turn-01" at={{row:second.row-3,column:second.column}} />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="message-kept" at={message} />
    </ReplBench.Region>

    <ReplBench.Scroll delta={-1} at={first} />
    <ReplBench.WaitForText text="turn-00" at={first} />
    <ReplBench.WaitForText text="turn-01" at={second} />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="message-kept" at={message} />
    </ReplBench.Region>

    <ReplBench.Scroll delta={30} at={first} />
    <ReplBench.WaitForText text="turn-12" />
    <ReplBench.Scroll delta={-30} at={first} />
    <ReplBench.WaitForText text="turn-00" at={first} />

    <Repl.Focus.RightReading />
    <ReplBench.Key key="Alt+ArrowDown" />
    <ReplBench.WaitForText text="[S] Scripted Sidekick ready." focused={true} />
    <ReplBench.Key key="Alt+ArrowDown" />
    <ReplBench.WaitForText text="│[U] turn-00" focused={true} />
    <ReplBench.Region name="sidekick-composer">
      <ReplBench.WaitForText text="message-kept" at={message} />
    </ReplBench.Region>
    <ReplBench.WaitForText text="[Back to current chat]" present={false} />
    <ReplBench.SidekickStatus as="sidekick" />
    <AssertEquals actual={sidekick.messages.length} expected={14} />
    <AssertEquals actual={sidekick.canonical[0].attempted.length} expected={14} />
    <AssertEquals actual={sidekick.canonical[0].completed.length} expected={14} />
  </ReplBench>
</Test>
