<Cwd as="checkout" />
<Each in={[true, false]} let="follow">
  <Test name={"The provider sees the Round receipt only with Follow on (" + follow + ")"} timeout="90s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={160} rows={36} observeMessages={true} scenario={checkout + "/examples/repl-bench/fixtures/observed-follow.md"}>
          <Let as="start" value="Start the held checkout round." />
          <Terminal.Type text={start} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Queue gate held" />
          <ReplBench.SidekickMessages as="initial" />
          <AssertEquals actual={initial.map(m => [m.payload, m.status])} expected={[[start, "completed"]]} />
          <Let as="session" value={initial[0].session} />
          <ReplBench.SidekickMessages includeSetup={true} as="all" />
          <AssertEquals actual={all.length} expected={2} />
          <AssertStringIncludes actual={all[0].payload} expected="Initialize this Sidekick for an ACP attachment." />
          <If condition={!follow}>
            <Terminal.WaitForText text="∞" as="toggle" />
            <Terminal.Click at={toggle} />
            <Terminal.WaitForText text="Follow off, won’t continue" />
          </If>
          <File path="queue-release">release</File>
          <If condition={!follow}>
            <Terminal.WaitForText text="not sent, because Follow is off" />
            <Repl.Focus.Message />
            <Terminal.Type text="Check the subtotal." />
            <Terminal.Key key="Enter" />
          </If>
          <Terminal.WaitForText text="[S] Follow check complete." />
          <ReplBench.SidekickMessages as="messages" />
          <AssertEquals actual={messages.map(m => [m.session, m.payload, m.status])} expected={[[session, start, "completed"], [session, follow ? null : "Check the subtotal.", "completed"]]} />
          <If condition={follow}>
            <AssertStringIncludes actual={messages[1].prompt} expected="Entry entry-1 completed." />
          </If>
          <If condition={!follow}>
            <AssertEquals actual={messages.map(m => ["Entry entry-1 completed.", "Queue gate released"].some(t => m.prompt.includes(t)))} expected={[false, false]} />
          </If>
          <ReplBench.SidekickMessages as="again" />
          <AssertEquals actual={again} expected={messages} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Test name="A reopened controlled peer reports the original session and its next answer" timeout="90s">
  <TempDir>
    <Let as="agent" value="bench-observed-peer" />
    <XMD.Build checkout={checkout}>
      <XMD.Repl observeMessages={true} sidekick-agent={agent} columns={160} rows={36} expectExit={true} as="closed">
        <Terminal.Type text="Hello World!" />
        <Terminal.Key key="Enter" />
        <Loop max={200}>
          <ReplBench.SidekickMessages as="seen" />
          <If condition={seen.length > 0}><Break /></If>
          <Sleep duration="50ms" />
        </Loop>
        <ReplBench.SidekickMessages as="held" />
        <AssertEquals actual={held.map(m => [m.payload, m.status, m.answer])} expected={[["Hello World!", "pending", null]]} />
        <Let as="session" value={held[0].session} />
        <AssertEquals actual={typeof session === "string" && session.length > 0} expected={true} />
        <File path="first-session">{session}</File>
        <Terminal.WaitForText text="[exit]" as="exit" />
        <Terminal.Click at={exit} />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <XMD.Repl resume={closed.resume} sidekick-agent={agent}>
        <File path="first-session" as="session" />
        <ReplBench.SidekickMessages as="restore" />
        <AssertEquals actual={restore.map(m => [m.session, m.payload, m.answer])} expected={[[session, "Hello World!", null]]} />
        <ReplBench.SidekickMessages as="again" />
        <AssertEquals actual={again} expected={restore} />
        <Repl.Focus.Message />
        <Terminal.Type text="Fresh delta." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[S] Received Fresh delta." />
        <ReplBench.SidekickMessages as="settled" />
        <AssertEquals actual={settled.map(m => [m.session, m.payload, m.status, m.answer])} expected={[[session, "Hello World!", restore[0].status, null], [session, "Fresh delta.", "completed", "<Output>Received Fresh delta.</Output>"]]} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Bench refuses message observation for an uninstrumented provider">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <AssertThrows message={/observeMessages requires a Bench scenario or bench-observed-peer/}>
        <XMD.Repl observeMessages={true} sidekick-agent="node ./unobserved.cjs">
          <ReplBench.SidekickMessages as="messages" />
        </XMD.Repl>
      </AssertThrows>
    </XMD.Build>
  </TempDir>
</Test>
