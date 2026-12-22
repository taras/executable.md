<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="Each Transcript filter keeps its focused message through session selection, Clear and tab switches" timeout="90s">
  <TempDir>
    <Terminal columns={160} rows={36}>
      <XMD.Repl plugins={[fixtures + "/parcel-sessions.ts"]} waitTimeout="15s">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Count the northbound parcels. [north]" /></Session><Session name="route review"><Prompt text="Read the south manifest. [south]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text={'[south]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 Live ✓" row={35} />

        {/* Clear with no remembered unfiltered message focuses the Transcript tab */}
        <Terminal.WaitForText text="Sessions" row={1} as="sessionsTab" />
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="── Round 1" as="sessionsR1" />
          <Terminal.WaitForText text="Codex · route review" row={sessionsR1.row + 2} as="southRow" />
        </Terminal.Region>
        <Terminal.Click at={southRow} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="firstClear" />
        </Terminal.Region>
        <Terminal.Click at={firstClear} />
        <Terminal.WaitForText text="Clear" present={false} />
        <Terminal.WaitForText text="Transcript" focused={true} row={1} />

        {/* Remember a message in the unfiltered Transcript */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Count the northbound" as="northMsg" />
        </Terminal.Region>
        <Terminal.Click at={northMsg} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="‹ Back" as="northBack" />
        <Terminal.Click at={northBack} />
        <Terminal.WaitForText text="[A] Count the northbound" focused={true} row={northMsg.row} />

        {/* Selecting a session keeps the unfiltered memory and remembers its own message */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Click at={southRow} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="southClear" />
          <Terminal.WaitForText text="[A] Read the south manifest." as="southMsg" />
        </Terminal.Region>
        <Terminal.Click at={southMsg} />
        <Terminal.WaitForText text="Session identity  fixture:codex:route-south" />
        <Terminal.WaitForText text="‹ Back" as="southBack" />
        <Terminal.Click at={southBack} />
        <Terminal.WaitForText text="[A] Read the south manifest." focused={true} row={southMsg.row} />

        {/* Clear returns focus to the message the unfiltered Transcript last held */}
        <Terminal.Click at={southClear} />
        <Terminal.WaitForText text="Clear" present={false} />
        <Terminal.WaitForText text="[A] Count the northbound" focused={true} row={northMsg.row} />

        {/* Selecting the session again returns focus to its own remembered message */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Click at={southRow} />
        <Terminal.WaitForText text="Clear" />
        <Terminal.WaitForText text="[A] Read the south manifest." focused={true} row={southMsg.row} />

        {/* Switching tabs keeps each tab's own focus */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.WaitForText text="Codex · route review" focused={true} row={southRow.row} />
        <Terminal.WaitForText text="Transcript" row={1} as="transcriptTab" />
        <Terminal.Click at={transcriptTab} />
        <Terminal.WaitForText text="[A] Read the south manifest." focused={true} row={southMsg.row} />
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>

<Test name="Back and tab switches keep a held Transcript message pinned while arrivals continue" timeout="90s">
  <TempDir>
    <Terminal columns={160} rows={30}>
      <XMD.Repl plugins={[fixtures + "/parcel-sessions.ts"]} waitTimeout="15s">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Parcel check 01. [north]" /><Prompt text="Parcel check 02. [north]" /><Prompt text="Parcel check 03. [north]" /><Prompt text="Parcel check 04. [north]" /><Prompt text="Parcel check 05. [north]" /><Prompt text="Parcel check 06. [north]" /><Prompt text="Parcel check 07. [north]" /><Prompt text="Parcel check 08. [north]" /><Prompt text="Parcel check 09. [north]" /><Prompt text="Parcel check 10. [north]" /><Prompt text="Parcel check 11. [north]" /><Prompt text="Parcel check 12. [north]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text={'12. [north]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submitBatch" />
        <Terminal.Click at={submitBatch} />
        <Terminal.WaitForText text="1 Live ✓" row={29} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Dispatch update 1 [north] [gate:arrival-1]" /><Prompt text="Dispatch update 2 [north] [gate:arrival-2]" /><Prompt text="Dispatch update 3 [north] [gate:arrival-3]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text={'[gate:arrival-3]" /></Session></AgentProvider>'} />
        <Terminal.WaitForText text="Submit" as="submitLive" />
        <Terminal.Click at={submitLive} />

        {/* Open a message from the followed bottom of the Transcript, above the last row that the jump cue takes when it appears */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Parcel check 11" as="held" />
        </Terminal.Region>
        <Terminal.Click at={held} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="‹ Back" as="back" />

        {/* A message arrives while the event is open */}
        <File path="arrival-1">release</File>
        <Terminal.WaitForText text="1 acknowledged." />

        {/* Back restores the message at its physical row, and it stays there */}
        <Terminal.Click at={back} />
        <Terminal.WaitForText text="[A] Parcel check 11" focused={true} row={held.row} />
        <File path="arrival-2">release</File>
        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.WaitForText text="[A] Parcel check 11" focused={true} row={held.row} />

        {/* A tab switch returns to the same message at the same row */}
        <Terminal.WaitForText text="Sessions" row={1} as="sessionsTab" />
        <Terminal.Click at={sessionsTab} />
        <Terminal.WaitForText text="Codex · route review" />
        <Terminal.WaitForText text="Transcript" row={1} as="transcriptTab" />
        <Terminal.Click at={transcriptTab} />
        <Terminal.WaitForText text="[A] Parcel check 11" focused={true} row={held.row} />
        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.WaitForText text="jump to latest" as="jump" />

        {/* Jumping to latest resumes following */}
        <Terminal.Click at={jump} />
        <Terminal.WaitForText text="jump to latest" present={false} />
        <File path="arrival-3">release</File>
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="3 acknowledged." />
        </Terminal.Region>
        <Terminal.WaitForText text="2 Live ✓" row={29} />
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>

<Test name="Arrows walk a filtered Transcript through every Round divider and message beyond its window" timeout="120s">
  <TempDir>
    <Terminal columns={72} rows={20}>
      <XMD.Repl plugins={[fixtures + "/parcel-sessions.ts"]} waitTimeout="15s">
        <Each
          in={[
            { prompt: "Count the northbound parcels. [north]", settled: "1 Live ✓" },
            { prompt: "Read the south manifest. [south]", settled: "2 Live ✓" },
            { prompt: "Compare north dispatch label. [north]", settled: "3 Live ✓" },
            { prompt: "Compare south depot label. [south]", settled: "4 Live ✓" },
            { prompt: "Recount: Count the northbound parcels. [north]", settled: "5 Live ✓" },
            { prompt: "Read the south manifest again. [south]", settled: "6 Live ✓" },
            { prompt: "Final dispatch note. [north]", settled: "7 Live ✓" },
          ]}
          let="round"
        >
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="' + round.prompt + '" /></Session></AgentProvider>'} />
          <Terminal.WaitForText text={round.prompt.slice(-14) + '" /></Session></AgentProvider>'} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text={round.settled} />
        </Each>

        {/* Filter to the north session, whose Rounds 2, 4 and 6 hold no messages */}
        <Terminal.WaitForText text="Sessions" row={1} as="surface" />
        <Terminal.Click at={surface} />
        <Terminal.WaitForText text="Sessions" row={2} as="sessionsTab" />
        <Terminal.Click at={sessionsTab} />
        <Terminal.WaitForText text="── Round 1" as="r1" />
        <Terminal.WaitForText text="Codex · route review" row={r1.row + 1} as="north" />
        <Terminal.Click at={north} />
        <Terminal.WaitForText text="Clear" />

        {/* Focus the newest message through its event and Escape */}
        <Terminal.WaitForText text="[A] Final dispatch note." as="last" />
        <Terminal.Click at={last} />
        <Terminal.WaitForText text="Originating Round  Round 7" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="[A] Final dispatch note." focused={true} row={last.row} />

        <Each
          in={[
            "── Round 7",
            "── Round 6",
            "[A] Recount: Count the north",
            "── Round 5",
            "── Round 4",
            "[A] Compare north dispatch",
            "── Round 3",
            "── Round 2",
            "[A] Count the northbound",
            "── Round 1",
          ]}
          let="focused"
        >
          <Terminal.Key key="ArrowUp" />
          <Terminal.WaitForText text={focused} focused={true} />
        </Each>
        <Terminal.WaitForText text="Final dispatch note." present={false} />

        <Each
          in={[
            "[A] Count the northbound",
            "── Round 2",
            "── Round 3",
            "[A] Compare north dispatch",
            "── Round 4",
            "── Round 5",
            "[A] Recount: Count the north",
            "── Round 6",
            "── Round 7",
            "[A] Final dispatch note.",
          ]}
          let="focused"
        >
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text={focused} focused={true} />
        </Each>
        <Terminal.WaitForText text="── Round 1" present={false} />
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>
