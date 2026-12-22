<Test name="Todo refresh configuration validates before reserving the terminal" timeout="120s">
  <Terminal columns={160} rows={36}>
    <XMD.Repl mounted={true} todoRefresh="startup-only">
      <Terminal.WaitForText text="HEAD · EMPTY" />
      <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
      <Try>
        <XMD.Repl todoRefresh="startup-only"><Fail message="started a PTY" /></XMD.Repl>
        <Catch as="error"><AssertStringIncludes actual={error.message} expected="only on mounted" /></Catch>
      </Try>
      <Try>
        <XMD.Repl mounted={true} todoRefresh="unknown"><Fail message="started with unknown mode" /></XMD.Repl>
        <Catch as="error"><AssertStringIncludes actual={error.message} expected="/todoRefresh" /></Catch>
      </Try>
      <Try>
        <XMD.Repl mounted={true} todoRefresh="startup-only" expectExit={true}><Fail message="started with PTY options" /></XMD.Repl>
        <Catch as="error"><AssertStringIncludes actual={error.message} expected="runs the current build" /></Catch>
      </Try>
      <Terminal.WaitForText text="HEAD · EMPTY" />
      <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
    </XMD.Repl>
    <XMD.Repl mounted={true}>
      <Terminal.WaitForText text="HEAD · EMPTY" />
      <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
    </XMD.Repl>
  </Terminal>
</Test>
