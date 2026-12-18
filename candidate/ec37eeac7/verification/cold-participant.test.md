<Test name="Cold Sessions groups the same provider identity once in each participating Round" timeout="100s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout} expectedRevision="ec37eeac728bbcccd7a575a7bebc2842a8496e92">
    <TempDir>
      <XMD.Repl columns={160} rows={36} plugins={[checkout+"/examples/repl-bench/fixtures/parcel-provider.ts"]} expectExit={true} as="closed">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"first north offer\" /><Prompt text=\"second north offer\" /></Session></AgentProvider>"} />
        <Terminal.WaitForText text="Submit" as="submit1" />
        <Terminal.Click at={submit1} />
        <Terminal.WaitForText text="Ready for Round 2" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={"<AgentProvider name=\"north\" defaultAgent=\"Codex\"><Session name=\"route review\"><Prompt text=\"third north offer\" /></Session></AgentProvider>"} />
        <Terminal.WaitForText text="Submit" as="submit2" />
        <Terminal.Click at={submit2} />
        <Terminal.WaitForText text="Ready for Round 3" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl columns={160} rows={36} resume={closed.resume}>
        <Terminal.WaitForText text="Sessions" row={1} as="tab" />
        <Terminal.Click at={tab} />
        <Terminal.WaitForText text="Codex · route review" />
        <Terminal.WaitForText text="Round 1" as="r1" />
        <Terminal.WaitForText text="Codex · route review" row={r1.row+1} />
        <Terminal.WaitForText text="Round 2" row={r1.row+3} />
        <Terminal.WaitForText text="Codex · route review" row={r1.row+4} as="session" />
        <Terminal.Click at={session} />
        <Terminal.WaitForText text="first north offer" />
        <Terminal.WaitForText text="second north offer" />
        <Terminal.WaitForText text="third north offer" />
      </XMD.Repl>
    </TempDir>
  </XMD.Build>
</Test>
