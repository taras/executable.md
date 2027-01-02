<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Answer opens the older of a waiting permission and question, and then the other, at " + size.join("x")} timeout="120s">
    <Cwd as="checkout" />
    <TempDir>
      <Let as="status" value={size[1] - (size[0] === 72 ? 4 : 5)} />
      <Let as="numbers" value={size[1] - 1} />
      <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
      <Let as="round" select="code">
        ~~~~xmd
        <AgentProvider name="audit-permission-fixture" defaultAgent="fixture">
          <All>
            <Spawn>

              ```sh exec
              while [ ! -f ask-permission ]; do sleep 0.05; done
              ```

              <Session name="audit"><Prompt text="audit-A" /></Session>
            </Spawn>
            <Spawn>

              ```sh exec
              while [ ! -f ask-question ]; do sleep 0.05; done
              ```

              <Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Send the van?</Elicit>
            </Spawn>
          </All>
        </AgentProvider>
        ~~~~
      </Let>
      <ReplBench columns={size[0]} rows={size[1]} waitTimeout="20s" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
        <Repl.Focus.Draft />
        <ReplBench.Key key="Enter" />
        <ReplBench.Type text={round} />
        <ReplBench.WaitForText text="</AgentProvider>" />
        <ReplBench.WaitForText text="Submit" as="submit" />
        <ReplBench.Click at={submit} />
        <ReplBench.WaitForText text="1 ⠋" row={numbers} as="number" />
        <ReplBench.WaitForText text="Discard" present={false} />
        <Repl.Focus.Draft />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="New round draft" focused={true} />
        <ReplBench.Type text="The next Round" />
        <ReplBench.WaitForText text="The next Round" as="draft" />

        {/* The permission arrives first, over a draft */}
        <File path="ask-permission">go</File>
        <ReplBench.WaitForText text="? Round 1  Waiting for" row={status} as="title" />
        <ReplBench.WaitForText text="1 ?" at={number} />
        <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
        <ReplBench.WaitForText text="Permission requested" present={false} />
        <ReplBench.WaitForText text="The next Round" at={draft} />
        <ReplBench.Screenshot name={"permission-over-draft-" + size.join("x")} />

        {/* The question arrives second, and the request that waited longer opens first */}
        <File path="ask-question">go</File>
        <ReplBench.WaitForText text="12s" row={status} endOfLine={size[0] === 72} />
        <ReplBench.Screenshot name={"permission-twelve-seconds-" + size.join("x")} />
        <ReplBench.Click at={place} />
        <ReplBench.WaitForText text="Your decision" />
        <ReplBench.WaitForText text="Send the van?" present={false} />
        <ReplBench.WaitForText text="1 ?" at={number} />
        <ReplBench.WaitForText text="Permission requested" as="heading" />
        <ReplBench.WaitForText text="│ " row={heading.row + 5} />
        <ReplBench.WaitForText text="Allow once" focused={true} present={false} />
        <ReplBench.Screenshot name={"permission-open-" + size.join("x")} />

        {/* Close gives the draft back and leaves the request waiting */}
        <ReplBench.WaitForText text="Close" row={heading.row} as="close" />
        <ReplBench.Click at={close} />
        <ReplBench.WaitForText text="New round draft" focused={true} />
        <ReplBench.WaitForText text="The next Round" at={draft} />
        <ReplBench.WaitForText text="Permission requested" present={false} />
        <ReplBench.WaitForText text="1 ?" at={number} />
        <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
        <ReplBench.Screenshot name={"permission-closed-" + size.join("x")} />
        <ReplBench.Click at={place} />
        <ReplBench.WaitForText text="Permission requested" at={heading} />
        <ReplBench.Key key="ArrowDown" />
        <ReplBench.WaitForText text="Allow once" focused={true} />
        <ReplBench.Screenshot name={"permission-choice-" + size.join("x")} />
        <ReplBench.WaitForText text="Allow once" as="allow" />
        <ReplBench.Click at={allow} />

        {/* The draft comes back, and Answer stays for the question */}
        <ReplBench.WaitForText text="New round draft" focused={true} />
        <ReplBench.WaitForText text="The next Round" at={draft} />
        <ReplBench.WaitForText text="? Round 1  Waiting for you" at={title} />
        <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
        <ReplBench.Screenshot name={"question-left-" + size.join("x")} />
        <Repl.Focus.History />
        <ReplBench.WaitForText text="1 ?" at={number} focused={true} />
        <ReplBench.Key key="Tab" />
        <ReplBench.WaitForText text="Answer" at={place} focused={true} />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="Send the van?" />
        <ReplBench.WaitForText text="○ go" focused={true} />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="Submit to Round 1" as="send" />
        <ReplBench.Click at={send} />
        <ReplBench.WaitForText text="1 ✓" at={number} />
        <ReplBench.WaitForText text="Answer" row={numbers} present={false} />
        <ReplBench.WaitForText text="The next Round" at={draft} />
        <File path="permission-peer.log" as="decided" />
        <AssertEquals actual={decided.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"allow-A"}]} />
      </ReplBench>
    </TempDir>
  </Test>
</Each>

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"Every view says a Round waits for permission, and adds no row for it, at " + size.join("x")} timeout="120s">
    <Cwd as="checkout" />
    <ReplBench.PeerRun as="peerRun" />
    <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
    <TempDir>
      <Let as="numbers" value={size[1] - 1} />
      <Let as="place" value={{row:size[1]-1,column:size[0]-8}} />
      <File path="permission-sidekick.cjs">{sidekickPeer}</File>
      <ReplBench columns={size[0]} rows={size[1]} waitTimeout="20s" sidekick-agent={peerRun + " ./permission-sidekick.cjs"} sidekick-loop={checkout + "/examples/repl-bench/fixtures/reply-only-loop.md"} entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
        <Repl.Focus.Message />
        <ReplBench.Type text="Run the held audit round." />
        <ReplBench.Key key="Enter" />
        <Repl.Focus.Message />
        <ReplBench.Type text="still typing" />
        <ReplBench.WaitForText text="still typing" />
        <ReplBench.WaitForText text="Sidekick" row={2} as="tabs" />
        <File path="submit-A">go</File>
        <ReplBench.WaitForText text="Session (audit) › Prompt" />
        <ReplBench.WaitForText text="│ git rev-parse HEAD && git status --short" as="command" />
        <ReplBench.WaitForText text="Session (audit) › Prompt" row={command.row - 2} />
        <ReplBench.WaitForText text="Answer permission" row={command.row + (size[0] === 72 ? 1 : 2)} as="actions" />
        <ReplBench.WaitForText text="Sidekick is deciding…" at={{row:actions.row+1,column:command.column}} />
        <ReplBench.WaitForText text="↳ Started by Sidekick" at={{row:actions.row+3,column:command.column}} />
        <ReplBench.WaitForText text=" Sidekick · waiting for Round 1" at={{row:actions.row+4,column:command.column+1}} />
        <ReplBench.WaitForText text="1 ?" row={numbers} as="number" />
        <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
        <ReplBench.WaitForText text="Sidekick" at={tabs} />
        <ReplBench.WaitForText text="still typing" />
        <ReplBench.WaitForText text="Permission requested" present={false} />
        <ReplBench.Screenshot name={"permission-sidekick-" + size.join("x")} />
        {/* At 72x20 the Started row pushes the Round heading just above the chat */}
        <If condition={size[0] === 72}>
          <ReplBench.Scroll delta={-1} at={command} />
        </If>
        <ReplBench.WaitForText text="[R] Round 1 · ? waiting for permission" as="heading" />
        <AssertEquals actual={command.column} expected={heading.column + 4} />
        <If condition={size[0] === 72}>
          <ReplBench.Scroll delta={1} at={heading} />
          <ReplBench.WaitForText text=" Sidekick · waiting for Round 1" at={{row:actions.row+4,column:command.column+1}} />
        </If>

        <If condition={size[0] === 72}>
          <ReplBench.WaitForText text="Sessions" row={0} as="sessions" />
          <ReplBench.Click at={sessions} />
          <ReplBench.WaitForText text="Transcript" row={2} />
          <ReplBench.WaitForText text="1 · ? Waiting" row={4} />
          <ReplBench.WaitForText text="[A] audit-A" as="agent" />
          <ReplBench.WaitForText text="asks: git rev-parse HEAD && git status --short" at={{row:agent.row+1,column:agent.column+4}} />
          <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
          <ReplBench.WaitForText text="Permission requested" present={false} />
          <ReplBench.Screenshot name="permission-sessions-72x20" />
          <ReplBench.WaitForText text="Rounds" row={0} as="rounds" />
          <ReplBench.Click at={rounds} />
          <ReplBench.WaitForText text="? Round 1  Waiting for permission" row={16} />
          <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} />
          <ReplBench.WaitForText text="Permission requested" present={false} />
          <ReplBench.Screenshot name="permission-rounds-72x20" />
        </If>
        <If condition={size[0] !== 72}>
          <ReplBench.WaitForText text="1 · ? Waiting" row={4} />
          <ReplBench.WaitForText text="[A] aud" as="agent" />
          <ReplBench.WaitForText text="asks: git rev-" at={{row:agent.row+1,column:agent.column+4}} />
          <ReplBench.WaitForText text="? Round 1  Waiting for" row={size[1] - 5} />
        </If>

        <Repl.Focus.History />
        <ReplBench.WaitForText text="1 ?" at={number} focused={true} />
        <ReplBench.Key key="Tab" />
        <ReplBench.WaitForText text="Answer" at={place} focused={true} />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="Your decision" />
        <ReplBench.WaitForText text="Permission requested" as="heading" />
        <ReplBench.WaitForText text="Close" row={heading.row} as="close" />
        <ReplBench.Click at={close} />
        <ReplBench.WaitForText text="Permission requested" present={false} />
        <ReplBench.WaitForText text="Answer" at={place} endOfLine={true} focused={true} />
        <If condition={size[0] === 72}>
          <Repl.Focus.Message />
        </If>
        <ReplBench.WaitForText text="Answer permission" as="again" />
        <ReplBench.Click at={again} />
        <ReplBench.WaitForText text="Permission requested" at={heading} />
        <ReplBench.WaitForText text="Allow once" focused={true} present={false} />
        <ReplBench.WaitForText text="Allow once" as="allow" />
        <ReplBench.Click at={allow} />
        <ReplBench.WaitForText text="1 ✓" at={number} />
        <ReplBench.WaitForText text="Answer" row={numbers} present={false} />
      </ReplBench>
    </TempDir>
  </Test>
</Each>
