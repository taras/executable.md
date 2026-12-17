<Cwd as="checkout" />
<Test name="A failed Follow turn notifies the Rounds tab once and keeps its reason in chat" timeout="90s">
  <TempDir>
    <XMD.Repl columns={72} rows={20} sidekick-agent={checkout + "/examples/repl-bench/fixtures/failing-follow.md"} waitTimeout="12s" expectExit={true} as="closed">
      <Terminal.WaitForText text="Parcel review ready." />
      <Repl.Focus.Message />
      <Terminal.Type text="Check the parcel." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="[R] Round 1 · ● running" />
      <Terminal.WaitForText text="Rounds" row={1} as="tab" />
      <Terminal.Click at={tab} />
      <Terminal.WaitForText text="* Rounds" />
      <Terminal.WaitForText text="Parcel gate held" />
      <File path="release-parcel">release</File>
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.WaitForText text="× Sidekick reply failed" count={1} />
      <Terminal.Resize columns={74} rows={20} />
      <Terminal.WaitForText text="× Sidekick reply failed" count={1} />
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="* Rounds" />
      <Terminal.Screenshot name="hidden-follow-failure" />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.WaitForText text="* Rounds" />
      <Repl.Focus.Message />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="TRANSCRIPT" row={1} />
      <Terminal.WaitForText text="component MissingParcelFeedback" />
      <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="origin" />
      <Terminal.WaitForText text="Feedback receipt unknown." at={{row:origin.row+1,column:origin.column+4}} />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.Screenshot name="dismissed-follow-origin" />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <XMD.Repl columns={160} rows={36} resume={closed.resume}>
      <Repl.Focus.Message />
      <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="saved" />
      <Terminal.WaitForText text="Feedback receipt unknown." at={{row:saved.row+1,column:saved.column+4}} />
      <Terminal.WaitForText text="component MissingParcelFeedback" />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.Screenshot name="reopened-follow-origin" />
    </XMD.Repl>
  </TempDir>
</Test>
