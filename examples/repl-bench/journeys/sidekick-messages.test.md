<Cwd as="checkout" />
<ReplBench.PeerRun as="peerRun" />
<Each in={[true, false]} let="follow">
  <Test name={"The provider sees the Round receipt only where the loop sends it (" + follow + ")"} timeout="90s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <ReplBench.SidekickProvider.Record>
          <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/observed-follow.md"} sidekick-loop={checkout + (follow ? "/packages/cli/src/documents/sidekick/loop.md" : "/examples/repl-bench/fixtures/reply-only-loop.md")}>
            <Let as="start" value="Start the held checkout round." />
            <Terminal.Type text={start} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Queue gate held" />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="initial" />
            <AssertEquals actual={initial.map(m => [m.payload, m.status])} expected={[[start, "completed"]]} />
            <Let as="session" value={initial[0].session} />
            <ReplBench.SidekickProvider.Requests method="session/prompt" includeSetup={true} as="all" />
            <AssertEquals actual={all.length} expected={2} />
            <AssertStringIncludes actual={all[0].payload} expected="Initialize this Sidekick for an ACP attachment." />
            <Terminal.WaitForText text={follow ? "↻ Loop" : "✎ Loop"} />
            <File path="queue-release">release</File>
            <If condition={!follow}>
              <Terminal.WaitForText text="Round 1 · ✓ completed" />
              <Terminal.WaitForText text="Stop Sidekick" present={false} />
              <Terminal.WaitForText text="Result sent to Sidekick" present={false} />
              <Repl.Focus.Message />
              <Terminal.Type text="Check the subtotal." />
              <Terminal.Key key="Enter" />
            </If>
            <Terminal.WaitForText text="[S] Follow check complete." />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="messages" />
            <AssertEquals actual={messages.map(m => [m.session, m.payload, m.status])} expected={[[session, start, "completed"], [session, follow ? null : "Check the subtotal.", "completed"]]} />
            <If condition={follow}>
              <AssertStringIncludes actual={messages[1].prompt} expected="Entry entry-1 completed." />
            </If>
            <If condition={!follow}>
              <AssertEquals actual={messages.map(m => ["Entry entry-1 completed.", "Queue gate released"].some(t => m.prompt.includes(t)))} expected={[false, false]} />
            </If>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="again" />
            <AssertEquals actual={again} expected={messages} />
          </XMD.Repl>
        </ReplBench.SidekickProvider.Record>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Test name="A reopened controlled peer reports the original session and its next answer" timeout="90s">
  <TempDir>
    <Let as="agent" value="bench-session-peer" />
    <ReplBench.SidekickProvider.Record>
      <XMD.Build checkout={checkout}>
        <XMD.Repl sidekick-agent={agent} columns={160} rows={36} expectExit={true} as="closed">
          <Terminal.Type text="Hello World!" />
          <Terminal.Key key="Enter" />
          <Loop max={200}>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="seen" />
            <If condition={seen.length > 0}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
          <AssertEquals actual={held.map(m => [m.payload, m.status, m.answer])} expected={[["Hello World!", "pending", null]]} />
          <Let as="session" value={held[0].session} />
          <AssertEquals actual={typeof session === "string" && session.length > 0} expected={true} />
          <File path="first-session">{session}</File>
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text="Exit REPL" as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <XMD.Repl resume={closed.resume} sidekick-agent={agent}>
          <File path="first-session" as="session" />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="restore" />
          <AssertEquals actual={restore.map(m => [m.session, m.payload, m.answer])} expected={[[session, "Hello World!", null]]} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="again" />
          <AssertEquals actual={again} expected={restore} />
          <Repl.Focus.Message />
          <Terminal.Type text="Fresh delta." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Received Fresh delta." />
          <ReplBench.SidekickProvider.Requests as="requests" />
          <AssertEquals actual={requests.map(r => r.method)} expected={["session/new", "session/prompt", "session/load", "session/prompt"]} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="settled" />
          <AssertEquals actual={settled.map(m => [m.session, m.payload, m.status, m.answer])} expected={[[session, "Hello World!", restore[0].status, null], [session, "Fresh delta.", "completed", "<Output>Received Fresh delta.</Output>"]]} />
        </XMD.Repl>
      </XMD.Build>
    </ReplBench.SidekickProvider.Record>
  </TempDir>
</Test>

<Test name="Bench refuses request recording for an unsupported provider">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <AssertThrows message={/ReplBench.SidekickProvider.Record requires a Bench scenario or bench-session-peer/}>
        <ReplBench.SidekickProvider.Record>
          <XMD.Repl sidekick-agent={peerRun + " ./unobserved.cjs"}>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="messages" />
          </XMD.Repl>
        </ReplBench.SidekickProvider.Record>
      </AssertThrows>
    </XMD.Build>
  </TempDir>
</Test>
