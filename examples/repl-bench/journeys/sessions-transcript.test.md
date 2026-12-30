<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="The wide conversation pane offers Sessions directly beside Transcript" timeout="60s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} waitTimeout="5s">
      <Terminal.Screenshot name="conversation-tabs" />
      <Terminal.WaitForText text="Sessions" row={2} as="sessions" />
      <Terminal.Click at={sessions} />
      <Terminal.WaitForText text="Transcript" row={sessions.row} />
      <Terminal.WaitForText text="All sessions" present={false} />
    </XMD.Repl>
  </TempDir>
</Test>

<Test name="Parcel Rounds group participating sessions, filter duplicate names, clear, inspect origin, keep Round ownership, and preserve narrow Back" timeout="120s">
  <TempDir>
    <Terminal columns={160} rows={36}>
      <XMD.Repl
        plugins={[fixtures + "/parcel-sessions.ts"]}
        scenario={fixtures + "/parcel-sessions-sidekick.md"}
        waitTimeout="15s"
      >
        <Repl.Focus.Message />
        <Terminal.Type text="Private dispatch note." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Private sidekick reply stays outside the Round timeline." />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text={"\\n\\n   Count the northbound parcels. [north]"} /></Session><Agent name="claude"><Session name="label proof"><Prompt text="Check north manifest label. [proof]" /></Session></Agent></AgentProvider><Output># North manifest\n\nSix blue cartons are ready.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit1" />
        <Terminal.Click at={submit1} />
        <Terminal.WaitForText text="1 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Read the south manifest. [south]" /></Session><Agent name="claude"><Session name="copy edit"><Prompt text="Proof south manifest copy. [copy]" /></Session></Agent></AgentProvider><Output># South manifest\n\nFour green cartons are ready.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit2" />
        <Terminal.Click at={submit2} />
        <Terminal.WaitForText text="2 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Compare north dispatch label. [north]" /></Session><Session name="route review"><Prompt text="Compare south depot label. [south]" /></Session><Agent name="claude"><Session name="label proof"><Prompt text="Verify both label stocks. [proof]" /></Session></Agent></AgentProvider><Output># Label comparison\n\nBoth depots use the same paper stock.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit3" />
        <Terminal.Click at={submit3} />
        <Terminal.WaitForText text="3 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Agent name="claude"><Session name="label proof"><Prompt text="Check dock label proof. [proof]" /></Session><Session name="copy edit"><Prompt text="Check dock roster copy. [copy]" /></Session></Agent><Session><Prompt text="Read the dock roster." /></Session></AgentProvider><Output># Dock roster\n\nThe loading crew is assigned.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit4" />
        <Terminal.Click at={submit4} />
        <Terminal.WaitForText text="4 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Verify the damaged barcode. [north]" throwOnError={false} /></Session><Agent name="claude"><Session name="label proof"><Prompt text="Inspect barcode print. [proof]" /></Session></Agent></AgentProvider><Output># Barcode check\n\nBarcode reader unavailable.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit5" />
        <Terminal.Click at={submit5} />
        <Terminal.WaitForText text="5 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Confirm the pickup window. [south]" throwOnError={false} /></Session><Agent name="claude"><Session name="copy edit"><Prompt text="Review pickup notice. [copy]" /></Session></Agent></AgentProvider><Output># Pickup window\n\nPickup check interrupted.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit6" />
        <Terminal.Click at={submit6} />
        <Terminal.WaitForText text="6 ✓" row={35} />

        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Prepare the final dispatch receipt. [north]" /></Session><Agent name="claude"><Session name="label proof"><Prompt text="Seal dispatch label. [proof]" /></Session><Session name="copy edit"><Prompt text="Sign dispatch receipt. [copy]" /></Session></Agent></AgentProvider><Output># Dispatch receipt\n\nDispatch receipt signed.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submit7" />
        <Terminal.Click at={submit7} />
        <Terminal.WaitForText text="7 ✓" row={35} />

        {/* Scenario: List participating sessions under their own Rounds */}
        <Terminal.WaitForText text="Sessions" row={2} as="sessionsTab" />
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="1 " column={3} as="r1Div" />
          <Terminal.WaitForText text="2 " column={3} as="r2Div" />
          <Terminal.WaitForText text="3 " column={3} as="r3Div" />
          <Terminal.WaitForText text="4 " column={3} as="r4Div" />
          <Terminal.WaitForText text="Codex · Unnamed session" />
          <Terminal.WaitForText text="fixture:codex:" present={false} />
          <Terminal.WaitForText text="from " present={false} />
          <Terminal.WaitForText text="Private dispatch note." present={false} />
          <Terminal.WaitForText text="Codex · route review" row={r3Div.row + 1} as="r3North" />
          <Terminal.WaitForText text="Codex · route review" row={r3Div.row + 2} as="r3South" />
          <Terminal.WaitForText text="Claude · label proof" row={r3Div.row + 3} as="r3Proof" />
          {/* One blank row between adjacent Round groups, none between session rows */}
          <AssertEquals actual={r4Div.row - r3Proof.row} expected={2} />
        </Terminal.Region>
        <Terminal.Screenshot name="sessions-wide" as="sessionsWideShot" />

        {/* Scenario: Filter the second duplicate by exact identity (south) with keyboard Enter */}
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="Enter" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="clearBtn" />
          <Terminal.WaitForText text="Codex · route review" row={clearBtn.row} />
          <Terminal.WaitForText text="1 " column={3} as="filteredR1" />
          <Terminal.WaitForText text="2 " column={3} as="filteredR2" />
          <Terminal.WaitForText text="Read the south manifest." />
          <Terminal.WaitForText text="Compare south depot label." />
          <Terminal.WaitForText text="Confirm the pickup window." />
          <Terminal.WaitForText text="Contacted depot dispatcher." as="southInterruptedReply" />
          <Terminal.WaitForText text="■ Pickup check interrupted." row={southInterruptedReply.row + 1} />
          <Terminal.WaitForText text="Count the northbound parcels." present={false} />
          <Terminal.WaitForText text="Compare north dispatch label." present={false} />
          {/* Empty filtered group divider stays adjacent to next divider without accumulating gaps */}
          <AssertEquals actual={filteredR2.row - filteredR1.row} expected={1} />
          <Terminal.WaitForText text="stopped: end_turn" present={false} />
          <Terminal.WaitForText text="fixture:codex:" present={false} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-filtered-south-wide" as="filteredWideShot" />

        {/* Scenario: Empty filtered divider opens Round Output through settled reader */}
        <Terminal.Click at={filteredR1} />
        <Terminal.WaitForText text="Six blue cartons are ready." />

        {/* Verify interrupted Round 6 inspects as interrupted (not failed) */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Confirm the pickup window." as="interruptedSouth" />
        </Terminal.Region>
        <Terminal.Click at={interruptedSouth} />
        <Terminal.WaitForText text="Round 6 · ■ interrupted" />
        <Terminal.WaitForText text="Interruption · Component-generated Prompt" />
        <Terminal.WaitForText text="× failed" present={false} />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.WaitForText text="‹ Back" as="interruptedBack" />
        <Terminal.Click at={interruptedBack} />
        <Terminal.WaitForText text="Round 6 · ■ interrupted" present={false} />

        {/* Scenario: Filter the first duplicate (north) by pointer to prove duplicate-name independence & open its one-row reply */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Codex · Unnamed session" />
          <Terminal.WaitForText text="3 " column={3} as="r3ForNorth" />
          <Terminal.WaitForText text="Codex · route review" row={r3ForNorth.row + 1} as="r3NorthClick" />
        </Terminal.Region>
        <Terminal.Click at={r3NorthClick} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="northClear" />
          <Terminal.WaitForText text="Codex · route review" row={northClear.row} />
          <Terminal.WaitForText text="1 " column={3} as="northR1" />
          {/* The prompt and reply each start at their first text and take one row */}
          <Terminal.WaitForText text="[A] Count the northbound parcel" row={northR1.row + 1} as="northFilteredPrompt" />
          <Terminal.WaitForText text="I found the dispatch copy" row={northFilteredPrompt.row + 1} as="northReply" />
          <AssertEquals actual={northReply.column} expected={northFilteredPrompt.column + 4} />
          <Terminal.WaitForText text="…" row={northReply.row} />
          <Terminal.WaitForText text="2 " column={3} row={northReply.row + 2} />
          <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />
          <Terminal.WaitForText text="Label 1 checked" present={false} />
          <Terminal.WaitForText text="Compare north dispatch labe" />
          <Terminal.WaitForText text="Read the south manifest." present={false} />
          <Terminal.WaitForText text="Compare south depot label." present={false} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-filtered-north-wide" as="filteredNorthWideShot" />
        {/* Scenario: Inspect an event by origin by activating the reply row; it shows every line */}
        <Terminal.Click at={northReply} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="Session identity  fixture:codex:route-north" as="northIdentity" />
        {/* The recorded prompt and reply keep their leading blank lines, indentation and later lines */}
        <Terminal.WaitForText text="Count the northbound parcels. [north]" as="northRecordedPrompt" />
        <AssertEquals actual={northRecordedPrompt.column} expected={northIdentity.column + 3} />
        <Terminal.WaitForText text="Prompt" row={northRecordedPrompt.row - 3} />
        <Terminal.WaitForText text="I found the dispatch copy for" as="northRecordedFirst" />
        <AssertEquals actual={northRecordedFirst.column} expected={northIdentity.column + 3} />
        <Terminal.WaitForText text="Reply" row={northRecordedFirst.row - 3} />
        <Terminal.WaitForText text="SEAL-NORTH-7731" as="northSeal" />
        <AssertEquals actual={northSeal.column} expected={northIdentity.column} />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.WaitForText text="‹ Back" as="inspectBack" />
        <Terminal.Screenshot name="event-inspection-wide" as="inspectWideShot" />
        <Terminal.Click at={inspectBack} />
        <Terminal.WaitForText text="Originating Round  Round 1" present={false} />
        <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />
        {/* Navigating away from an open event overlay at 160x36 clears it */}
        <Terminal.Click at={northReply} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="+ New Round" as="wideNewRound" />
        <Terminal.Click at={wideNewRound} />
        <Terminal.WaitForText text="New round draft" />
        <Terminal.WaitForText text="Originating Round  Round 1" present={false} />
        <Terminal.WaitForText text="Discard" as="wideDiscard" />
        <Terminal.Click at={wideDiscard} />
        <Terminal.WaitForText text="New round draft" present={false} />

        {/* Scenario: Clear the exact-session filter & Read messages and their associated observations */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="clearNow" />
        </Terminal.Region>
        <Terminal.Click at={clearNow} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" present={false} />
          <Terminal.WaitForText text="All sessions" present={false} />
          <Terminal.WaitForText text="Checked scanner optical" as="failedReply" />
          <Terminal.WaitForText text="× Barcode reader" row={failedReply.row + 1} />
          <Terminal.WaitForText text="Contacted depot dispat" as="interruptedReply" />
          <Terminal.WaitForText text="■ Pickup check interrupted." row={interruptedReply.row + 1} />
          <Terminal.WaitForText text="stopped: end_turn" present={false} />
          <Terminal.WaitForText text="Private sidekick reply" present={false} />
          <Terminal.WaitForText text="6 " column={3} as="r6Visible" />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-unfiltered-wide" as="transcriptWideShot" />

        {/* Scroll up to Round 1 to verify [A] agent marker, one-row messages and 1-blank-row separation */}
        <Terminal.Scroll at={r6Visible} delta={-48} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="1 " column={3} as="r1Transcript" />
          <Terminal.WaitForText text="[A] Count the northbound parcel" row={r1Transcript.row + 1} as="northPrompt" />
          <Terminal.WaitForText text="I found the dispatch copy" row={northPrompt.row + 1} as="northUnfilteredReply" />
          <AssertEquals actual={northUnfilteredReply.column} expected={northPrompt.column + 4} />
          <Terminal.WaitForText text="…" row={northUnfilteredReply.row} />
          <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />
          <Terminal.WaitForText text="Label 1 checked" present={false} />
          <Terminal.WaitForText text="[A] Check north manifest label" row={northUnfilteredReply.row + 2} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-unfiltered-round1-wide" as="unfilteredRound1WideShot" />

        {/* Scenario: Preserve the reader's place between tabs & Keep journal ownership when selected Round changes */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          {/* Sessions remembers its selected/focused row (Round 3 north) and resumes keyboard navigation from it */}
          <Terminal.WaitForText text="Codex · Unnamed session" />
          <Terminal.WaitForText text="3 " column={3} as="r3Remembered" />
          <Terminal.WaitForText text="Codex · route review" focused={true} row={r3Remembered.row + 1} />
          <Terminal.WaitForText text="7 " column={3} as="r7Div" />
        </Terminal.Region>
        <Terminal.Key key="ArrowDown" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Codex · route review" focused={true} row={r3Remembered.row + 2} />
        </Terminal.Region>
        <Terminal.Click at={r7Div} />
        <Terminal.WaitForText text="Dispatch receipt signed." />
        <Terminal.WaitForText text="Transcript" row={2} as="transcriptTab" />
        <Terminal.Click at={transcriptTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="1 " column={3} as="r1Still" />
          <Terminal.WaitForText text="[A] Count the northbound parcel" row={r1Still.row + 1} />
          <Terminal.WaitForText text="Private dispatch note." present={false} />
        </Terminal.Region>

        {/* Scenario: Return to the exact scrolled narrow message at 72x20 (no drawer), plus narrow divider -> Output */}
        <Terminal.Resize columns={72} rows={20} />
        <Terminal.WaitForText text="Sessions" row={0} as="narrowSessionsSurface" />
        <Terminal.Click at={narrowSessionsSurface} />
        <Terminal.WaitForText text="Sessions" row={2} as="narrowSessionsTab" />
        <Terminal.Click at={narrowSessionsTab} />
        {/* A Sessions-only row, so the divider below is read from Sessions rather than the Transcript it replaced */}
        <Terminal.WaitForText text="Claude · label proof" />
        <Terminal.WaitForText text="3 " column={3} as="narrowR3" />
        <Terminal.WaitForText text="Codex · route review" row={narrowR3.row + 2} as="narrowSouth" />
        <Terminal.Click at={narrowSouth} />
        <Terminal.WaitForText text="Clear" />
        {/* Scroll narrow filtered Transcript so scroll offset > 0 (Round 1 scrolled off top) */}
        <Terminal.WaitForText text="Compare south depot label." as="narrowScrollAnchor" />
        <Terminal.Scroll at={narrowScrollAnchor} delta={4} />
        <Terminal.WaitForText text="1 " column={3} present={false} />
        <Terminal.WaitForText text="Compare south depot label." as="narrowSouthMsg" />
        <Terminal.Screenshot name="transcript-filtered-compact" as="compactBeforeBack" />
        {/* Open recorded message in its owning Round with NO lower-screen details drawer */}
        <Terminal.Click at={narrowSouthMsg} />
        <Terminal.WaitForText text="Rounds" bold={true} row={0} />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="Session identity  fixture:codex:route-south" />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.WaitForText text="‹ Back" as="narrowBack" />
        <Terminal.Click at={narrowBack} />
        {/* Back restores exact filter, focus, and non-zero scrolled screen row */}
        <Terminal.WaitForText text="Clear" />
        <Terminal.WaitForText text="1 " column={3} present={false} />
        <Terminal.WaitForText text="[A] Compare south depot label." focused={true} row={narrowSouthMsg.row} />
        <Terminal.Screenshot name="transcript-restored-compact" as="compactAfterBack" />
        {/* Keyboard Enter reopens the exact same event; Escape returns to exact scrolled row */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Clear" />
        <Terminal.WaitForText text="1 " column={3} present={false} />
        <Terminal.WaitForText text="[A] Compare south depot label." focused={true} row={narrowSouthMsg.row} />
        {/* Navigating away from an open event overlay at 72x20 clears it */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="Sidekick" row={0} as="narrowSidekickTab" />
        <Terminal.Click at={narrowSidekickTab} />
        <Terminal.WaitForText text="Sidekick" bold={true} row={0} />
        <Terminal.WaitForText text="Private dispatch note." />
        <Terminal.WaitForText text="Originating Round  Round 3" present={false} />
        <Terminal.WaitForText text="Sessions" row={0} as="narrowBackToSessions" />
        <Terminal.Click at={narrowBackToSessions} />
        <Terminal.WaitForText text="Clear" />
        {/* Narrow divider opens its Round's Output */}
        <Terminal.WaitForText text="6 " column={3} as="narrowR6Div" />
        <Terminal.Click at={narrowR6Div} />
        <Terminal.WaitForText text="Rounds" bold={true} row={0} />
        <Terminal.WaitForText text="Pickup check interrupted." />
        <Terminal.WaitForText text="‹ Back" as="narrowDivBack" />
        <Terminal.Click at={narrowDivBack} />
        <Terminal.WaitForText text="Clear" as="narrowSouthClear" />

        {/* Scenario: The narrow unfiltered feed shows one row of the multiline reply, and its event shows every line */}
        <Terminal.Click at={narrowSouthClear} />
        <Terminal.WaitForText text="Clear" present={false} />
        <Terminal.Scroll at={{ row: 10, column: 20 }} delta={-200} />
        <Terminal.WaitForText text="1 " column={3} as="narrowR1" />
        <Terminal.WaitForText text="[A] Count the northbound parcel" row={narrowR1.row + 1} as="narrowNorthPrompt" />
        <Terminal.WaitForText text="I found the dispatch copy" row={narrowNorthPrompt.row + 1} as="narrowNorthReply" />
        <AssertEquals actual={narrowNorthReply.column} expected={narrowNorthPrompt.column + 4} />
        <Terminal.WaitForText text="…" row={narrowNorthReply.row} />
        <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />
        <Terminal.WaitForText text="Label 1 checked" present={false} />
        <Terminal.WaitForText text="[A] Check north manifest label" row={narrowNorthReply.row + 2} />
        <Terminal.Screenshot name="transcript-unfiltered-compact" as="compactUnfilteredShot" />
        <Terminal.Click at={narrowNorthReply} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="Count the northbound parcels. [north]" />
        {/* The later reply lines sit below the narrow viewport; the keyboard reads on to them */}
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.Key key="ArrowDown" />
        <Terminal.WaitForText text="SEAL-NORTH-7731" />
        <Terminal.Screenshot name="event-inspection-compact" as="compactInspectShot" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="I found the dispatch copy" row={narrowNorthReply.row} />
        <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />

        {/* Scenario: The narrow filtered feed keeps the same one-row reply */}
        <Terminal.Click at={narrowSessionsTab} />
        <Terminal.WaitForText text="Claude · label proof" />
        <Terminal.Scroll at={{ row: 10, column: 20 }} delta={-200} />
        <Terminal.WaitForText text="1 " column={3} as="narrowSessionsR1" />
        <Terminal.WaitForText text="Codex · route review" row={narrowSessionsR1.row + 1} as="narrowNorthSession" />
        <Terminal.Click at={narrowNorthSession} />
        <Terminal.WaitForText text="Clear" />
        <Terminal.Scroll at={{ row: 10, column: 20 }} delta={-200} />
        <Terminal.WaitForText text="1 " column={3} as="narrowNorthR1" />
        <Terminal.WaitForText text="[A] Count the northbound parcel" row={narrowNorthR1.row + 1} as="narrowFilteredPrompt" />
        <Terminal.WaitForText text="I found the dispatch copy" row={narrowFilteredPrompt.row + 1} as="narrowFilteredReply" />
        <Terminal.WaitForText text="…" row={narrowFilteredReply.row} />
        <Terminal.WaitForText text="2 " column={3} row={narrowFilteredReply.row + 2} />
        <Terminal.WaitForText text="SEAL-NORTH-7731" present={false} />
        <Terminal.WaitForText text="Read the south manifest." present={false} />
        <Terminal.Screenshot name="transcript-filtered-north-compact" as="compactFilteredNorthShot" />

        <Output>
          <Json value={{ sessionsWideShot, filteredWideShot, filteredNorthWideShot, transcriptWideShot, unfilteredRound1WideShot, inspectWideShot, compactBeforeBack, compactAfterBack, compactUnfilteredShot, compactInspectShot, compactFilteredNorthShot }} />
        </Output>
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>

<Test name="Transcript pins older messages through repeated arrivals, shows one jump to latest, and follows subsequent arrivals" timeout="90s">
  <TempDir>
    <Terminal columns={160} rows={30}>
      <XMD.Repl plugins={[fixtures + "/parcel-sessions.ts"]} waitTimeout="15s">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Parcel check 01. [north]" /><Prompt text="Parcel check 02. [north]" /><Prompt text="Parcel check 03. [north]" /><Prompt text="Parcel check 04. [north]" /><Prompt text="Parcel check 05. [north]" /><Prompt text="Parcel check 06. [north]" /><Prompt text="Parcel check 07. [north]" /><Prompt text="Parcel check 08. [north]" /><Prompt text="Parcel check 09. [north]" /><Prompt text="Parcel check 10. [north]" /><Prompt text="Parcel check 11. [north]" /><Prompt text="Parcel check 12. [north]" /></Session></AgentProvider><Output>Batch one settled.</Output>'} />
        <Terminal.WaitForText text="Batch one settled.</Output>" />
        <Terminal.WaitForText text="Submit" as="submitBatch" />
        <Terminal.Click at={submitBatch} />
        <Terminal.WaitForText text="1 ✓" row={29} />

        {/* Scroll up in Transcript to pin an older message */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Parcel check 12" as="bottomMsg" />
        </Terminal.Region>
        <Terminal.Scroll at={bottomMsg} delta={-24} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Parcel check 01" as="pinnedOld" />
        </Terminal.Region>

        {/* Submit a Round with 3 gated arrivals */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Dispatch update 1 [north] [gate:arrival-1]" /><Prompt text="Dispatch update 2 [north] [gate:arrival-2]" /><Prompt text="Dispatch update 3 [north] [gate:arrival-3]" /></Session></AgentProvider><Output>Live arrivals settled.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submitLive" />
        <Terminal.Click at={submitLive} />

        {/* Release first arrival while scrolled up -> wait for acknowledgement, older row stays pinned, 1 jump to latest appears */}
        <File path="arrival-1">release</File>

        ```sh exec silent
        while [ ! -f arrival-2.ready ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.WaitForText text="jump to latest" as="jumpCue" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Parcel check 01" at={pinnedOld} />
        </Terminal.Region>

        {/* Release second arrival -> wait for acknowledgement BEFORE checking pin & single jump control */}
        <File path="arrival-2">release</File>

        ```sh exec silent
        while [ ! -f arrival-3.ready ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="[A] Parcel check 01" at={pinnedOld} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-pinned-jump" as="pinnedShot" />

        {/* Activate jump to latest -> most recent message visible and cue disappears */}
        <Terminal.Click at={jumpCue} />
        <Terminal.WaitForText text="jump to latest" present={false} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="2 acknowledged." />
        </Terminal.Region>

        {/* Release third arrival -> visible without scrolling */}
        <File path="arrival-3">release</File>
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="3 acknowledged." />
        </Terminal.Region>
        <Terminal.WaitForText text="jump to latest" present={false} />
        <Terminal.WaitForText text="2 ✓" row={29} />
        <Terminal.Screenshot name="transcript-followed-arrival" as="followedShot" />

        <Output><Json value={{ pinnedShot, followedShot }} /></Output>
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>
