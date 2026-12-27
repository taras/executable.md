<Cwd as="checkout" />

<Test name="A folded Sessions keeps its place, and going back to a message in it opens it" timeout="90s">
  <XMD.Repl columns={157} rows={45} plugins={[checkout + "/examples/repl-bench/fixtures/parcel-sessions.ts"]} waitTimeout="15s">
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Count the northbound parcels. [north]" /></Session><Session name="route review"><Prompt text="Read the south manifest. [south]" /></Session></AgentProvider>'} />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="1 ✓" row={44} as="number" />
    <Terminal.WaitForText text="[A] Count the northb" as="message" />
    <Terminal.Click at={message} />
    <Terminal.WaitForText text="Originating Round  Round 1" />
    <Terminal.WaitForText text="‹ Back" row={4} />

    {/* What the center holds stays open while the column goes */}
    <Terminal.Click at={{row:2,column:32}} />
    <Terminal.WaitForText text="Transcript" at={{row:0,column:23}} focused={true} />
    <Terminal.WaitForText text="Sessions" row={0} present={false} />
    <Terminal.WaitForText text="[A] Count the northb" present={false} />
    <Terminal.WaitForText text="Originating Round  Round 1" />
    <Terminal.Screenshot name="event-folded-157x45" />
    <Terminal.WaitForText text="‹ Back" at={{row:4,column:3}} as="back" />
    <Terminal.Click at={back} />
    <Terminal.WaitForText text="Transcript" row={0} present={false} />
    <Terminal.WaitForText text="[A] Count the northb" at={message} focused={true} />
    <Terminal.Screenshot name="event-returned-157x45" />

    {/* Opened on the same tab, focus is on the message it was on */}
    <Terminal.Click at={{row:2,column:32}} />
    <Terminal.WaitForText text="Transcript" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="[A] Count the northb" at={message} focused={true} />

    {/* The timeline still chooses a Round */}
    <Terminal.Click at={{row:2,column:32}} />
    <Terminal.WaitForText text="Transcript" row={0} focused={true} />
    <Terminal.Click at={number} />
    <Terminal.WaitForText text="Round 1" row={2} />
    <Terminal.WaitForText text="Transcript" row={0} />
    <Terminal.Screenshot name="round-folded-157x45" />

    {/* The shortcut for the column goes to its button, and the other tab is one step away */}
    <Repl.Focus.Message />
    <Terminal.Key key="Ctrl+G" />
    <Terminal.WaitForText text=" 4 " row={1} bold={true} />
    <Terminal.Screenshot name="hints-folded-157x45" />
    <Terminal.Key key="4" />
    <Terminal.WaitForText text="Transcript" at={{row:0,column:23}} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Transcript" row={2} bold={true} />
    <Terminal.WaitForText text="Sessions" row={2} as="sessions" />
    <Terminal.Click at={sessions} />
    <Terminal.WaitForText text="Sessions" row={2} bold={true} />
    <Terminal.WaitForText text="Codex · route review" />
    <Terminal.Screenshot name="sessions-returned-157x45" />
  </XMD.Repl>
</Test>

<Test name="A Round's permission request and the chat beside it take the folded column's cells" timeout="90s">
  <TempDir>
    <Let as="round" select="code">
      ~~~~xmd
      <AgentProvider name="audit-permission-fixture" defaultAgent="fixture">
        <Session name="audit"><Prompt text="audit-A" /></Session>
      </AgentProvider>
      ~~~~
    </Let>
    <ReplBench columns={157} rows={45} waitTimeout="15s" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <Repl.Focus.Draft />
      <ReplBench.Key key="Enter" />
      <ReplBench.Type text={round} />
      <ReplBench.WaitForText text="Submit" as="submit" />
      <ReplBench.Click at={submit} />
      <ReplBench.WaitForText text="Permission requested" row={2} as="asked" />
      <ReplBench.WaitForText text="Sidekick" at={{row:2,column:92}} />
      <ReplBench.WaitForText text="Close" row={asked.row} as="hide" />
      <ReplBench.Click at={hide} />
      <ReplBench.WaitForText text="Permission requested" present={false} />
      <ReplBench.WaitForText text="Answer" at={{row:44,column:149}} endOfLine={true} as="answer" />
      <Repl.Focus.Message />
      <ReplBench.Type text="kept-message" />
      <ReplBench.Click at={{row:2,column:32}} />
      <ReplBench.WaitForText text="Transcript" row={0} focused={true} />

      {/* From one edge to the other of the cells left of Sidekick, at both widths */}
      <ReplBench.Click at={answer} />
      <ReplBench.WaitForText text="Permission requested" row={2} />
      <ReplBench.WaitForText text="Sidekick" at={{row:2,column:72}} />
      <ReplBench.WaitForText text="kept-message" />
      <ReplBench.Screenshot name="permission-folded-157x45" />
      <ReplBench.Resize columns={120} rows={30} />
      <ReplBench.WaitForText text="Permission requested" row={2} as="heading" />
      <ReplBench.WaitForText text="Sidekick" at={{row:2,column:56}} />
      <ReplBench.WaitForText text="Close" row={heading.row} as="close" />
      <ReplBench.Screenshot name="permission-folded-120x30" />

      {/* Closing it gives focus back, and the request still waits */}
      <ReplBench.Click at={close} />
      <ReplBench.WaitForText text="Permission requested" present={false} />
      <ReplBench.WaitForText text="Transcript" row={0} />
      <ReplBench.WaitForText text="Answer" at={{row:29,column:112}} endOfLine={true} />
      <ReplBench.Screenshot name="permission-closed-folded-120x30" />
      <ReplBench.WaitForText text="Sessions" row={0} present={false} />
      <ReplBench.WaitForText text="Transcript" at={{row:0,column:23}} as="reopen" />
      <ReplBench.Click at={reopen} />
      <ReplBench.WaitForText text="Transcript" row={2} bold={true} />
      <ReplBench.WaitForText text="kept-message" />
      <ReplBench.Click at={{row:29,column:113}} />
      <ReplBench.WaitForText text="Permission requested" row={2} />
      <ReplBench.WaitForText text="Sidekick" at={{row:2,column:68}} />
      <ReplBench.Screenshot name="permission-open-120x30" />
      <ReplBench.WaitForText text="Allow once" as="allow" />
      <ReplBench.Click at={allow} />
      <ReplBench.WaitForText text="1 ✓" row={29} />
    </ReplBench>
  </TempDir>
</Test>
