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
      <Terminal.WaitForText text="1 Live ✓" row={29} />

      <Repl.Focus.Message />
      <Terminal.Type text="message-kept" />
      <Terminal.WaitForText text="message-kept" as="message" />

      {/* Keyboard-only entry into Transcript: Tab -> Round 1 heading -> Tab -> XMD REPL -> Tab -> Sessions -> ArrowRight -> Transcript */}
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Round 1" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="XMD REPL" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Sessions" focused={true} />
      <Terminal.Key key="ArrowRight" />
      <Terminal.WaitForText text="Transcript" focused={true} />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="[A] [north] turn-12" />
        <Terminal.WaitForText text="[A] [north] turn-00" present={false} />
      </Terminal.Region>

      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="Show token usage" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="[A] [north] turn-05" focused={true} />
      <Each in={["04", "03", "02", "01", "00"]} let="turn">
        <Terminal.Key key="ArrowUp" />
        <Terminal.WaitForText text={"[A] [north] turn-" + turn} focused={true} />
      </Each>
      <Each in={["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]} let="turn">
        <Terminal.Key key="ArrowDown" />
        <Terminal.WaitForText text={"[A] [north] turn-" + turn} focused={true} />
      </Each>

      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="message-kept" at={message} />
      </Terminal.Region>
      <Terminal.WaitForText text="[Back to current chat]" present={false} />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="Sidekick reading keyboard reaches every presented turn" timeout="120s">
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
    <ReplBench.WaitForText text="[S] Reply witness 12." />
    <ReplBench.WaitForText text="turn-00" present={false} />
    <Repl.Focus.RightReading />
    <ReplBench.Key key="Home" />
    <ReplBench.WaitForText text="│[U] Initialize this" />
    <Each in={["[S] Scripted Sidekick ready.",...["00","01","02","03","04","05","06","07","08","09","10","11","12"].flatMap((turn) => ["│[U] turn-"+turn,"[S] Reply witness "+turn+"."])]} let="focused">
      <Loop max={3}>
        <Try>
          <ReplBench.WaitForText text={focused} focused={true} timeout="300ms" />
          <Break />
          <Catch></Catch>
        </Try>
        <ReplBench.Key key="Alt+ArrowDown" />
        <Try>
          <ReplBench.WaitForText text={focused} focused={true} timeout="1s" />
          <Break />
          <Catch>
            <Repl.Focus.RightReading />
            <ReplBench.Key key="PageDown" />
            <ReplBench.Key key="Alt+ArrowDown" />
          </Catch>
        </Try>
      </Loop>
      <ReplBench.WaitForText text={focused} />
    </Each>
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
