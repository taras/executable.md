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
            <Terminal.WaitForText text={"Ready for Round " + (number + 1)} />
          </Each>
          <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="Codex · route review" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> ── Round 1" />
          <Each in={rounds.slice(0,12)} let="number">
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="> Codex · route review" />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text={"> ── Round " + (number + 1) + " ──"} />
          </Each>
          <Terminal.WaitForText text="> ── Round 13 ──" as="sessionPosition" />
          <Terminal.WaitForText text="Transcript" row={1} as="transcript" />
          <Terminal.Click at={transcript} />
          <Terminal.WaitForText text="[A] North manifest" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> ── Round 1" />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> [A] North manifest 1" as="messagePosition" />
          <Terminal.Click at={sessions} />
          <Terminal.WaitForText text="> ── Round 13 ──" at={sessionPosition} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="> Codex · route review" />
          <Terminal.Click at={transcript} />
          <Terminal.WaitForText text="> [A] North manifest 1" at={messagePosition} />
          <Terminal.Screenshot name="restored-position" />
        </XMD.Repl>
      </TempDir>
    </Let>
  </When>
  <Then description="Transcript restores its focused message and Sessions resumes navigation from its own scrolled divider.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/restored-position\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> [A] North manifest 1" />
  </Then>
</Scenario>
