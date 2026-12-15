## A live permission request

A Round whose native tool asks for a person's decision presents that request on
a free screen. The drawer opens without activation, shows the provider's own
choices and decides nothing until a person chooses one. Focus starts beside
the choices rather than on one, so a key already in flight decides nothing.

<Test name="A pending Round permission exposes its offered choices without activation" timeout="60s">
  <ReplBench columns={120} rows={30} entryPermissionFixture={true}>
    <Repl.Focus.Draft />
    <ReplBench.Key key="Enter" />
    <ReplBench.Type text={'<AgentProvider name="wheel-permission-fixture" defaultAgent="fixture"><Session name="permission"><Prompt text="many choices" /></Session></AgentProvider>'} />
    <ReplBench.WaitForText text="</AgentProvider>" />
    <ReplBench.Key key="Tab" />
    <ReplBench.Key key="Tab" />
    <ReplBench.WaitForText text=">Submit" />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="[Choice 00]" timeout="5s" />
    <ReplBench.WaitForText text=">[Choice" present={false} />
    <ReplBench.WaitForText text="Enter does nothing" present={false} />
    <ReplBench.WaitForText text="Tab regions" present={false} />
    <ReplBench.Key key="Enter" />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="[Choice 00]" />
    <ReplBench.WaitForText text="Ready for Entry 2" present={false} />
    <ReplBench.Key key="ArrowDown" />
    <ReplBench.WaitForText text=">[Choice 00]" as="first" />
    <ReplBench.WaitForText text="[Choice 01]" row={first.row} />
    <ReplBench.Key key="ArrowRight" />
    <ReplBench.WaitForText text=">[Choice 01]" row={first.row} />
    <ReplBench.Key key="ArrowLeft" />
    <ReplBench.WaitForText text=">[Choice 00]" row={first.row} />
    <ReplBench.WaitForText text="Ready for Entry 2" present={false} />
    <ReplBench.Resize columns={72} rows={20} />
    <ReplBench.WaitForText text="* Sessions" />
    <ReplBench.WaitForText text=">[Choice 00]" />
    <ReplBench.WaitForText text="times out" present={false} />
    <Each in={[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]} let="page">
      <ReplBench.Key key="PageDown" />
    </Each>
    <ReplBench.WaitForText text="[Choice 99]" as="last" />
    <ReplBench.Click at={last} />
    <ReplBench.WaitForText text="Ready for Entry 2" />
    <ReplBench.WaitForText text="Permission prompt completed." />
  </ReplBench>
</Test>
