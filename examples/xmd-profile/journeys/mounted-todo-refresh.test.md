<Test name="mounted launch forwards startup-only and leaves default Todo polling enabled" timeout="60s">
  <XMD.Repl mounted={true} todoRefresh="startup-only">
    <Profile label="todo-startup-only-idle" mode="calls" as="configured">
      <Terminal.Scroll pattern="...." tick={250} />
    </Profile>
    <File path={configured.calls} as="configuredCalls" />
    <AssertNotMatch actual={configuredCalls} expected={/repl\/todo\/service\.ts/} />
  </XMD.Repl>

  <XMD.Repl mounted={true}>
    <Profile label="todo-default-idle" mode="calls" as="ordinary">
      <Terminal.Scroll pattern="...." tick={250} />
    </Profile>
    <File path={ordinary.calls} as="ordinaryCalls" />
    <AssertMatch actual={ordinaryCalls} expected={/repl\/todo\/service\.ts/} />
  </XMD.Repl>
</Test>
