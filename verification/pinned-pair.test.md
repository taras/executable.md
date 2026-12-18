<Cwd as="checkout" />

<Test name="Receipt packet and containing response at 160 by 36" timeout="90s">
  <XMD.Build checkout="/private/tmp/ready-1745" expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
    <TempDir>
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/repl-ui-conversation.md"} waitTimeout="40s">
          <Repl.Focus.Message />
          <Terminal.Type text="Review checkout." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Checkout review complete." />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Terminal.Resize columns={160} rows={36} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" as="receipt" />
          <Terminal.Click at={receipt} />
          <Terminal.WaitForText text="Entry entry-1 completed." />
          <Terminal.Screenshot name="after-output-160" />
          <Terminal.WaitForText text="Source" as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="<REPL.Submit />" />
          <Terminal.Screenshot name="after-source-160" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="Receipt packet and containing response at 72 by 20" timeout="90s">
  <XMD.Build checkout="/private/tmp/ready-1745" expectedRevision="a6cb73cceed1be5be590242852d81b5202c1842f">
    <TempDir>
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/repl-ui-conversation.md"} waitTimeout="40s">
          <Repl.Focus.Message />
          <Terminal.Type text="Review checkout." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Checkout review complete." />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Terminal.Resize columns={72} rows={20} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" as="receipt" />
          <Terminal.Click at={receipt} />
          <Terminal.WaitForText text="Entry entry-1 completed." />
          <Terminal.Screenshot name="after-output-72" />
          <Terminal.WaitForText text="Source" as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="<REPL.Submit />" />
          <Terminal.Screenshot name="after-source-72" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
