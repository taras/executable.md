<Test name="A completed later Round cannot own an earlier parcel prompt" timeout="90s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} entryPermissionFixture={true} waitTimeout="8s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<AgentProvider name="wheel-permission-fixture" defaultAgent="fixture"><Session name="route review"><Prompt text="Count no" /></Session></AgentProvider>'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Choice 00" as="allow" />
      <Terminal.Click at={allow} />
      <Terminal.WaitForText text="Ready for Round 2" />
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={"<Output>South manifest</Output>"} />
      <Terminal.WaitForText text="Submit" as="second" />
      <Terminal.Click at={second} />
      <Terminal.WaitForText text="2 ✓" />
      <Terminal.Region name="transcript">
        <Terminal.WaitForText text="Round 2" />
        <Terminal.WaitForText text="Count no" />
        <Terminal.Screenshot name="before-round-attribution" format="png" />
        <Terminal.WaitForText text="Round 1" present={false} />
      </Terminal.Region>
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
      <Terminal.Click at={sessions} />
      <Terminal.WaitForText text="Count no" />
      <Terminal.Screenshot name="before-attribution-compact" format="png" />
    </XMD.Repl>
  </TempDir>
</Test>
