<Cwd as="checkout" />

<Scenario title="Preserve the reader’s place between tabs">
  <Given description="Sixteen parcel Rounds reuse the same dispatch session.">
    <Let as="rounds" value={Array.from({length:16}, (_, i) => i + 1)} />
  </Given>
  <When description="Reach different items with the keyboard and revisit each tab.">
    <Let as="captures">
      <TempDir>
        <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="12s">
          <Each in={rounds} let="number">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={'<AgentProvider name="north" defaultAgent="Codex"><Session name="route review"><Prompt text="North manifest ' + number + '" /></Session></AgentProvider>'} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={number + " Live ✓"} />
            <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          </Each>
          <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="Codex · route review" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="Show token usage" focused={true} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="── Round 1" focused={true} />
          <Each in={rounds.slice(0,12)} let="number">
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="Codex · route review" focused={true} />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text={"── Round " + (number + 1)} focused={true} />
          </Each>
          <Terminal.WaitForText text="── Round 13" focused={true} as="sessionPosition" />
          <Terminal.WaitForText text="Transcript" row={1} as="transcript" />
          <Terminal.Click at={transcript} />
          <Terminal.WaitForText text="[A] North manifest" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="Show token usage" focused={true} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="── Round 9" focused={true} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="[A] North manifest 9" focused={true} as="messagePosition" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="── Round 13" focused={true} at={sessionPosition} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="Codex · route review" focused={true} />
          <Terminal.Click at={transcript} />
          <Terminal.WaitForText text="[A] North manifest 9" focused={true} at={messagePosition} />
          <Terminal.Screenshot name="restored-position" />
        </XMD.Repl>
      </TempDir>
    </Let>
  </When>
  <Then description="Transcript restores its focused message and Sessions resumes navigation from its own scrolled divider.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/restored-position\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="[A] North manifest 9" />
  </Then>
</Scenario>
