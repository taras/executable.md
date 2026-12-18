<Cwd as="checkout" />
<Test name="Activate the Round feedback receipt to read its recorded packet on narrow" timeout="75s">
  <XMD.Build checkout="/private/tmp/ready-1744" expectedRevision="c688c7366f32bbb1d6374d023a23d4ff7bc7a019">
  <TempDir><Terminal columns={160} rows={36}>
    <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/repl-ui-conversation.md"} waitTimeout="40s">
      <Repl.Focus.Message />
      <Terminal.Type text="Review checkout." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Checkout review complete." />
      <Terminal.WaitForText text=" Stop " present={false} />
      <Terminal.Resize columns={72} rows={20} />
      <Repl.Focus.Message />
      <Terminal.Screenshot name="baseline-chat-72" />
      <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" as="feedback" />
      <Terminal.Click at={feedback} />
      <Terminal.WaitForText text="Show recorded feedback" />
      <Terminal.Screenshot name="before-72" />
    </XMD.Repl>
  </Terminal></TempDir>
</XMD.Build>
</Test>
<Test name="Activate the Round feedback receipt to read its recorded packet on wide" timeout="75s">
  <XMD.Build checkout="/private/tmp/ready-1744" expectedRevision="c688c7366f32bbb1d6374d023a23d4ff7bc7a019">
  <TempDir><Terminal columns={160} rows={36}>
    <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/repl-ui-conversation.md"} waitTimeout="40s">
      <Repl.Focus.Message />
      <Terminal.Type text="Review checkout." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Checkout review complete." />
      <Terminal.WaitForText text=" Stop " present={false} />
      <Terminal.Resize columns={160} rows={36} />
      <Repl.Focus.Message />
      <Terminal.Screenshot name="baseline-chat-160" />
      <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" as="feedback" />
      <Terminal.Click at={feedback} />
      <Terminal.WaitForText text="Show recorded feedback" />
      <Terminal.Screenshot name="before-160" />
    </XMD.Repl>
  </Terminal></TempDir>
</XMD.Build>
</Test>
