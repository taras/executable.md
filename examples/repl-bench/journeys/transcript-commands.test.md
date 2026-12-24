<Test name="The Transcript lists what a running Round ran, and keeps the commands somebody decided" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Repl columns={160} rows={36} waitTimeout="20s" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<AgentProvider name="audit-permission-fixture" defaultAgent="fixture"><Session name="audit"><Prompt text="audit-A" /><Prompt text="audit-B" /></Session></AgentProvider>\n\x60\x60\x60sh exec\nwhile [ ! -f done ]; do sleep 0.05; done\n\x60\x60\x60'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Deny once" as="deny" />
      <Terminal.Click at={deny} />
      <Terminal.WaitForText text="Allow log once" as="allow" />
      <Terminal.Click at={allow} />
      <Terminal.WaitForText text="Allowed by you" />
      <Terminal.WaitForText text="Shell" />
      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <If condition={size[0] === 72}>
          <Terminal.WaitForText text="Sessions" row={0} as="tab" />
          <Terminal.Click at={tab} />
        </If>
        <Terminal.WaitForText text="1 · ● running" column={3} />
        {/* A command keeps some of its text beside its status even in the narrowest pane */}
        <Terminal.WaitForText text="↳ g" column={3} count={2} />
        <Terminal.WaitForText text="…  Allowed by you" count={size[0] === 72 ? 0 : 1} />
        <Terminal.WaitForText text="  Allowed by you" />
        <Terminal.WaitForText text="  × Denied" />
        <Terminal.Screenshot name={"transcript-commands-" + size.join("x")} />
      </Each>
      <File path="done">yes</File>
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.WaitForText text="  × Denied" />
    </XMD.Repl>
  </TempDir>
</Test>
