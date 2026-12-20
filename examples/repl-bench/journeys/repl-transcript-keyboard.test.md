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
    <Each in={["> [S] Scripted Sidekick ready.",...["00","01","02","03","04","05","06","07","08","09","10","11","12"].flatMap((turn) => [">│[U] turn-"+turn,"> [S] Reply witness "+turn+"."])]} let="focused">
      <Loop max={3}>
        <Try>
          <ReplBench.WaitForText text={focused} timeout="300ms" />
          <Break />
          <Catch></Catch>
        </Try>
        <ReplBench.Key key="Alt+ArrowDown" />
        <Try>
          <ReplBench.WaitForText text={focused} timeout="1s" />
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
